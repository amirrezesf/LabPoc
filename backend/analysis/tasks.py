import base64
import io
import json
import logging
import os
import re
import time
import traceback as tb_module
import urllib.error
import urllib.request
from datetime import timedelta
from typing import Any
from asgiref.sync import async_to_sync
from celery import shared_task
from channels.layers import get_channel_layer
from django.conf import settings
from django.utils import timezone
from openai import APIConnectionError, APIStatusError, APITimeoutError, OpenAI
from PIL import Image, ImageFilter, ImageOps, ImageStat
import pytesseract

from .log_store import record_system_log
from .net_utils import open_url, should_bypass_proxy

from .models import (
    DEFAULT_GENERAL_LAB_PROMPT,
    DEFAULT_TRISOMY_PROMPT,
    AnalysisJob,
    AuditEvent,
    LlmPromptConfig,
)
from .serializers import AnalysisJobDetailSerializer
from .storage import download_report_image

logger = logging.getLogger("analysis.tasks")


def _render_general_prompt(template: str, job: AnalysisJob, combined_ocr: str) -> str:
    categories_list = "، ".join(choice[0] for choice in AnalysisJob.Category.choices)
    patient_info = (job.patient_context or "").strip() or "Not provided"
    has_patient_placeholder = "{{PATIENT_INFO}}" in template

    rendered = (
        template.replace("{{TITLE}}", job.title)
        .replace("{{CATEGORY}}", job.category)
        .replace("{{CATEGORIES_LIST}}", categories_list)
        .replace("{{PATIENT_INFO}}", patient_info)
    )
    if not has_patient_placeholder and (job.patient_context or "").strip():
        rendered = f"{rendered.strip()}\n\nPATIENT INFO:\n{patient_info}"

    if "{{LAB_TEXT}}" in rendered:
        return rendered.replace("{{LAB_TEXT}}", combined_ocr)
    return f"{rendered.strip()}\n\nLAB TEXT:\n{combined_ocr}\n\nReturn only JSON."


def _render_trisomy_prompt(
    template: str,
    job: AnalysisJob,
    combined_ocr: str,
    high_risk_cutoff: int = 100,
) -> str:
    trisomy_label = (job.trisomy_type or "").strip() or "غربالگری بارداری و تریزومی (cfDNA / NIPT)"
    cutoff = max(10, min(5000, int(high_risk_cutoff or 100)))
    rendered = (
        template.replace("{{TITLE}}", job.title)
        .replace("{{TRISOMY_TYPE}}", trisomy_label)
        .replace("{{HIGH_RISK_CUTOFF}}", str(cutoff))
    )
    if "{{OCR_TEXT}}" in rendered:
        return rendered.replace("{{OCR_TEXT}}", combined_ocr)
    return f"{rendered.strip()}\n\n<ocr_text>\n{combined_ocr}\n</ocr_text>"


def broadcast_job_event(job: AnalysisJob, event_type: str, message: str = "") -> None:
    try:
        channel_layer = get_channel_layer()
        if not channel_layer:
            return
        payload = {
            "type": event_type,
            "job": AnalysisJobDetailSerializer(job).data,
        }
        if message:
            payload["message"] = message
        async_to_sync(channel_layer.group_send)(
            f"job_{job.id}",
            {"type": "job_update", "payload": payload},
        )
        async_to_sync(channel_layer.group_send)(
            "queue_operators",
            {"type": "job_update", "payload": payload},
        )
        if job.user_id:
            async_to_sync(channel_layer.group_send)(
                f"queue_user_{job.user_id}",
                {"type": "job_update", "payload": payload},
            )
    except Exception:
        logger.exception("[job=%s] WebSocket broadcast failed for event=%s", job.id, event_type)


def broadcast_queue_snapshot(user_id: int | str | None = None) -> None:
    try:
        channel_layer = get_channel_layer()
        if not channel_layer:
            return
        async_to_sync(channel_layer.group_send)(
            "queue_operators",
            {"type": "queue_refresh"},
        )
        if user_id:
            async_to_sync(channel_layer.group_send)(
                f"queue_user_{user_id}",
                {"type": "queue_refresh"},
            )
    except Exception:
        logger.exception("WebSocket queue snapshot broadcast failed")


def _broadcast(job: AnalysisJob, event_type: str, message: str = "") -> None:
    broadcast_job_event(job, event_type, message)


def _check_image_sharpness(img: Image.Image) -> float:
    gray = img.convert("L")
    edges = gray.filter(ImageFilter.FIND_EDGES)
    stat = ImageStat.Stat(edges)
    return float(stat.stddev[0])


def _extract_text_from_message_content(content: Any) -> str:
    if isinstance(content, str):
        return content
    if isinstance(content, list):
        parts: list[str] = []
        for item in content:
            if isinstance(item, str):
                parts.append(item)
            elif isinstance(item, dict) and isinstance(item.get("text"), str):
                parts.append(item["text"])
            else:
                text_attr = getattr(item, "text", None)
                if isinstance(text_attr, str):
                    parts.append(text_attr)
        return "\n".join(parts)
    return ""


def _strip_think_and_fences(raw: str) -> str:
    cleaned = re.sub(r"<think>[\s\S]*?</think>", "", raw, flags=re.IGNORECASE).strip()
    lower_cleaned = cleaned.lower()
    if "</think>" in lower_cleaned:
        idx = lower_cleaned.rfind("</think>")
        if idx != -1:
            cleaned = cleaned[idx + len("</think>") :].strip()
    fence_match = re.search(r"```(?:json)?\s*([\s\S]*?)\s*```", cleaned, flags=re.IGNORECASE)
    if fence_match and fence_match.group(1):
        return fence_match.group(1).strip()
    if cleaned.startswith("```"):
        cleaned = re.sub(r"^```(?:json)?\s*", "", cleaned, flags=re.IGNORECASE)
        cleaned = re.sub(r"\s*```$", "", cleaned).strip()
    return cleaned


def _parse_llm_json_response(raw_text: str) -> dict[str, Any]:
    cleaned = _strip_think_and_fences(raw_text)
    try:
        parsed = json.loads(cleaned)
        if isinstance(parsed, dict):
            return parsed
    except json.JSONDecodeError:
        pass

    start = cleaned.find("{")
    end = cleaned.rfind("}")
    if start != -1 and end > start:
        parsed = json.loads(cleaned[start : end + 1])
        if isinstance(parsed, dict):
            return parsed

    raise ValueError("پاسخ مدل در قالب JSON معتبر نیست.")


def _extract_completion_usage(completion: Any) -> dict[str, int]:
    usage = getattr(completion, "usage", None)
    if usage is None:
        return {}
    out: dict[str, int] = {}
    for key in ("prompt_tokens", "completion_tokens", "total_tokens"):
        val = getattr(usage, key, None)
        if val is None and isinstance(usage, dict):
            val = usage.get(key)
        if isinstance(val, (int, float)):
            out[key] = int(val)
    details = getattr(usage, "completion_tokens_details", None)
    if details is None and isinstance(usage, dict):
        details = usage.get("completion_tokens_details")
    if details is not None:
        r_tokens = getattr(details, "reasoning_tokens", None)
        if r_tokens is None and isinstance(details, dict):
            r_tokens = details.get("reasoning_tokens")
        if isinstance(r_tokens, (int, float)):
            out["reasoning_tokens"] = int(r_tokens)
    return out


def _resolve_llm_max_tokens() -> int:
    raw = os.getenv("LLM_MAX_TOKENS", "").strip()
    if raw:
        try:
            val = int(raw)
            if val > 0:
                return val
        except ValueError:
            pass
    return 4096


def _normalize_health_label(raw: Any) -> str:
    clean = str(raw or "").strip()
    valid = ("عالی", "خوب", "متوسط", "ضعیف", "بحرانی")
    if clean in valid:
        return clean
    lower = clean.lower()
    if lower == "excellent":
        return "عالی"
    if lower == "good":
        return "خوب"
    if lower in ("moderate", "fair"):
        return "متوسط"
    if lower == "poor":
        return "ضعیف"
    if lower == "critical":
        return "بحرانی"
    return "متوسط"


def _normalize_factor_status(raw: Any) -> str:
    clean = str(raw or "").strip()
    if clean in ("نرمال", "بالا", "پایین", "ناشناخت"):
        return clean
    lower = clean.lower()
    if lower in ("normal", "within range", "within_range", "ok", "n", "negative"):
        return "نرمال"
    if lower in ("high", "elevated", "above", "hi", "h", "+"):
        return "بالا"
    if lower in ("low", "reduced", "below", "lo", "l", "-"):
        return "پایین"
    return "ناشناخت"


def _looks_like_factor_dict(item: Any) -> bool:
    if not isinstance(item, dict):
        return False
    has_name = any(
        item.get(k) not in (None, "")
        for k in ("name", "test_name", "factor", "parameter", "title", "analyte", "label")
    )
    has_val = any(
        item.get(k) is not None
        for k in ("value", "result", "measured_value", "val", "score")
    )
    return has_name and has_val


def _extract_raw_factors_list(raw: dict[str, Any]) -> list[dict[str, Any]]:
    containers: list[dict[str, Any]] = [raw]
    for wrapper_key in ("result", "data", "analysis", "report", "lab_report", "output"):
        nested = raw.get(wrapper_key)
        if isinstance(nested, dict):
            containers.append(nested)

    candidate_keys = (
        "factors",
        "lab_factors",
        "test_factors",
        "parameters",
        "biomarkers",
        "results",
        "lab_results",
        "test_results",
        "tests",
        "items",
        "analytes",
        "findings",
        "blood_tests",
        "values",
        "metrics",
    )

    for container in containers:
        # Combine abnormal_factors + normal_factors if model split them
        split_combined: list[dict[str, Any]] = []
        for split_key in ("abnormal_factors", "normal_factors", "abnormal_results", "normal_results"):
            part = container.get(split_key)
            if isinstance(part, list):
                split_combined.extend(item for item in part if isinstance(item, dict))
        if split_combined:
            return split_combined

        # Grouped panels / categories / sections containing nested factor arrays
        for group_key in ("panels", "categories", "sections", "groups", "panel_results"):
            groups = container.get(group_key)
            if isinstance(groups, list):
                grouped_items: list[dict[str, Any]] = []
                for grp in groups:
                    if not isinstance(grp, dict):
                        continue
                    for ck in candidate_keys:
                        sub = grp.get(ck)
                        if isinstance(sub, list):
                            grouped_items.extend(item for item in sub if isinstance(item, dict))
                            break
                if grouped_items:
                    return grouped_items

        for key in candidate_keys:
            val = container.get(key)
            if isinstance(val, list) and len(val) > 0:
                dict_items = [item for item in val if isinstance(item, dict)]
                if dict_items:
                    return dict_items
            if isinstance(val, dict) and len(val) > 0:
                if key == "factors" and any(
                    pk in val
                    for pk in (
                        "maternal",
                        "ultrasound",
                        "biochemistry",
                        "cfdna",
                        "risk_basis_note",
                        "calculation_software",
                    )
                ):
                    continue
                converted: list[dict[str, Any]] = []
                for k, v in val.items():
                    if isinstance(v, dict):
                        entry = dict(v)
                        entry.setdefault("name", str(k))
                        converted.append(entry)
                    elif v is not None:
                        converted.append({"name": str(k), "value": str(v)})
                if converted:
                    return converted

        # Fallback: scan any list-of-dicts in container whose entries look like lab factors
        for _, v in container.items():
            if isinstance(v, list) and len(v) > 0 and all(_looks_like_factor_dict(x) for x in v):
                return list(v)
    return []


_PERSIAN_ARABIC_DIGIT_MAP = str.maketrans("۰۱۲۳۴۵۶۷۸۹٠١٢٣٤٥٦٧٨٩٫", "01234567890123456789.")


def _parse_factors_heuristically_from_ocr(ocr_text: str) -> list[dict[str, Any]]:
    if not ocr_text or not ocr_text.strip():
        return []

    normalized_text = ocr_text.translate(_PERSIAN_ARABIC_DIGIT_MAP)
    skip_name_re = re.compile(
        r"^(?:page|صفحه|date|تاریخ|time|ساعت|patient|بیمار|name|نام|age|سن|sex|gender|جنس|"
        r"doctor|physician|پزشک|lab|laboratory|آزمایشگاه|sample|نمونه|id|کد|tel|phone|address|"
        r"test\s*name|result|unit|reference|normal\s*range|ref\.?\s*range|flag|status)$",
        re.IGNORECASE,
    )
    range_re = re.compile(
        r"(\d+(?:\.\d+)?)\s*(?:-|–|—|to|تا)\s*(\d+(?:\.\d+)?)",
        re.IGNORECASE,
    )
    qual_re = re.compile(
        r"\b(positive|negative|reactive|non[-\s]?reactive|trace|detected|not\s+detected|normal|abnormal)\b",
        re.IGNORECASE,
    )
    row_num_re = re.compile(
        r"^([A-Za-z][A-Za-z0-9\s\-/().,+%]{1,48}?)\s*[:|\t ]+\s*"
        r"([<>]?\s*\d+(?:\.\d+)?)\s*(.*)$"
    )

    extracted: list[dict[str, Any]] = []
    seen_names: set[str] = set()

    for raw_line in normalized_text.splitlines():
        line = re.sub(r"^\s*[-*|•]+\s*", "", raw_line).strip()
        if not line or len(line) < 4 or line.startswith("---"):
            continue
        if "|" in line:
            cells = [c.strip() for c in line.split("|") if c.strip()]
            if len(cells) >= 2:
                line = "   ".join(cells)

        name = ""
        value = ""
        rest = ""

        m_num = row_num_re.match(line)
        if m_num:
            name = m_num.group(1).strip(" :-|\t")
            value = re.sub(r"\s+", "", m_num.group(2))
            rest = m_num.group(3).strip()
        else:
            m_qual = qual_re.search(line)
            if m_qual and m_qual.start() >= 2:
                name = line[: m_qual.start()].strip(" :-|\t")
                value = m_qual.group(1).strip()
                rest = line[m_qual.end() :].strip()

        if not name or not value:
            continue
        if skip_name_re.match(name) or len(name) < 2 or name.isdigit():
            continue
        if name.lower() in seen_names:
            continue

        ref_min: float | None = None
        ref_max: float | None = None
        ref_range = ""
        unit = ""

        m_range = range_re.search(rest)
        if m_range:
            ref_range = m_range.group(0).strip()
            try:
                r_lo = float(m_range.group(1))
                r_hi = float(m_range.group(2))
                if r_hi > r_lo:
                    ref_min, ref_max = r_lo, r_hi
            except ValueError:
                pass
            before_range = rest[: m_range.start()].strip(" :-()[]")
            if before_range and len(before_range) <= 24:
                unit = before_range
        elif rest:
            first_tok = rest.split()[0].strip(",;()")
            if len(first_tok) <= 18 and not re.match(r"^\d", first_tok):
                unit = first_tok

        status = "ناشناخت"
        lower_val = value.lower()
        if lower_val in ("negative", "non-reactive", "non reactive", "not detected", "normal"):
            status = "نرمال"
        elif lower_val in ("positive", "reactive", "detected", "abnormal"):
            status = "بالا"
        elif ref_min is not None and ref_max is not None:
            try:
                num_v = float(value.lstrip("<>"))
                if num_v < ref_min:
                    status = "پایین"
                elif num_v > ref_max:
                    status = "بالا"
                else:
                    status = "نرمال"
            except ValueError:
                pass

        item: dict[str, Any] = {
            "name": name,
            "value": value,
            "unit": unit,
            "reference_range": ref_range,
            "status": status,
            "explanation_fa": (
                f"مقدار {name} برابر {value}{(' ' + unit) if unit else ''} ثبت شده است"
                + (f" (محدوده مرجع: {ref_range})." if ref_range else ".")
            ),
        }
        if ref_min is not None and ref_max is not None:
            item["reference_min"] = ref_min
            item["reference_max"] = ref_max

        seen_names.add(name.lower())
        extracted.append(item)

    return extracted


def _normalize_trisomy_risk_value(raw: Any) -> str:
    val = re.sub(r"[_-]+", " ", str(raw or "").strip().lower())
    if val in (
        "low risk",
        "negative",
        "screen negative",
        "not detected",
        "normal",
        "کم‌خطر",
        "کم خطر",
        "منفی",
    ):
        return "low_risk"
    if val in (
        "high risk",
        "positive",
        "screen positive",
        "detected",
        "abnormal",
        "پرخطر",
        "پر خطر",
        "مثبت",
    ):
        return "high_risk"
    if val in (
        "intermediate",
        "intermediate risk",
        "borderline",
        "moderate risk",
        "medium risk",
        "بینابینی",
        "ریسک بینابینی",
        "خطر متوسط",
        "مرزی",
    ):
        return "intermediate"
    return "unclear"


def _infer_trisomy_risk_from_numeric(
    numeric_risk: str | None,
    high_risk_cutoff: int = 100,
) -> str:
    if not numeric_risk:
        return "unclear"
    cleaned = _normalize_digits(str(numeric_risk)).replace(",", "").strip()
    match = re.search(r"([<>]=?)?\s*(\d+(?:\.\d+)?)\s*[:/]\s*(\d+(?:\.\d+)?)", cleaned)
    if not match:
        return "unclear"
    comparator = match.group(1) or ""
    try:
        num = float(match.group(2))
        denom = float(match.group(3))
    except Exception:
        return "unclear"
    if num <= 0 or denom <= 0:
        return "unclear"
    effective_denom = denom / num
    if comparator.startswith("<") and effective_denom >= high_risk_cutoff:
        return "low_risk"
    return "high_risk" if effective_denom <= high_risk_cutoff else "low_risk"


def _normalize_ai_result(
    raw: dict[str, Any],
    job: AnalysisJob,
    is_trisomy: bool,
    high_risk_cutoff: int = 100,
) -> tuple[dict[str, Any], int]:
    raw_tags = raw.get("tags")
    tag_map: dict[str, str] = {}
    if isinstance(raw_tags, list):
        for item in raw_tags:
            if isinstance(item, dict) and item.get("category"):
                tag_map[str(item["category"])] = _normalize_health_label(item.get("label"))
    elif isinstance(raw_tags, dict):
        for k, v in raw_tags.items():
            if k:
                tag_map[str(k)] = _normalize_health_label(v)

    test_categories_raw = raw.get("test_categories")
    test_categories = (
        [str(c) for c in test_categories_raw if c]
        if isinstance(test_categories_raw, list)
        else []
    )
    possible_reasons_raw = raw.get("possible_reasons")
    possible_reasons = (
        [str(r) for r in possible_reasons_raw[:3] if r]
        if isinstance(possible_reasons_raw, list)
        else []
    )

    if is_trisomy:
        if raw.get("is_screening_report") is False or raw.get("is_cfdna_report") is False:
            raise ValueError(
                "متن استخراج‌شده مربوط به گزارش معتبر غربالگری بارداری و تریزومی نیست. لطفاً تصویر واضح برگه آزمایش را بارگذاری کنید."
            )

        trisomy_container = (
            raw.get("trisomy_details") if isinstance(raw.get("trisomy_details"), dict) else {}
        )
        raw_items = raw.get("items") if isinstance(raw.get("items"), list) else None
        raw_main = raw.get("main_results") if isinstance(raw.get("main_results"), list) else trisomy_container.get("main_results")
        raw_add = raw.get("additional_results") if isinstance(raw.get("additional_results"), list) else trisomy_container.get("additional_results")

        main_results: list[dict[str, Any]] = []
        if isinstance(raw_items, list):
            for item in raw_items:
                if not isinstance(item, dict):
                    continue
                cond = str(item.get("name") or "").strip()
                if not cond:
                    continue
                raw_risk = str(item["risk_category_raw"]).strip() if item.get("risk_category_raw") else None
                adj_raw = str(item["adjusted_risk_raw"]).strip() if item.get("adjusted_risk_raw") else None
                adj_denom = item.get("adjusted_risk_denominator")
                item_inconc = bool(item.get("inconclusive"))
                risk = "unclear"
                if item_inconc:
                    explicit = _normalize_trisomy_risk_value(item.get("risk_category"))
                    risk = explicit if explicit != "unclear" else "unclear"
                else:
                    from_raw = _normalize_trisomy_risk_value(raw_risk)
                    from_cat = _normalize_trisomy_risk_value(item.get("risk_category"))
                    if from_raw != "unclear":
                        risk = from_raw
                    elif from_cat != "unclear":
                        risk = from_cat
                    else:
                        risk_str = adj_raw or (f"1:{adj_denom}" if isinstance(adj_denom, (int, float)) and adj_denom > 0 else None)
                        risk = _infer_trisomy_risk_from_numeric(risk_str, high_risk_cutoff)
                source = "not_reported"
                if _normalize_trisomy_risk_value(raw_risk) != "unclear":
                    source = "lab_label"
                elif item.get("risk_category_source") == "lab_label" and risk != "unclear":
                    source = "lab_label"
                elif risk != "unclear" and (adj_raw or adj_denom):
                    source = "numeric_cutoff"
                main_results.append(
                    {
                        "condition": cond,
                        "disease_name": None,
                        "background_risk_raw": item.get("background_risk_raw"),
                        "adjusted_risk_raw": adj_raw,
                        "adjusted_risk_denominator": adj_denom,
                        "risk_category_raw": raw_risk,
                        "risk_category_source": source,
                        "risk_category": risk,
                        "numeric_risk": adj_raw,
                        "inconclusive": item_inconc,
                        "explanation_fa": str(item.get("explanation_fa") or ""),
                    }
                )
        else:
            for r in (raw_main or []):
                if not isinstance(r, dict):
                    continue
                row_copy = dict(r)
                norm_r = _normalize_trisomy_risk_value(row_copy.get("risk_category_raw"))
                if norm_r == "unclear":
                    norm_r = _normalize_trisomy_risk_value(row_copy.get("risk_category"))
                if norm_r == "unclear":
                    norm_r = _infer_trisomy_risk_from_numeric(
                        row_copy.get("adjusted_risk_raw") or row_copy.get("numeric_risk"),
                        high_risk_cutoff,
                    )
                row_copy["risk_category"] = norm_r
                main_results.append(row_copy)

        additional_results = [
            r for r in (raw_add or []) if isinstance(r, dict)
        ] if isinstance(raw_add, list) else []
        raw_unreadable = raw.get("unreadable_fields") if isinstance(raw.get("unreadable_fields"), list) else trisomy_container.get("unreadable_fields")
        unreadable_fields = (
            [str(x) for x in (raw_unreadable or []) if x]
            if isinstance(raw_unreadable, list)
            else []
        )
        raw_notes = raw.get("notes") if isinstance(raw.get("notes"), list) else trisomy_container.get("notes")
        notes = (
            [str(x) for x in (raw_notes or []) if x]
            if isinstance(raw_notes, list)
            else []
        )
        all_rows = main_results + additional_results
        high_count = sum(1 for r in all_rows if r.get("risk_category") == "high_risk")
        intermediate_count = sum(1 for r in all_rows if r.get("risk_category") == "intermediate")
        unclear_count = sum(1 for r in all_rows if r.get("risk_category") == "unclear")

        raw_factors = raw.get("factors") if isinstance(raw.get("factors"), dict) else {}
        cfdna_obj = raw_factors.get("cfdna") if isinstance(raw_factors.get("cfdna"), dict) else {}
        fetal_frac_raw = (
            cfdna_obj.get("fetal_fraction_percent")
            if cfdna_obj.get("fetal_fraction_percent") is not None
            else (
                raw.get("fetal_fraction_percent")
                if raw.get("fetal_fraction_percent") is not None
                else trisomy_container.get("fetal_fraction_percent")
            )
        )
        fetal_frac: float | None = None
        if isinstance(fetal_frac_raw, (int, float)):
            fetal_frac = float(fetal_frac_raw)

        overall_raw = raw.get("overall_screening_classification")
        overall_norm = (
            str(overall_raw.get("normalized") or "")
            if isinstance(overall_raw, dict)
            else ""
        )
        if not overall_norm and isinstance(overall_raw, dict) and overall_raw.get("raw"):
            mapped = _normalize_trisomy_risk_value(overall_raw.get("raw"))
            overall_norm = (
                "intermediate_risk"
                if mapped == "intermediate"
                else mapped
                if mapped in ("low_risk", "high_risk")
                else "not_specified"
            )

        any_row_inconclusive = any(bool(r.get("inconclusive")) for r in main_results)
        low_ff = fetal_frac is not None and fetal_frac < 4.0

        if overall_norm == "high_risk" or high_count > 0:
            final_result = "positive"
            score, rating_label = 2, "ضعیف"
        elif overall_norm == "intermediate_risk" or intermediate_count > 0:
            final_result = "intermediate_risk"
            score, rating_label = 6, "متوسط"
        elif overall_norm == "low_risk":
            if any_row_inconclusive or low_ff:
                final_result = "not_specified"
                score, rating_label = 5, "متوسط"
            else:
                final_result = "negative"
                score, rating_label = (9 if (notes or unreadable_fields) else 10), "عالی"
        elif len(all_rows) > 0 and unclear_count == 0 and not any_row_inconclusive and not low_ff:
            final_result = "negative"
            score, rating_label = (9 if (notes or unreadable_fields) else 10), "عالی"
        else:
            final_result = "not_specified"
            score, rating_label = 5, "متوسط"

        top_inconclusive = any_row_inconclusive or (
            final_result == "not_specified"
            and (bool(raw.get("inconclusive")) or len(all_rows) == 0 or unclear_count > 0 or low_ff)
        )

        if final_result == "positive":
            hr_reasoning = (
                f"نتیجه غربالگری پرخطر است ({high_count} مورد پرخطر)؛ این آزمایش صرفاً غربالگری است و بررسی تخصصی پزشک ضروری است."
                if high_count > 0
                else "نتیجه کلی غربالگری پرخطر گزارش شده است؛ بررسی تخصصی پزشک ضروری است."
            )
        elif final_result == "intermediate_risk":
            hr_reasoning = "نتیجه غربالگری در گروه خطر متوسط (Intermediate) قرار دارد؛ مشاوره با پزشک توصیه می‌شود."
        elif final_result == "not_specified" or top_inconclusive or low_ff:
            hr_reasoning = (
                "کسر جنینی (Fetal Fraction) پایین‌تر از ۴٪ گزارش شده و ممکن است نیازمند بررسی یا نمونه‌گیری مجدد باشد."
                if low_ff
                else "بخشی از اطلاعات برگه نامشخص یا ناقص است و نیاز به مرور مستقیم برگه چاپی با پزشک دارد."
            )
        elif notes or unreadable_fields:
            hr_reasoning = "نتایج غربالگری کم‌خطر گزارش شده‌اند و یادداشت‌های تکمیلی برگه نیز جهت اطلاع ثبت گردیده است."
        else:
            hr_reasoning = "بر اساس اطلاعات گزارش، نتیجه‌ی غربالگری کم‌خطر ارزیابی شده است."

        def _risk_to_health_lbl(rk: str) -> str:
            if rk == "low_risk":
                return "عالی"
            if rk == "high_risk":
                return "ضعیف"
            return "متوسط"

        if not tag_map:
            for row in main_results[:4]:
                cond_key = str(row.get("condition") or "").strip()
                if cond_key:
                    tag_map[cond_key] = _risk_to_health_lbl(str(row.get("risk_category") or "unclear"))
            if fetal_frac is not None:
                tag_map["کسر جنینی"] = "متوسط" if fetal_frac < 4.0 else "عالی"

        def _fixed_item_exp(rk: str, src: str, inconc: bool) -> str:
            if inconc:
                return "نتیجه‌ی این مورد در گزارش نامشخص یا ناقص است."
            if src == "lab_label":
                if rk == "low_risk":
                    return "آزمایشگاه این مورد را کم‌خطر اعلام کرده است."
                if rk == "intermediate":
                    return "آزمایشگاه این مورد را در گروه خطر متوسط قرار داده است."
                if rk == "high_risk":
                    return "آزمایشگاه این مورد را پرخطر اعلام کرده است."
            if src == "numeric_cutoff":
                if rk == "low_risk":
                    return "بر اساس ریسک تعدیل‌شده‌ی چاپ‌شده در گزارش و آستانه‌ی عددی تعریف‌شده در سیستم، این مورد کم‌خطر طبقه‌بندی شده است."
                if rk == "high_risk":
                    return "بر اساس ریسک تعدیل‌شده‌ی چاپ‌شده در گزارش و آستانه‌ی عددی تعریف‌شده در سیستم، این مورد پرخطر طبقه‌بندی شده است."
            return "طبقه‌بندی این مورد در گزارش مشخص نشده است."

        def _fixed_summary(fr: str) -> str:
            if fr == "negative":
                return "بر اساس اطلاعات گزارش، نتیجه‌ی غربالگری کم‌خطر ارزیابی شده است. این نتیجه جایگزین نظر پزشک نیست."
            if fr == "intermediate_risk":
                return "بر اساس اطلاعات گزارش، نتیجه‌ی غربالگری در گروه خطر متوسط قرار دارد. برای بررسی و تصمیم‌گیری درباره پیگیری‌های لازم با پزشک خود مشورت کنید."
            if fr == "positive":
                return "بر اساس اطلاعات گزارش، نتیجه‌ی غربالگری پرخطر ارزیابی شده است. لطفاً با پزشک خود مشورت کنید."
            return "نتیجه‌ی گزارش مشخص یا کامل نیست و ممکن است نیاز به بررسی یا آزمایش مجدد باشد. لطفاً با پزشک خود مشورت کنید."

        fetal_sex_raw = cfdna_obj.get("fetal_sex_raw") or raw.get("fetal_sex")
        fetal_sex = (
            "Female"
            if str(fetal_sex_raw or "").strip().lower() in ("female", "xx", "دختر")
            else "Male"
            if str(fetal_sex_raw or "").strip().lower() in ("male", "xy", "پسر")
            else None
        )

        # Build clean, human-readable screening factors (never flatten raw_factors dict!)
        norm_factors: list[dict[str, Any]] = []
        if fetal_frac is not None:
            low_ff = fetal_frac < 4.0
            norm_factors.append(
                {
                    "name": "Fetal Fraction (cfDNA)",
                    "value": str(round(fetal_frac, 2)),
                    "unit": "%",
                    "reference_range": ">= 4.0 %",
                    "reference_min": 4.0,
                    "reference_max": 100,
                    "status": "پایین" if low_ff else "نرمال",
                    "clinical_significance": "mild" if low_ff else "normal",
                    "explanation_fa": (
                        "درصد DNA آزاد جنینی کمتر از ۴ درصد است و در یادداشت‌های گزارش ثبت شده است."
                        if low_ff
                        else "درصد DNA آزاد جنینی گزارش‌شده در برگه آزمایش."
                    ),
                }
            )

        for r in main_results:
            risk = str(r.get("risk_category") or "unclear")
            verdict = (
                "مثبت (پرخطر)"
                if risk == "high_risk"
                else "خطر متوسط (بینابینی)"
                if risk == "intermediate"
                else "منفی (کم‌خطر)"
                if risk == "low_risk"
                else "نامشخص"
            )
            status = (
                "بالا"
                if risk == "high_risk"
                else "ناشناخت"
                if risk in ("intermediate", "unclear")
                else "نرمال"
            )
            ref_parts = [
                f"ریسک تعدیل‌شده: {r['adjusted_risk_raw']}" if r.get("adjusted_risk_raw") else "",
                f"ریسک پایه: {r['background_risk_raw']}" if r.get("background_risk_raw") else "",
                f"گزارش برگه: {r['risk_category_raw']}" if r.get("risk_category_raw") else "",
            ]
            ref_str = " · ".join(p for p in ref_parts if p) or "—"
            norm_factors.append(
                {
                    "name": str(r.get("condition") or ""),
                    "value": verdict,
                    "unit": "",
                    "reference_range": ref_str,
                    "status": status,
                    "clinical_significance": (
                        "major"
                        if risk == "high_risk"
                        else "borderline"
                        if risk in ("intermediate", "unclear")
                        else "normal"
                    ),
                    "explanation_fa": str(r.get("explanation_fa") or "").strip()
                    or _fixed_item_exp(
                        risk,
                        str(r.get("risk_category_source") or "not_reported"),
                        bool(r.get("inconclusive")),
                    ),
                }
            )

        for r in additional_results:
            risk = str(r.get("risk_category") or "unclear")
            verdict = (
                "مثبت (پرخطر)"
                if risk == "high_risk"
                else "خطر متوسط (بینابینی)"
                if risk == "intermediate"
                else "منفی (کم‌خطر)"
                if risk == "low_risk"
                else "نامشخص"
            )
            status = (
                "بالا"
                if risk == "high_risk"
                else "ناشناخت"
                if risk in ("intermediate", "unclear")
                else "نرمال"
            )
            norm_factors.append(
                {
                    "name": f"{r.get('condition') or ''} (بررسی تکمیلی)",
                    "value": verdict,
                    "unit": "",
                    "reference_range": str(r.get("risk_category_raw") or "—"),
                    "status": status,
                    "clinical_significance": (
                        "major"
                        if risk == "high_risk"
                        else "borderline"
                        if risk in ("intermediate", "unclear")
                        else "normal"
                    ),
                    "explanation_fa": str(r.get("explanation_fa") or "").strip()
                    or _fixed_item_exp(risk, "lab_label", False),
                }
            )

        us_obj = raw_factors.get("ultrasound") if isinstance(raw_factors.get("ultrasound"), dict) else {}
        if us_obj.get("nt_mm") is not None:
            nt_val = us_obj.get("nt_mm")
            norm_factors.append(
                {
                    "name": "Nuchal Translucency (NT)",
                    "value": str(nt_val),
                    "unit": "mm",
                    "reference_range": "مقدار ثبت‌شده در سونوگرافی",
                    "status": "نرمال",
                    "clinical_significance": "normal",
                    "explanation_fa": f"اندازه شفافیت پشت گردن جنین (NT) برابر با {nt_val} میلی‌متر در برگه ثبت شده است.",
                }
            )
        if us_obj.get("crl_mm") is not None:
            crl_val = us_obj.get("crl_mm")
            norm_factors.append(
                {
                    "name": "Crown-Rump Length (CRL)",
                    "value": str(crl_val),
                    "unit": "mm",
                    "reference_range": "مقدار ثبت‌شده در سونوگرافی",
                    "status": "نرمال",
                    "clinical_significance": "normal",
                    "explanation_fa": f"طول فرق سر تا نشیمنگاه جنین (CRL) برابر با {crl_val} میلی‌متر در برگه ثبت شده است.",
                }
            )

        biochem_list = raw_factors.get("biochemistry") if isinstance(raw_factors.get("biochemistry"), list) else []
        for bio in biochem_list:
            if not isinstance(bio, dict):
                continue
            marker_name = str(bio.get("marker") or "").strip()
            if not marker_name:
                continue
            val_display = str(bio.get("value_raw") or (bio["value"] if bio.get("value") is not None else "")).strip()
            unit_str = str(bio.get("unit") or "").strip()
            unit_in_val = bool(unit_str) and unit_str.lower() in val_display.lower()
            clean_unit = ("" if unit_in_val else unit_str) if val_display else "MoM"
            raw_mom = str(bio.get("mom_raw") or (bio["mom"] if bio.get("mom") is not None else "")).strip()
            mom_part = (
                (raw_mom if "mom" in raw_mom.lower() else f"{raw_mom} MoM")
                if raw_mom
                else ""
            )
            ref_part = " · ".join(
                p for p in [mom_part, str(bio.get("reference_range_raw") or "").strip()] if p
            )
            if val_display or mom_part:
                norm_factors.append(
                    {
                        "name": marker_name,
                        "value": val_display or raw_mom,
                        "unit": clean_unit,
                        "reference_range": ref_part or "مقدار بیوشیمیایی گزارش‌شده",
                        "status": "نرمال",
                        "clinical_significance": "normal",
                        "explanation_fa": (
                            f"مقدار {marker_name} مطابق برگه آزمایش"
                            + (f" ({val_display}{(' ' + clean_unit) if clean_unit else ''})" if val_display else "")
                            + (f" با {mom_part}" if mom_part else "")
                            + " ثبت شده است."
                        ),
                    }
                )

        if fetal_sex:
            norm_factors.append(
                {
                    "name": "Fetal Sex (جنسیت جنین)",
                    "value": "Female (دختر)" if fetal_sex == "Female" else "Male (پسر)",
                    "unit": "",
                    "reference_range": "گزارش برگه",
                    "status": "نرمال",
                    "clinical_significance": "normal",
                    "explanation_fa": f"جنسیت درج‌شده در گزارش برگه آزمایش «{'دختر' if fetal_sex == 'Female' else 'پسر'}» است.",
                }
            )

        screening_method = str(raw.get("screening_method") or "").strip().lower()
        if screening_method not in ("cfdna", "combined_first_trimester", "quad_marker", "other"):
            screening_method = "cfdna" if not isinstance(raw_items, list) else "other"

        model_final_result = raw.get("final_result")
        raw_summary = str(raw.get("summary_fa") or "").strip()
        summary_fa = (
            raw_summary
            if (model_final_result == final_result and raw_summary)
            else _fixed_summary(final_result)
        )

        existing_hr = raw.get("health_rating") if isinstance(raw.get("health_rating"), dict) else {}
        normalized = {
            "test_type": str(raw.get("test_type") or job.trisomy_type or "غربالگری بارداری و تریزومی"),
            "suggested_category": "غربالگری بارداری و تریزومی",
            "test_categories": test_categories or ["غربالگری تریزومی"],
            "summary_fa": summary_fa,
            "health_rating": {
                "score": score,
                "label": rating_label,
                "reasoning": str(existing_hr.get("reasoning_fa") or existing_hr.get("reasoning") or hr_reasoning),
            },
            "tags": tag_map,
            "possible_reasons": possible_reasons,
            "factors": norm_factors,
            "trisomy_details": raw.get("trisomy_details")
            if isinstance(raw.get("trisomy_details"), dict)
            else {
                "is_cfdna_report": screening_method == "cfdna" or not isinstance(raw_items, list),
                "is_screening_report": True,
                "screening_method": screening_method,
                "fetal_fraction_percent": fetal_frac,
                "fetal_sex": fetal_sex,
                "overall_screening_classification": overall_raw if isinstance(overall_raw, dict) else None,
                "final_result": final_result,
                "inconclusive": top_inconclusive,
                "factors": raw_factors or None,
                "main_results": main_results,
                "additional_results": additional_results,
                "unreadable_fields": unreadable_fields,
                "notes": notes,
            },
        }
        return normalized, score

    raw_hr = raw.get("health_rating") if isinstance(raw.get("health_rating"), dict) else {}
    try:
        score = int(round(float(raw_hr.get("score", 5))))
    except Exception:
        score = 5
    score = max(1, min(10, score))

    norm_factors = []
    raw_factors = _extract_raw_factors_list(raw)
    for f in raw_factors:
        name = str(
            f.get("name")
            or f.get("test_name")
            or f.get("factor")
            or f.get("parameter")
            or f.get("title")
            or ""
        ).strip()
        raw_val = (
            f.get("value")
            if f.get("value") is not None
            else f.get("result")
            if f.get("result") is not None
            else f.get("measured_value")
        )
        value = str(raw_val if raw_val is not None else "").strip()
        if not name and not value:
            continue
        item: dict[str, Any] = {
            "name": name or "فاکتور آزمایش",
            "value": value,
            "unit": str(f.get("unit") or f.get("units") or ""),
            "reference_range": str(
                f.get("reference_range")
                or f.get("normal_range")
                or f.get("ref_range")
                or f.get("range")
                or ""
            ),
            "status": _normalize_factor_status(
                f.get("status") or f.get("flag") or f.get("interpretation")
            ),
            "explanation_fa": str(
                f.get("explanation_fa")
                or f.get("explanation")
                or f.get("description_fa")
                or f.get("note_fa")
                or ""
            ),
        }
        if isinstance(f.get("reference_min"), (int, float)):
            item["reference_min"] = float(f["reference_min"])
        if isinstance(f.get("reference_max"), (int, float)):
            item["reference_max"] = float(f["reference_max"])
        if f.get("clinical_significance"):
            item["clinical_significance"] = str(f["clinical_significance"])
        norm_factors.append(item)

    normalized = {
        "test_type": str(raw.get("test_type") or "آزمایش پزشکی"),
        **(
            {"suggested_category": str(raw["suggested_category"])}
            if raw.get("suggested_category")
            else {}
        ),
        "test_categories": test_categories,
        "summary_fa": str(raw.get("summary_fa") or ""),
        "health_rating": {
            "score": score,
            "label": _normalize_health_label(raw_hr.get("label")),
            "reasoning": str(raw_hr.get("reasoning_fa") or raw_hr.get("reasoning") or ""),
        },
        "tags": tag_map,
        "possible_reasons": possible_reasons,
        "factors": norm_factors,
    }
    return normalized, score


def _extract_completion_json(
    completion: Any, job_id: str
) -> tuple[dict[str, Any] | None, str, dict[str, Any]]:
    usage_meta = _extract_completion_usage(completion)
    choices = getattr(completion, "choices", None) or []
    if not choices:
        return None, "پاسخ مدل فاقد choices بود.", {"usage": usage_meta}

    choice = choices[0]
    finish_reason = getattr(choice, "finish_reason", None)
    message = getattr(choice, "message", None)
    if message is None:
        return (
            None,
            f"پاسخ مدل فاقد message بود (finish_reason={finish_reason}).",
            {"finish_reason": finish_reason, "usage": usage_meta},
        )

    refusal = getattr(message, "refusal", None)
    raw_content = getattr(message, "content", None)
    text_content = _extract_text_from_message_content(raw_content).strip()

    extra = getattr(message, "model_extra", None) or {}
    reasoning_text = (
        getattr(message, "reasoning_content", None)
        or getattr(message, "reasoning", None)
        or (extra.get("reasoning_content") if isinstance(extra, dict) else None)
        or (extra.get("reasoning") if isinstance(extra, dict) else None)
        or ""
    )
    reasoning_str = reasoning_text if isinstance(reasoning_text, str) else ""

    meta: dict[str, Any] = {
        "finish_reason": finish_reason,
        "content_type": type(raw_content).__name__,
        "content_chars": len(text_content),
        "reasoning_chars": len(reasoning_str),
        "has_refusal": bool(refusal),
        "usage": usage_meta,
    }
    if text_content:
        meta["content_preview"] = text_content[:350]
    if reasoning_str.strip():
        meta["reasoning_preview"] = reasoning_str.strip()[:450]

    logger.info(
        "[job=%s] LLM choice meta -> finish_reason=%s content_type=%s content_chars=%d reasoning_chars=%d has_refusal=%s usage=%s",
        job_id,
        finish_reason,
        meta["content_type"],
        meta["content_chars"],
        meta["reasoning_chars"],
        meta["has_refusal"],
        usage_meta,
    )

    if text_content:
        try:
            return _parse_llm_json_response(text_content), "", meta
        except ValueError as parse_err:
            if reasoning_str.strip():
                try:
                    return _parse_llm_json_response(reasoning_str), "", meta
                except Exception:
                    pass
            if finish_reason == "length":
                return (
                    None,
                    "خروجی مدل به دلیل محدودیت طول پاسخ (finish_reason=length) ناتمام ماند و JSON کامل نشد.",
                    meta,
                )
            return None, str(parse_err), meta

    if reasoning_str.strip():
        try:
            return _parse_llm_json_response(reasoning_str), "", meta
        except Exception:
            pass

    if refusal:
        return None, f"مدل از پاسخ‌گویی خودداری کرد: {refusal}", meta
    if finish_reason == "length":
        return (
            None,
            "خروجی مدل پیش از تکمیل متن به محدودیت طول پاسخ (finish_reason=length) رسید و خالی ماند.",
            meta,
        )
    if finish_reason == "content_filter":
        return None, "پاسخ مدل توسط فیلتر ایمنی ارائه‌دهنده مسدود شد (content_filter).", meta
    return None, f"مدل هیچ متنی برنگرداند (content=None, finish_reason={finish_reason}).", meta


def _urlopen_json(req: urllib.request.Request, timeout: int, label: str) -> tuple[dict, Any]:
    try:
        with open_url(req, timeout=timeout) as resp:
            raw = resp.read().decode("utf-8", errors="replace")
            return (json.loads(raw) if raw.strip() else {}), resp.headers
    except urllib.error.HTTPError as err:
        body = ""
        try:
            body = err.read().decode("utf-8", errors="replace")[:800]
        except Exception:
            pass
        logger.error("%s HTTP %s from %s -> body=%s", label, err.code, req.full_url, body)
        record_system_log(
            level="error",
            source="ocr",
            status_code=err.code,
            message=f"{label} HTTP {err.code}",
            details={"url": req.full_url, "statusCode": err.code, "responseBody": body},
        )
        raise RuntimeError(f"{label} HTTP {err.code}: {body or err.reason}") from err
    except urllib.error.URLError as err:
        logger.error("%s URL error reaching %s -> %s", label, req.full_url, err.reason)
        record_system_log(
            level="error",
            source="ocr",
            message=f"{label} connection error: {err.reason}",
            details={"url": req.full_url, "reason": str(err.reason)},
        )
        raise RuntimeError(f"{label} connection error ({req.full_url}): {err.reason}") from err


def _detect_image_mime_type(raw_bytes: bytes) -> str:
    try:
        with Image.open(io.BytesIO(raw_bytes)) as img:
            fmt = (img.format or "").upper()
        if fmt == "PNG":
            return "image/png"
        if fmt == "WEBP":
            return "image/webp"
        if fmt in ("JPEG", "JPG"):
            return "image/jpeg"
    except Exception:
        pass
    return "image/jpeg"


def _make_openai_client(base_url: str, api_key: str, timeout_sec: int, force_direct: bool):
    http_cli = None
    try:
        import httpx

        http_timeout = httpx.Timeout(
            connect=10.0,
            read=float(timeout_sec),
            write=30.0,
            pool=10.0,
        )
        http_cli = httpx.Client(trust_env=not force_direct, timeout=http_timeout)
    except Exception:
        http_cli = None
    cli = OpenAI(
        base_url=base_url,
        api_key=api_key,
        timeout=float(timeout_sec),
        max_retries=0,
        **({"http_client": http_cli} if http_cli is not None else {}),
    )
    return cli, http_cli


def _run_pytesseract_ocr(raw_bytes: bytes) -> str:
    logger.info("Running pytesseract OCR fallback (preprocessed, lang=fas+eng)")
    img = ImageOps.exif_transpose(Image.open(io.BytesIO(raw_bytes)))
    gray = ImageOps.autocontrast(img.convert("L"))
    if gray.width < 1500:
        scale = 2
        gray = gray.resize((gray.width * scale, gray.height * scale), Image.Resampling.LANCZOS)

    def _run_with_lang(lang_code: str) -> str:
        # Try --psm 6 (uniform block/table) and default PSM; keep the richer extraction
        candidates: list[str] = []
        for cfg in ("--psm 6", ""):
            try:
                txt = pytesseract.image_to_string(gray, lang=lang_code, config=cfg).strip()
                if txt:
                    candidates.append(txt)
            except Exception:
                if cfg == "":
                    raise
        return max(candidates, key=len) if candidates else ""

    try:
        return _run_with_lang("fas+eng")
    except Exception as tesseract_err:
        err_lower = str(tesseract_err).lower()
        if "fas" in err_lower or "failed loading language" in err_lower:
            logger.warning("Tesseract 'fas' language pack unavailable (%s); retrying with lang='eng'", tesseract_err)
            return _run_with_lang("eng")
        raise


def _extract_with_vision_llm(
    raw_bytes: bytes,
    active_config: LlmPromptConfig | None,
    job_id: str,
) -> tuple[str, dict[str, Any]]:
    base_url = (
        (active_config.base_url if active_config and active_config.base_url else settings.LLM_BASE_URL)
        or ""
    ).strip()
    if not base_url:
        raise RuntimeError("آدرس سرور مدل (Base URL) برای OCR هوشمند تنظیم نشده است.")

    ocr_model = (
        (active_config.ocr_model if active_config and active_config.ocr_model else "")
        or (active_config.model_name if active_config and active_config.model_name else "")
        or settings.LLM_MODEL
    ).strip()
    env_var = (active_config.api_key_env_var if active_config and active_config.api_key_env_var else "LLM_API_KEY")
    env_key_value = os.getenv(env_var, "").strip()
    api_key = env_key_value or settings.LLM_API_KEY
    timeout_sec = max(15, min(300, int(active_config.timeout_seconds if active_config else 90)))
    bypass_proxy = should_bypass_proxy(base_url)

    mime_type = _detect_image_mime_type(raw_bytes)
    b64 = base64.b64encode(raw_bytes).decode("ascii")
    data_uri = f"data:{mime_type};base64,{b64}"
    max_tokens = min(_resolve_llm_max_tokens(), 4096)

    vision_messages = [
        {
            "role": "system",
            "content": (
                "detailed thinking off\n/no_think\n"
                "You are a medical lab OCR & image-quality inspector. Return ONLY valid JSON with keys: "
                "isLabReport (boolean), isBlurryOrUnreadable (boolean), qualityScore (integer 0-100), "
                'skipReasonFa (short Persian string if invalid/blurry, else ""), '
                "extractedText (string containing EVERY lab test factor name, numeric/qualitative value, unit, and reference range exactly as printed)."
            ),
        },
        {
            "role": "user",
            "content": [
                {
                    "type": "text",
                    "text": (
                        "این تصویر را بررسی کن و متن کامل برگه آزمایش را با دقت بسیار بالا استخراج کن.\n"
                        "تمام نام فاکتورها، مقادیر عددی یا کیفی، واحدها و محدوده مرجع را خط به خط در extractedText بنویس."
                    ),
                },
                {
                    "type": "image_url",
                    "image_url": {"url": data_uri},
                },
            ],
        },
    ]

    client, http_client = _make_openai_client(base_url, api_key, timeout_sec, bypass_proxy)
    try:
        def _invoke_vision(cli: OpenAI):
            cur_resp_fmt = True
            cur_reasoning: str | None = "low"
            cur_extra: dict[str, Any] | None = {"chat_template_kwargs": {"enable_thinking": False}}
            for _ in range(6):
                kwargs: dict[str, Any] = {
                    "model": ocr_model,
                    "temperature": 0.1,
                    "max_tokens": max_tokens,
                    "messages": vision_messages,
                }
                if cur_resp_fmt:
                    kwargs["response_format"] = {"type": "json_object"}
                if cur_reasoning is not None:
                    kwargs["reasoning_effort"] = cur_reasoning
                if cur_extra is not None:
                    kwargs["extra_body"] = cur_extra
                try:
                    return cli.chat.completions.create(**kwargs)
                except TypeError as type_err:
                    err_s = str(type_err)
                    if "reasoning_effort" in err_s and cur_reasoning is not None:
                        cur_reasoning = None
                        continue
                    if "extra_body" in err_s and cur_extra is not None:
                        cur_extra = None
                        continue
                    raise
                except APIStatusError as fmt_err:
                    if fmt_err.status_code not in (400, 422):
                        raise
                    err_lower = str(fmt_err).lower()
                    if "response_format" in err_lower and cur_resp_fmt:
                        cur_resp_fmt = False
                        continue
                    if (
                        ("reasoning_effort" in err_lower or "chat_template_kwargs" in err_lower or "enable_thinking" in err_lower or "extra" in err_lower)
                        and (cur_reasoning is not None or cur_extra is not None)
                    ):
                        cur_reasoning = None
                        cur_extra = None
                        continue
                    raise
            return cli.chat.completions.create(
                model=ocr_model,
                temperature=0.1,
                max_tokens=max_tokens,
                messages=vision_messages,
            )

        try:
            completion = _invoke_vision(client)
        except APIStatusError as first_err:
            first_text = ""
            if getattr(first_err, "response", None) is not None:
                try:
                    first_text = (first_err.response.text or "")[:1500]
                except Exception:
                    first_text = ""
            if first_err.status_code == 403 and not bypass_proxy and "proxy" in first_text.lower():
                if http_client is not None:
                    http_client.close()
                bypass_proxy = True
                client, http_client = _make_openai_client(base_url, api_key, timeout_sec, True)
                completion = _invoke_vision(client)
            else:
                raise

        parsed, parse_err, meta = _extract_completion_json(completion, job_id)
        if parsed is not None:
            is_lab = parsed.get("isLabReport") is not False
            is_blurry = bool(parsed.get("isBlurryOrUnreadable"))
            skip_reason = str(parsed.get("skipReasonFa") or "").strip()
            q_score = parsed.get("qualityScore")
            extracted_text = str(
                parsed.get("extractedText")
                or parsed.get("extracted_text")
                or parsed.get("text")
                or ""
            ).strip()
            # If a text-only model ignored image_url and returned empty extractedText, trigger Tesseract fallback
            if len(extracted_text) < 25 and not (is_lab is False and skip_reason):
                raise ValueError(
                    f"مدل بینایی ({ocr_model}) متن معتبری از تصویر استخراج نکرد ({len(extracted_text)} کاراکتر)."
                )
            return extracted_text, {
                "ocrMethod": "vision_llm",
                "ocrModel": ocr_model,
                "isLabReport": is_lab,
                "isBlurryOrUnreadable": is_blurry,
                "qualityScore": float(q_score) if isinstance(q_score, (int, float)) else None,
                "skipReasonFa": skip_reason,
                **meta,
            }

        # Some OpenAI-compatible vision endpoints ignore JSON instructions and return plain OCR text directly
        choices = getattr(completion, "choices", None) or []
        raw_msg = getattr(choices[0], "message", None) if choices else None
        plain_text = _strip_think_and_fences(
            _extract_text_from_message_content(getattr(raw_msg, "content", None))
        ).strip()
        if len(plain_text) >= 25 and not plain_text.startswith("{"):
            return plain_text, {
                "ocrMethod": "vision_llm_plain",
                "ocrModel": ocr_model,
                **meta,
            }
        raise ValueError(parse_err or "مدل OCR بینایی پاسخ معتبری برنگرداند.")
    finally:
        if http_client is not None:
            try:
                http_client.close()
            except Exception:
                pass


def _extract_ocr_with_engine(
    raw_bytes: bytes,
    active_config: LlmPromptConfig | None,
    job_id: str = "",
) -> tuple[str, dict[str, Any]]:
    engine = active_config.ocr_engine if active_config else LlmPromptConfig.OcrEngine.VISION_LLM
    b64 = base64.b64encode(raw_bytes).decode("ascii")
    logger.info("Extracting OCR -> engine=%s image_bytes=%d", engine, len(raw_bytes))

    if engine == LlmPromptConfig.OcrEngine.AZURE_DOC_INTEL:
        endpoint = (
            (active_config.azure_doc_endpoint if active_config else "")
            or os.getenv("AZURE_DOCUMENT_INTELLIGENCE_ENDPOINT", "")
        ).rstrip("/")
        api_key = os.getenv("AZURE_DOCUMENT_INTELLIGENCE_KEY", "").strip()
        model_id = (active_config.azure_doc_model_id if active_config else "prebuilt-layout") or "prebuilt-layout"
        submit_url = f"{endpoint}/documentintelligence/documentModels/{model_id}:analyze?api-version=2024-11-30&outputContentFormat=markdown"
        logger.info("Azure OCR request -> url=%s model=%s has_key=%s", submit_url, model_id, bool(api_key))
        req = urllib.request.Request(
            submit_url,
            data=json.dumps({"base64Source": b64}).encode("utf-8"),
            headers={"Content-Type": "application/json", "Ocp-Apim-Subscription-Key": api_key},
            method="POST",
        )
        _, headers = _urlopen_json(req, timeout=60, label="Azure Document Intelligence submit")
        op_loc = headers.get("operation-location")
        if not op_loc:
            raise RuntimeError("Azure Document Intelligence missing operation-location header")
        for _ in range(60):
            time.sleep(0.8)
            poll_req = urllib.request.Request(op_loc, headers={"Ocp-Apim-Subscription-Key": api_key})
            poll_data, _ = _urlopen_json(poll_req, timeout=30, label="Azure Document Intelligence poll")
            if poll_data.get("status") == "succeeded":
                text = (poll_data.get("analyzeResult") or {}).get("content", "").strip()
                return text, {"ocrMethod": "azure_doc_intel", "modelId": model_id}
            if poll_data.get("status") == "failed":
                logger.error("Azure Document Intelligence failed -> %s", poll_data.get("error"))
                raise RuntimeError(f"Azure Document Intelligence OCR failed: {poll_data.get('error')}")
        raise TimeoutError("Azure OCR polling timed out")

    if engine == LlmPromptConfig.OcrEngine.GOOGLE_VISION:
        api_key = os.getenv("GOOGLE_CLOUD_VISION_API_KEY", "").strip()
        feature = (active_config.google_vision_feature if active_config else "DOCUMENT_TEXT_DETECTION") or "DOCUMENT_TEXT_DETECTION"
        hints = [h.strip() for h in ((active_config.google_vision_language_hints if active_config else "fa, en").split(",")) if h.strip()]
        logger.info("Google Vision OCR request -> feature=%s hints=%s has_key=%s", feature, hints, bool(api_key))
        payload = {
            "requests": [{
                "image": {"content": b64},
                "features": [{"type": feature}],
                "imageContext": {"languageHints": hints},
            }]
        }
        req = urllib.request.Request(
            "https://vision.googleapis.com/v1/images:annotate",
            data=json.dumps(payload).encode("utf-8"),
            headers={"Content-Type": "application/json", "X-Goog-Api-Key": api_key},
            method="POST",
        )
        data, _ = _urlopen_json(req, timeout=60, label="Google Vision")
        first = (data.get("responses") or [{}])[0]
        if first.get("error"):
            logger.error("Google Vision response error -> %s", first.get("error"))
            raise RuntimeError(f"Google Vision error: {first.get('error')}")
        text = ((first.get("fullTextAnnotation") or {}).get("text") or "").strip()
        return text, {"ocrMethod": "google_vision", "feature": feature}

    if engine == LlmPromptConfig.OcrEngine.PADDLE_EASY_OCR:
        url = (active_config.local_ocr_url if active_config else "") or os.getenv("LOCAL_OCR_URL", "http://ocr-service:8866/ocr")
        local_engine = "granite_docling_v2_500m"
        langs = [l.strip() for l in ((active_config.local_ocr_languages if active_config else "fa,en").split(",")) if l.strip()]
        use_gpu = bool(active_config.local_ocr_use_gpu if active_config else True)
        key_env = (active_config.local_ocr_key_env_var if active_config else "") or "LOCAL_OCR_API_KEY"
        token = os.getenv(key_env, "").strip()
        headers = {"Content-Type": "application/json"}
        if token:
            headers["Authorization"] = f"Bearer {token}"
        logger.info("Local OCR request -> url=%s engine=%s use_gpu=%s output_format=markdown", url, local_engine, use_gpu)
        req = urllib.request.Request(
            url,
            data=json.dumps({
                "image_base64": b64,
                "engine": local_engine,
                "languages": langs,
                "use_table_structure": True,
                "reconstruct_lines": True,
                "use_gpu": use_gpu,
                "output_format": "markdown",
            }).encode("utf-8"),
            headers=headers,
            method="POST",
        )
        data, _ = _urlopen_json(req, timeout=120, label="Local OCR Service")
        text = str(data.get("extracted_text") or data.get("markdown") or data.get("text") or "").strip()
        return text, {"ocrMethod": local_engine, "outputFormat": "markdown", "url": url}

    # Default: VISION_LLM — call multimodal Vision LLM first; fall back to pytesseract if model is text-only
    try:
        return _extract_with_vision_llm(raw_bytes, active_config, job_id=job_id)
    except Exception as vision_err:
        logger.warning("[job=%s] Vision LLM OCR failed (%s); attempting pytesseract fallback", job_id, vision_err)
        record_system_log(
            level="warn",
            source="ocr",
            job_id=job_id or None,
            message=f"استخراج Vision LLM با خطا مواجه شد؛ تلاش جایگزین با pytesseract ({vision_err})",
            details={"ocrEngine": engine, "visionError": str(vision_err)},
        )
        try:
            text = _run_pytesseract_ocr(raw_bytes)
            return text, {"ocrMethod": "pytesseract_fallback", "visionError": str(vision_err)}
        except Exception as tess_err:
            raise RuntimeError(
                f"خطا در استخراج متن OCR: مدل بینایی ناموفق بود ({vision_err}) و موتور جایگزین Tesseract نیز در دسترس نبود ({tess_err})."
            ) from tess_err


def _resolve_ocr_engine_label(active_config: LlmPromptConfig | None) -> str:
    engine = active_config.ocr_engine if active_config else LlmPromptConfig.OcrEngine.VISION_LLM
    if engine == LlmPromptConfig.OcrEngine.AZURE_DOC_INTEL:
        return "Azure Document Intelligence"
    if engine == LlmPromptConfig.OcrEngine.GOOGLE_VISION:
        return "Google Cloud Vision"
    if engine == LlmPromptConfig.OcrEngine.PADDLE_EASY_OCR:
        return "Granite Docling V2 (500M)"
    return "OCR هوشمند"


@shared_task(bind=True, max_retries=0, soft_time_limit=300, time_limit=330)
def process_lab_report_job(self, job_id: str, ai_only: bool = False) -> None:
    logger.info(
        "[job=%s] Starting process_lab_report_job (ai_only=%s, USE_SQLITE=%s, USE_LOCAL_STORAGE=%s)",
        job_id,
        ai_only,
        getattr(settings, "USE_SQLITE", False),
        getattr(settings, "USE_LOCAL_STORAGE", False),
    )
    job = AnalysisJob.objects.get(id=job_id)

    try:
        active_config = LlmPromptConfig.objects.filter(is_active=True).order_by("-updated_at").first()
        logger.info(
            "[job=%s] Loaded config -> has_active_config=%s ocr_engine=%s",
            job_id,
            bool(active_config),
            active_config.ocr_engine if active_config else "default",
        )

        if ai_only:
            combined_ocr = (job.ocr_text or "").strip()
            if not combined_ocr:
                raise ValueError("متن استخراج‌شده خالی است. لطفاً پیش از شروع تحلیل، متن برگه آزمایش را وارد کنید.")
            job.status = AnalysisJob.Status.PROCESSING
            job.stage = "ai_validating"
            job.progress = 60
            job.error_message = ""
            job.save(update_fields=["status", "stage", "progress", "error_message", "updated_at"])
            _broadcast(job, "ai:step", "اعتبارسنجی داده‌ها و تطبیق محدوده مرجع...")
        else:
            job.status = AnalysisJob.Status.PROCESSING
            job.stage = "ocr"
            job.progress = 10
            job.error_message = ""
            job.save()
            _broadcast(job, "job:snapshot")

            extracted_pages: list[str] = []
            ocr_methods_used: list[str] = []
            pages_meta = list(job.pages_meta or [])
            total = len(job.image_keys)

            for idx, key in enumerate(job.image_keys, start=1):
                job.current_page = idx
                job.progress = int(10 + ((idx - 1) / max(1, total)) * 35)
                if idx - 1 < len(pages_meta):
                    pages_meta[idx - 1]["status"] = "processing"
                job.pages_meta = pages_meta
                job.save(update_fields=["current_page", "progress", "pages_meta", "updated_at"])
                _broadcast(job, "ocr:page_started", f"صفحه {idx} از {total} — در حال استخراج متن...")

                logger.info("[job=%s] Page %d/%d downloading key=%s", job_id, idx, total, key)
                raw_bytes = download_report_image(key)
                img = Image.open(io.BytesIO(raw_bytes))
                sharpness = _check_image_sharpness(img)
                quality_score = round(min(100.0, max(5.0, sharpness * 4.0)), 1)
                logger.info("[job=%s] Page %d/%d image=%dx%d sharpness=%.2f", job_id, idx, total, img.width, img.height, sharpness)

                skip_blurry = active_config.skip_blurry_pages if active_config else True
                if skip_blurry and sharpness < 8.0:
                    logger.warning("[job=%s] Page %d/%d skipped (blurry, sharpness=%.2f < 8.0)", job_id, idx, total, sharpness)
                    if idx - 1 < len(pages_meta):
                        pages_meta[idx - 1]["status"] = "skipped"
                        pages_meta[idx - 1]["qualityScore"] = quality_score
                        pages_meta[idx - 1]["skipReasonFa"] = "تصویر تار یا غیرقابل خواندن است."
                    job.pages_meta = pages_meta
                    job.save(update_fields=["pages_meta", "updated_at"])
                    _broadcast(job, "ocr:page_skipped", "تصویر تار است و نادیده گرفته شد.")
                    continue

                text, ocr_meta = _extract_ocr_with_engine(raw_bytes, active_config, job_id=str(job_id))
                if ocr_meta.get("ocrMethod") and str(ocr_meta["ocrMethod"]) not in ocr_methods_used:
                    ocr_methods_used.append(str(ocr_meta["ocrMethod"]))
                if isinstance(ocr_meta.get("qualityScore"), (int, float)):
                    quality_score = round(float(ocr_meta["qualityScore"]), 1)
                logger.info("[job=%s] Page %d/%d OCR extracted chars=%d method=%s", job_id, idx, total, len(text), ocr_meta.get("ocrMethod"))

                if (
                    ocr_meta.get("isLabReport") is False
                    or ocr_meta.get("isBlurryOrUnreadable") is True
                    or len(text) < 25
                ):
                    skip_reason = str(ocr_meta.get("skipReasonFa") or "").strip() or (
                        "متن آزمایش معتبری در تصویر یافت نشد."
                    )
                    logger.warning("[job=%s] Page %d/%d skipped (chars=%d reason=%s)", job_id, idx, total, len(text), skip_reason)
                    if idx - 1 < len(pages_meta):
                        pages_meta[idx - 1]["status"] = "skipped"
                        pages_meta[idx - 1]["qualityScore"] = quality_score
                        pages_meta[idx - 1]["ocrText"] = text
                        pages_meta[idx - 1]["skipReasonFa"] = skip_reason
                    job.pages_meta = pages_meta
                    job.save(update_fields=["pages_meta", "updated_at"])
                    _broadcast(job, "ocr:page_skipped", skip_reason)
                    continue

                extracted_pages.append(f"--- صفحه {idx} ---\n{text}")
                if idx - 1 < len(pages_meta):
                    pages_meta[idx - 1]["status"] = "extracted"
                    pages_meta[idx - 1]["qualityScore"] = quality_score
                    pages_meta[idx - 1]["ocrText"] = text
                job.pages_meta = pages_meta
                job.progress = int(10 + (idx / max(1, total)) * 40)
                job.save(update_fields=["pages_meta", "progress", "updated_at"])
                _broadcast(job, "ocr:page_completed")

            combined_ocr = "\n\n".join(extracted_pages)
            ocr_engine_label = _resolve_ocr_engine_label(active_config)
            job.ocr_text = combined_ocr
            job.ocr_engine_label = ocr_engine_label
            job.status = AnalysisJob.Status.PROCESSING
            job.stage = "ocr_review"
            job.progress = 55
            job.error_message = ""
            job.save(
                update_fields=[
                    "ocr_text",
                    "ocr_engine_label",
                    "status",
                    "stage",
                    "progress",
                    "error_message",
                    "updated_at",
                ]
            )
            AuditEvent.objects.create(
                job=job,
                event_type="ocr_review_ready",
                detail={
                    "ocr_chars": len(combined_ocr),
                    "extracted_pages": len(extracted_pages),
                    "total_pages": total,
                },
            )
            record_system_log(
                level="warn" if len(combined_ocr.strip()) == 0 else "info",
                source="ocr",
                job_id=str(job_id),
                message=(
                    "استخراج OCR به پایان رسید اما متن معتبری یافت نشد؛ لطفاً متن را دستی وارد یا بررسی کنید"
                    if len(combined_ocr.strip()) == 0
                    else "استخراج متن OCR تکمیل شد؛ منتظر بازبینی و تایید کاربر"
                ),
                details={
                    "ocrChars": len(combined_ocr),
                    "ocrPreview": combined_ocr[:450],
                    "extractedPages": len(extracted_pages),
                    "totalPages": total,
                    "ocrEngine": ocr_engine_label,
                    "ocrMethods": ocr_methods_used,
                },
            )
            logger.info(
                "[job=%s] OCR stage finished (chars=%d); pausing at stage=ocr_review",
                job_id,
                len(combined_ocr),
            )
            _broadcast(
                job,
                "ocr:review_ready",
                "استخراج متن تکمیل شد. لطفاً متن را بررسی و در صورت نیاز اصلاح کنید.",
            )
            return

        base_url = (active_config.base_url if active_config and active_config.base_url else settings.LLM_BASE_URL)
        model_name = (active_config.model_name if active_config and active_config.model_name else settings.LLM_MODEL)
        temperature = active_config.temperature if active_config else 0.2
        env_var = (active_config.api_key_env_var if active_config and active_config.api_key_env_var else "LLM_API_KEY")
        env_key_value = os.getenv(env_var, "").strip()
        api_key = env_key_value or settings.LLM_API_KEY
        timeout_sec = max(15, min(300, int(active_config.timeout_seconds if active_config else 90)))
        is_trisomy = job.category == AnalysisJob.Category.TRISOMY_PREGNANCY
        trisomy_cutoff = int(getattr(active_config, "trisomy_high_risk_cutoff", 100) or 100) if active_config else 100
        if is_trisomy:
            prompt_template = (
                active_config.trisomy_prompt
                if active_config and active_config.trisomy_prompt.strip()
                else DEFAULT_TRISOMY_PROMPT
            )
            rendered_prompt = _render_trisomy_prompt(
                prompt_template, job, combined_ocr, trisomy_cutoff
            )
        else:
            prompt_template = (
                active_config.general_prompt
                if active_config and active_config.general_prompt.strip()
                else DEFAULT_GENERAL_LAB_PROMPT
            )
            rendered_prompt = _render_general_prompt(prompt_template, job, combined_ocr)

        bypass_proxy = should_bypass_proxy(base_url)

        def _make_llm_client(force_direct: bool):
            return _make_openai_client(base_url, api_key, timeout_sec, force_direct)

        initial_max_tokens = _resolve_llm_max_tokens()

        def _run_chat_completion(
            cli: OpenAI,
            msgs: list[dict[str, str]],
            *,
            max_tokens: int | None,
            use_response_format: bool = True,
            disable_thinking: bool = False,
        ):
            token_param = "max_tokens"
            cur_tokens = max_tokens
            cur_resp_fmt = use_response_format
            cur_reasoning_effort = "low" if disable_thinking else None
            cur_extra_body: dict[str, Any] | None = (
                {"chat_template_kwargs": {"enable_thinking": False}}
                if disable_thinking
                else None
            )

            for _ in range(8):
                kwargs: dict[str, Any] = {
                    "model": model_name,
                    "temperature": temperature,
                    "messages": msgs,
                }
                if cur_tokens is not None:
                    kwargs[token_param] = cur_tokens
                if cur_resp_fmt:
                    kwargs["response_format"] = {"type": "json_object"}
                if cur_reasoning_effort is not None:
                    kwargs["reasoning_effort"] = cur_reasoning_effort
                if cur_extra_body is not None:
                    kwargs["extra_body"] = cur_extra_body

                try:
                    return cli.chat.completions.create(**kwargs)
                except TypeError as type_err:
                    # Older openai SDK versions may not accept reasoning_effort or extra_body kwargs
                    err_text = str(type_err)
                    if "reasoning_effort" in err_text and cur_reasoning_effort is not None:
                        cur_reasoning_effort = None
                        continue
                    if "extra_body" in err_text and cur_extra_body is not None:
                        cur_extra_body = None
                        continue
                    raise
                except APIStatusError as status_exc:
                    if status_exc.status_code not in (400, 422):
                        raise
                    err_lower = str(status_exc).lower()
                    if "response_format" in err_lower and cur_resp_fmt:
                        logger.warning(
                            "[job=%s] Provider rejected response_format=json_object, retrying without it: %s",
                            job_id,
                            status_exc,
                        )
                        cur_resp_fmt = False
                        continue
                    if (
                        ("reasoning_effort" in err_lower or "chat_template_kwargs" in err_lower or "enable_thinking" in err_lower or "extra" in err_lower)
                        and (cur_reasoning_effort is not None or cur_extra_body is not None)
                    ):
                        cur_reasoning_effort = None
                        cur_extra_body = None
                        continue
                    if "max_completion_tokens" in err_lower and token_param == "max_tokens" and cur_tokens is not None:
                        token_param = "max_completion_tokens"
                        continue
                    if ("max_tokens" in err_lower or "max_completion_tokens" in err_lower or "context" in err_lower) and cur_tokens is not None:
                        cur_tokens = cur_tokens // 2 if cur_tokens > 4096 else None
                        continue
                    raise

            return cli.chat.completions.create(
                model=model_name,
                temperature=temperature,
                messages=msgs,
            )

        logger.info(
            "[job=%s] Calling LLM -> base_url=%s model=%s api_key_env=%s has_env_key=%s bypass_proxy=%s max_tokens=%s is_trisomy=%s ocr_chars=%d",
            job_id,
            base_url,
            model_name,
            env_var,
            bool(env_key_value),
            bypass_proxy,
            initial_max_tokens,
            is_trisomy,
            len(combined_ocr),
        )
        record_system_log(
            level="info",
            source="llm",
            job_id=str(job_id),
            message=f"ارسال درخواست تحلیل به مدل {model_name}",
            details={
                "baseUrl": base_url,
                "model": model_name,
                "apiKeyEnvVar": env_var,
                "hasEnvKey": bool(env_key_value),
                "usingFallbackKey": not bool(env_key_value),
                "bypassProxy": bypass_proxy,
                "max_tokens": initial_max_tokens,
                "temperature": temperature,
                "timeoutSeconds": timeout_sec,
                "isTrisomy": is_trisomy,
                "ocrChars": len(combined_ocr),
                "promptChars": len(rendered_prompt),
            },
        )
        job.stage = "ai_insights"
        job.progress = 85
        job.save(update_fields=["stage", "progress", "updated_at"])
        _broadcast(job, "ai:step", "تولید تحلیل هوشمند به زبان فارسی...")

        messages_payload = [
            {
                "role": "system",
                "content": "Return ONLY valid JSON matching the requested schema.",
            },
            {"role": "user", "content": rendered_prompt},
        ]

        llm_started = time.monotonic()
        client, http_client = _make_llm_client(bypass_proxy)
        try:
            try:
                completion = None
                try:
                    completion = _run_chat_completion(
                        client,
                        messages_payload,
                        max_tokens=initial_max_tokens,
                        use_response_format=True,
                        disable_thinking=False,
                    )
                except APIStatusError as first_err:
                    first_resp = getattr(first_err, "response", None)
                    first_text = ""
                    if first_resp is not None:
                        try:
                            first_text = (first_resp.text or "")[:1500]
                        except Exception:
                            first_text = ""
                    # If system HTTP proxy blocked the target port (HTTP 403), retry directly without proxy
                    if (
                        first_err.status_code == 403
                        and not bypass_proxy
                        and "proxy" in (first_text or "").lower()
                    ):
                        record_system_log(
                            level="warn",
                            source="llm",
                            job_id=str(job_id),
                            status_code=403,
                            message="پروکسی سیستم پورت سرور مدل را مسدود کرد؛ تلاش مجدد مستقیم بدون پروکسی...",
                            details={"baseUrl": base_url, "proxyResponse": first_text[:400]},
                        )
                        if http_client is not None:
                            http_client.close()
                        bypass_proxy = True
                        client, http_client = _make_llm_client(True)
                        completion = _run_chat_completion(
                            client,
                            messages_payload,
                            max_tokens=initial_max_tokens,
                            use_response_format=True,
                            disable_thinking=False,
                        )
                    else:
                        raise
                except APITimeoutError as first_timeout:
                    record_system_log(
                        level="warn",
                        source="llm",
                        job_id=str(job_id),
                        duration_ms=int((time.monotonic() - llm_started) * 1000),
                        message=f"درخواست اول مدل پس از {timeout_sec} ثانیه زمان‌بر شد؛ تلاش مجدد سریع بدون thinking...",
                        details={"baseUrl": base_url, "model": model_name, "error": str(first_timeout)},
                    )
                    fast_messages = [
                        {
                            "role": "system",
                            "content": (
                                "detailed thinking off\n/no_think\n"
                                "Output ONLY the final valid JSON object immediately. "
                                "Do not output chain-of-thought reasoning or <think> blocks."
                            ),
                        },
                        messages_payload[1],
                    ]
                    completion = _run_chat_completion(
                        client,
                        fast_messages,
                        max_tokens=min(initial_max_tokens, 4096),
                        use_response_format=False,
                        disable_thinking=True,
                    )

                result_json, empty_err, choice_meta = _extract_completion_json(completion, job_id)
                if result_json is None:
                    hit_length_or_thinking = (
                        choice_meta.get("finish_reason") == "length"
                        or (choice_meta.get("reasoning_chars") or 0) > 0
                    )
                    retry_max_tokens = (
                        max(initial_max_tokens * 2, 8192)
                        if choice_meta.get("finish_reason") == "length"
                        else initial_max_tokens
                    )
                    record_system_log(
                        level="warn",
                        source="llm",
                        job_id=str(job_id),
                        message=f"خروجی اولیه مدل نامعتبر/ناقص بود؛ تلاش مجدد ({empty_err})",
                        details={
                            "model": model_name,
                            "retry_max_tokens": retry_max_tokens,
                            "disable_thinking": hit_length_or_thinking,
                            **choice_meta,
                        },
                    )
                    logger.warning(
                        "[job=%s] Empty/incomplete LLM output (%s); retrying (max_tokens=%s, disable_thinking=%s)",
                        job_id,
                        empty_err,
                        retry_max_tokens,
                        hit_length_or_thinking,
                    )
                    retry_messages = (
                        [
                            {
                                "role": "system",
                                "content": (
                                    "detailed thinking off\n/no_think\n"
                                    "Output ONLY the final valid JSON object immediately. "
                                    "Do not output chain-of-thought reasoning or <think> blocks."
                                ),
                            },
                            messages_payload[1],
                        ]
                        if hit_length_or_thinking
                        else messages_payload
                    )
                    completion = _run_chat_completion(
                        client,
                        retry_messages,
                        max_tokens=retry_max_tokens,
                        use_response_format=False,
                        disable_thinking=hit_length_or_thinking,
                    )
                    result_json, retry_err, retry_meta = _extract_completion_json(completion, job_id)
                    if result_json is None:
                        record_system_log(
                            level="error",
                            source="llm",
                            job_id=str(job_id),
                            duration_ms=int((time.monotonic() - llm_started) * 1000),
                            message=f"تلاش مجدد مدل هم خروجی JSON معتبر نداد: {retry_err or empty_err}",
                            details={
                                "model": model_name,
                                "baseUrl": base_url,
                                "retry_max_tokens": retry_max_tokens,
                                "disable_thinking": hit_length_or_thinking,
                                **retry_meta,
                            },
                        )
                        raise ValueError(retry_err or empty_err or "مدل پاسخ معتبری برنگرداند.")
            except APIStatusError as api_err:
                resp = getattr(api_err, "response", None)
                resp_text = ""
                safe_headers: dict[str, str] = {}
                if resp is not None:
                    try:
                        resp_text = (resp.text or "")[:1500]
                    except Exception:
                        resp_text = ""
                    for h_name in ("server", "cf-ray", "content-type", "x-request-id", "www-authenticate"):
                        h_val = resp.headers.get(h_name)
                        if h_val:
                            safe_headers[h_name] = h_val

                duration_ms = int((time.monotonic() - llm_started) * 1000)
                record_system_log(
                    level="error",
                    source="llm",
                    job_id=str(job_id),
                    status_code=api_err.status_code,
                    duration_ms=duration_ms,
                    message=f"خطای HTTP {api_err.status_code} از سرور مدل ({model_name})",
                    details={
                        "baseUrl": base_url,
                        "model": model_name,
                        "apiKeyEnvVar": env_var,
                        "hasEnvKey": bool(env_key_value),
                        "usingFallbackKey": not bool(env_key_value),
                        "bypassProxy": bypass_proxy,
                        "statusCode": api_err.status_code,
                        "responseBody": resp_text or str(getattr(api_err, "body", "") or api_err),
                        "responseHeaders": safe_headers,
                    },
                    traceback_text=tb_module.format_exc(),
                )
                snippet = (resp_text or str(api_err)).strip().replace("\n", " ")[:220]
                if api_err.status_code == 403:
                    raise RuntimeError(
                        f"خطای دسترسی از سرور مدل (HTTP 403): {snippet} — متغیر محیطی {env_var}، پروکسی سیستم و آدرس سرور را بررسی کنید."
                    ) from api_err
                raise RuntimeError(f"خطای سرور مدل (HTTP {api_err.status_code}): {snippet}") from api_err
            except (APIConnectionError, APITimeoutError) as net_err:
                duration_ms = int((time.monotonic() - llm_started) * 1000)
                record_system_log(
                    level="error",
                    source="llm",
                    job_id=str(job_id),
                    duration_ms=duration_ms,
                    message=f"خطای شبکه/اتصال به سرور مدل: {net_err}",
                    details={
                        "baseUrl": base_url,
                        "model": model_name,
                        "apiKeyEnvVar": env_var,
                        "hasEnvKey": bool(env_key_value),
                        "bypassProxy": bypass_proxy,
                        "errorType": type(net_err).__name__,
                    },
                    traceback_text=tb_module.format_exc(),
                )
                raise
        finally:
            if http_client is not None:
                try:
                    http_client.close()
                except Exception:
                    pass
        normalized_result, score = _normalize_ai_result(
            result_json, job, is_trisomy, trisomy_cutoff
        )
        recovery_method: str | None = None

        # Second-pass focused factor recovery if primary LLM output missed the factors array
        if len(normalized_result.get("factors") or []) == 0 and len(combined_ocr.strip()) >= 25:
            if not is_trisomy:
                recovery_client, recovery_http = _make_llm_client(bypass_proxy)
                try:
                    focused_messages = [
                        {
                            "role": "system",
                            "content": (
                                "detailed thinking off\n/no_think\n"
                                "Extract EVERY lab test factor with a result from the text into a JSON object.\n"
                                'Return ONLY valid JSON: {"factors": [{"name": "string", "value": "string", '
                                '"unit": "string", "reference_range": "string", '
                                '"status": "normal|high|low|unknown", "explanation_fa": "یک جمله ساده فارسی"}]}.'
                            ),
                        },
                        {
                            "role": "user",
                            "content": f"متن آزمایش:\n{combined_ocr}",
                        },
                    ]
                    recovery_completion = _run_chat_completion(
                        recovery_client,
                        focused_messages,
                        max_tokens=initial_max_tokens,
                        use_response_format=True,
                        disable_thinking=True,
                    )
                    rec_json, _, _ = _extract_completion_json(recovery_completion, job_id)
                    if isinstance(rec_json, dict):
                        rec_norm, _ = _normalize_ai_result(rec_json, job, False)
                        if len(rec_norm.get("factors") or []) > 0:
                            normalized_result["factors"] = rec_norm["factors"]
                            recovery_method = "llm_second_pass"
                            record_system_log(
                                level="info",
                                source="llm",
                                job_id=str(job_id),
                                message=f"بازیابی مرحله دوم {len(rec_norm['factors'])} فاکتور را استخراج کرد",
                                details={"factorsCount": len(rec_norm["factors"])},
                            )
                except Exception as rec_err:
                    logger.warning("[job=%s] Second-pass factor extraction failed: %s", job_id, rec_err)
                finally:
                    if recovery_http is not None:
                        try:
                            recovery_http.close()
                        except Exception:
                            pass

            if len(normalized_result.get("factors") or []) == 0:
                heuristic_factors = _parse_factors_heuristically_from_ocr(combined_ocr)
                if heuristic_factors:
                    normalized_result["factors"] = heuristic_factors
                    recovery_method = "ocr_table_parser"
                    record_system_log(
                        level="warn",
                        source="llm",
                        job_id=str(job_id),
                        message=f"مدل فاکتوری برنگرداند؛ {len(heuristic_factors)} فاکتور مستقیماً از جدول OCR استخراج شد",
                        details={
                            "factorsCount": len(heuristic_factors),
                            "ocrChars": len(combined_ocr),
                        },
                    )

        factors_list = normalized_result.get("factors") or []
        factors_count = len(factors_list)
        abnormal_count = sum(
            1 for f in factors_list if f.get("status") in ("بالا", "پایین")
        )
        if factors_count == 0:
            record_system_log(
                level="warn",
                source="llm",
                job_id=str(job_id),
                message="مدل پاسخ JSON برگرداند اما فهرست فاکتورها خالی است (۰ فاکتور)",
                details={
                    "model": model_name,
                    "isTrisomy": is_trisomy,
                    "rawResultKeys": list(result_json.keys()) if isinstance(result_json, dict) else [],
                    "ocrChars": len(combined_ocr),
                    "ocrPreview": combined_ocr[:450],
                    "rawResultPreview": json.dumps(result_json, ensure_ascii=False)[:600],
                },
            )
            logger.warning(
                "[job=%s] Normalized AI result has 0 factors (raw keys=%s, ocr_chars=%d)",
                job_id,
                list(result_json.keys()) if isinstance(result_json, dict) else [],
                len(combined_ocr),
            )

        job.ai_result = normalized_result
        job.dart_health_score = round(score / 2.0, 1)
        job.status = AnalysisJob.Status.DONE
        job.stage = "done"
        job.progress = 100
        job.save()

        AuditEvent.objects.create(
            job=job,
            event_type="job_completed",
            detail={
                "score": score,
                "factors_count": factors_count,
                "abnormal_count": abnormal_count,
                **({"recovery_method": recovery_method} if recovery_method else {}),
            },
        )
        record_system_log(
            level="info",
            source="pipeline",
            job_id=str(job_id),
            message=f"تحلیل آزمایش با موفقیت تکمیل شد (امتیاز {score}/10 · {factors_count} فاکتور)",
            details={
                "score": score,
                "model": model_name,
                "factorsCount": factors_count,
                "abnormalCount": abnormal_count,
            },
        )
        logger.info("[job=%s] Job completed successfully (score=%s factors=%d)", job_id, score, factors_count)
        _broadcast(job, "job:done")

    except Exception as exc:
        logger.exception("[job=%s] process_lab_report_job failed: %s", job_id, exc)
        record_system_log(
            level="error",
            source="pipeline",
            job_id=str(job_id),
            message=f"پردازش آزمایش متوقف شد: {exc}",
            details={"errorType": type(exc).__name__},
            traceback_text=tb_module.format_exc(),
        )
        job.status = AnalysisJob.Status.FAILED
        job.stage = "failed"
        job.error_message = str(exc)
        job.save()
        AuditEvent.objects.create(job=job, event_type="job_failed", detail={"error": str(exc)})
        _broadcast(job, "job:failed", str(exc))


@shared_task
def cleanup_stale_jobs() -> int:
    cutoff = timezone.now() - timedelta(hours=2)
    stale = AnalysisJob.objects.filter(
        status=AnalysisJob.Status.PROCESSING,
        updated_at__lt=cutoff,
    )
    count = stale.update(
        status=AnalysisJob.Status.FAILED,
        stage="failed",
        error_message="زمان مجاز پردازش به پایان رسید.",
    )
    return count

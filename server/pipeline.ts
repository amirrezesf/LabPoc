import fs from 'fs';
import path from 'path';
import {
  LAB_CATEGORIES,
  type AiAnalysisResult,
  type AnalysisJob,
  type FactorStatus,
  type HealthLabel,
  type JobWsEvent,
  type LabFactor,
  type LlmSettings,
  type TestCategory,
  type TrisomyAdditionalResult,
  type TrisomyBiochemistryFactor,
  type TrisomyDetails,
  type TrisomyExtractedFactors,
  type TrisomyFinalResult,
  type TrisomyMainResult,
  type TrisomyOverallClassification,
  type TrisomyRiskCategory,
  type TrisomyRiskSource,
  type TrisomyScreeningMethod,
} from '../src/types/lab.ts';
import {
  filterApplicableUnreadableFields,
  normalizeTrisomyRiskString,
  resolveTrisomyRowRisk,
} from '../src/utils/formatters.ts';
import { getJob, UPLOADS_DIR, updateJobRecord } from './store.ts';
import {
  extractPageOcrWithEngine,
  getOcrEngineLabelFa,
} from './ocrProviders.ts';
import {
  buildOpenAiEndpoint,
  getLlmSettings,
  renderGeneralPromptTemplate,
  renderTrisomyPromptTemplate,
} from './settingsStore.ts';
import { recordSystemLog } from './logStore.ts';

type BroadcastFn = (jobId: string, event: JobWsEvent) => void;

const activeRuns = new Set<string>();

function resolveProviderCredentials(settings: LlmSettings): {
  baseUrl: string;
  apiKey: string;
  ocrModel: string;
  analysisModel: string;
} {
  const baseUrl = (settings.llmBaseUrl || process.env.LLM_BASE_URL || '').trim();
  if (!baseUrl) {
    throw new Error(
      'آدرس سرور مدل (Base URL) در تنظیمات LLM وارد نشده است.'
    );
  }
  const envVarName = settings.apiKeyEnvVar || 'LLM_API_KEY';
  const apiKey =
    process.env[envVarName] || process.env.LLM_API_KEY || 'not-needed';
  const analysisModel =
    settings.llmModel || process.env.LLM_MODEL || 'nmotron-opencode';
  const ocrModel = settings.ocrModel || analysisModel;

  return { baseUrl, apiKey, ocrModel, analysisModel };
}

function normalizeHealthLabel(label: string): HealthLabel {
  const clean = (label || '').trim();
  const valid: HealthLabel[] = ['عالی', 'خوب', 'متوسط', 'ضعیف', 'بحرانی'];
  if (valid.includes(clean as HealthLabel)) {
    return clean as HealthLabel;
  }
  const lower = clean.toLowerCase();
  if (lower === 'excellent') return 'عالی';
  if (lower === 'good') return 'خوب';
  if (lower === 'moderate' || lower === 'fair') return 'متوسط';
  if (lower === 'poor') return 'ضعیف';
  if (lower === 'critical') return 'بحرانی';
  return 'متوسط';
}

function normalizeFactorStatus(status: string): FactorStatus {
  const clean = (status || '').trim();
  const valid: FactorStatus[] = ['نرمال', 'بالا', 'پایین', 'ناشناخت'];
  if (valid.includes(clean as FactorStatus)) {
    return clean as FactorStatus;
  }
  const lower = clean.toLowerCase();
  if (lower === 'normal' || lower === 'within range' || lower === 'within_range' || lower === 'ok' || lower === 'n' || lower === 'negative') return 'نرمال';
  if (lower === 'high' || lower === 'elevated' || lower === 'above' || lower === 'hi' || lower === 'h' || lower === '+') return 'بالا';
  if (lower === 'low' || lower === 'reduced' || lower === 'below' || lower === 'lo' || lower === 'l' || lower === '-') return 'پایین';
  return 'ناشناخت';
}

function stripJsonFences(raw: string): string {
  let trimmed = raw
    .replace(/<think>[\s\S]*?<\/think>/gi, '')
    .trim();

  const lower = trimmed.toLowerCase();
  const orphanClose = lower.lastIndexOf('</think>');
  if (orphanClose !== -1) {
    trimmed = trimmed.slice(orphanClose + '</think>'.length).trim();
  }

  // Extract fenced block even if preceded/followed by prose
  const fenceMatch = trimmed.match(/```(?:json)?\s*([\s\S]*?)\s*```/i);
  if (fenceMatch?.[1]) {
    trimmed = fenceMatch[1].trim();
  } else if (trimmed.startsWith('```')) {
    trimmed = trimmed
      .replace(/^```(?:json)?\s*/i, '')
      .replace(/\s*```$/, '')
      .trim();
  }
  return trimmed;
}

function skipWsAndComments(src: string, idx: number): number {
  let i = idx;
  while (i < src.length) {
    const ch = src[i];
    if (ch === ' ' || ch === '\t' || ch === '\r' || ch === '\n') {
      i++;
      continue;
    }
    if (ch === '/' && src[i + 1] === '/') {
      i += 2;
      while (i < src.length && src[i] !== '\n') i++;
      continue;
    }
    if (ch === '/' && src[i + 1] === '*') {
      i += 2;
      while (i < src.length && !(src[i] === '*' && src[i + 1] === '/')) i++;
      i += 2;
      continue;
    }
    break;
  }
  return i;
}

function repairMalformedJson(raw: string): string {
  const stack: Array<'{' | '['> = [];
  let out = '';
  let inString = false;
  let stringIsKey = false;
  let lastStructuralChar = '';
  let i = 0;

  while (i < raw.length) {
    const ch = raw[i];

    if (inString) {
      if (ch === '\\') {
        const next = raw[i + 1];
        if (next === undefined) {
          out += '\\\\';
          i++;
          continue;
        }
        if ('"\\/bfnrtu'.includes(next)) {
          out += ch + next;
          i += 2;
          continue;
        }
        // Invalid escape sequence such as \% or \p -> drop stray backslash or escape it
        out += '\\\\' + next;
        i += 2;
        continue;
      }

      if (ch === '\n') {
        out += '\\n';
        i++;
        continue;
      }
      if (ch === '\r') {
        out += '\\r';
        i++;
        continue;
      }
      if (ch === '\t') {
        out += '\\t';
        i++;
        continue;
      }
      if (ch.charCodeAt(0) < 0x20) {
        i++;
        continue;
      }

      if (ch === '"') {
        const nextIdx = skipWsAndComments(raw, i + 1);
        const nextCh = raw[nextIdx];
        let isRealClose = false;

        if (stringIsKey) {
          isRealClose = nextCh === ':';
        } else {
          if (nextCh === undefined || nextCh === '}' || nextCh === ']') {
            isRealClose = true;
          } else if (nextCh === ',') {
            const afterCommaIdx = skipWsAndComments(raw, nextIdx + 1);
            const afterCommaCh = raw[afterCommaIdx];
            const top = stack[stack.length - 1];
            if (top === '{') {
              isRealClose = afterCommaCh === '"' || afterCommaCh === '}';
            } else if (top === '[') {
              isRealClose =
                afterCommaCh === '"' ||
                afterCommaCh === '{' ||
                afterCommaCh === '[' ||
                afterCommaCh === ']' ||
                afterCommaCh === '-' ||
                afterCommaCh === 't' ||
                afterCommaCh === 'f' ||
                afterCommaCh === 'n' ||
                (afterCommaCh !== undefined &&
                  afterCommaCh >= '0' &&
                  afterCommaCh <= '9');
            } else {
              isRealClose = true;
            }
          }
        }

        if (isRealClose) {
          inString = false;
          out += '"';
          lastStructuralChar = '"';
        } else {
          out += '\\"';
        }
        i++;
        continue;
      }

      out += ch;
      i++;
      continue;
    }

    // Outside string: skip comments
    if (ch === '/' && raw[i + 1] === '/') {
      i += 2;
      while (i < raw.length && raw[i] !== '\n') i++;
      continue;
    }
    if (ch === '/' && raw[i + 1] === '*') {
      i += 2;
      while (i < raw.length && !(raw[i] === '*' && raw[i + 1] === '/')) i++;
      i += 2;
      continue;
    }

    if (ch === '"') {
      const top = stack[stack.length - 1];
      stringIsKey =
        top === '{' && (lastStructuralChar === '{' || lastStructuralChar === ',');
      inString = true;
      out += '"';
      i++;
      continue;
    }

    // Strip trailing comma before } or ]
    if (ch === ',') {
      const nextIdx = skipWsAndComments(raw, i + 1);
      const nextCh = raw[nextIdx];
      if (nextCh === '}' || nextCh === ']') {
        i++;
        continue;
      }
    }

    if (ch === '{' || ch === '[') {
      stack.push(ch);
      lastStructuralChar = ch;
    } else if (ch === '}' || ch === ']') {
      if (stack.length > 0) stack.pop();
      lastStructuralChar = ch;
    } else if (ch !== ' ' && ch !== '\t' && ch !== '\r' && ch !== '\n') {
      lastStructuralChar = ch;
    }

    out += ch;
    i++;
  }

  return out;
}

function parseLlmJsonContent(rawContent: string): {
  parsed: unknown;
  repaired: boolean;
  cleaned: string;
} {
  const cleaned = stripJsonFences(rawContent);

  try {
    return { parsed: JSON.parse(cleaned), repaired: false, cleaned };
  } catch (primaryErr) {
    // 1. Try top-level balanced JSON objects in case prose precedes/follows JSON
    const candidates = splitTopLevelJsonObjects(cleaned);
    for (const candidate of candidates) {
      try {
        return { parsed: JSON.parse(candidate), repaired: true, cleaned };
      } catch {
        // continue
      }
    }

    // 2. Slice outermost {...} and run deterministic JSON repair (unescaped quotes, raw newlines, trailing commas)
    const firstBrace = cleaned.indexOf('{');
    const lastBrace = cleaned.lastIndexOf('}');
    const slice =
      firstBrace !== -1 && lastBrace > firstBrace
        ? cleaned.slice(firstBrace, lastBrace + 1)
        : cleaned;

    const repairedStr = repairMalformedJson(slice);
    try {
      return { parsed: JSON.parse(repairedStr), repaired: true, cleaned: repairedStr };
    } catch {
      const repairedObjects = splitTopLevelJsonObjects(repairedStr);
      for (const objStr of repairedObjects) {
        try {
          return { parsed: JSON.parse(objStr), repaired: true, cleaned: objStr };
        } catch {
          // continue
        }
      }
    }

    throw primaryErr;
  }
}

interface ChatCompletionEnvelope {
  error?: { message?: string; code?: string; type?: string };
  choices?: Array<{
    finish_reason?: string | null;
    message?: { content?: string; reasoning_content?: string; reasoning?: string };
    delta?: { content?: string };
  }>;
}

function splitTopLevelJsonObjects(raw: string): string[] {
  const chunks: string[] = [];
  let depth = 0;
  let start = -1;
  let inString = false;
  let escaped = false;

  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i];
    if (inString) {
      if (escaped) {
        escaped = false;
      } else if (ch === '\\') {
        escaped = true;
      } else if (ch === '"') {
        inString = false;
      }
      continue;
    }

    if (ch === '"') {
      inString = true;
      continue;
    }

    if (ch === '{') {
      if (depth === 0) start = i;
      depth++;
    } else if (ch === '}') {
      if (depth > 0) {
        depth--;
        if (depth === 0 && start !== -1) {
          chunks.push(raw.slice(start, i + 1));
          start = -1;
        }
      }
    }
  }
  return chunks;
}

function extractAssistantContentFromEnvelope(
  rawBody: string,
  contentType: string
): { content: string | null; finishReason: string | null } {
  try {
    const single = JSON.parse(rawBody) as ChatCompletionEnvelope;
    if (single.error?.message) {
      throw new Error(`خطای سرور مدل: ${single.error.message}`);
    }
    const msgObj = single.choices?.[0]?.message;
    const primary = msgObj?.content;
    const fallbackReasoning = msgObj?.reasoning_content || msgObj?.reasoning || null;
    return {
      content: primary && primary.trim() ? primary : fallbackReasoning,
      finishReason: single.choices?.[0]?.finish_reason ?? null,
    };
  } catch (err) {
    if (err instanceof Error && err.message.startsWith('خطای سرور مدل:')) {
      throw err;
    }
    const errMsg = err instanceof Error ? err.message : String(err);
    const posMatch = errMsg.match(/position\s+(\d+)/i);
    const pos = posMatch ? Number(posMatch[1]) : 0;

    console.error('[LabPoc:AI] Non-standard chat-completion response envelope ->', {
      contentType,
      rawLength: rawBody.length,
      parseError: errMsg,
      head: rawBody.slice(0, 300),
      aroundError: rawBody.slice(Math.max(0, pos - 200), pos + 300),
    });

    // Try SSE lines (data: {...}) if proxy returned streaming chunks
    if (/^\s*data:/m.test(rawBody)) {
      let assembled = '';
      let finishReason: string | null = null;
      for (const line of rawBody.split(/\r?\n/)) {
        const trimmedLine = line.trim();
        if (!trimmedLine.startsWith('data:')) continue;
        const dataPart = trimmedLine.slice(5).trim();
        if (!dataPart || dataPart === '[DONE]') continue;
        try {
          const chunk = JSON.parse(dataPart) as ChatCompletionEnvelope;
          if (chunk.error?.message) {
            throw new Error(`خطای سرور مدل: ${chunk.error.message}`);
          }
          if (chunk.choices?.[0]?.finish_reason) {
            finishReason = chunk.choices[0].finish_reason;
          }
          const piece =
            chunk.choices?.[0]?.delta?.content ??
            chunk.choices?.[0]?.message?.content ??
            '';
          if (piece) assembled += piece;
        } catch (chunkErr) {
          if (
            chunkErr instanceof Error &&
            chunkErr.message.startsWith('خطای سرور مدل:')
          ) {
            throw chunkErr;
          }
        }
      }
      if (assembled.trim()) {
        console.warn('[LabPoc:AI] Recovered assistant content from SSE stream fallback', {
          assembledChars: assembled.length,
          finishReason,
        });
        return { content: assembled, finishReason };
      }
    }

    // Try concatenated JSON objects (e.g. {...}{...} or trailing frame after completion JSON)
    const objectStrings = splitTopLevelJsonObjects(rawBody);
    if (objectStrings.length > 0) {
      let fullMessageContent: string | null = null;
      let deltaCombined = '';
      let finishReason: string | null = null;

      for (const objStr of objectStrings) {
        try {
          const obj = JSON.parse(objStr) as ChatCompletionEnvelope;
          if (obj.error?.message) {
            throw new Error(`خطای سرور مدل: ${obj.error.message}`);
          }
          if (obj.choices?.[0]?.finish_reason) {
            finishReason = obj.choices[0].finish_reason;
          }
          const msg = obj.choices?.[0]?.message?.content;
          if (typeof msg === 'string' && msg.trim()) {
            fullMessageContent = msg;
          }
          const delta = obj.choices?.[0]?.delta?.content;
          if (typeof delta === 'string') {
            deltaCombined += delta;
          }
        } catch (objErr) {
          if (
            objErr instanceof Error &&
            objErr.message.startsWith('خطای سرور مدل:')
          ) {
            throw objErr;
          }
        }
      }

      const recovered = fullMessageContent ?? (deltaCombined.trim() ? deltaCombined : null);
      if (recovered) {
        console.warn('[LabPoc:AI] Recovered assistant content from multi-object JSON response', {
          objectsFound: objectStrings.length,
          recoveredChars: recovered.length,
          finishReason,
        });
        return { content: recovered, finishReason };
      }
    }

    throw err;
  }
}

interface RawParsedAiJson {
  test_type?: string;
  suggested_category?: string;
  test_categories?: string[];
  summary_fa?: string;
  health_rating?: {
    score?: number | string;
    label?: string;
    reasoning?: string;
    reasoning_fa?: string;
  };
  tags?: Array<{ category?: string; label?: string }> | Record<string, string>;
  tag_items?: Array<{ category?: string; label?: string }>;
  possible_reasons?: string[];
  factors?: Array<{
    name?: string;
    value?: string | number;
    unit?: string | null;
    reference_range?: string | null;
    reference_min?: number | null;
    reference_max?: number | null;
    status?: string;
    clinical_significance?: string;
    explanation_fa?: string;
  }>;
}

type RawFactorDict = Record<string, unknown>;

function extractRawFactorsFromParsed(parsed: unknown): RawFactorDict[] {
  if (!parsed || typeof parsed !== 'object') return [];
  const root = parsed as Record<string, unknown>;
  const containers: Record<string, unknown>[] = [root];
  for (const wk of ['result', 'data', 'analysis', 'report', 'lab_report', 'output']) {
    const nested = root[wk];
    if (nested && typeof nested === 'object' && !Array.isArray(nested)) {
      containers.push(nested as Record<string, unknown>);
    }
  }

  const candidateKeys = [
    'factors',
    'lab_factors',
    'test_factors',
    'parameters',
    'biomarkers',
    'results',
    'lab_results',
    'test_results',
    'tests',
    'items',
    'analytes',
    'findings',
    'blood_tests',
    'values',
    'metrics',
  ];

  for (const container of containers) {
    const splitCombined: RawFactorDict[] = [];
    for (const sk of ['abnormal_factors', 'normal_factors', 'abnormal_results', 'normal_results']) {
      const part = container[sk];
      if (Array.isArray(part)) {
        for (const item of part) {
          if (item && typeof item === 'object') splitCombined.push(item as RawFactorDict);
        }
      }
    }
    if (splitCombined.length > 0) return splitCombined;

    for (const gk of ['panels', 'categories', 'sections', 'groups', 'panel_results']) {
      const groups = container[gk];
      if (Array.isArray(groups)) {
        const grouped: RawFactorDict[] = [];
        for (const grp of groups) {
          if (!grp || typeof grp !== 'object') continue;
          const gObj = grp as Record<string, unknown>;
          for (const ck of candidateKeys) {
            const sub = gObj[ck];
            if (Array.isArray(sub)) {
              for (const item of sub) {
                if (item && typeof item === 'object') grouped.push(item as RawFactorDict);
              }
              break;
            }
          }
        }
        if (grouped.length > 0) return grouped;
      }
    }

    for (const key of candidateKeys) {
      const val = container[key];
      if (Array.isArray(val) && val.length > 0) {
        const items = val.filter((x): x is RawFactorDict => Boolean(x && typeof x === 'object'));
        if (items.length > 0) return items;
      } else if (val && typeof val === 'object' && !Array.isArray(val)) {
        const valObj = val as Record<string, unknown>;
        if (
          key === 'factors' &&
          ('maternal' in valObj ||
            'ultrasound' in valObj ||
            'biochemistry' in valObj ||
            'cfdna' in valObj ||
            'risk_basis_note' in valObj ||
            'calculation_software' in valObj)
        ) {
          continue;
        }
        const entries = Object.entries(valObj);
        if (entries.length > 0) {
          return entries
            .filter(([, v]) => v !== null && v !== undefined)
            .map(([k, v]) =>
              typeof v === 'object'
                ? { name: k, ...(v as RawFactorDict) }
                : { name: k, value: String(v) }
            );
        }
      }
    }
  }
  return [];
}

function parseFactorsHeuristicallyFromOcr(ocrText: string): LabFactor[] {
  if (!ocrText.trim()) return [];
  const normalized = ocrText
    .replace(/[۰-۹]/g, (d) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(d)))
    .replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)))
    .replace(/٫/g, '.');

  const skipNameRe =
    /^(?:page|صفحه|date|تاریخ|time|ساعت|patient|بیمار|name|نام|age|سن|sex|gender|جنس|doctor|physician|پزشک|lab|laboratory|آزمایشگاه|sample|نمونه|id|کد|tel|phone|address|test\s*name|result|unit|reference|normal\s*range|ref\.?\s*range|flag|status)$/i;
  const rangeRe = /(\d+(?:\.\d+)?)\s*(?:-|–|—|to|تا)\s*(\d+(?:\.\d+)?)/i;
  const qualRe = /\b(positive|negative|reactive|non[-\s]?reactive|trace|detected|not\s+detected|normal|abnormal)\b/i;
  const rowNumRe = /^([A-Za-z][A-Za-z0-9\s\-/().,+%]{1,48}?)\s*[:|\t ]+\s*([<>]?\s*\d+(?:\.\d+)?)\s*(.*)$/;

  const out: LabFactor[] = [];
  const seen = new Set<string>();

  for (const rawLine of normalized.split(/\r?\n/)) {
    let line = rawLine.replace(/^\s*[-*|•]+\s*/, '').trim();
    if (!line || line.length < 4 || line.startsWith('---')) continue;
    if (line.includes('|')) {
      const cells = line.split('|').map((c) => c.trim()).filter(Boolean);
      if (cells.length >= 2) line = cells.join('   ');
    }

    let name = '';
    let value = '';
    let rest = '';
    const mNum = line.match(rowNumRe);
    if (mNum) {
      name = mNum[1].replace(/^[\s:|\-]+|[\s:|\-]+$/g, '');
      value = mNum[2].replace(/\s+/g, '');
      rest = mNum[3].trim();
    } else {
      const mQual = line.match(qualRe);
      if (mQual && mQual.index !== undefined && mQual.index >= 2) {
        name = line.slice(0, mQual.index).replace(/^[\s:|\-]+|[\s:|\-]+$/g, '');
        value = mQual[1].trim();
        rest = line.slice(mQual.index + mQual[0].length).trim();
      }
    }

    if (!name || !value || skipNameRe.test(name) || name.length < 2 || /^\d+$/.test(name)) continue;
    if (seen.has(name.toLowerCase())) continue;

    let refMin: number | undefined;
    let refMax: number | undefined;
    let refRange = '';
    let unit = '';
    const mRange = rest.match(rangeRe);
    if (mRange && mRange.index !== undefined) {
      refRange = mRange[0].trim();
      const lo = Number.parseFloat(mRange[1]);
      const hi = Number.parseFloat(mRange[2]);
      if (Number.isFinite(lo) && Number.isFinite(hi) && hi > lo) {
        refMin = lo;
        refMax = hi;
      }
      const before = rest.slice(0, mRange.index).replace(/^[\s:()[\]-]+|[\s:()[\]-]+$/g, '');
      if (before && before.length <= 24) unit = before;
    } else if (rest) {
      const tok = rest.split(/\s+/)[0].replace(/[,;()]/g, '');
      if (tok.length <= 18 && !/^\d/.test(tok)) unit = tok;
    }

    let status: FactorStatus = 'ناشناخت';
    const lv = value.toLowerCase();
    if (['negative', 'non-reactive', 'non reactive', 'not detected', 'normal'].includes(lv)) {
      status = 'نرمال';
    } else if (['positive', 'reactive', 'detected', 'abnormal'].includes(lv)) {
      status = 'بالا';
    } else if (refMin !== undefined && refMax !== undefined) {
      const numV = Number.parseFloat(value.replace(/^[<>]/, ''));
      if (Number.isFinite(numV)) {
        status = numV < refMin ? 'پایین' : numV > refMax ? 'بالا' : 'نرمال';
      }
    }

    seen.add(name.toLowerCase());
    out.push({
      name,
      value,
      unit,
      reference_range: refRange,
      ...(refMin !== undefined && refMax !== undefined
        ? { reference_min: refMin, reference_max: refMax }
        : {}),
      status,
      explanation_fa: `مقدار ${name} برابر ${value}${unit ? ` ${unit}` : ''} ثبت شده است${refRange ? ` (محدوده مرجع: ${refRange}).` : '.'}`,
    });
  }
  return out;
}

function normalizeParsedAiResult(parsed: RawParsedAiJson): AiAnalysisResult {
  const tagMap: Record<string, HealthLabel> = {};
  const tagItems = parsed.tag_items ?? (Array.isArray(parsed.tags) ? parsed.tags : null);
  if (Array.isArray(tagItems)) {
    for (const item of tagItems) {
      if (item.category) {
        tagMap[item.category] = normalizeHealthLabel(String(item.label || ''));
      }
    }
  } else if (parsed.tags && typeof parsed.tags === 'object') {
    for (const [k, v] of Object.entries(parsed.tags)) {
      if (k) {
        tagMap[k] = normalizeHealthLabel(String(v));
      }
    }
  }

  const rawScore = Number(parsed.health_rating?.score ?? 5);
  const clampedScore = Number.isFinite(rawScore)
    ? Math.max(1, Math.min(10, Math.round(rawScore)))
    : 5;

  const suggestedCategory: TestCategory | undefined = (
    LAB_CATEGORIES as readonly string[]
  ).includes(parsed.suggested_category || '')
    ? (parsed.suggested_category as TestCategory)
    : undefined;

  const rawFactors = extractRawFactorsFromParsed(parsed);

  return {
    test_type: parsed.test_type || 'آزمایش پزشکی',
    ...(suggestedCategory ? { suggested_category: suggestedCategory } : {}),
    ...(Array.isArray(parsed.test_categories)
      ? { test_categories: parsed.test_categories.filter(Boolean).map(String) }
      : {}),
    summary_fa: parsed.summary_fa || '',
    health_rating: {
      score: clampedScore,
      label: normalizeHealthLabel(parsed.health_rating?.label || 'متوسط'),
      reasoning:
        parsed.health_rating?.reasoning_fa ||
        parsed.health_rating?.reasoning ||
        '',
    },
    tags: tagMap,
    possible_reasons: (parsed.possible_reasons || []).slice(0, 3).map(String),
    factors: rawFactors
      .map((f) => ({
        name: String(f.name ?? f.test_name ?? f.factor ?? f.parameter ?? f.title ?? '').trim(),
        value: String(f.value ?? f.result ?? f.measured_value ?? '').trim(),
        unit: f.unit ? String(f.unit) : f.units ? String(f.units) : '',
        reference_range: String(
          f.reference_range ?? f.normal_range ?? f.ref_range ?? f.range ?? ''
        ),
        ...(typeof f.reference_min === 'number'
          ? { reference_min: f.reference_min }
          : {}),
        ...(typeof f.reference_max === 'number'
          ? { reference_max: f.reference_max }
          : {}),
        status: normalizeFactorStatus(
          String(f.status ?? f.flag ?? f.interpretation ?? '')
        ),
        ...(f.clinical_significance
          ? { clinical_significance: String(f.clinical_significance) }
          : {}),
        explanation_fa: String(
          f.explanation_fa ?? f.explanation ?? f.description_fa ?? ''
        ),
      }))
      .filter((f) => Boolean(f.name || f.value)),
  };
}

interface RawTrisomyJson {
  is_screening_report?: boolean;
  is_cfdna_report?: boolean;
  screening_method?: string | null;
  test_type?: string | null;
  test_categories?: string[];
  fetal_fraction_percent?: number | string | null;
  fetal_sex?: string | null;
  factors?: {
    maternal?: Record<string, unknown>;
    ultrasound?: Record<string, unknown>;
    biochemistry?: Array<Record<string, unknown>>;
    cfdna?: Record<string, unknown>;
    risk_basis_note?: string | null;
    calculation_software?: string | null;
    operator?: string | null;
  };
  overall_screening_classification?: {
    raw?: string | null;
    normalized?: string | null;
    source?: string | null;
    scope?: string | null;
  };
  items?: Array<{
    name?: string;
    background_risk_raw?: string | null;
    adjusted_risk_raw?: string | null;
    adjusted_risk_denominator?: number | string | null;
    risk_category_raw?: string | null;
    risk_category_source?: string | null;
    risk_category?: string | null;
    inconclusive?: boolean;
    explanation_fa?: string | null;
  }>;
  main_results?: Array<{
    condition?: string;
    disease_name?: string | null;
    background_risk_raw?: string | null;
    adjusted_risk_raw?: string | null;
    adjusted_risk_denominator?: number | string | null;
    risk_category_raw?: string | null;
    risk_category_source?: string | null;
    risk_category?: string;
    numeric_risk?: string | null;
    inconclusive?: boolean;
    explanation_fa?: string | null;
  }>;
  additional_results?: Array<{
    condition?: string;
    risk_category_raw?: string | null;
    risk_category?: string;
    explanation_fa?: string | null;
  }>;
  final_result?: string | null;
  inconclusive?: boolean;
  unreadable_fields?: string[];
  notes?: string[];
  summary_fa?: string;
  possible_reasons?: string[];
}

function parseOptionalNumber(raw: unknown): number | null {
  if (typeof raw === 'number' && Number.isFinite(raw)) {
    return Math.round(raw * 1000) / 1000;
  }
  if (typeof raw === 'string') {
    const normalized = raw
      .replace(/[۰-۹]/g, (d) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(d)))
      .replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)))
      .replace(/,/g, '')
      .trim();
    if (!normalized) return null;
    const match = normalized.match(/-?\d+(?:\.\d+)?/);
    if (!match) return null;
    const num = Number.parseFloat(match[0]);
    return Number.isFinite(num) ? Math.round(num * 1000) / 1000 : null;
  }
  return null;
}

function parseAdjustedDenominator(
  rawDenom: unknown,
  adjustedRiskRaw: string | null
): number | null {
  const fromField = parseOptionalNumber(rawDenom);
  if (fromField !== null && fromField > 0) return fromField;
  if (!adjustedRiskRaw) return null;
  const normalized = adjustedRiskRaw
    .replace(/[۰-۹]/g, (d) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(d)))
    .replace(/,/g, '')
    .trim();
  const match = normalized.match(/\d+(?:\.\d+)?\s*[:/]\s*(\d+(?:\.\d+)?)/);
  if (!match) return null;
  const denom = Number.parseFloat(match[1]);
  return Number.isFinite(denom) && denom > 0 ? denom : null;
}

function cleanOptionalString(raw: unknown): string | null {
  if (raw === null || raw === undefined) return null;
  const s = String(raw).trim();
  return s ? s : null;
}

function normalizeScreeningMethod(
  raw: unknown,
  hintText: string | null | undefined
): TrisomyScreeningMethod {
  const clean = String(raw ?? '')
    .trim()
    .toLowerCase();
  if (
    clean === 'cfdna' ||
    clean === 'combined_first_trimester' ||
    clean === 'quad_marker' ||
    clean === 'other'
  ) {
    return clean;
  }
  const hint = (hintText || '').toLowerCase();
  if (/cfdna|nipt|cell[- ]?free|سل‌فری|سل فری/.test(hint)) return 'cfdna';
  if (/quad|کواد/.test(hint)) return 'quad_marker';
  if (/nt|fmf|combined|double\s*marker|سه‌ماهه|سه ماهه|ترکیبی/.test(hint)) {
    return 'combined_first_trimester';
  }
  return 'other';
}

function normalizeFetalSex(raw: unknown): 'Female' | 'Male' | null {
  const val = String(raw ?? '').trim().toLowerCase();
  if (val === 'female' || val === 'xx' || val === 'دختر') return 'Female';
  if (val === 'male' || val === 'xy' || val === 'پسر') return 'Male';
  return null;
}

function riskToFactorStatus(risk: TrisomyRiskCategory): FactorStatus {
  if (risk === 'low_risk') return 'نرمال';
  if (risk === 'high_risk') return 'بالا';
  return 'ناشناخت';
}

function riskToHealthLabel(risk: TrisomyRiskCategory): HealthLabel {
  if (risk === 'low_risk') return 'عالی';
  if (risk === 'high_risk') return 'ضعیف';
  return 'متوسط';
}

function riskToPersianVerdict(risk: TrisomyRiskCategory): string {
  if (risk === 'low_risk') return 'منفی (کم‌خطر)';
  if (risk === 'high_risk') return 'مثبت (پرخطر)';
  if (risk === 'intermediate') return 'خطر متوسط (بینابینی)';
  return 'نامشخص';
}

function fixedItemExplanationFa(
  risk: TrisomyRiskCategory,
  source: TrisomyRiskSource,
  inconclusive: boolean
): string {
  if (inconclusive) {
    return 'نتیجه‌ی این مورد در گزارش نامشخص یا ناقص است.';
  }
  if (source === 'lab_label') {
    if (risk === 'low_risk') return 'آزمایشگاه این مورد را کم‌خطر اعلام کرده است.';
    if (risk === 'intermediate')
      return 'آزمایشگاه این مورد را در گروه خطر متوسط قرار داده است.';
    if (risk === 'high_risk') return 'آزمایشگاه این مورد را پرخطر اعلام کرده است.';
  }
  if (source === 'numeric_cutoff') {
    if (risk === 'low_risk') {
      return 'بر اساس ریسک تعدیل‌شده‌ی چاپ‌شده در گزارش و آستانه‌ی عددی تعریف‌شده در سیستم، این مورد کم‌خطر طبقه‌بندی شده است.';
    }
    if (risk === 'high_risk') {
      return 'بر اساس ریسک تعدیل‌شده‌ی چاپ‌شده در گزارش و آستانه‌ی عددی تعریف‌شده در سیستم، این مورد پرخطر طبقه‌بندی شده است.';
    }
  }
  return 'طبقه‌بندی این مورد در گزارش مشخص نشده است.';
}

function fixedSummaryFa(finalResult: TrisomyFinalResult): string {
  if (finalResult === 'negative') {
    return 'بر اساس اطلاعات گزارش، نتیجه‌ی غربالگری کم‌خطر ارزیابی شده است. این نتیجه جایگزین نظر پزشک نیست.';
  }
  if (finalResult === 'intermediate_risk') {
    return 'بر اساس اطلاعات گزارش، نتیجه‌ی غربالگری در گروه خطر متوسط قرار دارد. برای بررسی و تصمیم‌گیری درباره پیگیری‌های لازم با پزشک خود مشورت کنید.';
  }
  if (finalResult === 'positive') {
    return 'بر اساس اطلاعات گزارش، نتیجه‌ی غربالگری پرخطر ارزیابی شده است. لطفاً با پزشک خود مشورت کنید.';
  }
  return 'نتیجه‌ی گزارش مشخص یا کامل نیست و ممکن است نیاز به بررسی یا آزمایش مجدد باشد. لطفاً با پزشک خود مشورت کنید.';
}

function normalizeTrisomyResult(
  parsed: RawTrisomyJson,
  job: AnalysisJob,
  highRiskCutoff = 100
): AiAnalysisResult {
  if (parsed.is_screening_report === false || parsed.is_cfdna_report === false) {
    throw new Error(
      'متن استخراج‌شده مربوط به گزارش معتبر غربالگری بارداری و تریزومی نیست. لطفاً تصویر واضح برگه آزمایش را بارگذاری کنید.'
    );
  }

  const testType = cleanOptionalString(parsed.test_type) || job.trisomy_type || 'غربالگری بارداری و تریزومی';
  const screeningMethod = normalizeScreeningMethod(
    parsed.screening_method,
    `${testType} ${job.trisomy_type || ''}`
  );

  // Extract structured factors (new schema) + top-level fallbacks (legacy schema)
  const rawFactors = parsed.factors && typeof parsed.factors === 'object' ? parsed.factors : {};
  const rawMaternal =
    rawFactors.maternal && typeof rawFactors.maternal === 'object'
      ? rawFactors.maternal
      : undefined;
  const rawUltrasound =
    rawFactors.ultrasound && typeof rawFactors.ultrasound === 'object'
      ? rawFactors.ultrasound
      : undefined;
  const rawCfdna =
    rawFactors.cfdna && typeof rawFactors.cfdna === 'object'
      ? rawFactors.cfdna
      : undefined;
  const rawBiochem = Array.isArray(rawFactors.biochemistry)
    ? rawFactors.biochemistry
    : [];

  const rawFetalFraction =
    rawCfdna?.fetal_fraction_percent ??
    rawCfdna?.fetal_fraction_raw ??
    parsed.fetal_fraction_percent;
  const parsedFetalFraction = parseOptionalNumber(rawFetalFraction);
  const cleanFetalFraction =
    parsedFetalFraction !== null && parsedFetalFraction >= 0 && parsedFetalFraction <= 100
      ? Math.round(parsedFetalFraction * 100) / 100
      : null;

  const fetalSexRaw = cleanOptionalString(rawCfdna?.fetal_sex_raw ?? parsed.fetal_sex);
  const fetalSex = normalizeFetalSex(fetalSexRaw);

  const biochemistry: TrisomyBiochemistryFactor[] = rawBiochem
    .filter((b): b is Record<string, unknown> => Boolean(b && typeof b === 'object'))
    .map((b) => ({
      marker: String(b.marker || '').trim(),
      value_raw: cleanOptionalString(b.value_raw),
      value: parseOptionalNumber(b.value ?? b.value_raw),
      unit: cleanOptionalString(b.unit),
      mom_raw: cleanOptionalString(b.mom_raw),
      mom: parseOptionalNumber(b.mom ?? b.mom_raw),
      sample_date: cleanOptionalString(b.sample_date),
      equipment: cleanOptionalString(b.equipment),
      reference_range_raw: cleanOptionalString(b.reference_range_raw),
    }))
    .filter((b) => Boolean(b.marker));

  const extractedFactors: TrisomyExtractedFactors | undefined =
    rawMaternal ||
    rawUltrasound ||
    biochemistry.length > 0 ||
    rawCfdna ||
    rawFactors.risk_basis_note ||
    rawFactors.calculation_software ||
    rawFactors.operator
      ? {
          maternal: rawMaternal
            ? {
                age_years: parseOptionalNumber(rawMaternal.age_years),
                weight_kg: parseOptionalNumber(rawMaternal.weight_kg),
                height_raw: cleanOptionalString(rawMaternal.height_raw),
                race_origin_raw: cleanOptionalString(rawMaternal.race_origin_raw),
                parity:
                  rawMaternal.parity !== undefined && rawMaternal.parity !== null
                    ? (rawMaternal.parity as string | number)
                    : null,
                smoking:
                  rawMaternal.smoking !== undefined && rawMaternal.smoking !== null
                    ? (rawMaternal.smoking as string | boolean)
                    : null,
                diabetes:
                  rawMaternal.diabetes !== undefined && rawMaternal.diabetes !== null
                    ? (rawMaternal.diabetes as string | boolean)
                    : null,
                mother_had_preeclampsia:
                  rawMaternal.mother_had_preeclampsia !== undefined &&
                  rawMaternal.mother_had_preeclampsia !== null
                    ? (rawMaternal.mother_had_preeclampsia as string | boolean)
                    : null,
                conception_method: cleanOptionalString(rawMaternal.conception_method),
              }
            : undefined,
          ultrasound: rawUltrasound
            ? {
                gestational_age_raw: cleanOptionalString(rawUltrasound.gestational_age_raw),
                gestational_weeks: parseOptionalNumber(rawUltrasound.gestational_weeks),
                gestational_days: parseOptionalNumber(rawUltrasound.gestational_days),
                dating_method: cleanOptionalString(rawUltrasound.dating_method),
                crl_mm: parseOptionalNumber(rawUltrasound.crl_mm),
                nt_mm: parseOptionalNumber(rawUltrasound.nt_mm),
                fetal_heart_rate_bpm: parseOptionalNumber(rawUltrasound.fetal_heart_rate_bpm),
                fetal_heart_activity: cleanOptionalString(rawUltrasound.fetal_heart_activity),
                other: Array.isArray(rawUltrasound.other)
                  ? rawUltrasound.other.filter(Boolean).map(String)
                  : [],
              }
            : undefined,
          biochemistry,
          cfdna: rawCfdna
            ? {
                fetal_fraction_raw: cleanOptionalString(rawCfdna.fetal_fraction_raw),
                fetal_fraction_percent: cleanFetalFraction,
                fetal_sex_raw: fetalSexRaw,
              }
            : undefined,
          risk_basis_note: cleanOptionalString(rawFactors.risk_basis_note),
          calculation_software: cleanOptionalString(rawFactors.calculation_software),
          operator: cleanOptionalString(rawFactors.operator),
        }
      : undefined;

  const resolvedConditions = new Set<string>();
  const hasNewItems = Array.isArray(parsed.items);

  const mainResults: TrisomyMainResult[] = hasNewItems
    ? (parsed.items || [])
        .filter((item) => item && typeof item === 'object' && String(item.name || '').trim())
        .map((item) => {
          const condition = String(item.name || '').trim();
          const bgRiskRaw = cleanOptionalString(item.background_risk_raw);
          const adjRiskRaw = cleanOptionalString(item.adjusted_risk_raw);
          const adjDenom = parseAdjustedDenominator(
            item.adjusted_risk_denominator,
            adjRiskRaw
          );
          const rawRisk = cleanOptionalString(item.risk_category_raw);
          const itemInconclusive = Boolean(item.inconclusive);

          const modelPrimaryRisk = normalizeTrisomyRiskString(item.risk_category);
          const risk = resolveTrisomyRowRisk(
            {
              risk_category: item.risk_category,
              risk_category_raw: rawRisk,
              adjusted_risk_raw: adjRiskRaw,
              adjusted_risk_denominator: adjDenom,
              inconclusive: itemInconclusive,
            },
            highRiskCutoff
          );

          if (risk !== 'unclear') {
            resolvedConditions.add(condition);
          }

          const rawSource = String(item.risk_category_source ?? '').trim();
          let source: TrisomyRiskSource = 'not_reported';
          if (normalizeTrisomyRiskString(rawRisk) !== 'unclear') {
            source = 'lab_label';
          } else if (
            rawSource === 'lab_label' &&
            modelPrimaryRisk !== 'unclear' &&
            risk === modelPrimaryRisk
          ) {
            source = 'lab_label';
          } else if (risk !== 'unclear' && (adjRiskRaw || adjDenom)) {
            source = 'numeric_cutoff';
          }

          const explanationFa =
            modelPrimaryRisk === risk && cleanOptionalString(item.explanation_fa)
              ? String(item.explanation_fa).trim()
              : fixedItemExplanationFa(risk, source, itemInconclusive);

          return {
            condition,
            disease_name: null,
            background_risk_raw: bgRiskRaw,
            adjusted_risk_raw: adjRiskRaw,
            adjusted_risk_denominator: adjDenom,
            risk_category_raw: rawRisk,
            risk_category_source: source,
            risk_category: risk,
            numeric_risk: adjRiskRaw,
            inconclusive: itemInconclusive,
            explanation_fa: explanationFa,
          };
        })
    : (parsed.main_results || []).map((item) => {
        const condition = String(item.condition || '').trim() || 'شاخص غربالگری';
        const rawRisk = cleanOptionalString(item.risk_category_raw);
        const adjRiskRaw = cleanOptionalString(item.adjusted_risk_raw ?? item.numeric_risk);
        const adjDenom = parseAdjustedDenominator(
          item.adjusted_risk_denominator,
          adjRiskRaw
        );
        const itemInconclusive = Boolean(item.inconclusive);
        const modelPrimaryRisk = normalizeTrisomyRiskString(item.risk_category);
        const risk = resolveTrisomyRowRisk(
          {
            risk_category: item.risk_category,
            risk_category_raw: rawRisk,
            numeric_risk: adjRiskRaw,
            adjusted_risk_denominator: adjDenom,
            inconclusive: itemInconclusive,
          },
          highRiskCutoff
        );
        if (risk !== 'unclear') {
          resolvedConditions.add(condition);
        }

        const source: TrisomyRiskSource =
          normalizeTrisomyRiskString(rawRisk) !== 'unclear'
            ? 'lab_label'
            : risk !== 'unclear' && (adjRiskRaw || adjDenom)
              ? 'numeric_cutoff'
              : 'not_reported';

        const explanationFa =
          modelPrimaryRisk === 'unclear' && risk !== 'unclear'
            ? fixedItemExplanationFa(risk, source, itemInconclusive)
            : cleanOptionalString(item.explanation_fa) ||
              fixedItemExplanationFa(risk, source, itemInconclusive);

        return {
          condition,
          disease_name: cleanOptionalString(item.disease_name),
          background_risk_raw: cleanOptionalString(item.background_risk_raw),
          adjusted_risk_raw: adjRiskRaw,
          adjusted_risk_denominator: adjDenom,
          risk_category_raw: rawRisk,
          risk_category_source: source,
          risk_category: risk,
          numeric_risk: adjRiskRaw,
          inconclusive: itemInconclusive,
          explanation_fa: explanationFa,
        };
      });

  const additionalResults: TrisomyAdditionalResult[] = (
    parsed.additional_results || []
  ).map((item) => {
    const condition = String(item.condition || '').trim() || 'مورد تکمیلی';
    const rawRisk = cleanOptionalString(item.risk_category_raw);
    const modelPrimaryRisk = normalizeTrisomyRiskString(item.risk_category);
    const risk = resolveTrisomyRowRisk(
      {
        risk_category: item.risk_category,
        risk_category_raw: rawRisk,
      },
      highRiskCutoff
    );
    if (risk !== 'unclear') {
      resolvedConditions.add(condition);
    }

    return {
      condition,
      risk_category_raw: rawRisk,
      risk_category: risk,
      explanation_fa:
        modelPrimaryRisk === 'unclear' && risk !== 'unclear'
          ? fixedItemExplanationFa(risk, 'lab_label', false)
          : cleanOptionalString(item.explanation_fa) ||
            fixedItemExplanationFa(risk, 'lab_label', false),
    };
  });

  // Normalize overall_screening_classification
  const rawOverall = parsed.overall_screening_classification;
  let overallClassification: TrisomyOverallClassification | undefined;
  if (rawOverall && typeof rawOverall === 'object') {
    const overallRawText = cleanOptionalString(rawOverall.raw);
    const normFromField = normalizeTrisomyRiskString(rawOverall.normalized);
    const normFromRaw = normalizeTrisomyRiskString(overallRawText);
    const resolvedOverallRisk =
      normFromField !== 'unclear' ? normFromField : normFromRaw;
    const mappedOverallNorm: TrisomyOverallClassification['normalized'] =
      resolvedOverallRisk === 'high_risk'
        ? 'high_risk'
        : resolvedOverallRisk === 'intermediate'
          ? 'intermediate_risk'
          : resolvedOverallRisk === 'low_risk'
            ? 'low_risk'
            : 'not_specified';

    const rawSrc = String(rawOverall.source ?? '').trim();
    const overallSource: TrisomyOverallClassification['source'] =
      rawSrc === 'explicit_report_label' ||
      rawSrc === 'numeric_cutoff' ||
      rawSrc === 'not_reported'
        ? rawSrc
        : overallRawText && mappedOverallNorm !== 'not_specified'
          ? 'explicit_report_label'
          : 'not_reported';

    overallClassification = {
      raw: overallRawText,
      normalized: mappedOverallNorm,
      source: overallSource,
      scope: cleanOptionalString(rawOverall.scope) || 'overall',
    };
  }

  const rawUnreadableFields = (parsed.unreadable_fields || [])
    .filter(Boolean)
    .map(String);
  const unreadableFields = filterApplicableUnreadableFields(rawUnreadableFields, {
    testType,
    trisomyType: job.trisomy_type,
    fetalFractionPercent: cleanFetalFraction,
    screeningMethod,
    resolvedConditions,
  });
  const notes = (parsed.notes || []).filter(Boolean).map(String);

  // Downstream deterministic computation
  const allRisks = [...mainResults, ...additionalResults].map(
    (r) => r.risk_category
  );
  const highCount = allRisks.filter((r) => r === 'high_risk').length;
  const intermediateCount = allRisks.filter((r) => r === 'intermediate').length;
  const unclearCount = allRisks.filter((r) => r === 'unclear').length;
  const anyRowInconclusive = mainResults.some((r) => r.inconclusive);
  const lowFetalFraction =
    cleanFetalFraction !== null && cleanFetalFraction < 4.0;

  const overallNorm = overallClassification?.normalized;
  let finalResult: TrisomyFinalResult = 'not_specified';
  if (overallNorm === 'high_risk' || highCount > 0) {
    finalResult = 'positive';
  } else if (overallNorm === 'intermediate_risk' || intermediateCount > 0) {
    finalResult = 'intermediate_risk';
  } else if (overallNorm === 'low_risk') {
    finalResult =
      parsed.inconclusive || anyRowInconclusive || lowFetalFraction
        ? 'not_specified'
        : 'negative';
  } else if (
    allRisks.length > 0 &&
    unclearCount === 0 &&
    !parsed.inconclusive &&
    !anyRowInconclusive &&
    !lowFetalFraction
  ) {
    finalResult = 'negative';
  } else if (
    parsed.final_result === 'negative' ||
    parsed.final_result === 'intermediate_risk' ||
    parsed.final_result === 'positive' ||
    parsed.final_result === 'not_specified'
  ) {
    finalResult = parsed.final_result;
  }

  const topInconclusive =
    Boolean(parsed.inconclusive) ||
    anyRowInconclusive ||
    (finalResult === 'not_specified' && allRisks.length === 0);

  const trisomyDetails: TrisomyDetails = {
    is_cfdna_report: screeningMethod === 'cfdna' || !hasNewItems,
    is_screening_report: true,
    screening_method: screeningMethod,
    fetal_fraction_percent: cleanFetalFraction,
    fetal_sex: fetalSex,
    overall_screening_classification: overallClassification,
    final_result: finalResult,
    inconclusive: topInconclusive,
    factors: extractedFactors,
    main_results: mainResults,
    additional_results: additionalResults,
    unreadable_fields: unreadableFields,
    notes,
  };

  let score = 10;
  let label: HealthLabel = 'عالی';
  let reasoning =
    'بر اساس اطلاعات گزارش، نتیجه‌ی غربالگری کم‌خطر ارزیابی شده است.';

  if (finalResult === 'positive') {
    score = 2;
    label = 'ضعیف';
    reasoning =
      highCount > 0
        ? `نتیجه غربالگری پرخطر است (${highCount} مورد پرخطر)؛ این آزمایش صرفاً غربالگری است و بررسی تخصصی پزشک ضروری است.`
        : 'نتیجه کلی غربالگری پرخطر گزارش شده است؛ بررسی تخصصی پزشک ضروری است.';
  } else if (finalResult === 'intermediate_risk') {
    score = 6;
    label = 'متوسط';
    reasoning =
      'نتیجه غربالگری در گروه خطر متوسط (Intermediate) قرار دارد؛ مشاوره با پزشک توصیه می‌شود.';
  } else if (
    finalResult === 'not_specified' ||
    topInconclusive ||
    lowFetalFraction
  ) {
    score = 5;
    label = 'متوسط';
    reasoning = lowFetalFraction
      ? 'کسر جنینی (Fetal Fraction) پایین‌تر از ۴٪ گزارش شده و ممکن است نیازمند بررسی یا نمونه‌گیری مجدد باشد.'
      : 'بخشی از اطلاعات برگه نامشخص یا ناقص است و نیاز به مرور مستقیم برگه چاپی با پزشک دارد.';
  } else if (notes.length > 0 || unreadableFields.length > 0) {
    score = 9;
    label = 'عالی';
    reasoning =
      'نتایج غربالگری کم‌خطر گزارش شده‌اند و یادداشت‌های تکمیلی برگه نیز جهت اطلاع ثبت گردیده است.';
  }

  const tags: Record<string, HealthLabel> = {};
  for (const row of mainResults.slice(0, 4)) {
    tags[row.condition] = riskToHealthLabel(row.risk_category);
  }
  if (cleanFetalFraction !== null) {
    tags['کسر جنینی'] = lowFetalFraction ? 'متوسط' : 'عالی';
  }

  const factors: LabFactor[] = [];
  if (cleanFetalFraction !== null) {
    factors.push({
      name: 'Fetal Fraction (cfDNA)',
      value: String(cleanFetalFraction),
      unit: '%',
      reference_range: '>= 4.0 %',
      reference_min: 4.0,
      reference_max: 100,
      status: lowFetalFraction ? 'پایین' : 'نرمال',
      clinical_significance: lowFetalFraction ? 'mild' : 'normal',
      explanation_fa: lowFetalFraction
        ? 'درصد DNA آزاد جنینی کمتر از ۴ درصد است و در یادداشت‌های گزارش ثبت شده است.'
        : 'درصد DNA آزاد جنینی گزارش‌شده در برگه آزمایش.',
    });
  }

  for (const row of mainResults) {
    const labelWithDisease = row.disease_name
      ? `${row.condition} (${row.disease_name})`
      : row.condition;
    const verdictLabel = riskToPersianVerdict(row.risk_category);
    const refDetails = [
      row.adjusted_risk_raw ? `ریسک تعدیل‌شده: ${row.adjusted_risk_raw}` : '',
      row.background_risk_raw ? `ریسک پایه: ${row.background_risk_raw}` : '',
      row.risk_category_raw ? `گزارش برگه: ${row.risk_category_raw}` : '',
    ]
      .filter(Boolean)
      .join(' · ');
    factors.push({
      name: labelWithDisease,
      value: verdictLabel,
      unit: '',
      reference_range: refDetails || '—',
      status: riskToFactorStatus(row.risk_category),
      clinical_significance:
        row.risk_category === 'high_risk'
          ? 'major'
          : row.risk_category === 'intermediate' || row.risk_category === 'unclear'
            ? 'borderline'
            : 'normal',
      explanation_fa:
        row.explanation_fa ||
        fixedItemExplanationFa(
          row.risk_category,
          row.risk_category_source || 'not_reported',
          Boolean(row.inconclusive)
        ),
    });
  }

  for (const row of additionalResults) {
    const verdictLabel = riskToPersianVerdict(row.risk_category);
    factors.push({
      name: `${row.condition} (بررسی تکمیلی)`,
      value: verdictLabel,
      unit: '',
      reference_range: row.risk_category_raw || '—',
      status: riskToFactorStatus(row.risk_category),
      clinical_significance:
        row.risk_category === 'high_risk'
          ? 'major'
          : row.risk_category === 'intermediate' || row.risk_category === 'unclear'
            ? 'borderline'
            : 'normal',
      explanation_fa:
        row.explanation_fa ||
        fixedItemExplanationFa(row.risk_category, 'lab_label', false),
    });
  }

  // Neutral inclusion of printed ultrasound & biochemical markers (no clinical judgment)
  if (extractedFactors?.ultrasound) {
    const us = extractedFactors.ultrasound;
    if (us.nt_mm !== null && us.nt_mm !== undefined) {
      factors.push({
        name: 'Nuchal Translucency (NT)',
        value: String(us.nt_mm),
        unit: 'mm',
        reference_range: 'مقدار ثبت‌شده در سونوگرافی',
        status: 'نرمال',
        clinical_significance: 'normal',
        explanation_fa: `اندازه شفافیت پشت گردن جنین (NT) برابر با ${us.nt_mm} میلی‌متر در برگه ثبت شده است.`,
      });
    }
    if (us.crl_mm !== null && us.crl_mm !== undefined) {
      factors.push({
        name: 'Crown-Rump Length (CRL)',
        value: String(us.crl_mm),
        unit: 'mm',
        reference_range: 'مقدار ثبت‌شده در سونوگرافی',
        status: 'نرمال',
        clinical_significance: 'normal',
        explanation_fa: `طول فرق سر تا نشیمنگاه جنین (CRL) برابر با ${us.crl_mm} میلی‌متر در برگه ثبت شده است.`,
      });
    }
  }

  for (const bio of biochemistry) {
    const rawValDisplay =
      bio.value_raw || (bio.value !== null ? String(bio.value) : '');
    const unitStr = bio.unit || '';
    const unitAlreadyInVal =
      Boolean(unitStr) &&
      rawValDisplay.toLowerCase().includes(unitStr.toLowerCase());
    const cleanValUnit = rawValDisplay ? (unitAlreadyInVal ? '' : unitStr) : 'MoM';
    const rawMom = bio.mom_raw || (bio.mom !== null ? String(bio.mom) : '');
    const momPart = rawMom
      ? rawMom.toLowerCase().includes('mom')
        ? rawMom
        : `${rawMom} MoM`
      : '';
    const refPart = [momPart, bio.reference_range_raw || '']
      .filter(Boolean)
      .join(' · ');
    if (rawValDisplay || momPart) {
      factors.push({
        name: bio.marker,
        value: rawValDisplay || rawMom,
        unit: cleanValUnit,
        reference_range: refPart || 'مقدار بیوشیمیایی گزارش‌شده',
        status: 'نرمال',
        clinical_significance: 'normal',
        explanation_fa: `مقدار ${bio.marker} مطابق برگه آزمایش${
          rawValDisplay ? ` (${rawValDisplay}${cleanValUnit ? ` ${cleanValUnit}` : ''})` : ''
        }${momPart ? ` با ${momPart}` : ''} ثبت شده است.`,
      });
    }
  }

  if (fetalSex) {
    factors.push({
      name: 'Fetal Sex (جنسیت جنین)',
      value: fetalSex === 'Female' ? 'Female (دختر)' : 'Male (پسر)',
      unit: '',
      reference_range: 'گزارش برگه',
      status: 'نرمال',
      clinical_significance: 'normal',
      explanation_fa: `جنسیت درج‌شده در گزارش برگه آزمایش «${
        fetalSex === 'Female' ? 'دختر' : 'پسر'
      }» است.`,
    });
  }

  const modelFinalResult = parsed.final_result;
  const summaryFa =
    modelFinalResult === finalResult && cleanOptionalString(parsed.summary_fa)
      ? String(parsed.summary_fa).trim()
      : fixedSummaryFa(finalResult);

  return {
    test_type: testType,
    suggested_category: 'غربالگری بارداری و تریزومی',
    test_categories:
      Array.isArray(parsed.test_categories) && parsed.test_categories.length > 0
        ? parsed.test_categories.filter(Boolean).map(String)
        : ['غربالگری تریزومی'],
    summary_fa: summaryFa,
    health_rating: {
      score,
      label,
      reasoning,
    },
    tags,
    possible_reasons: Array.isArray(parsed.possible_reasons)
      ? parsed.possible_reasons.slice(0, 3).map(String)
      : [],
    factors,
    trisomy_details: trisomyDetails,
  };
}

const DEBUG_DIR = path.resolve(process.cwd(), 'data', 'debug');

function saveLlmDebugResponse(
  jobId: string,
  payload: {
    status: number;
    endpointUrl: string;
    model: string;
    contentType: string;
    elapsedMs: number;
    rawBody: string;
    extractedContent?: string | null;
    errorNote?: string;
  }
): string | null {
  try {
    if (!fs.existsSync(DEBUG_DIR)) {
      fs.mkdirSync(DEBUG_DIR, { recursive: true });
    }
    const safeJob = (jobId || 'unknown').replace(/[^a-zA-Z0-9_-]/g, '_');
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const filePath = path.join(DEBUG_DIR, `llm-${safeJob}-${stamp}.txt`);
    const latestPath = path.join(DEBUG_DIR, 'llm-last-response.txt');
    const report = [
      `timestamp: ${new Date().toISOString()}`,
      `jobId: ${jobId}`,
      `status: ${payload.status}`,
      `endpointUrl: ${payload.endpointUrl}`,
      `model: ${payload.model}`,
      `contentType: ${payload.contentType}`,
      `elapsedMs: ${payload.elapsedMs}`,
      `rawLength: ${payload.rawBody.length}`,
      ...(payload.errorNote ? [`errorNote: ${payload.errorNote}`] : []),
      '',
      '=== RAW HTTP RESPONSE BODY ===',
      payload.rawBody,
      '',
      ...(payload.extractedContent != null
        ? ['=== EXTRACTED ASSISTANT CONTENT ===', payload.extractedContent, '']
        : []),
    ].join('\n');

    fs.writeFileSync(filePath, report, 'utf-8');
    fs.writeFileSync(latestPath, report, 'utf-8');
    return filePath;
  } catch (writeErr) {
    console.error('[LabPoc:AI] Failed to save LLM debug response file ->', writeErr);
    return null;
  }
}

async function callOpenAiJsonCompletion(
  promptText: string,
  settings: LlmSettings,
  systemInstruction = 'Return ONLY valid JSON without markdown code fences or extra prose. Never put unescaped double quotes (") inside JSON string values; use «...» or single quotes instead.',
  jobId = 'unknown'
): Promise<unknown> {
  const { baseUrl, apiKey, analysisModel } = resolveProviderCredentials(settings);
  const endpointUrl = buildOpenAiEndpoint(baseUrl, '/chat/completions');
  const started = Date.now();

  const configuredMaxTokens = Number(process.env.LLM_MAX_TOKENS);
  const maxTokens =
    Number.isFinite(configuredMaxTokens) && configuredMaxTokens > 0
      ? Math.round(configuredMaxTokens)
      : 3072;

  console.info('[LabPoc:AI] Sending completion request ->', {
    endpointUrl,
    model: analysisModel,
    temperature: settings.temperature,
    maxTokens,
    timeoutSeconds: settings.timeoutSeconds,
    hasApiKey: apiKey !== 'not-needed',
    promptChars: promptText.length,
  });

  const controller = new AbortController();
  const timer = setTimeout(
    () => controller.abort(),
    Math.max(10, settings.timeoutSeconds) * 1000
  );

  const sendCompletion = async (includeMaxTokens: number | null) =>
    fetch(endpointUrl, {
      method: 'POST',
      signal: controller.signal,
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model: analysisModel,
        temperature: settings.temperature,
        stream: false,
        ...(includeMaxTokens ? { max_tokens: includeMaxTokens } : {}),
        messages: [
          { role: 'system', content: systemInstruction },
          { role: 'user', content: promptText },
        ],
        response_format: { type: 'json_object' },
      }),
    });

  try {
    let res = await sendCompletion(maxTokens);

    if (!res.ok && res.status === 400) {
      const errBody = await res.text().catch(() => '');
      const lowerErr = errBody.toLowerCase();
      if (
        lowerErr.includes('max_tokens') ||
        lowerErr.includes('max_completion_tokens') ||
        lowerErr.includes('context')
      ) {
        console.warn('[LabPoc:AI] Provider rejected max_tokens, retrying with compatible payload ->', {
          status: res.status,
          body: errBody.slice(0, 300),
        });
        res = await sendCompletion(lowerErr.includes('context') ? 1536 : null);
      } else {
        const elapsedMs = Date.now() - started;
        const savedPath = saveLlmDebugResponse(jobId, {
          status: res.status,
          endpointUrl,
          model: analysisModel,
          contentType: res.headers.get('content-type') || '',
          elapsedMs,
          rawBody: errBody,
          errorNote: `HTTP ${res.status}`,
        });
        console.error('[LabPoc:AI] HTTP error from LLM ->', {
          status: res.status,
          endpointUrl,
          model: analysisModel,
          elapsedMs,
          savedPath,
          body: errBody.slice(0, 800),
        });
        recordSystemLog({
          level: 'error',
          source: 'llm',
          jobId,
          statusCode: res.status,
          durationMs: elapsedMs,
          message: `خطای HTTP ${res.status} از سرور مدل (${analysisModel})`,
          details: {
            endpointUrl,
            model: analysisModel,
            apiKeyEnvVar: settings.apiKeyEnvVar || 'LLM_API_KEY',
            hasApiKey: apiKey !== 'not-needed',
            statusCode: res.status,
            responseBody: errBody.slice(0, 1200),
            savedPath,
          },
        });
        throw new Error(`خطا در ارتباط با سرور مدل (${res.status})`);
      }
    }

    if (!res.ok) {
      const errBody = await res.text().catch(() => '');
      const elapsedMs = Date.now() - started;
      const savedPath = saveLlmDebugResponse(jobId, {
        status: res.status,
        endpointUrl,
        model: analysisModel,
        contentType: res.headers.get('content-type') || '',
        elapsedMs,
        rawBody: errBody,
        errorNote: `HTTP ${res.status}`,
      });
      console.error('[LabPoc:AI] HTTP error from LLM ->', {
        status: res.status,
        endpointUrl,
        model: analysisModel,
        elapsedMs,
        savedPath,
        body: errBody.slice(0, 800),
      });
      recordSystemLog({
        level: 'error',
        source: 'llm',
        jobId,
        statusCode: res.status,
        durationMs: elapsedMs,
        message: `خطای HTTP ${res.status} از سرور مدل (${analysisModel})`,
        details: {
          endpointUrl,
          model: analysisModel,
          apiKeyEnvVar: settings.apiKeyEnvVar || 'LLM_API_KEY',
          hasApiKey: apiKey !== 'not-needed',
          statusCode: res.status,
          responseBody: errBody.slice(0, 1200),
          savedPath,
        },
      });
      throw new Error(`خطا در ارتباط با سرور مدل (${res.status})`);
    }

    const rawBody = await res.text();
    const contentType = res.headers.get('content-type') || '';
    const elapsedMs = Date.now() - started;

    let content: string | null = null;
    let finishReason: string | null = null;
    try {
      const extracted = extractAssistantContentFromEnvelope(rawBody, contentType);
      content = extracted.content;
      finishReason = extracted.finishReason;
    } catch (envErr) {
      const savedPath = saveLlmDebugResponse(jobId, {
        status: res.status,
        endpointUrl,
        model: analysisModel,
        contentType,
        elapsedMs,
        rawBody,
        errorNote: envErr instanceof Error ? envErr.message : String(envErr),
      });
      console.error('[LabPoc:AI] Envelope parse failed ->', {
        savedPath,
        rawLength: rawBody.length,
        head: rawBody.slice(0, 800),
        tail: rawBody.slice(-500),
      });
      throw envErr;
    }

    const savedPath = saveLlmDebugResponse(jobId, {
      status: res.status,
      endpointUrl,
      model: analysisModel,
      contentType,
      elapsedMs,
      rawBody,
      extractedContent: content,
    });
    console.info('[LabPoc:AI] Raw LLM response saved ->', {
      savedPath,
      status: res.status,
      contentType,
      finishReason,
      rawLength: rawBody.length,
      elapsedMs,
    });

    if (finishReason === 'length') {
      console.warn('[LabPoc:AI] Model output stopped at finish_reason="length" (may be truncated) ->', {
        model: analysisModel,
        maxTokens,
        savedPath,
      });
    }

    if (!content) {
      console.error('[LabPoc:AI] Empty assistant content ->', {
        savedPath,
        contentType,
        rawLength: rawBody.length,
        rawSnippet: rawBody.slice(0, 800),
      });
      throw new Error('پاسخ معتبری از مدل دریافت نشد.');
    }

    const cleanedPreview = stripJsonFences(content);
    try {
      const { parsed, repaired } = parseLlmJsonContent(content);
      if (repaired) {
        console.warn('[LabPoc:AI] Recovered malformed LLM JSON via sanitization/repair ->', {
          model: analysisModel,
          savedPath,
          responseChars: content.length,
        });
      }
      console.info('[LabPoc:AI] Completion JSON parsed ->', {
        model: analysisModel,
        responseChars: content.length,
        elapsedMs: Date.now() - started,
      });
      return parsed;
    } catch (parseErr) {
      const errMsg = parseErr instanceof Error ? parseErr.message : String(parseErr);
      const posMatch = errMsg.match(/position\s+(\d+)/i);
      const pos = posMatch ? Number(posMatch[1]) : 0;
      console.error(
        '[LabPoc:AI] Failed to parse LLM JSON ->',
        {
          savedPath,
          finishReason,
          parseError: errMsg,
          aroundError: cleanedPreview.slice(Math.max(0, pos - 220), pos + 220),
          preview: cleanedPreview.slice(0, 600),
          tail: cleanedPreview.slice(-400),
        },
        parseErr
      );
      if (finishReason === 'length') {
        throw new Error(
          'پاسخ مدل به دلیل محدودیت سقف توکن خروجی (finish_reason=length) نیمه‌تمام قطع شد. لطفاً مدل قوی‌تر یا مقدار LLM_MAX_TOKENS بیشتری تنظیم کنید.'
        );
      }
      throw parseErr;
    }
  } catch (err) {
    if (err instanceof Error && err.name === 'AbortError') {
      console.error('[LabPoc:AI] Request aborted on timeout ->', {
        endpointUrl,
        model: analysisModel,
        timeoutSeconds: Math.max(10, settings.timeoutSeconds),
        elapsedMs: Date.now() - started,
      });
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

async function analyzeWithOpenAiCompatibleEndpoint(
  promptText: string,
  settings: LlmSettings,
  systemInstruction = 'Return ONLY valid JSON without markdown code fences or extra prose.',
  jobId = 'unknown'
): Promise<AiAnalysisResult> {
  const parsed = (await callOpenAiJsonCompletion(
    promptText,
    settings,
    systemInstruction,
    jobId
  )) as RawParsedAiJson;
  return normalizeParsedAiResult(parsed);
}

function handlePipelineError(
  jobId: string,
  err: unknown,
  broadcast: BroadcastFn
): void {
  const rawMsg =
    err instanceof Error ? err.message : 'خطای غیرمنتظره در پردازش آزمایش';
  let friendlyMsg = rawMsg;
  if (
    rawMsg.includes('API_KEY_INVALID') ||
    rawMsg.includes('401') ||
    rawMsg.includes('403')
  ) {
    friendlyMsg =
      'کلید دسترسی سرویس هوش مصنوعی یا OCR معتبر نیست. لطفاً متغیر محیطی مربوطه روی سرور را بررسی کنید.';
  } else if (
    rawMsg.includes('429') ||
    rawMsg.includes('RESOURCE_EXHAUSTED')
  ) {
    friendlyMsg =
      'سهمیه درخواست سرویس موقتاً تکمیل شده است. لطفاً کمی بعد دوباره تلاش کنید.';
  } else if (
    (err instanceof Error && err.name === 'AbortError') ||
    rawMsg.includes('AbortError') ||
    rawMsg.includes('This operation was aborted')
  ) {
    friendlyMsg =
      'زمان انتظار پاسخ از سرور به پایان رسید (Timeout).';
  }

  console.error('[LabPoc:PipelineError]', { jobId, rawMsg, friendlyMsg });
  console.error(err);
  recordSystemLog({
    level: 'error',
    source: 'pipeline',
    jobId,
    message: friendlyMsg,
    details: { rawError: rawMsg },
    traceback: err instanceof Error ? err.stack : undefined,
  });

  const failedJob = updateJobRecord(jobId, (prev) => ({
    ...prev,
    status: 'failed',
    stage: 'failed',
    error_message: friendlyMsg,
  }));

  if (failedJob) {
    broadcast(jobId, {
      type: 'job:failed',
      job: failedJob,
      message: friendlyMsg,
    });
  }
}

async function executeAiAnalysisPhase(
  jobId: string,
  settings: LlmSettings,
  broadcast: BroadcastFn
): Promise<void> {
  const current = getJob(jobId);
  if (!current) return;

  const combinedOcrText = (current.ocr_text || '').trim();
  if (!combinedOcrText) {
    throw new Error(
      'متن استخراج‌شده خالی است. لطفاً پیش از تحلیل متن آزمایش را وارد یا اصلاح کنید.'
    );
  }

  // Step 1: Validating data
  let job = updateJobRecord(jobId, (prev) => ({
    ...prev,
    status: 'processing',
    stage: 'ai_validating',
    progress: 60,
    error_message: null,
  }))!;
  broadcast(jobId, {
    type: 'ai:step',
    job,
    message: 'اعتبارسنجی داده‌ها و ساختار متن استخراج‌شده...',
  });

  await new Promise((r) => setTimeout(r, 350));

  // Step 2: Matching reference ranges
  job = updateJobRecord(jobId, (prev) => ({
    ...prev,
    stage: 'ai_matching',
    progress: 75,
  }))!;
  broadcast(jobId, {
    type: 'ai:step',
    job,
    message: 'تطبیق مقادیر با محدوده مرجع آزمایشگاهی...',
  });

  await new Promise((r) => setTimeout(r, 350));

  // Step 3: Generating clinical insights
  job = updateJobRecord(jobId, (prev) => ({
    ...prev,
    stage: 'ai_insights',
    progress: 88,
  }))!;
  broadcast(jobId, {
    type: 'ai:step',
    job,
    message: 'تولید تحلیل هوشمند و توضیحات ساده به زبان فارسی...',
  });

  const isTrisomyJob =
    job.category === 'غربالگری بارداری و تریزومی' ||
    Boolean(job.trisomy_type);

  console.info('[LabPoc:Pipeline] Starting AI analysis phase ->', {
    jobId,
    category: job.category,
    isTrisomyJob,
    ocrChars: combinedOcrText.length,
    provider: settings.provider,
    model: settings.llmModel,
  });

  let aiResult: AiAnalysisResult;
  if (isTrisomyJob) {
    const trisomyPrompt = renderTrisomyPromptTemplate(
      settings.trisomyPrompt,
      {
        title: job.title,
        trisomyType: job.trisomy_type,
        ocrText: combinedOcrText,
        highRiskCutoff: settings.trisomyHighRiskCutoff,
      }
    );
    const rawTrisomyJson = (await callOpenAiJsonCompletion(
      trisomyPrompt,
      settings,
      'You are a strict prenatal screening data-extraction assistant. Return ONLY valid JSON matching the requested schema. Never put unescaped double quotes (") inside JSON string values; use «...» or single quotes instead. Do not diagnose or invent values.',
      jobId
    )) as RawTrisomyJson;
    aiResult = normalizeTrisomyResult(
      rawTrisomyJson,
      job,
      settings.trisomyHighRiskCutoff
    );
  } else {
    const generalPrompt = renderGeneralPromptTemplate(
      settings.generalPrompt,
      {
        title: job.title,
        category: job.category,
        patientInfo: job.patient_context,
        labText: combinedOcrText,
      }
    );

    aiResult = await analyzeWithOpenAiCompatibleEndpoint(
      generalPrompt,
      settings,
      undefined,
      jobId
    );
    if (aiResult.factors.length === 0 && combinedOcrText.length >= 25) {
      try {
        const recParsed = (await callOpenAiJsonCompletion(
          `متن آزمایش:\n${combinedOcrText}`,
          settings,
          'detailed thinking off\n/no_think\nExtract EVERY lab test factor with a result from the text into {"factors": [{"name": "string", "value": "string", "unit": "string", "reference_range": "string", "status": "normal|high|low|unknown", "explanation_fa": "یک جمله ساده فارسی"}]}. Return ONLY valid JSON.',
          `${jobId}-rec`
        )) as RawParsedAiJson;
        const recNorm = normalizeParsedAiResult(recParsed);
        if (recNorm.factors.length > 0) {
          aiResult = { ...aiResult, factors: recNorm.factors };
        }
      } catch {
        // Fall through to OCR table parser
      }
      if (aiResult.factors.length === 0) {
        const heuristic = parseFactorsHeuristicallyFromOcr(combinedOcrText);
        if (heuristic.length > 0) {
          aiResult = { ...aiResult, factors: heuristic };
        }
      }
    }
  }

  const dartScore = Math.round((aiResult.health_rating.score / 2) * 10) / 10;

  job = updateJobRecord(jobId, (prev) => ({
    ...prev,
    status: 'done',
    stage: 'done',
    progress: 100,
    category:
      prev.category_auto && aiResult.suggested_category
        ? aiResult.suggested_category
        : prev.category,
    ai_result: aiResult,
    dart_health_score: dartScore,
    error_message: null,
  }))!;

  console.info('[LabPoc:Pipeline] AI analysis completed ->', {
    jobId,
    score: aiResult.health_rating.score,
    dartScore,
    factorsCount: aiResult.factors.length,
  });

  broadcast(jobId, { type: 'job:done', job });
}

export async function runAnalysisPipeline(
  jobId: string,
  broadcast: BroadcastFn
): Promise<void> {
  if (activeRuns.has(jobId)) {
    console.warn('[LabPoc:Pipeline] Ignoring duplicate runAnalysisPipeline call for active job', jobId);
    return;
  }
  activeRuns.add(jobId);

  try {
    const initial = getJob(jobId);
    if (!initial) {
      console.warn('[LabPoc:Pipeline] Job not found:', jobId);
      return;
    }

    const settings = getLlmSettings();
    const hasImagePages = initial.pages.length > 0;
    const preExistingOcr = initial.ocr_text?.trim() || '';
    const ocrEngineLabel = getOcrEngineLabelFa(settings);
    console.info('[LabPoc:Pipeline] Starting job pipeline ->', {
      jobId,
      title: initial.title,
      category: initial.category,
      ocrEngine: settings.ocrEngine,
      pagesCount: initial.pages.length,
    });

    let job = updateJobRecord(jobId, (prev) => ({
      ...prev,
      status: 'processing',
      stage: hasImagePages ? 'ocr' : 'ai_validating',
      progress: hasImagePages ? 10 : 60,
      current_page: 1,
      error_message: null,
      ocr_engine_label: ocrEngineLabel,
      ocr_text: hasImagePages ? '' : prev.ocr_text,
      ai_result: null,
      dart_health_score: null,
      pages: prev.pages.map((p) => ({
        ...p,
        status: 'pending',
        ocrText: undefined,
        skipReasonFa: undefined,
      })),
    }))!;

    broadcast(jobId, { type: 'job:snapshot', job });

    if (!hasImagePages && preExistingOcr) {
      await executeAiAnalysisPhase(jobId, settings, broadcast);
      return;
    }

    const extractedChunks: string[] = [];
    const totalPages = job.pages.length;

    for (let i = 0; i < totalPages; i++) {
      const pageNum = i + 1;
      const pageObj = job.pages[i];

      job = updateJobRecord(jobId, (prev) => ({
        ...prev,
        stage: 'ocr',
        current_page: pageNum,
        progress: Math.round(10 + (i / Math.max(1, totalPages)) * 40),
        pages: prev.pages.map((p) =>
          p.pageNumber === pageNum ? { ...p, status: 'processing' } : p
        ),
      }))!;
      broadcast(jobId, {
        type: 'ocr:page_started',
        job,
        pageNumber: pageNum,
        message: `صفحه ${pageNum} از ${totalPages} — استخراج با ${ocrEngineLabel}...`,
      });

      const filePath = path.join(UPLOADS_DIR, pageObj.filename);
      if (!fs.existsSync(filePath)) {
        job = updateJobRecord(jobId, (prev) => ({
          ...prev,
          pages: prev.pages.map((p) =>
            p.pageNumber === pageNum
              ? {
                  ...p,
                  status: 'skipped',
                  skipReasonFa: 'فایل تصویر در سرور یافت نشد.',
                }
              : p
          ),
        }))!;
        broadcast(jobId, {
          type: 'ocr:page_skipped',
          job,
          pageNumber: pageNum,
          message: 'فایل تصویر یافت نشد.',
        });
        continue;
      }

      const ocrResult = await extractPageOcrWithEngine(
        filePath,
        pageObj.mimeType,
        settings
      );

      const failsQualityGate =
        settings.skipBlurryPages &&
        (ocrResult.isBlurryOrUnreadable ||
          ocrResult.qualityScore < settings.minOcrQuality);

      const isInvalid =
        !ocrResult.isLabReport ||
        failsQualityGate ||
        !ocrResult.extractedText.trim();

      if (isInvalid) {
        const reason =
          ocrResult.skipReasonFa?.trim() ||
          (!ocrResult.isLabReport
            ? 'تصویر ارسالی مربوط به برگه آزمایش پزشکی نیست.'
            : 'کیفیت یا وضوح تصویر برای استخراج دقیق متن کافی نیست.');

        job = updateJobRecord(jobId, (prev) => ({
          ...prev,
          progress: Math.round(10 + ((i + 1) / Math.max(1, totalPages)) * 40),
          pages: prev.pages.map((p) =>
            p.pageNumber === pageNum
              ? {
                  ...p,
                  status: 'skipped',
                  qualityScore: ocrResult.qualityScore,
                  ocrText: ocrResult.extractedText.trim() || undefined,
                  skipReasonFa: reason,
                }
              : p
          ),
        }))!;
        broadcast(jobId, {
          type: 'ocr:page_skipped',
          job,
          pageNumber: pageNum,
          message: reason,
        });
      } else {
        extractedChunks.push(
          `--- صفحه ${pageNum} ---\n${ocrResult.extractedText.trim()}`
        );
        job = updateJobRecord(jobId, (prev) => ({
          ...prev,
          progress: Math.round(10 + ((i + 1) / Math.max(1, totalPages)) * 40),
          pages: prev.pages.map((p) =>
            p.pageNumber === pageNum
              ? {
                  ...p,
                  status: 'extracted',
                  qualityScore: ocrResult.qualityScore,
                  ocrText: ocrResult.extractedText.trim(),
                }
              : p
          ),
        }))!;
        broadcast(jobId, {
          type: 'ocr:page_completed',
          job,
          pageNumber: pageNum,
        });
      }
    }

    const combinedOcrText = extractedChunks.join('\n\n');

    // Pause for human-in-the-loop verification & editing before LLM analysis
    job = updateJobRecord(jobId, (prev) => ({
      ...prev,
      status: 'processing',
      stage: 'ocr_review',
      progress: 55,
      ocr_text: combinedOcrText,
      ocr_engine_label: ocrEngineLabel,
      error_message: null,
    }))!;

    console.info('[LabPoc:Pipeline] OCR stage finished; awaiting user review ->', {
      jobId,
      extractedPages: extractedChunks.length,
      totalPages,
      combinedChars: combinedOcrText.length,
    });

    broadcast(jobId, {
      type: 'ocr:review_ready',
      job,
      message: 'استخراج متن تکمیل شد. لطفاً متن را بررسی و در صورت نیاز اصلاح کنید.',
    });
  } catch (err) {
    handlePipelineError(jobId, err, broadcast);
  } finally {
    activeRuns.delete(jobId);
  }
}

export async function runAiAnalysisPipeline(
  jobId: string,
  broadcast: BroadcastFn
): Promise<void> {
  if (activeRuns.has(jobId)) {
    console.warn('[LabPoc:Pipeline] Ignoring duplicate runAiAnalysisPipeline call for active job', jobId);
    return;
  }
  activeRuns.add(jobId);

  try {
    const settings = getLlmSettings();
    await executeAiAnalysisPhase(jobId, settings, broadcast);
  } catch (err) {
    handlePipelineError(jobId, err, broadcast);
  } finally {
    activeRuns.delete(jobId);
  }
}

export function getSafeAnalysisSummary(job: AnalysisJob): string {
  return job.ai_result?.summary_fa ?? '';
}

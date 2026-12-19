import fs from 'fs';
import type {
  LlmSettings,
  OcrEngineMode,
  OcrModelDownloadPhase,
  OcrModelDownloadStatus,
  TestOcrResponse,
  TorchInstallPhase,
  TorchInstallStatus,
} from '../src/types/lab.ts';
import { buildOpenAiEndpoint, isSafeServiceHttpUrl } from './settingsStore.ts';

export interface OcrPageOutput {
  isLabReport: boolean;
  isBlurryOrUnreadable: boolean;
  qualityScore: number;
  skipReasonFa: string;
  extractedText: string;
}

export function getOcrEngineLabelFa(settings: LlmSettings): string {
  switch (settings.ocrEngine) {
    case 'azure_doc_intel':
      return 'Azure Document Intelligence';
    case 'google_vision':
      return 'Google Cloud Vision';
    case 'paddle_easy_ocr':
      return 'Granite Docling V2 (500M)';
    default:
      return `Vision LLM (${settings.ocrModel})`;
  }
}

function stripJsonFences(raw: string): string {
  const trimmed = raw.trim();
  if (trimmed.startsWith('```')) {
    return trimmed
      .replace(/^```(?:json)?\s*/i, '')
      .replace(/\s*```$/, '')
      .trim();
  }
  return trimmed;
}

function getTimeoutMs(settings: LlmSettings): number {
  return Math.max(10, settings.timeoutSeconds || 90) * 1000;
}

function getErrorCauseFields(err: unknown): {
  code?: string;
  hostname?: string;
} {
  if (!err || typeof err !== 'object') return {};
  const errObj = err as { code?: unknown; cause?: unknown };
  const cause =
    errObj.cause && typeof errObj.cause === 'object'
      ? (errObj.cause as { code?: unknown; hostname?: unknown })
      : null;
  const code =
    typeof cause?.code === 'string'
      ? cause.code
      : typeof errObj.code === 'string'
        ? errObj.code
        : undefined;
  const hostname =
    typeof cause?.hostname === 'string' ? cause.hostname : undefined;
  return { code, hostname };
}

function formatOcrNetworkError(
  err: unknown,
  engineLabel: string,
  targetUrl?: string
): { message: string; detail?: string } {
  if (err instanceof Error && err.name === 'AbortError') {
    return {
      message: `زمان انتظار برای پاسخ سرویس ${engineLabel} به پایان رسید.`,
      detail: targetUrl,
    };
  }

  const { code, hostname } = getErrorCauseFields(err);
  let resolvedHost = hostname;
  if (!resolvedHost && targetUrl) {
    try {
      resolvedHost = new URL(targetUrl).hostname;
    } catch {
      // ignore invalid URL
    }
  }

  if (code === 'ENOTFOUND') {
    const isDockerAlias =
      resolvedHost === 'ocr-service' || resolvedHost === 'host.docker.internal';
    return {
      message: isDockerAlias
        ? `نام میزبان «${resolvedHost}» فقط داخل شبکه Docker Compose قابل دسترس است. در اجرای مستقل از http://localhost:8866/ocr یا موتور Vision LLM استفاده کنید.`
        : `نام میزبان «${resolvedHost || targetUrl || engineLabel}» در شبکه پیدا نشد (خطای DNS).`,
      detail: targetUrl || resolvedHost,
    };
  }

  if (code === 'ECONNREFUSED') {
    return {
      message: `سرویس ${engineLabel} در آدرس تنظیم‌شده در حال اجرا نیست (اتصال رد شد).`,
      detail: targetUrl,
    };
  }

  if (code === 'ETIMEDOUT' || code === 'EHOSTUNREACH' || code === 'ECONNRESET') {
    return {
      message: `امکان برقراری ارتباط شبکه‌ای با ${engineLabel} وجود نداشت (${code}).`,
      detail: targetUrl,
    };
  }

  const rawMsg = err instanceof Error ? err.message : '';
  return {
    message:
      rawMsg && rawMsg !== 'fetch failed'
        ? `امکان برقراری ارتباط با موتور OCR وجود نداشت: ${rawMsg}`
        : `امکان برقراری ارتباط با سرویس ${engineLabel} وجود نداشت.`,
    detail: targetUrl,
  };
}

/* ============================================================================
 * 1. Azure Document Intelligence (prebuilt-layout / prebuilt-read)
 * ============================================================================ */

function buildAzureAnalyzeUrl(settings: LlmSettings): string {
  const endpoint = (settings.azureDocEndpoint || '').trim().replace(/\/+$/, '');
  if (!endpoint) {
    throw new Error(
      'آدرس Endpoint سرویس Azure Document Intelligence در تنظیمات وارد نشده است.'
    );
  }
  const modelId = settings.azureDocModelId || 'prebuilt-layout';
  const apiVersion = (settings.azureDocApiVersion || '2024-11-30').trim();
  const isLegacyFormRecognizer = apiVersion.startsWith('2023-');
  const routePrefix = isLegacyFormRecognizer
    ? 'formrecognizer'
    : 'documentintelligence';

  const url = new URL(
    `${endpoint}/${routePrefix}/documentModels/${encodeURIComponent(modelId)}:analyze`
  );
  url.searchParams.set('api-version', apiVersion);
  if (!isLegacyFormRecognizer) {
    url.searchParams.set(
      'outputContentFormat',
      settings.azureDocOutputFormat || 'markdown'
    );
  }
  if (settings.azureDocLocale?.trim()) {
    url.searchParams.set('locale', settings.azureDocLocale.trim());
  }
  return url.toString();
}

function buildAzureModelInfoUrl(settings: LlmSettings): string {
  const endpoint = (settings.azureDocEndpoint || '').trim().replace(/\/+$/, '');
  const modelId = settings.azureDocModelId || 'prebuilt-layout';
  const apiVersion = (settings.azureDocApiVersion || '2024-11-30').trim();
  const routePrefix = apiVersion.startsWith('2023-')
    ? 'formrecognizer'
    : 'documentintelligence';

  const url = new URL(
    `${endpoint}/${routePrefix}/documentModels/${encodeURIComponent(modelId)}`
  );
  url.searchParams.set('api-version', apiVersion);
  return url.toString();
}

function formatAzureTablesFallback(
  tables: Array<{
    rowCount?: number;
    columnCount?: number;
    cells?: Array<{
      rowIndex?: number;
      columnIndex?: number;
      content?: string;
    }>;
  }>
): string {
  const blocks: string[] = [];
  for (const table of tables) {
    const rowCount = table.rowCount || 0;
    const colCount = table.columnCount || 0;
    if (rowCount === 0 || colCount === 0 || !Array.isArray(table.cells)) continue;
    const grid: string[][] = Array.from({ length: rowCount }, () =>
      Array.from({ length: colCount }, () => '')
    );
    for (const cell of table.cells) {
      const r = cell.rowIndex ?? 0;
      const c = cell.columnIndex ?? 0;
      if (r < rowCount && c < colCount) {
        grid[r][c] = String(cell.content || '').replace(/\s+/g, ' ').trim();
      }
    }
    const lines = grid.map((row) => `| ${row.join(' | ')} |`);
    if (lines.length > 1) {
      const sep = `| ${Array.from({ length: colCount }, () => '---').join(' | ')} |`;
      lines.splice(1, 0, sep);
    }
    blocks.push(lines.join('\n'));
  }
  return blocks.join('\n\n');
}

async function extractWithAzureDocIntel(
  imageBuffer: Buffer,
  mimeType: string,
  settings: LlmSettings
): Promise<OcrPageOutput> {
  const envVar = settings.azureDocKeyEnvVar || 'AZURE_DOCUMENT_INTELLIGENCE_KEY';
  const apiKey = process.env[envVar]?.trim();
  if (!apiKey) {
    throw new Error(
      `کلید دسترسی Azure در متغیر محیطی ${envVar} روی سرور تنظیم نشده است.`
    );
  }

  const analyzeUrl = buildAzureAnalyzeUrl(settings);
  const timeoutMs = getTimeoutMs(settings);
  const deadline = Date.now() + timeoutMs;

  const submitController = new AbortController();
  const submitTimer = setTimeout(() => submitController.abort(), timeoutMs);

  let operationLocation = '';
  try {
    console.info('[LabPoc:OCR:Azure] Submitting page ->', {
      url: analyzeUrl,
      modelId: settings.azureDocModelId || 'prebuilt-layout',
      hasKey: Boolean(apiKey),
      bytes: imageBuffer.length,
    });
    const submitRes = await fetch(analyzeUrl, {
      method: 'POST',
      signal: submitController.signal,
      headers: {
        'Content-Type': 'application/json',
        'Ocp-Apim-Subscription-Key': apiKey,
      },
      body: JSON.stringify({
        base64Source: imageBuffer.toString('base64'),
      }),
    });

    if (!submitRes.ok) {
      const errText = await submitRes.text();
      console.error('[LabPoc:OCR:Azure] Submit failed ->', submitRes.status, errText.slice(0, 400));
      throw new Error(
        `خطا در ارسال تصویر به Azure Document Intelligence (${submitRes.status}): ${errText.slice(0, 200)}`
      );
    }

    operationLocation = submitRes.headers.get('operation-location') || '';
    if (!operationLocation) {
      throw new Error(
        'سرویس Azure هدر Operation-Location برای پیگیری نتیجه OCR برنگرداند.'
      );
    }
  } finally {
    clearTimeout(submitTimer);
  }

  // Poll until succeeded/failed or timeout
  while (Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 800));
    const remaining = Math.max(1000, deadline - Date.now());
    const pollController = new AbortController();
    const pollTimer = setTimeout(() => pollController.abort(), remaining);

    try {
      const pollRes = await fetch(operationLocation, {
        method: 'GET',
        signal: pollController.signal,
        headers: {
          'Ocp-Apim-Subscription-Key': apiKey,
        },
      });
      if (!pollRes.ok) {
        throw new Error(`خطا در دریافت نتیجه از Azure (${pollRes.status})`);
      }

      const pollData = (await pollRes.json()) as {
        status?: string;
        error?: { message?: string };
        analyzeResult?: {
          content?: string;
          pages?: Array<{
            words?: Array<{ confidence?: number }>;
          }>;
          tables?: Array<{
            rowCount?: number;
            columnCount?: number;
            cells?: Array<{
              rowIndex?: number;
              columnIndex?: number;
              content?: string;
            }>;
          }>;
        };
      };

      if (pollData.status === 'failed') {
        throw new Error(
          pollData.error?.message || 'پردازش OCR در سرویس Azure ناموفق بود.'
        );
      }

      if (pollData.status === 'succeeded') {
        const result = pollData.analyzeResult || {};
        let extractedText = (result.content || '').trim();

        // In plain text mode or if content lacks structured table pipes while tables exist, append Markdown tables
        if (
          settings.azureDocOutputFormat === 'text' &&
          Array.isArray(result.tables) &&
          result.tables.length > 0
        ) {
          const tableMd = formatAzureTablesFallback(result.tables);
          if (tableMd) {
            extractedText = extractedText
              ? `${extractedText}\n\n${tableMd}`
              : tableMd;
          }
        }

        const confidences: number[] = [];
        for (const page of result.pages || []) {
          for (const word of page.words || []) {
            if (typeof word.confidence === 'number') {
              confidences.push(word.confidence);
            }
          }
        }
        const avgConfidence =
          confidences.length > 0
            ? Math.round(
                (confidences.reduce((a, b) => a + b, 0) / confidences.length) *
                  100
              )
            : extractedText.length >= 20
              ? 88
              : 15;

        const tooShort = extractedText.length < 15;
        return {
          isLabReport: !tooShort,
          isBlurryOrUnreadable: tooShort || avgConfidence < 25,
          qualityScore: Math.max(0, Math.min(100, avgConfidence)),
          skipReasonFa: tooShort
            ? `متن خوانای کافی در تصویر یافت نشد (${mimeType}).`
            : '',
          extractedText,
        };
      }
    } finally {
      clearTimeout(pollTimer);
    }
  }

  throw new Error('زمان انتظار برای تکمیل پردازش OCR در Azure به پایان رسید.');
}

/* ============================================================================
 * 2. Google Cloud Vision (DOCUMENT_TEXT_DETECTION + Column Row Reconstruction)
 * ============================================================================ */

interface VisionVertex {
  x?: number;
  y?: number;
}

interface VisionSymbol {
  text?: string;
  confidence?: number;
  property?: {
    detectedBreak?: {
      type?: string;
    };
  };
}

interface VisionWord {
  confidence?: number;
  boundingBox?: { vertices?: VisionVertex[] };
  symbols?: VisionSymbol[];
}

interface VisionFullTextAnnotation {
  text?: string;
  pages?: Array<{
    confidence?: number;
    blocks?: Array<{
      paragraphs?: Array<{
        words?: VisionWord[];
      }>;
    }>;
  }>;
}

interface PositionedWord {
  text: string;
  minX: number;
  maxX: number;
  midY: number;
  height: number;
  confidence: number;
}

function isPredominantlyRtl(text: string): boolean {
  const rtlChars = (text.match(/[\u0600-\u06FF\u0750-\u077F\uFB50-\uFDFF\uFE70-\uFEFF]/g) || [])
    .length;
  const ltrChars = (text.match(/[A-Za-z0-9]/g) || []).length;
  return rtlChars > ltrChars;
}

function reconstructTableAwareLines(words: PositionedWord[]): string {
  if (words.length === 0) return '';

  const sortedByY = [...words].sort((a, b) => a.midY - b.midY);
  const rows: Array<{ anchorY: number; avgHeight: number; items: PositionedWord[] }> =
    [];

  for (const w of sortedByY) {
    let matchedRow: (typeof rows)[number] | null = null;
    for (let i = rows.length - 1; i >= 0; i--) {
      const row = rows[i];
      const tolerance = Math.max(8, Math.max(row.avgHeight, w.height) * 0.55);
      if (Math.abs(w.midY - row.anchorY) <= tolerance) {
        matchedRow = row;
        break;
      }
      if (w.midY - row.anchorY > tolerance * 2) break;
    }

    if (matchedRow) {
      matchedRow.items.push(w);
      const count = matchedRow.items.length;
      matchedRow.anchorY =
        (matchedRow.anchorY * (count - 1) + w.midY) / count;
      matchedRow.avgHeight =
        (matchedRow.avgHeight * (count - 1) + w.height) / count;
    } else {
      rows.push({ anchorY: w.midY, avgHeight: w.height, items: [w] });
    }
  }

  const outputLines: string[] = [];
  for (const row of rows) {
    const byX = [...row.items].sort((a, b) => a.minX - b.minX);
    const cellGapThreshold = Math.max(14, row.avgHeight * 1.45);
    const cells: PositionedWord[][] = [];

    for (const word of byX) {
      const lastCell = cells[cells.length - 1];
      if (!lastCell) {
        cells.push([word]);
        continue;
      }
      const prevWord = lastCell[lastCell.length - 1];
      const gap = word.minX - prevWord.maxX;
      if (gap > cellGapThreshold) {
        cells.push([word]);
      } else {
        lastCell.push(word);
      }
    }

    const formattedCells = cells.map((cellWords) => {
      const joinedSample = cellWords.map((cw) => cw.text).join(' ');
      if (isPredominantlyRtl(joinedSample)) {
        return [...cellWords]
          .sort((a, b) => b.maxX - a.maxX)
          .map((cw) => cw.text)
          .join(' ');
      }
      return cellWords.map((cw) => cw.text).join(' ');
    });

    outputLines.push(formattedCells.join(' | '));
  }

  return outputLines.join('\n');
}

async function extractWithGoogleVision(
  imageBuffer: Buffer,
  _mimeType: string,
  settings: LlmSettings
): Promise<OcrPageOutput> {
  const envVar = settings.googleVisionKeyEnvVar || 'GOOGLE_CLOUD_VISION_API_KEY';
  const apiKey = process.env[envVar]?.trim();
  if (!apiKey) {
    throw new Error(
      `کلید دسترسی Google Cloud Vision در متغیر محیطی ${envVar} روی سرور تنظیم نشده است.`
    );
  }

  const endpoint =
    (settings.googleVisionEndpoint || '').trim() ||
    'https://vision.googleapis.com/v1/images:annotate';
  const languageHints = (settings.googleVisionLanguageHints || 'fa, en')
    .split(/[,،\s]+/)
    .map((s) => s.trim())
    .filter(Boolean);

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };
  if (apiKey.startsWith('ya29.')) {
    headers.Authorization = `Bearer ${apiKey}`;
  } else {
    headers['X-Goog-Api-Key'] = apiKey;
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), getTimeoutMs(settings));

  try {
    console.info('[LabPoc:OCR:GoogleVision] Sending page ->', {
      endpoint,
      feature: settings.googleVisionFeature || 'DOCUMENT_TEXT_DETECTION',
      languageHints,
      hasKey: Boolean(apiKey),
      bytes: imageBuffer.length,
    });
    const res = await fetch(endpoint, {
      method: 'POST',
      signal: controller.signal,
      headers,
      body: JSON.stringify({
        requests: [
          {
            image: { content: imageBuffer.toString('base64') },
            features: [
              {
                type: settings.googleVisionFeature || 'DOCUMENT_TEXT_DETECTION',
              },
            ],
            ...(languageHints.length > 0
              ? { imageContext: { languageHints } }
              : {}),
          },
        ],
      }),
    });

    if (!res.ok) {
      const errBody = await res.text();
      console.error('[LabPoc:OCR:GoogleVision] HTTP error ->', res.status, errBody.slice(0, 400));
      throw new Error(
        `خطا در ارتباط با Google Cloud Vision (${res.status}): ${errBody.slice(0, 200)}`
      );
    }

    const data = (await res.json()) as {
      responses?: Array<{
        error?: { message?: string };
        fullTextAnnotation?: VisionFullTextAnnotation;
        textAnnotations?: Array<{ description?: string }>;
      }>;
    };

    const first = data.responses?.[0];
    if (first?.error?.message) {
      console.error('[LabPoc:OCR:GoogleVision] API response error ->', first.error);
      throw new Error(`خطای Google Cloud Vision: ${first.error.message}`);
    }

    const annotation = first?.fullTextAnnotation;
    const rawText =
      annotation?.text || first?.textAnnotations?.[0]?.description || '';

    const positionedWords: PositionedWord[] = [];
    const confidences: number[] = [];

    for (const page of annotation?.pages || []) {
      if (typeof page.confidence === 'number') {
        confidences.push(page.confidence);
      }
      for (const block of page.blocks || []) {
        for (const para of block.paragraphs || []) {
          for (const word of para.words || []) {
            const wordText = (word.symbols || [])
              .map((s) => s.text || '')
              .join('')
              .trim();
            if (!wordText) continue;

            const symConfs = (word.symbols || [])
              .map((s) => s.confidence)
              .filter((c): c is number => typeof c === 'number');
            const wordConf =
              typeof word.confidence === 'number'
                ? word.confidence
                : symConfs.length > 0
                  ? symConfs.reduce((a, b) => a + b, 0) / symConfs.length
                  : 0.85;
            confidences.push(wordConf);

            const verts = word.boundingBox?.vertices || [];
            if (verts.length >= 2) {
              const xs = verts.map((v) => v.x ?? 0);
              const ys = verts.map((v) => v.y ?? 0);
              const minX = Math.min(...xs);
              const maxX = Math.max(...xs);
              const minY = Math.min(...ys);
              const maxY = Math.max(...ys);
              positionedWords.push({
                text: wordText,
                minX,
                maxX,
                midY: (minY + maxY) / 2,
                height: Math.max(4, maxY - minY),
                confidence: wordConf,
              });
            }
          }
        }
      }
    }

    const extractedText =
      settings.googleVisionReconstructLines && positionedWords.length > 0
        ? reconstructTableAwareLines(positionedWords)
        : rawText.trim();

    const avgConfidence =
      confidences.length > 0
        ? Math.round(
            (confidences.reduce((a, b) => a + b, 0) / confidences.length) * 100
          )
        : extractedText.length >= 20
          ? 85
          : 15;

    const tooShort = extractedText.trim().length < 15;
    return {
      isLabReport: !tooShort,
      isBlurryOrUnreadable: tooShort || avgConfidence < 25,
      qualityScore: Math.max(0, Math.min(100, avgConfidence)),
      skipReasonFa: tooShort
        ? 'متن آزمایشگاهی معتبری توسط Google Cloud Vision در تصویر یافت نشد.'
        : '',
      extractedText: extractedText.trim(),
    };
  } finally {
    clearTimeout(timer);
  }
}

/* ============================================================================
 * 3. Granite Docling V2 500M (Self-Hosted Microservice)
 * ============================================================================ */

interface LocalOcrLine {
  text?: string;
  confidence?: number;
  bbox?: number[][];
}

async function extractWithLocalOcr(
  imageBuffer: Buffer,
  mimeType: string,
  settings: LlmSettings
): Promise<OcrPageOutput> {
  const serviceUrl = (settings.localOcrUrl || '').trim();
  if (!serviceUrl) {
    throw new Error('آدرس سرویس Granite Docling V2 (OCR محلی) در تنظیمات وارد نشده است.');
  }

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };
  const keyEnv = settings.localOcrKeyEnvVar?.trim();
  const token = keyEnv ? process.env[keyEnv]?.trim() : undefined;
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }

  const languages = (settings.localOcrLanguages || 'fa,en')
    .split(/[,،\s]+/)
    .map((s) => s.trim())
    .filter(Boolean);

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), getTimeoutMs(settings));

  try {
    console.info('[LabPoc:OCR:Local] Sending page ->', {
      serviceUrl,
      engine: 'granite_docling_v2_500m',
      outputFormat: 'markdown',
      useGpu: settings.localOcrUseGpu,
      hasToken: Boolean(token),
      bytes: imageBuffer.length,
    });
    let res: Response;
    try {
      res = await fetch(serviceUrl, {
        method: 'POST',
        signal: controller.signal,
        headers,
        body: JSON.stringify({
          image_base64: imageBuffer.toString('base64'),
          mime_type: mimeType || 'image/jpeg',
          engine: 'granite_docling_v2_500m',
          languages: languages.length > 0 ? languages : ['fa', 'en'],
          use_table_structure: settings.localOcrUseTableStructure,
          reconstruct_lines: settings.localOcrReconstructLines,
          use_gpu: settings.localOcrUseGpu,
          output_format: 'markdown',
        }),
      });
    } catch (fetchErr) {
      const formatted = formatOcrNetworkError(
        fetchErr,
        'Granite Docling V2 (OCR محلی)',
        serviceUrl
      );
      throw new Error(formatted.message);
    }

    if (!res.ok) {
      const errBody = await res.text();
      console.error('[LabPoc:OCR:Local] HTTP error ->', res.status, serviceUrl, errBody.slice(0, 400));
      throw new Error(
        `خطا در ارتباط با سرویس OCR محلی (${res.status}): ${errBody.slice(0, 200)}`
      );
    }

    const data = (await res.json()) as {
      extracted_text?: string;
      text?: string;
      markdown?: string;
      quality_score?: number;
      confidence?: number;
      is_blurry?: boolean;
      skip_reason_fa?: string;
      lines?: LocalOcrLine[];
      results?: LocalOcrLine[];
    };

    let extractedText = (
      data.extracted_text ||
      data.markdown ||
      data.text ||
      ''
    ).trim();

    const lineItems = data.lines || data.results || [];
    if (!extractedText && Array.isArray(lineItems) && lineItems.length > 0) {
      const positioned: PositionedWord[] = [];
      for (const item of lineItems) {
        const txt = String(item.text || '').trim();
        if (!txt) continue;
        if (Array.isArray(item.bbox) && item.bbox.length >= 4) {
          const xs = item.bbox.map((p) => p[0] ?? 0);
          const ys = item.bbox.map((p) => p[1] ?? 0);
          const minX = Math.min(...xs);
          const maxX = Math.max(...xs);
          const minY = Math.min(...ys);
          const maxY = Math.max(...ys);
          positioned.push({
            text: txt,
            minX,
            maxX,
            midY: (minY + maxY) / 2,
            height: Math.max(4, maxY - minY),
            confidence: typeof item.confidence === 'number' ? item.confidence : 0.85,
          });
        }
      }

      if (settings.localOcrReconstructLines && positioned.length > 0) {
        extractedText = reconstructTableAwareLines(positioned);
      } else {
        extractedText = lineItems
          .map((l) => String(l.text || '').trim())
          .filter(Boolean)
          .join('\n');
      }
    }

    let qualityScore = 85;
    if (typeof data.quality_score === 'number') {
      qualityScore = data.quality_score;
    } else if (typeof data.confidence === 'number') {
      qualityScore =
        data.confidence <= 1 ? Math.round(data.confidence * 100) : Math.round(data.confidence);
    } else if (Array.isArray(lineItems) && lineItems.length > 0) {
      const confs = lineItems
        .map((l) => l.confidence)
        .filter((c): c is number => typeof c === 'number');
      if (confs.length > 0) {
        const avg = confs.reduce((a, b) => a + b, 0) / confs.length;
        qualityScore = avg <= 1 ? Math.round(avg * 100) : Math.round(avg);
      }
    }

    const tooShort = extractedText.length < 15;
    return {
      isLabReport: !tooShort,
      isBlurryOrUnreadable: Boolean(data.is_blurry) || tooShort,
      qualityScore: Math.max(0, Math.min(100, qualityScore)),
      skipReasonFa:
        data.skip_reason_fa ||
        (tooShort ? 'متن معتبری توسط سرویس OCR محلی استخراج نشد.' : ''),
      extractedText,
    };
  } finally {
    clearTimeout(timer);
  }
}

/* ============================================================================
 * 4. Vision LLM OCR (Multimodal Chat Completions)
 * ============================================================================ */

async function extractWithVisionLlm(
  imageBuffer: Buffer,
  mimeType: string,
  settings: LlmSettings
): Promise<OcrPageOutput> {
  const baseUrl = (settings.llmBaseUrl || process.env.LLM_BASE_URL || '').trim();
  if (!baseUrl) {
    throw new Error('آدرس سرور مدل (Base URL) در تنظیمات LLM وارد نشده است.');
  }
  const envVarName = settings.apiKeyEnvVar || 'LLM_API_KEY';
  const apiKey =
    process.env[envVarName] || process.env.LLM_API_KEY || 'not-needed';
  const ocrModel =
    settings.ocrModel || settings.llmModel || process.env.LLM_MODEL || 'nmotron-opencode';

  const dataUri = `data:${mimeType || 'image/jpeg'};base64,${imageBuffer.toString('base64')}`;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), getTimeoutMs(settings));

  const endpointUrl = buildOpenAiEndpoint(baseUrl, '/chat/completions');
  try {
    console.info('[LabPoc:OCR:VisionLLM] Sending page ->', {
      endpointUrl,
      ocrModel,
      hasApiKey: apiKey !== 'not-needed',
      bytes: imageBuffer.length,
    });
    const res = await fetch(endpointUrl, {
      method: 'POST',
      signal: controller.signal,
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model: ocrModel,
        temperature: 0.1,
        stream: false,
        max_tokens:
          Number(process.env.LLM_MAX_TOKENS) > 0
            ? Math.round(Number(process.env.LLM_MAX_TOKENS))
            : 3072,
        response_format: { type: 'json_object' },
        messages: [
          {
            role: 'system',
            content:
              'You are a medical lab OCR & image-quality inspector. Return ONLY valid JSON with keys: ' +
              'isLabReport (boolean), isBlurryOrUnreadable (boolean), qualityScore (integer 0-100), ' +
              'skipReasonFa (short Persian string if invalid/blurry, else ""), extractedText (string with all lab factors, numbers, units, and reference ranges).',
          },
          {
            role: 'user',
            content: [
              {
                type: 'text',
                text:
                  'این تصویر را از نظر کیفیت و مرتبط بودن با برگه آزمایش پزشکی بررسی کن و سپس متن کامل آزمایش را استخراج نما.\n' +
                  '۱. اگر تصویر تار، ناخوانا یا غیرمرتبط با برگه آزمایش پزشکی است، isLabReport یا isBlurryOrUnreadable و skipReasonFa را با دلیل فارسی مشخص کن.\n' +
                  '۲. اگر برگه آزمایش است، تمام نام فاکتورها، مقادیر عددی، واحدها و محدوده‌های مرجع (Reference Range) را دقیقاً در extractedText استخراج کن.',
              },
              {
                type: 'image_url',
                image_url: { url: dataUri },
              },
            ],
          },
        ],
      }),
    });

    if (!res.ok) {
      const errBody = await res.text().catch(() => '');
      console.error('[LabPoc:OCR:VisionLLM] HTTP error ->', res.status, endpointUrl, errBody.slice(0, 500));
      throw new Error(`خطا در ارتباط با مدل OCR (${res.status})`);
    }

    const data = (await res.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
    };
    const rawTextContent = data.choices?.[0]?.message?.content || '{}';
    const rawContent = stripJsonFences(rawTextContent);
    let parsed: Partial<OcrPageOutput>;
    try {
      parsed = JSON.parse(rawContent) as Partial<OcrPageOutput>;
    } catch (parseErr) {
      console.error('[LabPoc:OCR:VisionLLM] Invalid JSON returned ->', rawContent.slice(0, 400), parseErr);
      throw parseErr;
    }

    return {
      isLabReport: parsed.isLabReport !== false,
      isBlurryOrUnreadable: Boolean(parsed.isBlurryOrUnreadable),
      qualityScore:
        typeof parsed.qualityScore === 'number' ? parsed.qualityScore : 80,
      skipReasonFa: parsed.skipReasonFa ? String(parsed.skipReasonFa) : '',
      extractedText: parsed.extractedText ? String(parsed.extractedText) : '',
    };
  } finally {
    clearTimeout(timer);
  }
}

/* ============================================================================
 * Public Router + Connection Test
 * ============================================================================ */

export async function extractPageOcrWithEngine(
  imagePath: string,
  mimeType: string,
  settings: LlmSettings
): Promise<OcrPageOutput> {
  const started = Date.now();
  const imageBuffer = fs.readFileSync(imagePath);
  console.info('[LabPoc:OCR] extractPageOcrWithEngine ->', {
    ocrEngine: settings.ocrEngine,
    imagePath,
    mimeType,
    bytes: imageBuffer.length,
  });

  try {
    let output: OcrPageOutput;
    switch (settings.ocrEngine) {
      case 'azure_doc_intel':
        output = await extractWithAzureDocIntel(imageBuffer, mimeType, settings);
        break;
      case 'google_vision':
        output = await extractWithGoogleVision(imageBuffer, mimeType, settings);
        break;
      case 'paddle_easy_ocr':
        output = await extractWithLocalOcr(imageBuffer, mimeType, settings);
        break;
      case 'vision_llm':
      default:
        output = await extractWithVisionLlm(imageBuffer, mimeType, settings);
        break;
    }

    console.info('[LabPoc:OCR] Page OCR finished ->', {
      ocrEngine: settings.ocrEngine,
      isLabReport: output.isLabReport,
      isBlurryOrUnreadable: output.isBlurryOrUnreadable,
      qualityScore: output.qualityScore,
      extractedChars: output.extractedText.length,
      elapsedMs: Date.now() - started,
    });
    return output;
  } catch (err) {
    console.error('[LabPoc:OCR] extractPageOcrWithEngine failed ->', {
      ocrEngine: settings.ocrEngine,
      imagePath,
      elapsedMs: Date.now() - started,
      error: err instanceof Error ? err.message : err,
    });
    throw err;
  }
}

// 1x1 transparent PNG used for lightweight Google Cloud Vision API key/endpoint verification
const TINY_PNG_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=';

export async function testOcrConnection(
  settings: LlmSettings
): Promise<TestOcrResponse> {
  const ocrEngine: OcrEngineMode = settings.ocrEngine || 'vision_llm';
  const started = Date.now();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 12000);
  const engineLabel = getOcrEngineLabelFa(settings);
  let targetUrl = '';
  console.info('[LabPoc:OCR:Test] Probing OCR connection ->', { ocrEngine });

  try {
    if (ocrEngine === 'azure_doc_intel') {
      const endpoint = (settings.azureDocEndpoint || '').trim().replace(/\/+$/, '');
      const envVar = settings.azureDocKeyEnvVar || 'AZURE_DOCUMENT_INTELLIGENCE_KEY';
      const apiKey = process.env[envVar]?.trim();
      if (!endpoint) {
        return {
          ok: false,
          ocrEngine,
          message: 'لطفاً آدرس Endpoint سرویس Azure Document Intelligence را وارد کنید.',
        };
      }
      if (!apiKey) {
        return {
          ok: false,
          ocrEngine,
          message: `متغیر محیطی ${envVar} روی سرور تنظیم نشده است.`,
        };
      }
      const modelUrl = buildAzureModelInfoUrl(settings);
      targetUrl = modelUrl;
      const probe = await fetch(modelUrl, {
        method: 'GET',
        signal: controller.signal,
        headers: { 'Ocp-Apim-Subscription-Key': apiKey },
      });
      const latencyMs = Date.now() - started;
      if (probe.ok) {
        console.info('[LabPoc:OCR:Test] Azure OK ->', { modelUrl, latencyMs });
        return {
          ok: true,
          ocrEngine,
          detail: settings.azureDocModelId,
          latencyMs,
          message: `اتصال به Azure Document Intelligence (${settings.azureDocModelId}) برقرار شد (${latencyMs}ms).`,
        };
      }
      const errBody = await probe.text().catch(() => '');
      console.warn('[LabPoc:OCR:Test] Azure probe returned non-OK ->', probe.status, modelUrl, errBody.slice(0, 300));
      return {
        ok: false,
        ocrEngine,
        latencyMs,
        message: `سرویس Azure کد خطای ${probe.status} برگرداند. آدرس Endpoint یا کلید دسترسی را بررسی کنید.`,
      };
    }

    if (ocrEngine === 'google_vision') {
      const envVar =
        settings.googleVisionKeyEnvVar || 'GOOGLE_CLOUD_VISION_API_KEY';
      const apiKey = process.env[envVar]?.trim();
      if (!apiKey) {
        return {
          ok: false,
          ocrEngine,
          message: `متغیر محیطی ${envVar} روی سرور تنظیم نشده است.`,
        };
      }
      const endpoint =
        (settings.googleVisionEndpoint || '').trim() ||
        'https://vision.googleapis.com/v1/images:annotate';
      targetUrl = endpoint;
      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
      };
      if (apiKey.startsWith('ya29.')) {
        headers.Authorization = `Bearer ${apiKey}`;
      } else {
        headers['X-Goog-Api-Key'] = apiKey;
      }

      const probe = await fetch(endpoint, {
        method: 'POST',
        signal: controller.signal,
        headers,
        body: JSON.stringify({
          requests: [
            {
              image: { content: TINY_PNG_BASE64 },
              features: [{ type: settings.googleVisionFeature || 'DOCUMENT_TEXT_DETECTION' }],
            },
          ],
        }),
      });
      const latencyMs = Date.now() - started;
      if (probe.ok) {
        console.info('[LabPoc:OCR:Test] Google Vision OK ->', { endpoint, latencyMs });
        return {
          ok: true,
          ocrEngine,
          detail: settings.googleVisionFeature,
          latencyMs,
          message: `اتصال به Google Cloud Vision با موفقیت تایید شد (${latencyMs}ms).`,
        };
      }
      const errText = await probe.text();
      console.warn('[LabPoc:OCR:Test] Google Vision probe returned non-OK ->', probe.status, endpoint, errText.slice(0, 300));
      return {
        ok: false,
        ocrEngine,
        latencyMs,
        message: `خطای Google Cloud Vision (${probe.status}): ${errText.slice(0, 140)}`,
      };
    }

    if (ocrEngine === 'paddle_easy_ocr') {
      const rawUrl = (settings.localOcrUrl || '').trim();
      if (!rawUrl) {
        return {
          ok: false,
          ocrEngine,
          message: 'آدرس سرویس Granite Docling V2 (OCR محلی) وارد نشده است.',
        };
      }
      const healthUrl = rawUrl.replace(/\/ocr\/?$/i, '/health');
      targetUrl = healthUrl;
      const headers: Record<string, string> = {};
      const keyEnv = settings.localOcrKeyEnvVar?.trim();
      const token = keyEnv ? process.env[keyEnv]?.trim() : undefined;
      if (token) {
        headers.Authorization = `Bearer ${token}`;
      }

      const probe = await fetch(healthUrl, {
        method: 'GET',
        signal: controller.signal,
        headers,
      });
      const latencyMs = Date.now() - started;
      if (probe.ok) {
        let engineInfo = 'granite_docling_v2_500m (markdown)';
        try {
          const info = (await probe.json()) as {
            engines?: Record<string, boolean>;
            cuda?: { torch?: boolean; device_name?: string | null };
          };
          if (info.engines && info.engines['granite_docling_v2_500m'] === false) {
            console.warn('[LabPoc:OCR:Test] Local OCR engine missing ->', { healthUrl, engines: info.engines });
            return {
              ok: false,
              ocrEngine,
              latencyMs,
              message: 'سرویس محلی در دسترس است اما موتور granite_docling_v2_500m در آن نصب نشده است.',
            };
          }
          if (info.cuda?.device_name) {
            engineInfo = `granite_docling_v2_500m (${info.cuda.device_name})`;
          }
        } catch {
          // Non-JSON /health is acceptable
        }
        console.info('[LabPoc:OCR:Test] Local OCR OK ->', { healthUrl, engineInfo, latencyMs });
        return {
          ok: true,
          ocrEngine,
          detail: engineInfo,
          latencyMs,
          message: `اتصال به سرویس Granite Docling V2 (500M) برقرار شد (${latencyMs}ms).`,
        };
      }
      const errBody = await probe.text().catch(() => '');
      console.warn('[LabPoc:OCR:Test] Local OCR probe returned non-OK ->', probe.status, healthUrl, errBody.slice(0, 300));
      return {
        ok: false,
        ocrEngine,
        latencyMs,
        message: `سرویس OCR محلی کد وضعیت ${probe.status} برگرداند.`,
      };
    }

    // vision_llm
    const baseUrl = (settings.llmBaseUrl || '').trim().replace(/\/+$/, '');
    if (!baseUrl) {
      return {
        ok: false,
        ocrEngine,
        message: 'آدرس سرور مدل (Base URL) برای Vision LLM وارد نشده است.',
      };
    }
    const envVar = settings.apiKeyEnvVar || 'LLM_API_KEY';
    const apiKey =
      process.env[envVar] || process.env.LLM_API_KEY || 'not-needed';
    const modelsUrl = buildOpenAiEndpoint(baseUrl, '/models');
    targetUrl = modelsUrl;
    const probe = await fetch(modelsUrl, {
      method: 'GET',
      signal: controller.signal,
      headers: { Authorization: `Bearer ${apiKey}` },
    });
    const latencyMs = Date.now() - started;
    if (probe.ok) {
      console.info('[LabPoc:OCR:Test] Vision LLM OK ->', { modelsUrl, ocrModel: settings.ocrModel, latencyMs });
      return {
        ok: true,
        ocrEngine,
        detail: settings.ocrModel,
        latencyMs,
        message: `مدل بینایی (${settings.ocrModel}) آماده پردازش OCR است (${latencyMs}ms).`,
      };
    }
    const errBody = await probe.text().catch(() => '');
    console.warn('[LabPoc:OCR:Test] Vision LLM probe returned non-OK ->', probe.status, modelsUrl, errBody.slice(0, 300));
    return {
      ok: false,
      ocrEngine,
      latencyMs,
      message: `سرور مدل Vision LLM کد خطای ${probe.status} برگرداند.`,
    };
  } catch (err) {
    const formatted = formatOcrNetworkError(err, engineLabel, targetUrl || undefined);
    const { code } = getErrorCauseFields(err);
    console.warn('[LabPoc:OCR:Test] OCR probe unreachable ->', {
      ocrEngine,
      targetUrl: targetUrl || undefined,
      code: code || (err instanceof Error ? err.name : 'unknown'),
      message: formatted.message,
    });
    return {
      ok: false,
      ocrEngine,
      detail: formatted.detail,
      message: formatted.message,
    };
  } finally {
    clearTimeout(timer);
  }
}

/* ============================================================================
 * 5. Local OCR Service Model Status & Download Helpers (Granite Docling V2)
 * ============================================================================ */

export function deriveOcrServiceBaseUrl(rawUrl: string): string {
  const trimmed = (rawUrl || '').trim().replace(/\/+$/, '');
  return trimmed.replace(/\/(ocr|health|model\/status|model\/download)$/i, '');
}

function buildUnreachableModelStatus(
  serviceUrl: string,
  errorMessage: string
): OcrModelDownloadStatus {
  return {
    reachable: false,
    status: 'unreachable',
    modelId: 'granite_docling_v2_500m',
    repoId: 'ibm-granite/granite-docling-258M',
    serviceUrl,
    progress: 0,
    downloadedBytes: 0,
    totalBytes: 0,
    speedBps: 0,
    etaSeconds: null,
    currentFile: '',
    filesCompleted: 0,
    filesTotal: 0,
    phaseFa: 'سرویس OCR محلی در دسترس نیست',
    cachedOnDisk: false,
    loadedInMemory: false,
    diskSizeBytes: 0,
    cudaAvailable: false,
    cudaDeviceName: null,
    error: errorMessage,
    startedAt: null,
    finishedAt: null,
  };
}

function buildUnreachableTorchStatus(errorMessage: string): TorchInstallStatus {
  return {
    reachable: false,
    status: 'unreachable',
    targetVariant: 'cu124',
    progress: 0,
    downloadedBytes: 0,
    totalBytes: 0,
    speedBps: 0,
    etaSeconds: null,
    currentFile: '',
    filesCompleted: 0,
    filesTotal: 0,
    phaseFa: 'سرویس OCR محلی در دسترس نیست',
    currentLine: '',
    restartRequired: false,
    gpuHardwareAvailable: false,
    deviceName: null,
    torchInstalled: false,
    torchVersion: null,
    torchVariant: null,
    cudaReady: false,
    error: errorMessage,
    startedAt: null,
    finishedAt: null,
  };
}

function normalizeTorchInstallPayload(
  raw: Record<string, unknown>
): TorchInstallStatus {
  const allowed = new Set<TorchInstallPhase>([
    'idle',
    'checking',
    'downloading',
    'installing',
    'ready',
    'error',
    'unreachable',
  ]);
  const rawStatus = typeof raw.status === 'string' ? raw.status : 'idle';
  return {
    reachable: true,
    status: allowed.has(rawStatus as TorchInstallPhase)
      ? (rawStatus as TorchInstallPhase)
      : 'idle',
    targetVariant:
      typeof raw.target_variant === 'string' && raw.target_variant.trim()
        ? raw.target_variant.trim()
        : 'cu124',
    progress:
      typeof raw.progress === 'number' && Number.isFinite(raw.progress)
        ? Math.max(0, Math.min(100, Math.round(raw.progress)))
        : 0,
    downloadedBytes:
      typeof raw.downloaded_bytes === 'number' && Number.isFinite(raw.downloaded_bytes)
        ? Math.max(0, Math.round(raw.downloaded_bytes))
        : 0,
    totalBytes:
      typeof raw.total_bytes === 'number' && Number.isFinite(raw.total_bytes)
        ? Math.max(0, Math.round(raw.total_bytes))
        : 0,
    speedBps:
      typeof raw.speed_bps === 'number' && Number.isFinite(raw.speed_bps)
        ? Math.max(0, Math.round(raw.speed_bps))
        : 0,
    etaSeconds:
      typeof raw.eta_seconds === 'number' && Number.isFinite(raw.eta_seconds)
        ? Math.max(0, Math.round(raw.eta_seconds))
        : null,
    currentFile:
      typeof raw.current_file === 'string' ? raw.current_file : '',
    filesCompleted:
      typeof raw.files_completed === 'number' && Number.isFinite(raw.files_completed)
        ? Math.max(0, Math.round(raw.files_completed))
        : 0,
    filesTotal:
      typeof raw.files_total === 'number' && Number.isFinite(raw.files_total)
        ? Math.max(0, Math.round(raw.files_total))
        : 0,
    phaseFa:
      typeof raw.phase_fa === 'string' && raw.phase_fa.trim()
        ? raw.phase_fa
        : 'آماده نصب نسخه GPU PyTorch',
    currentLine:
      typeof raw.current_line === 'string' ? raw.current_line : '',
    restartRequired: Boolean(raw.restart_required),
    gpuHardwareAvailable: Boolean(raw.gpu_hardware_available),
    deviceName: typeof raw.device_name === 'string' ? raw.device_name : null,
    torchInstalled: Boolean(raw.torch_installed),
    torchVersion:
      typeof raw.torch_version === 'string' ? raw.torch_version : null,
    torchVariant:
      typeof raw.torch_variant === 'string' && raw.torch_variant.trim()
        ? raw.torch_variant.trim()
        : null,
    cudaReady: Boolean(raw.cuda_ready),
    error: typeof raw.error === 'string' && raw.error.trim() ? raw.error : null,
    startedAt: typeof raw.started_at === 'string' ? raw.started_at : null,
    finishedAt: typeof raw.finished_at === 'string' ? raw.finished_at : null,
  };
}

function normalizeModelStatusPayload(
  raw: Record<string, unknown>,
  serviceUrl: string
): OcrModelDownloadStatus {
  const allowedPhases = new Set<OcrModelDownloadPhase>([
    'idle',
    'checking',
    'downloading',
    'loading',
    'ready',
    'error',
    'unreachable',
  ]);
  const rawStatus = typeof raw.status === 'string' ? raw.status : 'idle';
  const status: OcrModelDownloadPhase = allowedPhases.has(
    rawStatus as OcrModelDownloadPhase
  )
    ? (rawStatus as OcrModelDownloadPhase)
    : 'idle';
  const cuda =
    raw.cuda && typeof raw.cuda === 'object'
      ? (raw.cuda as {
          torch?: unknown;
          hardware_available?: unknown;
          device_name?: unknown;
          torch_variant?: unknown;
        })
      : null;
  const pkgs =
    raw.packages && typeof raw.packages === 'object'
      ? (raw.packages as {
          docling?: unknown;
          torch?: unknown;
          huggingface_hub?: unknown;
        })
      : null;

  return {
    reachable: true,
    status,
    modelId:
      typeof raw.model_id === 'string' && raw.model_id.trim()
        ? raw.model_id
        : 'granite_docling_v2_500m',
    repoId:
      typeof raw.repo_id === 'string' && raw.repo_id.trim()
        ? raw.repo_id
        : 'ibm-granite/granite-docling-258M',
    serviceUrl,
    progress:
      typeof raw.progress === 'number' && Number.isFinite(raw.progress)
        ? Math.max(0, Math.min(100, Math.round(raw.progress)))
        : 0,
    downloadedBytes:
      typeof raw.downloaded_bytes === 'number' && Number.isFinite(raw.downloaded_bytes)
        ? Math.max(0, Math.round(raw.downloaded_bytes))
        : 0,
    totalBytes:
      typeof raw.total_bytes === 'number' && Number.isFinite(raw.total_bytes)
        ? Math.max(0, Math.round(raw.total_bytes))
        : 0,
    speedBps:
      typeof raw.speed_bps === 'number' && Number.isFinite(raw.speed_bps)
        ? Math.max(0, Math.round(raw.speed_bps))
        : 0,
    etaSeconds:
      typeof raw.eta_seconds === 'number' && Number.isFinite(raw.eta_seconds)
        ? Math.max(0, Math.round(raw.eta_seconds))
        : null,
    currentFile: typeof raw.current_file === 'string' ? raw.current_file : '',
    filesCompleted:
      typeof raw.files_completed === 'number' && Number.isFinite(raw.files_completed)
        ? Math.max(0, Math.round(raw.files_completed))
        : 0,
    filesTotal:
      typeof raw.files_total === 'number' && Number.isFinite(raw.files_total)
        ? Math.max(0, Math.round(raw.files_total))
        : 0,
    phaseFa:
      typeof raw.phase_fa === 'string' && raw.phase_fa.trim()
        ? raw.phase_fa
        : 'آماده بررسی و دانلود مدل',
    cachedOnDisk: Boolean(raw.cached_on_disk),
    loadedInMemory: Boolean(raw.loaded_in_memory),
    diskSizeBytes:
      typeof raw.disk_size_bytes === 'number' && Number.isFinite(raw.disk_size_bytes)
        ? Math.max(0, Math.round(raw.disk_size_bytes))
        : 0,
    cudaAvailable: Boolean(cuda?.torch),
    gpuHardwareAvailable: Boolean(cuda?.hardware_available || cuda?.torch),
    cudaDeviceName:
      typeof cuda?.device_name === 'string' ? cuda.device_name : null,
    torchVariant:
      typeof cuda?.torch_variant === 'string' && cuda.torch_variant.trim()
        ? cuda.torch_variant.trim()
        : null,
    torchInstall:
      raw.torch_install && typeof raw.torch_install === 'object'
        ? normalizeTorchInstallPayload(raw.torch_install as Record<string, unknown>)
        : null,
    packages: pkgs
      ? {
          docling: Boolean(pkgs.docling),
          torch: Boolean(pkgs.torch),
          huggingface_hub: Boolean(pkgs.huggingface_hub),
        }
      : undefined,
    error: typeof raw.error === 'string' && raw.error.trim() ? raw.error : null,
    startedAt: typeof raw.started_at === 'string' ? raw.started_at : null,
    finishedAt: typeof raw.finished_at === 'string' ? raw.finished_at : null,
  };
}

function buildLocalOcrHeaders(settings: LlmSettings): Record<string, string> {
  const headers: Record<string, string> = {};
  const keyEnv = settings.localOcrKeyEnvVar?.trim();
  const token = keyEnv ? process.env[keyEnv]?.trim() : undefined;
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }
  return headers;
}

export async function fetchLocalOcrModelStatus(
  settings: LlmSettings,
  overrideUrl?: string
): Promise<OcrModelDownloadStatus> {
  const rawUrl = (overrideUrl || settings.localOcrUrl || '').trim();
  if (!isSafeServiceHttpUrl(rawUrl)) {
    return buildUnreachableModelStatus(
      rawUrl,
      'آدرس سرویس OCR محلی معتبر نیست. لطفاً نشانی HTTP/HTTPS مجاز وارد کنید.'
    );
  }
  const baseUrl = deriveOcrServiceBaseUrl(rawUrl);
  const statusUrl = `${baseUrl}/model/status`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 10000);

  try {
    const res = await fetch(statusUrl, {
      method: 'GET',
      signal: controller.signal,
      headers: buildLocalOcrHeaders(settings),
    });

    if (res.status === 404) {
      // Fallback for older ocr_service containers without /model/status
      const healthRes = await fetch(`${baseUrl}/health`, {
        method: 'GET',
        signal: controller.signal,
        headers: buildLocalOcrHeaders(settings),
      });
      if (healthRes.ok) {
        const healthData = (await healthRes.json().catch(() => ({}))) as {
          cuda?: {
            torch?: boolean;
            hardware_available?: boolean;
            device_name?: string | null;
            torch_variant?: string | null;
          };
          model?: { status?: string; progress?: number; repo_id?: string; cached_on_disk?: boolean; loaded_in_memory?: boolean; disk_size_bytes?: number };
        };
        return {
          ...buildUnreachableModelStatus(rawUrl, ''),
          reachable: true,
          status: healthData.model?.status === 'ready' ? 'ready' : 'idle',
          progress: healthData.model?.progress ?? 0,
          repoId: healthData.model?.repo_id || 'ibm-granite/granite-docling-258M',
          cachedOnDisk: Boolean(healthData.model?.cached_on_disk),
          loadedInMemory: Boolean(healthData.model?.loaded_in_memory),
          diskSizeBytes: healthData.model?.disk_size_bytes ?? 0,
          cudaAvailable: Boolean(healthData.cuda?.torch),
          gpuHardwareAvailable: Boolean(
            healthData.cuda?.hardware_available || healthData.cuda?.torch
          ),
          cudaDeviceName: healthData.cuda?.device_name ?? null,
          torchVariant: healthData.cuda?.torch_variant ?? null,
          phaseFa:
            'سرویس OCR در دسترس است اما نسخه قدیمی فاقد اندپوینت دانلود مدل (/model/status) است. کانتینر ocr-service را بازسازی کنید.',
          error: null,
        };
      }
    }

    if (!res.ok) {
      const errBody = await res.text().catch(() => '');
      return buildUnreachableModelStatus(
        rawUrl,
        `سرویس OCR کد خطای ${res.status} برگرداند${errBody ? `: ${errBody.slice(0, 120)}` : '.'}`
      );
    }

    const data = (await res.json()) as Record<string, unknown>;
    return normalizeModelStatusPayload(data, rawUrl);
  } catch (err) {
    const formatted = formatOcrNetworkError(
      err,
      'Granite Docling V2 (OCR محلی)',
      statusUrl
    );
    return buildUnreachableModelStatus(rawUrl, formatted.message);
  } finally {
    clearTimeout(timer);
  }
}

export async function triggerLocalOcrModelDownload(
  settings: LlmSettings,
  options?: { overrideUrl?: string; warmup?: boolean; useGpu?: boolean }
): Promise<OcrModelDownloadStatus> {
  const rawUrl = (options?.overrideUrl || settings.localOcrUrl || '').trim();
  if (!isSafeServiceHttpUrl(rawUrl)) {
    return buildUnreachableModelStatus(
      rawUrl,
      'آدرس سرویس OCR محلی معتبر نیست. لطفاً نشانی HTTP/HTTPS مجاز وارد کنید.'
    );
  }
  const baseUrl = deriveOcrServiceBaseUrl(rawUrl);
  const downloadUrl = `${baseUrl}/model/download`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15000);

  try {
    const res = await fetch(downloadUrl, {
      method: 'POST',
      signal: controller.signal,
      headers: {
        ...buildLocalOcrHeaders(settings),
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        warmup: options?.warmup ?? true,
        use_gpu: options?.useGpu ?? settings.localOcrUseGpu,
      }),
    });

    if (!res.ok) {
      const errBody = await res.text().catch(() => '');
      return buildUnreachableModelStatus(
        rawUrl,
        `شروع دانلود مدل با کد خطای ${res.status} ناموفق بود${errBody ? `: ${errBody.slice(0, 140)}` : '.'}`
      );
    }

    const data = (await res.json()) as Record<string, unknown>;
    return normalizeModelStatusPayload(data, rawUrl);
  } catch (err) {
    const formatted = formatOcrNetworkError(
      err,
      'Granite Docling V2 (OCR محلی)',
      downloadUrl
    );
    return buildUnreachableModelStatus(rawUrl, formatted.message);
  } finally {
    clearTimeout(timer);
  }
}

export async function fetchLocalOcrTorchStatus(
  settings: LlmSettings,
  overrideUrl?: string
): Promise<TorchInstallStatus> {
  const rawUrl = (overrideUrl || settings.localOcrUrl || '').trim();
  if (!isSafeServiceHttpUrl(rawUrl)) {
    return buildUnreachableTorchStatus(
      'آدرس سرویس OCR محلی معتبر نیست. لطفاً نشانی HTTP/HTTPS مجاز وارد کنید.'
    );
  }
  const baseUrl = deriveOcrServiceBaseUrl(rawUrl);
  const statusUrl = `${baseUrl}/model/torch/status`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);
  try {
    const res = await fetch(statusUrl, {
      method: 'GET',
      signal: controller.signal,
      headers: buildLocalOcrHeaders(settings),
    });
    if (!res.ok) {
      const errBody = await res.text().catch(() => '');
      return buildUnreachableTorchStatus(
        `سرویس OCR کد خطای ${res.status} برگرداند${errBody ? `: ${errBody.slice(0, 140)}` : '.'}`
      );
    }
    const data = (await res.json()) as Record<string, unknown>;
    return normalizeTorchInstallPayload(data);
  } catch (err) {
    const formatted = formatOcrNetworkError(
      err,
      'Granite Docling V2 (OCR محلی)',
      statusUrl
    );
    return buildUnreachableTorchStatus(formatted.message);
  } finally {
    clearTimeout(timer);
  }
}

export async function triggerLocalOcrTorchInstall(
  settings: LlmSettings,
  options?: { overrideUrl?: string; variant?: string }
): Promise<TorchInstallStatus> {
  const rawUrl = (overrideUrlOrDefault(options?.overrideUrl, settings.localOcrUrl)).trim();
  if (!isSafeServiceHttpUrl(rawUrl)) {
    return buildUnreachableTorchStatus(
      'آدرس سرویس OCR محلی معتبر نیست. لطفاً نشانی HTTP/HTTPS مجاز وارد کنید.'
    );
  }
  const baseUrl = deriveOcrServiceBaseUrl(rawUrl);
  const installUrl = `${baseUrl}/model/torch/install`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15000);
  try {
    const res = await fetch(installUrl, {
      method: 'POST',
      signal: controller.signal,
      headers: {
        ...buildLocalOcrHeaders(settings),
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        variant: options?.variant || 'cu124',
      }),
    });
    if (!res.ok) {
      const errBody = await res.text().catch(() => '');
      return buildUnreachableTorchStatus(
        `شروع نصب PyTorch GPU با کد خطای ${res.status} ناموفق بود${errBody ? `: ${errBody.slice(0, 180)}` : '.'}`
      );
    }
    const data = (await res.json()) as Record<string, unknown>;
    return normalizeTorchInstallPayload(data);
  } catch (err) {
    const formatted = formatOcrNetworkError(
      err,
      'Granite Docling V2 (OCR محلی)',
      installUrl
    );
    return buildUnreachableTorchStatus(formatted.message);
  } finally {
    clearTimeout(timer);
  }
}

function overrideUrlOrDefault(overrideUrl?: string, fallback?: string): string {
  return (overrideUrl || fallback || '').trim();
}

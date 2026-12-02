export type AiStudioMode = 'gemini' | 'bridge';

export interface GeminiModelInfo {
  id: string;
  displayName: string;
  description: string;
  inputTokenLimit?: number;
}

export interface GeminiDailyUsage {
  dateKey: string;
  requestCount: number;
  totalTokens: number;
}

export interface AiStudioSettings {
  mode: AiStudioMode;
  apiKey: string;
  modelQueue: string[];
  availableModels: GeminiModelInfo[];
}

export type GeminiErrorCode =
  | 'MISSING_KEY'
  | 'INVALID_KEY'
  | 'QUOTA_EXCEEDED'
  | 'MODEL_UNAVAILABLE'
  | 'NETWORK'
  | 'CANCELLED'
  | 'BAD_RESPONSE';

export class GeminiApiError extends Error {
  readonly code: GeminiErrorCode;
  readonly status?: number;
  readonly suggestBridge: boolean;

  constructor(
    code: GeminiErrorCode,
    message: string,
    options?: { status?: number; suggestBridge?: boolean }
  ) {
    super(message);
    this.name = 'GeminiApiError';
    this.code = code;
    this.status = options?.status;
    this.suggestBridge = Boolean(options?.suggestBridge);
  }
}

const SETTINGS_STORAGE_KEY = 'hyperdroid_ai_settings_v1';
const SESSION_KEY_STORAGE = 'hyperdroid_ai_session_key_v1';
const USAGE_STORAGE_KEY = 'hyperdroid_ai_daily_usage_v1';

export const DEFAULT_MODEL_QUEUE: string[] = [
  'gemini-2.5-flash',
  'gemini-2.5-flash-lite',
  'gemini-2.0-flash'
];

function getTodayDateKey(): string {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function sanitizeModelQueue(list: unknown): string[] {
  if (!Array.isArray(list)) return [...DEFAULT_MODEL_QUEUE];
  const seen = new Set<string>();
  const cleaned: string[] = [];
  for (const item of list) {
    if (typeof item !== 'string') continue;
    const id = item.trim();
    if (!id || seen.has(id)) continue;
    seen.add(id);
    cleaned.push(id);
  }
  return cleaned.length > 0 ? cleaned : [...DEFAULT_MODEL_QUEUE];
}

function safeNonNegativeInt(val: unknown): number {
  const n = Number(val);
  return Number.isFinite(n) && n > 0 ? Math.round(n) : 0;
}

function isAbortError(err: unknown): boolean {
  return (
    (err instanceof DOMException && err.name === 'AbortError') ||
    (err instanceof Error && err.name === 'AbortError')
  );
}

export function maskApiKey(key: string): string {
  const trimmed = key.trim();
  if (!trimmed) return 'Belum diatur';
  if (trimmed.length <= 10) return '••••••••';
  return `${trimmed.slice(0, 4)}...${trimmed.slice(-4)}`;
}

export function loadAiSettings(): AiStudioSettings {
  const defaults: AiStudioSettings = {
    mode: 'bridge',
    apiKey: '',
    modelQueue: [...DEFAULT_MODEL_QUEUE],
    availableModels: []
  };
  if (typeof localStorage === 'undefined') return defaults;
  try {
    const raw = localStorage.getItem(SETTINGS_STORAGE_KEY);
    if (!raw) return defaults;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return defaults;

    let apiKey = typeof parsed.apiKey === 'string' ? parsed.apiKey.trim() : '';
    if (!apiKey && typeof sessionStorage !== 'undefined') {
      try {
        apiKey = (sessionStorage.getItem(SESSION_KEY_STORAGE) || '').trim();
      } catch {
        // ignore sessionStorage errors
      }
    }
    const mode: AiStudioMode =
      parsed.mode === 'gemini' || parsed.mode === 'bridge'
        ? parsed.mode
        : apiKey
          ? 'gemini'
          : 'bridge';
    const queue = sanitizeModelQueue(parsed.modelQueue);
    const availableModels = Array.isArray(parsed.availableModels)
      ? (parsed.availableModels as GeminiModelInfo[]).filter(
          (m) => m && typeof m.id === 'string' && typeof m.displayName === 'string'
        )
      : [];

    return {
      mode,
      apiKey,
      modelQueue: queue,
      availableModels
    };
  } catch (err) {
    console.warn('[HyperDroid Gemini] Gagal memuat pengaturan AI:', err);
    return defaults;
  }
}

export function saveAiSettings(settings: AiStudioSettings): void {
  if (typeof sessionStorage !== 'undefined') {
    try {
      if (settings.apiKey.trim()) {
        sessionStorage.setItem(SESSION_KEY_STORAGE, settings.apiKey.trim());
      } else {
        sessionStorage.removeItem(SESSION_KEY_STORAGE);
      }
    } catch (err) {
      console.warn('[HyperDroid Gemini] Gagal menyimpan API key ke sessionStorage:', err);
    }
  }
  if (typeof localStorage === 'undefined') return;
  try {
    const sanitized =
      typeof sessionStorage !== 'undefined'
        ? { ...settings, apiKey: '' }
        : settings;
    localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(sanitized));
  } catch (err) {
    console.warn('[HyperDroid Gemini] Gagal menyimpan pengaturan AI:', err);
  }
}

export function loadDailyUsage(): GeminiDailyUsage {
  const today = getTodayDateKey();
  if (typeof localStorage === 'undefined') {
    return { dateKey: today, requestCount: 0, totalTokens: 0 };
  }
  try {
    const raw = localStorage.getItem(USAGE_STORAGE_KEY);
    if (!raw) return { dateKey: today, requestCount: 0, totalTokens: 0 };
    const parsed = JSON.parse(raw) as Partial<GeminiDailyUsage>;
    if (parsed.dateKey !== today) {
      return { dateKey: today, requestCount: 0, totalTokens: 0 };
    }
    return {
      dateKey: today,
      requestCount: safeNonNegativeInt(parsed.requestCount),
      totalTokens: safeNonNegativeInt(parsed.totalTokens)
    };
  } catch (err) {
    console.warn('[HyperDroid Gemini] Gagal membaca statistik harian:', err);
    return { dateKey: today, requestCount: 0, totalTokens: 0 };
  }
}

export function recordDailyUsage(tokens: number): GeminiDailyUsage {
  const cur = loadDailyUsage();
  const next: GeminiDailyUsage = {
    dateKey: getTodayDateKey(),
    requestCount: cur.requestCount + 1,
    totalTokens: cur.totalTokens + safeNonNegativeInt(tokens)
  };
  if (typeof localStorage !== 'undefined') {
    try {
      localStorage.setItem(USAGE_STORAGE_KEY, JSON.stringify(next));
    } catch (err) {
      console.warn('[HyperDroid Gemini] Gagal memperbarui statistik harian:', err);
    }
  }
  return next;
}

function createLinkedController(timeoutMs: number, externalSignal?: AbortSignal): {
  signal: AbortSignal;
  cleanup: () => void;
  didTimeout: () => boolean;
} {
  const controller = new AbortController();
  let timedOut = false;

  const onExternalAbort = () => {
    controller.abort();
  };
  if (externalSignal) {
    if (externalSignal.aborted) {
      controller.abort();
    } else {
      externalSignal.addEventListener('abort', onExternalAbort, { once: true });
    }
  }

  const timer = globalThis.setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);

  return {
    signal: controller.signal,
    didTimeout: () => timedOut,
    cleanup: () => {
      globalThis.clearTimeout(timer);
      if (externalSignal) {
        externalSignal.removeEventListener('abort', onExternalAbort);
      }
    }
  };
}

async function parseGeminiErrorMessage(resp: Response): Promise<string> {
  try {
    const data = await resp.json();
    const msg = data?.error?.message;
    if (typeof msg === 'string' && msg.trim()) return msg.trim();
  } catch (err) {
    console.warn('[HyperDroid Gemini] Gagal parsing body error JSON:', err);
  }
  return `HTTP ${resp.status} ${resp.statusText}`.trim();
}

export async function discoverGeminiModels(
  apiKey: string,
  externalSignal?: AbortSignal
): Promise<GeminiModelInfo[]> {
  const trimmedKey = apiKey.trim();
  if (!trimmedKey) {
    throw new GeminiApiError(
      'MISSING_KEY',
      'API Key Gemini masih kosong. Masukkan API Key terlebih dahulu atau pakai Mode Tanpa Key.'
    );
  }

  const { signal, cleanup, didTimeout } = createLinkedController(25_000, externalSignal);
  try {
    const filtered: GeminiModelInfo[] = [];
    const seenIds = new Set<string>();
    let pageToken: string | undefined;

    for (let page = 0; page < 5; page++) {
      const qs = new URLSearchParams({ pageSize: '100' });
      if (pageToken) qs.set('pageToken', pageToken);
      const url = `https://generativelanguage.googleapis.com/v1beta/models?${qs.toString()}`;
      const resp = await fetch(url, {
        method: 'GET',
        headers: { 'x-goog-api-key': trimmedKey },
        signal
      });

      if (!resp.ok) {
        const apiMsg = await parseGeminiErrorMessage(resp);
        if (resp.status === 400 || resp.status === 401 || resp.status === 403) {
          throw new GeminiApiError(
            'INVALID_KEY',
            `API Key Gemini ditolak (${resp.status}). Periksa kembali kunci Anda: ${apiMsg}`,
            { status: resp.status }
          );
        }
        if (resp.status === 429) {
          throw new GeminiApiError(
            'QUOTA_EXCEEDED',
            `Kuota pengecekan API sedang penuh (429): ${apiMsg}`,
            { status: 429, suggestBridge: true }
          );
        }
        throw new GeminiApiError('MODEL_UNAVAILABLE', `Gagal memuat daftar model Gemini: ${apiMsg}`, {
          status: resp.status
        });
      }

      let payload: { models?: unknown; nextPageToken?: unknown };
      try {
        payload = await resp.json();
      } catch (jsonErr) {
        throw new GeminiApiError(
          'BAD_RESPONSE',
          `Server Gemini mengembalikan format non-JSON yang tidak valid (${jsonErr instanceof Error ? jsonErr.message : String(jsonErr)}).`
        );
      }
      const rawModels = Array.isArray(payload?.models) ? payload.models : [];

      for (const item of rawModels) {
        if (!item || typeof item !== 'object') continue;
        const methods: string[] = Array.isArray(item.supportedGenerationMethods)
          ? item.supportedGenerationMethods
          : [];
        if (!methods.includes('generateContent')) continue;
        const rawName = typeof item.name === 'string' ? item.name : '';
        const id = rawName.replace(/^models\//, '').trim();
        if (!id || !id.toLowerCase().includes('gemini') || seenIds.has(id)) continue;
        seenIds.add(id);
        filtered.push({
          id,
          displayName: typeof item.displayName === 'string' && item.displayName.trim() ? item.displayName.trim() : id,
          description: typeof item.description === 'string' ? item.description.trim() : '',
          inputTokenLimit: typeof item.inputTokenLimit === 'number' ? item.inputTokenLimit : undefined
        });
      }

      if (typeof payload?.nextPageToken === 'string' && payload.nextPageToken.trim()) {
        pageToken = payload.nextPageToken.trim();
      } else {
        break;
      }
    }

    if (filtered.length === 0) {
      throw new GeminiApiError(
        'MODEL_UNAVAILABLE',
        'Tidak ada model Gemini yang mendukung generateContent pada kunci ini.'
      );
    }

    // Prioritize modern flash/pro variants cleanly at the top
    filtered.sort((a, b) => {
      const score = (id: string) => {
        if (id.includes('2.5-flash') && !id.includes('lite')) return 1;
        if (id.includes('2.5-flash-lite')) return 2;
        if (id.includes('2.0-flash')) return 3;
        if (id.includes('2.5-pro')) return 4;
        return 5;
      };
      const diff = score(a.id) - score(b.id);
      return diff !== 0 ? diff : a.id.localeCompare(b.id);
    });

    return filtered;
  } catch (err) {
    if (err instanceof GeminiApiError) throw err;
    if (isAbortError(err)) {
      if (didTimeout() && !externalSignal?.aborted) {
        throw new GeminiApiError('NETWORK', 'Waktu koneksi ke server Gemini habis (25 detik). Periksa jaringan Anda.');
      }
      throw new GeminiApiError('CANCELLED', 'Pengecekan API Key dibatalkan.');
    }
    const msg = err instanceof Error ? err.message : String(err);
    throw new GeminiApiError('NETWORK', `Tidak dapat terhubung ke server Gemini: ${msg}`);
  } finally {
    cleanup();
  }
}

export interface GeminiGenerateResult {
  text: string;
  modelUsed: string;
  totalTokens: number;
  attemptedModels: string[];
}

export async function generateWithFallbackQueue(options: {
  apiKey: string;
  modelQueue: string[];
  systemInstruction: string;
  userPrompt: string;
  temperature?: number;
  signal?: AbortSignal;
  onStatus?: (message: string, modelId: string) => void;
}): Promise<GeminiGenerateResult> {
  const trimmedKey = options.apiKey.trim();
  if (!trimmedKey) {
    throw new GeminiApiError(
      'MISSING_KEY',
      'API Key Gemini belum diisi. Masukkan kunci di Pengaturan AI atau gunakan Mode Tanpa Key.',
      { suggestBridge: true }
    );
  }

  const queue = sanitizeModelQueue(
    options.modelQueue.map((m) => m.trim()).filter((m) => m.length > 0)
  );
  if (options.modelQueue.filter((m) => m.trim().length > 0).length === 0) {
    throw new GeminiApiError('MODEL_UNAVAILABLE', 'Antrean model Gemini kosong. Muat ulang model di Pengaturan AI.');
  }

  const attemptedModels: string[] = [];
  let lastQuotaOrBusyError: GeminiApiError | null = null;

  for (let i = 0; i < queue.length; i++) {
    const modelId = queue[i].trim();
    attemptedModels.push(modelId);

    if (options.signal?.aborted) {
      throw new GeminiApiError('CANCELLED', 'Proses generate dibatalkan oleh pengguna.');
    }

    if (i === 0) {
      options.onStatus?.(`Menghubungi ${modelId}...`, modelId);
    }

    const { signal, cleanup, didTimeout } = createLinkedController(90_000, options.signal);
    try {
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
        modelId
      )}:generateContent`;

      const body = {
        systemInstruction: {
          parts: [{ text: options.systemInstruction }]
        },
        contents: [
          {
            role: 'user',
            parts: [{ text: options.userPrompt }]
          }
        ],
        generationConfig: {
          temperature: options.temperature ?? 0.65
        }
      };

      const resp = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-goog-api-key': trimmedKey
        },
        body: JSON.stringify(body),
        signal
      });

      if (!resp.ok) {
        const apiMsg = await parseGeminiErrorMessage(resp);
        if (resp.status === 401 || resp.status === 403 || (resp.status === 400 && /api[_ ]?key/i.test(apiMsg))) {
          throw new GeminiApiError(
            'INVALID_KEY',
            `API Key Gemini tidak valid atau ditolak (${resp.status}): ${apiMsg}`,
            { status: resp.status }
          );
        }

        const isRetryableNextModel =
          resp.status === 429 ||
          resp.status === 404 ||
          resp.status === 500 ||
          resp.status === 502 ||
          resp.status === 503 ||
          resp.status === 504;
        if (isRetryableNextModel && i < queue.length - 1) {
          const nextModel = queue[i + 1];
          const reason = resp.status === 429 ? 'kuota penuh' : resp.status === 404 ? 'tidak tersedia' : 'sedang sibuk';
          options.onStatus?.(`Model ${modelId} ${reason} (${resp.status}), beralih ke cadangan ${nextModel}...`, nextModel);
          lastQuotaOrBusyError = new GeminiApiError(
            resp.status === 429 ? 'QUOTA_EXCEEDED' : 'MODEL_UNAVAILABLE',
            apiMsg,
            { status: resp.status, suggestBridge: true }
          );
          continue;
        }

        if (resp.status === 429) {
          throw new GeminiApiError(
            'QUOTA_EXCEEDED',
            `Semua model dalam antrean terkena limit kuota (429). Anda dapat beralih ke Mode Tanpa Key agar tetap bisa membuat video gratis.`,
            { status: 429, suggestBridge: true }
          );
        }

        throw new GeminiApiError(
          'MODEL_UNAVAILABLE',
          `Model ${modelId} gagal merespons (${resp.status}): ${apiMsg}`,
          { status: resp.status, suggestBridge: i === queue.length - 1 }
        );
      }

      let json: {
        candidates?: Array<{
          finishReason?: string;
          content?: { parts?: Array<{ text?: string; thought?: boolean }> };
        }>;
        usageMetadata?: { totalTokenCount?: number };
        promptFeedback?: { blockReason?: unknown };
      };
      try {
        json = await resp.json();
      } catch (jsonErr) {
        if (i < queue.length - 1) {
          const nextModel = queue[i + 1];
          options.onStatus?.(`Respon ${modelId} tidak valid, beralih ke ${nextModel}...`, nextModel);
          lastQuotaOrBusyError = new GeminiApiError(
            'BAD_RESPONSE',
            `Model ${modelId} mengembalikan respon non-JSON (${jsonErr instanceof Error ? jsonErr.message : String(jsonErr)}).`
          );
          continue;
        }
        throw new GeminiApiError(
          'BAD_RESPONSE',
          `Model ${modelId} mengembalikan respon non-JSON (${jsonErr instanceof Error ? jsonErr.message : String(jsonErr)}).`
        );
      }
      const candidate = json?.candidates?.[0];
      const parts = candidate?.content?.parts;
      const text = Array.isArray(parts)
        ? parts
            .filter((p) => !p?.thought)
            .map((p: { text?: string }) => (typeof p?.text === 'string' ? p.text : ''))
            .join('\n')
            .trim()
        : '';

      if (candidate?.finishReason === 'MAX_TOKENS' && !/```[\s\S]*```/.test(text) && !/<\/html>/i.test(text)) {
        if (i < queue.length - 1) {
          const nextModel = queue[i + 1];
          options.onStatus?.(`Output ${modelId} terpotong (MAX_TOKENS), beralih ke ${nextModel}...`, nextModel);
          lastQuotaOrBusyError = new GeminiApiError(
            'BAD_RESPONSE',
            `Output ${modelId} terpotong batas token (MAX_TOKENS).`
          );
          continue;
        }
        throw new GeminiApiError(
          'BAD_RESPONSE',
          'Output Gemini terpotong karena batas MAX_TOKENS sebelum dokumen HTML selesai. Coba perpendek prompt atau ulangi.'
        );
      }

      if (!text) {
        const blockReason = json?.promptFeedback?.blockReason;
        if (!blockReason && i < queue.length - 1) {
          const nextModel = queue[i + 1];
          options.onStatus?.(`Respon ${modelId} kosong, beralih ke ${nextModel}...`, nextModel);
          lastQuotaOrBusyError = new GeminiApiError('BAD_RESPONSE', `Model ${modelId} mengembalikan respon kosong.`);
          continue;
        }
        throw new GeminiApiError(
          'BAD_RESPONSE',
          blockReason
            ? `Permintaan diblokir filter keamanan Gemini (${String(blockReason)}). Coba ubah kata kunci Anda.`
            : 'Gemini mengembalikan respon kosong tanpa kode HTML.'
        );
      }

      const totalTokens = Number(json?.usageMetadata?.totalTokenCount) || 0;
      recordDailyUsage(totalTokens);

      return {
        text,
        modelUsed: modelId,
        totalTokens,
        attemptedModels
      };
    } catch (err) {
      if (err instanceof GeminiApiError) {
        if (err.code === 'QUOTA_EXCEEDED' && i < queue.length - 1) {
          lastQuotaOrBusyError = err;
          continue;
        }
        throw err;
      }
      if (isAbortError(err)) {
        if (options.signal?.aborted && !didTimeout()) {
          throw new GeminiApiError('CANCELLED', 'Proses generate dibatalkan oleh pengguna.');
        }
        if (i < queue.length - 1) {
          const nextModel = queue[i + 1];
          options.onStatus?.(`Timeout pada ${modelId}, mencoba cadangan ${nextModel}...`, nextModel);
          lastQuotaOrBusyError = new GeminiApiError('NETWORK', `Timeout 90 detik pada ${modelId}.`);
          continue;
        }
        throw new GeminiApiError('NETWORK', `Waktu tunggu habis (90 detik) saat menghubungi ${modelId}.`);
      }
      const msg = err instanceof Error ? err.message : String(err);
      throw new GeminiApiError('NETWORK', `Gangguan jaringan saat menghubungi Gemini: ${msg}`);
    } finally {
      cleanup();
    }
  }

  throw (
    lastQuotaOrBusyError ??
    new GeminiApiError(
      'QUOTA_EXCEEDED',
      'Seluruh model cadangan tidak dapat dipakai. Gunakan Mode Tanpa Key.',
      { suggestBridge: true }
    )
  );
}

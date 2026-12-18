/**
 * Model providers & subscriptions registry (decision 2026-12-12).
 * Several instances of the same provider type may coexist (different base URLs, auth modes, keys, limits).
 * Only `secret_ref` references are stored — never key values; `extra_params` holds non-secret options.
 */
export type ProviderType = 'grok_build' | 'cursor_agent' | 'codex' | 'claude' | 'qwen' | 'openai_compatible';
export const PROVIDER_TYPES: readonly ProviderType[] = ['grok_build', 'cursor_agent', 'codex', 'claude', 'qwen', 'openai_compatible'];
export type ProviderAuthMode = 'subscription' | 'api_key' | 'cli_profile';
export const PROVIDER_AUTH_MODES: readonly ProviderAuthMode[] = ['subscription', 'api_key', 'cli_profile'];

export interface ProviderInput {
  slug: string;
  name: string;
  providerType: string;
  authMode: string;
  baseUrl?: string | null;
  modelName?: string | null;
  secretRef?: string | null;
  extraParams?: Record<string, unknown> | null;
  enabled?: boolean;
  priority?: number;
  companyId?: string | null;
  rateLimitPerMin?: number | null;
  monthlyCostLimitMinor?: number | null;
}

export type ProviderValidationCode =
  | 'provider.invalid_slug' | 'provider.invalid_type' | 'provider.invalid_auth_mode' | 'provider.base_url_required'
  | 'provider.invalid_base_url' | 'provider.secret_ref_required' | 'provider.invalid_secret_ref' | 'provider.raw_secret'
  | 'provider.invalid_params' | 'provider.invalid_name';

export const SLUG_RE = /^[a-z0-9][a-z0-9-]{1,47}$/;
/** References to the secret store: scheme://path or name:path (e.g. vault://grok/main, env:OPENAI_KEY_ALT). */
export const SECRET_REF_RE = /^(vault|env|file|keychain|secret):(\/\/)?[A-Za-z0-9._\/-]{1,200}$/;
const SECRET_KEY_RE = /(key|token|secret|password|passwd|credential|auth|cookie|bearer|private)/i;
const SECRET_VALUE_RE = /(\bsk-[A-Za-z0-9_-]{12,}|\bxai-[A-Za-z0-9]{12,}|\bghp_[A-Za-z0-9]{12,}|\bglpat-[A-Za-z0-9_-]{12,}|-----BEGIN [A-Z ]*PRIVATE KEY-----|\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}|:\/\/[^\s/:@]+:[^\s/@]+@)/;

/** Returns the dotted path of the first secret-looking entry, or null. Keys ending in `_ref`/`Ref` are allowed. */
export function findRawSecret(v: unknown, path = 'extraParams'): string | null {
  if (typeof v === 'string') return SECRET_VALUE_RE.test(v) ? path : null;
  if (Array.isArray(v)) { for (let i = 0; i < v.length; i++) { const r = findRawSecret(v[i], `${path}[${i}]`); if (r) return r; } return null; }
  if (v && typeof v === 'object') {
    for (const [k, x] of Object.entries(v)) {
      if (SECRET_KEY_RE.test(k) && !/(_ref|Ref)$/.test(k) && !/^(max_tokens|maxTokens|auth_mode|authMode)$/.test(k)) return `${path}.${k}`;
      const r = findRawSecret(x, `${path}.${k}`); if (r) return r;
    }
  }
  return null;
}

/** Pure validation of a full provider record; returns the first error or null. */
export function validateProvider(p: ProviderInput): { code: ProviderValidationCode; field: string } | null {
  if (!SLUG_RE.test(p.slug ?? '')) return { code: 'provider.invalid_slug', field: 'slug' };
  if (!p.name || typeof p.name !== 'string' || p.name.length > 120) return { code: 'provider.invalid_name', field: 'name' };
  if (!PROVIDER_TYPES.includes(p.providerType as ProviderType)) return { code: 'provider.invalid_type', field: 'providerType' };
  if (!PROVIDER_AUTH_MODES.includes(p.authMode as ProviderAuthMode)) return { code: 'provider.invalid_auth_mode', field: 'authMode' };
  if (p.providerType === 'openai_compatible' && !p.baseUrl) return { code: 'provider.base_url_required', field: 'baseUrl' };
  if (p.baseUrl) {
    try {
      const u = new URL(p.baseUrl);
      if (!/^https?:$/.test(u.protocol) || u.username || u.password) return { code: 'provider.invalid_base_url', field: 'baseUrl' };
      if (SECRET_VALUE_RE.test(p.baseUrl) || [...u.searchParams.keys()].some((k) => SECRET_KEY_RE.test(k))) return { code: 'provider.raw_secret', field: 'baseUrl' };
    } catch { return { code: 'provider.invalid_base_url', field: 'baseUrl' }; }
  }
  if (p.secretRef != null && p.secretRef !== '') {
    if (SECRET_VALUE_RE.test(p.secretRef)) return { code: 'provider.raw_secret', field: 'secretRef' };
    if (!SECRET_REF_RE.test(p.secretRef)) return { code: 'provider.invalid_secret_ref', field: 'secretRef' };
  } else if (p.authMode === 'api_key') return { code: 'provider.secret_ref_required', field: 'secretRef' };
  if (p.extraParams != null) {
    if (typeof p.extraParams !== 'object' || Array.isArray(p.extraParams)) return { code: 'provider.invalid_params', field: 'extraParams' };
    const bad = findRawSecret(p.extraParams);
    if (bad) return { code: 'provider.raw_secret', field: bad };
  }
  if (p.modelName != null && SECRET_VALUE_RE.test(p.modelName)) return { code: 'provider.raw_secret', field: 'modelName' };
  return null;
}

/** Normalizes an OpenAI-compatible base URL: trims whitespace and trailing slashes, strips trailing /chat/completions or /chat. */
export function normalizeOpenAiBaseUrl(baseUrl: string): string {
  const s = baseUrl.trim().replace(/\/+$/, '');
  if (/\/chat\/completions$/i.test(s)) return s.replace(/\/chat\/completions$/i, '');
  if (/\/chat$/i.test(s)) return s.replace(/\/chat$/i, '');
  return s;
}

/** Resolves the OpenAI-compatible chat completions endpoint from any user-supplied base URL (/v1, /v1/, /v1/chat/, /v1/chat/completions). */
export function resolveChatCompletionsUrl(baseUrl: string): string {
  const s = baseUrl.trim().replace(/\/+$/, '');
  if (/\/chat\/completions$/i.test(s)) return s;
  if (/\/chat$/i.test(s)) return s + '/completions';
  return s + '/chat/completions';
}

/** Resolves the OpenAI-compatible /models endpoint from any user-supplied base URL. */
export function resolveModelsUrl(baseUrl: string): string {
  return normalizeOpenAiBaseUrl(baseUrl) + '/models';
}

const RU_TRANSLIT: Record<string, string> = {
  а: 'a', б: 'b', в: 'v', г: 'g', д: 'd', е: 'e', ё: 'e', ж: 'zh', з: 'z', и: 'i', й: 'y',
  к: 'k', л: 'l', м: 'm', н: 'n', о: 'o', п: 'p', р: 'r', с: 's', т: 't', у: 'u', ф: 'f',
  х: 'h', ц: 'ts', ч: 'ch', ш: 'sh', щ: 'sch', ъ: '', ы: 'y', ь: '', э: 'e', ю: 'yu', я: 'ya',
};

/** Generates a valid provider slug ([a-z0-9][a-z0-9-]{1,47}) from a display name (with Cyrillic transliteration). */
export function slugifyProviderName(name: string, fallback = 'provider'): string {
  const lowered = name.trim().toLowerCase();
  let translit = '';
  for (const ch of lowered) translit += RU_TRANSLIT[ch] ?? ch;
  const cleaned = translit.replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 42).replace(/-+$/g, '');
  if (cleaned.length >= 2 && SLUG_RE.test(cleaned)) return cleaned;
  if (cleaned.length === 1) return cleaned + '-1';
  return fallback;
}

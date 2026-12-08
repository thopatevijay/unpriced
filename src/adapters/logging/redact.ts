// Redaction shared by the pino logger and Sentry's beforeSend (security model, ADR 0009): logs and error
// events never carry an API key, an authorization header, a raw request/response body or a key sent in a
// URL query. Pure, dependency-free, so the browser Sentry config can import it too.

export const REDACTED = "[Redacted]";

// pino `redact.paths` (fast-redact syntax). One level of nesting covers `logger.info({ req: { headers } })`.
export const REDACT_PATHS: readonly string[] = [
  "apiKey",
  "api_key",
  "*.apiKey",
  "*.api_key",
  "headers.authorization",
  'headers["x-cg-pro-api-key"]',
  "*.headers.authorization",
  '*.headers["x-cg-pro-api-key"]',
  "body",
  "*.body",
];

// Keys whose value is dropped wherever they appear (compared lower-cased, `-` and `_` ignored).
const SENSITIVE_KEYS = new Set(["apikey", "authorization", "xcgproapikey", "body", "cookie", "setcookie"]);

// `?api-key=…`, CoinGecko's `x_cg_pro…` / `x-cg-demo…` key params and friends inside any string (URLs,
// error messages).
const KEY_QUERY = /((?:^|[?&])(?:api[-_]?key|x[-_]cg[-_](?:pro|demo)[-_]api[-_]key)=)[^&#\s"']*/gi;

export function scrubString(value: string): string {
  return value.replace(KEY_QUERY, `$1${REDACTED}`);
}

export function isSensitiveKey(key: string): boolean {
  return SENSITIVE_KEYS.has(key.toLowerCase().replace(/[-_]/g, ""));
}

const MAX_DEPTH = 8;

// Returns a scrubbed deep copy: sensitive keys become REDACTED, every string has key queries removed.
export function scrubValue<T>(value: T, depth = 0): T {
  if (typeof value === "string") return scrubString(value) as T;
  if (value === null || typeof value !== "object" || depth > MAX_DEPTH) return value;
  if (Array.isArray(value)) return value.map((v: unknown) => scrubValue(v, depth + 1)) as T;
  if (value instanceof Error) {
    // Error messages and stacks can quote a URL; keep name/message/stack, scrubbed.
    return { type: value.name, message: scrubString(value.message), stack: scrubString(value.stack ?? "") } as T;
  }
  const out: Record<string, unknown> = {};
  for (const [key, inner] of Object.entries(value)) {
    out[key] = isSensitiveKey(key) ? REDACTED : scrubValue(inner, depth + 1);
  }
  return out as T;
}

// Recording plumbing for the M0-04 CoinGecko spike: one SDK client, a call counter, /key deltas,
// trimmed fixture writes with a manifest per folder, and a local spend log. The API key is read
// from the environment by the SDK only; it is never written, logged or put in a manifest.
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import Coingecko, { APIError } from '@coingecko/coingecko-typescript';

export const FIXTURE_ROOT = 'tests/fixtures/coingecko';
const SPEND_LOG = 'docs/recon/coingecko-calls.jsonl';

export type Params = Record<string, string | number | boolean | undefined>;

export interface CallResult {
  status: number;
  body: unknown;
  ms: number;
}

export interface ManifestEntry {
  file: string;
  path: string;
  params: Params;
  recordedAt: string;
  status: number;
  credits: number | null;
  rowsTotal?: number;
  rowsKept?: number;
  note?: string;
}

let calls = 0;
export const callCount = (): number => calls;

export function client(apiKey = process.env.COINGECKO_API_KEY): Coingecko {
  if (!apiKey) throw new Error('COINGECKO_API_KEY is not set (load .env with node --env-file=.env)');
  return new Coingecko({ proAPIKey: apiKey, environment: 'pro', baseURL: null, maxRetries: 0, timeout: 30_000 });
}

/** Runs one SDK call, counting it; an APIError becomes a result carrying the error envelope. */
export async function run(label: string, fn: () => PromiseLike<unknown>): Promise<CallResult> {
  calls += 1;
  const started = Date.now();
  try {
    const body = await fn();
    return logSpend(label, { status: 200, body, ms: Date.now() - started });
  } catch (err) {
    if (err instanceof APIError && typeof err.status === 'number') {
      return logSpend(label, { status: err.status, body: err.error ?? null, ms: Date.now() - started });
    }
    throw err;
  }
}

function logSpend(label: string, r: CallResult): CallResult {
  mkdirSync(dirname(SPEND_LOG), { recursive: true });
  appendFileSync(SPEND_LOG, `${JSON.stringify({ at: new Date().toISOString(), label, status: r.status, ms: r.ms })}\n`);
  return r;
}

export interface KeyUsage {
  accountTotal: number;
  keyTotal: number;
}

export async function keyUsage(cg: Coingecko): Promise<KeyUsage> {
  const r = await run('GET /key', () => cg.key.get());
  if (r.status !== 200) throw new Error(`/key returned ${r.status}`);
  const k = r.body as { current_total_monthly_calls: number; api_key_current_total_monthly_calls: number };
  return { accountTotal: k.current_total_monthly_calls, keyTotal: k.api_key_current_total_monthly_calls };
}

/** Wraps one call in /key reads; returns the key-level delta minus the /key call itself (if it counts). */
export async function withCredits(
  cg: Coingecko,
  label: string,
  fn: () => PromiseLike<unknown>,
  keySelfCost: number,
): Promise<CallResult & { credits: number }> {
  const before = await keyUsage(cg);
  const r = await run(label, fn);
  const after = await keyUsage(cg);
  return { ...r, credits: after.keyTotal - before.keyTotal - keySelfCost };
}

/** Keeps the first `keep` rows of `data` when it is an array; reports how many there were. */
export function trimRows(body: unknown, keep: number): { body: unknown; total?: number; kept?: number } {
  if (!body || typeof body !== 'object' || !Array.isArray((body as { data?: unknown }).data)) return { body };
  const data = (body as { data: unknown[] }).data;
  return { body: { ...(body as object), data: data.slice(0, keep) }, total: data.length, kept: Math.min(keep, data.length) };
}

/** Cursors are opaque base64 JSON that carry a request fingerprint (`fp`); keep only whether one existed. */
function redactCursor(body: unknown): unknown {
  const meta = (body as { meta?: { next_cursor?: unknown } } | null)?.meta;
  if (!meta || typeof meta.next_cursor !== 'string') return body;
  return { ...(body as object), meta: { ...meta, next_cursor: 'REDACTED_OPAQUE_CURSOR' } };
}

export function save(dir: string, name: string, rawBody: unknown, entry: Omit<ManifestEntry, 'file' | 'recordedAt'>): void {
  const body = redactCursor(rawBody);
  const folder = join(FIXTURE_ROOT, dir);
  mkdirSync(folder, { recursive: true });
  const file = `${name}.json`;
  writeFileSync(join(folder, file), `${JSON.stringify(body, null, 2)}\n`);
  const manifestPath = join(folder, 'manifest.json');
  const manifest: ManifestEntry[] = existsSync(manifestPath) ? JSON.parse(readFileSync(manifestPath, 'utf8')) : [];
  const next = manifest.filter((m) => m.file !== file);
  next.push({ file, recordedAt: new Date().toISOString(), ...entry });
  next.sort((a, b) => a.file.localeCompare(b.file));
  writeFileSync(manifestPath, `${JSON.stringify(next, null, 2)}\n`);
}

export const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

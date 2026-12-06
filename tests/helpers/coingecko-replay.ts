// Replays recorded CoinGecko responses (tests/fixtures/coingecko, M0-04/M0-05/M2-02) through an injected
// `fetch`, so the real SDK, transport and adapter run end to end with no network and no key. Each fixture
// is served for the path its manifest records; several fixtures on one path are served in order (the last
// repeats). `status(...)` answers a bare HTTP status for transport tests (429/503 were never captured live).
import { readFileSync } from "node:fs";
import { join } from "node:path";

const ROOT = "tests/fixtures/coingecko";

interface ManifestEntry {
  file: string;
  path: string;
  status: number;
}

export interface Served {
  status: number;
  body: string;
  headers?: Record<string, string>;
}

export interface RecordedRequest {
  url: URL;
  headers: Headers;
}

/** The recorded body and status of `dir/file.json`, keyed by the path the manifest gives. */
export function fixture(ref: string, mutate?: (body: unknown) => unknown): Served & { path: string } {
  const [dir, file] = ref.split("/");
  if (!dir || !file) throw new Error(`fixture ref must be dir/file.json: ${ref}`);
  const manifest = JSON.parse(readFileSync(join(ROOT, dir, "manifest.json"), "utf8")) as ManifestEntry[];
  const entry = manifest.find((m) => m.file === file);
  if (!entry) throw new Error(`no manifest entry for ${ref}`);
  const text = readFileSync(join(ROOT, dir, file), "utf8");
  const body = mutate ? JSON.stringify(mutate(JSON.parse(text))) : text;
  return { path: entry.path, status: entry.status, body };
}

/** A bare status (no recorded body exists for it). */
export function status(code: number, path: string, headers: Record<string, string> = {}): Served & { path: string } {
  return { path, status: code, body: JSON.stringify({ status: { error_code: code, error_message: "replayed status" } }), headers };
}

export interface Replay {
  fetch: typeof fetch;
  requests: RecordedRequest[];
}

export function replay(...served: Array<Served & { path: string }>): Replay {
  const queues = new Map<string, Served[]>();
  for (const s of served) queues.set(s.path, [...(queues.get(s.path) ?? []), s]);
  const requests: RecordedRequest[] = [];
  const doFetch = async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    requests.push({ url, headers: new Headers(init?.headers) });
    const path = url.pathname.replace(/^\/api\/v3/, "");
    const queue = queues.get(path);
    if (!queue || queue.length === 0) throw new Error(`replay: no fixture for ${path}`);
    const next = queue.length > 1 ? queue.shift()! : queue[0]!;
    return new Response(next.body, { status: next.status, headers: { "content-type": "application/json", ...next.headers } });
  };
  return { fetch: doFetch as typeof fetch, requests };
}

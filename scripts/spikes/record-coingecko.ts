// M0-04 CoinGecko spike recorder.
// Usage: node --env-file=.env scripts/spikes/record-coingecko.ts <step> [args]
// Every call goes through the official SDK (environment: 'pro'); fixtures land in
// tests/fixtures/coingecko/<endpoint>/ with a manifest.json. The key header is never written.
import { writeFileSync } from 'node:fs';
import type Coingecko from '@coingecko/coingecko-typescript';
import { callCount, client, keyUsage, run, save, type Params } from './cg-recorder.ts';
import { isoDay, walkWindow, windowsBack } from './cg-wallet.ts';
import { CREDIT_CLASSES, PLAN } from './cg-plan.ts';
import { measureCredits, record, recordErrors } from './cg-steps.ts';
import { crossref } from './cg-crossref.ts';
import { scanReplay } from './cg-scan.ts';

type Step = (cg: Coingecko, args: string[]) => Promise<void>;

/** Raw GET through the SDK transport, for exploration only (nothing is saved). */
export function raw(cg: Coingecko, path: string, query: Params = {}): Promise<{ status: number; body: unknown }> {
  return run(`GET ${path}`, () => cg.get(path, { query }));
}

const stepKey: Step = async (cg) => {
  const a = await keyUsage(cg);
  const b = await keyUsage(cg);
  const c = await keyUsage(cg);
  console.log('key totals a,b,c:', a.keyTotal, b.keyTotal, c.keyTotal, 'account:', a.accountTotal, b.accountTotal, c.accountTotal);
  const r = await run('GET /key', () => cg.key.get());
  save('key', 'key', r.body, { path: '/key', params: {}, status: r.status, credits: c.keyTotal - b.keyTotal, note: 'credits = /key self-cost (delta between two consecutive /key reads)' });
};

const stepRaw: Step = async (cg, [path, json]) => {
  if (!path) throw new Error('raw <path> [json-query]');
  const r = await raw(cg, path, json ? (JSON.parse(json) as Params) : {});
  // Exploration output goes to a scratch file outside the repo (OUT), never into fixtures.
  if (process.env.OUT) writeFileSync(process.env.OUT, JSON.stringify(r.body));
  console.log(r.status, JSON.stringify(r.body).slice(0, Number(process.env.MAXLEN ?? 400)));
};

/** depth <wallet> <startISO> [endISO]: rows per 30-day window, trades and transfers. */
const stepDepth: Step = async (cg, [wallet, start, end]) => {
  if (!wallet || !start) throw new Error('depth <wallet> <startISO> [endISO]');
  for (const w of windowsBack(start, end ?? isoDay(Date.now()))) {
    const line: string[] = [`${w.from}..${w.to}`];
    for (const kind of ['trades', 'transfers'] as const) {
      const r = await walkWindow(cg, kind, wallet, w);
      const ts = r.rows.map((x) => String(x.attributes.block_timestamp)).sort();
      line.push(`${kind}=${r.rows.length}(${r.pages.length}p,${r.pages.at(-1)?.status}) oldest=${ts[0] ?? '-'}`);
    }
    console.log(line.join('  '));
  }
};

/** record [filter]: every fixture in PLAN (or those whose dir/name contains `filter`), plus the error envelopes. */
const stepRecord: Step = async (cg, [filter]) => {
  await record(cg, filter ? PLAN.filter((r) => `${r.dir}/${r.name}`.includes(filter)) : PLAN);
  if (!filter) await recordErrors(cg);
};

const stepCredits: Step = async (cg) => {
  const classes = await measureCredits(cg, CREDIT_CLASSES);
  save("key", "credits", { measuredAt: new Date().toISOString(), method: "GET /key before, 5 calls, 8 s settle, GET /key after; delta minus the first /key read; key shared with parallel workers", classes }, { path: "/key", params: {}, status: 200, credits: null, note: "per-class credits per call" });
};

const steps: Record<string, Step> = { key: stepKey, raw: stepRaw, depth: stepDepth, record: stepRecord, credits: stepCredits, errors: recordErrors, crossref: async (_cg, sigs) => crossref(sigs),
  scan: async (cg, [w, start]) => console.log(JSON.stringify(await scanReplay(cg, w ?? '', start ?? '2025-12-01'))),
};

async function main(): Promise<void> {
  const [name, ...args] = process.argv.slice(2);
  const step = name ? steps[name] : undefined;
  if (!step) throw new Error(`unknown step "${name ?? ''}"; one of: ${Object.keys(steps).join(', ')}`);
  const cg = client();
  await step(cg, args);
  console.error(`calls made: ${callCount()}`);
}

await main();

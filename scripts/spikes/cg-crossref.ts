// Cross-checks wallet-trade rows against Solana: getTransaction(signature).slot must equal block_number.
// Uses Helius mainnet RPC (key from the environment, never written). Saves only signature, slot,
// blockTime and the fee payer; the request is recorded without the URL or key.
import { save } from './cg-recorder.ts';

interface TxSummary { signature: string; slot: number; blockTime: number | null; feePayer: string; failed: boolean }

async function getTransaction(signature: string): Promise<TxSummary> {
  const key = process.env.HELIUS_API_KEY;
  if (!key) throw new Error('HELIUS_API_KEY is not set (load .env with node --env-file=.env)');
  const res = await fetch(`https://mainnet.helius-rpc.com/?api-key=${key}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'getTransaction', params: [signature, { encoding: 'json', maxSupportedTransactionVersion: 1, commitment: 'finalized' }] }),
    signal: AbortSignal.timeout(30_000),
  });
  if (!res.ok) throw new Error(`Helius getTransaction HTTP ${res.status}`);
  const body = (await res.json()) as { result?: { slot: number; blockTime: number | null; meta: { err: unknown }; transaction: { message: { accountKeys: string[] } } } };
  const r = body.result;
  if (!r) throw new Error(`no transaction for ${signature}`);
  return { signature, slot: r.slot, blockTime: r.blockTime, feePayer: r.transaction.message.accountKeys[0] ?? '', failed: r.meta.err !== null };
}

export async function crossref(signatures: string[]): Promise<void> {
  const rows: TxSummary[] = [];
  for (const s of signatures) rows.push(await getTransaction(s));
  save('cross-ref', 'helius-slots', rows, {
    path: 'Helius mainnet JSON-RPC getTransaction',
    params: { encoding: 'json', maxSupportedTransactionVersion: 1, commitment: 'finalized', signatures: signatures.join(',') },
    status: 200, credits: signatures.length, note: 'Helius credits (1 per getTransaction); trimmed to signature, slot, blockTime, fee payer',
  });
  for (const r of rows) console.log(r.signature.slice(0, 10), r.slot, r.feePayer, r.failed);
}

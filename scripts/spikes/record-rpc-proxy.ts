/**
 * M4-01 recorder: one real mainnet response per /api/rpc allowlisted method, for the route tests to replay.
 * Writes tests/fixtures/helius/rpc-proxy/<method>.json ({ request, httpStatus, body, recordedAt }). The
 * request is exactly what the proxy forwards (simulateTransaction params already forced). ~4 credits.
 * Read-only calls only: the transaction is simulated with sigVerify:false, never signed or sent.
 *
 *   node --env-file=.env scripts/spikes/record-rpc-proxy.ts
 */
import { mkdirSync, writeFileSync } from "node:fs";
import {
  address,
  appendTransactionMessageInstruction,
  blockhash,
  compileTransaction,
  createTransactionMessage,
  getBase64EncodedWireTransaction,
  pipe,
  setTransactionMessageFeePayer,
  setTransactionMessageLifetimeUsingBlockhash,
  AccountRole,
} from "@solana/kit";
import { decideRpcRequest } from "../../src/core/rpc/proxy-request.ts";
import { PUBLIC_URL, rpc, type RpcCall } from "./helius-client.ts";

const OUT = "tests/fixtures/helius/rpc-proxy";
const DEMO_WALLET = "21Nhije5m5j9hCdwLiksG7kvz6QM2V5wD1z99VSxM2Hk"; // tests/fixtures/wallets.json (public)
const USDC_MINT = "EPjFWJd5AufqSRMcCZGgAmd9NZWDJPHWGCVYKk8ZJnDt";
const TOKEN_PROGRAM = "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA";
// The account-close case (tests/fixtures/helius/cases/account-close.json).
const SIGNATURE = "51NqQjVHUQK6VwEacHi6PtsVZFQ46TKHzAcTpmeeDgJCT5tucyT1Yi5opzNMPrYbFiuQR5rWvHzzTNcdKXYdwXdL";
const SYSTEM_PROGRAM = "11111111111111111111111111111111";

/** An unsigned 0-lamport self-transfer from the demo wallet: harmless, and never signed. */
function demoTransaction(recentBlockhash: string, lastValidBlockHeight: bigint): string {
  const payer = address(DEMO_WALLET);
  const data = new Uint8Array(12);
  data[0] = 2; // SystemInstruction::Transfer; lamports (u64 LE) stay 0
  const message = pipe(
    createTransactionMessage({ version: 0 }),
    (m) => setTransactionMessageFeePayer(payer, m),
    (m) => setTransactionMessageLifetimeUsingBlockhash({ blockhash: blockhash(recentBlockhash), lastValidBlockHeight }, m),
    (m) =>
      appendTransactionMessageInstruction(
        {
          programAddress: address(SYSTEM_PROGRAM),
          accounts: [
            { address: payer, role: AccountRole.WRITABLE_SIGNER },
            { address: payer, role: AccountRole.WRITABLE },
          ],
          data,
        },
        m,
      ),
  );
  return getBase64EncodedWireTransaction(compileTransaction(message));
}

async function record(file: string, clientBody: unknown): Promise<unknown> {
  const decision = decideRpcRequest(clientBody);
  if (!decision.ok) throw new Error(`${file}: the proxy would refuse this request (${decision.code})`);
  // The spike client always sends id 1; the proxy itself forwards the client's id.
  const request: RpcCall & { jsonrpc: "2.0"; id: number } = { jsonrpc: "2.0", id: 1, method: decision.call.method, params: decision.call.params };
  const out = await rpc(request);
  writeFileSync(`${OUT}/${file}.json`, JSON.stringify({ url: PUBLIC_URL, recordedAt: new Date().toISOString(), clientBody, request, httpStatus: out.httpStatus, body: out.body }, null, 2) + "\n");
  console.log(`${file}: HTTP ${out.httpStatus}, ${out.ms} ms, ${out.credits} credit(s)`);
  return out.body;
}

mkdirSync(OUT, { recursive: true });
const latest = (await record("getLatestBlockhash", { jsonrpc: "2.0", id: 1, method: "getLatestBlockhash", params: [{ commitment: "confirmed" }] })) as {
  result: { value: { blockhash: string; lastValidBlockHeight: number } };
};
await record("getMultipleAccounts", {
  jsonrpc: "2.0",
  id: 2,
  method: "getMultipleAccounts",
  params: [[DEMO_WALLET, USDC_MINT, TOKEN_PROGRAM], { encoding: "base64", commitment: "confirmed", dataSlice: { offset: 0, length: 0 } }],
});
await record("getSignatureStatuses", { jsonrpc: "2.0", id: 3, method: "getSignatureStatuses", params: [[SIGNATURE], { searchTransactionHistory: true }] });
const tx = demoTransaction(latest.result.value.blockhash, BigInt(latest.result.value.lastValidBlockHeight));
// The client asks for sigVerify:true; the proxy forwards sigVerify:false (recorded request shows it).
await record("simulateTransaction", {
  jsonrpc: "2.0",
  id: 4,
  method: "simulateTransaction",
  params: [tx, { encoding: "base64", sigVerify: true, replaceRecentBlockhash: true, commitment: "confirmed" }],
});

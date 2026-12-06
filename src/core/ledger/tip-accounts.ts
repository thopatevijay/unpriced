// Jito tip accounts (M2-01). A SOL transfer from the wallet to one of these is a `tip` leg, never part of
// a trade.
//
// Source: the Jito block engine's `getTipAccounts` JSON-RPC method
// (POST https://mainnet.block-engine.jito.wtf/api/v1/getTipAccounts, documented at
// https://docs.jito.wtf/lowlatencytxnsend/#gettipaccounts), fetched 2026-12-06 17:15 UTC. It returned
// exactly these 8 accounts. Two of them also appear as tip destinations in the recorded M0-03 fixtures.
// If Jito adds accounts, a tip to a new one falls into the trade residual or a platform fee: refresh the
// list from the same call.
export const JITO_TIP_ACCOUNTS: ReadonlySet<string> = new Set([
  "96gYZGLnJYVFmbjzopPSU6QiEV5fGqZNyN9nmNhvrZU5",
  "HFqU5x63VTqvQss8hp11i4wVV8bD44PvwucfZ2bU7gRe",
  "Cw8CFyM9FkoMi7K7Crf6HNQqf4uEMzpKw6QNghXLvLkY",
  "ADaUMid9yfUytqMBgopwjb2DTLSokTSzL1zt6iGPaS49",
  "DfXygSm4jCyNCybVYYK6DwvWqjKee8pbDmJGcLWNDXjh",
  "ADuUkR4vqLUMWXxW9gh6D6L8pMSawimctcNZ5pGwDcEt",
  "DttWaMuVvTiduZRnguLF7jNxTgiMBZ1hyAumKUiL2KRL",
  "3AVi9Tg9Uo68tJfuvoKvqKNWKkC5wPdSSdeBnizKZ6jT",
]);

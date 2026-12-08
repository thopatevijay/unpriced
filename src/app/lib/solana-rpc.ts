// The browser's Solana RPC client (M4-01, ADR 0009). It talks to the app's own /api/rpc only: the Helius URL
// and key stay on the server, and the page CSP allows no other RPC origin. The type is narrowed to the four
// methods the proxy allows, so code that calls anything else (sendTransaction, …) does not compile; the user's
// wallet sends the signed transaction itself.
import {
  createSolanaRpc,
  type GetLatestBlockhashApi,
  type GetMultipleAccountsApi,
  type GetSignatureStatusesApi,
  type Rpc,
  type SimulateTransactionApi,
} from "@solana/kit";

export const RPC_PROXY_PATH = "/api/rpc";

export type BrowserRpc = Rpc<GetLatestBlockhashApi & GetMultipleAccountsApi & GetSignatureStatusesApi & SimulateTransactionApi>;

/** An RPC client against this origin's /api/rpc. `origin` defaults to the page's (browser only). */
export function createBrowserRpc(origin: string = window.location.origin): BrowserRpc {
  return createSolanaRpc(new URL(RPC_PROXY_PATH, origin).toString());
}

// M3-05: reads a Koinly bulk-edit export off the main thread. The File arrives by postMessage (a structured clone of
// the local file handle), is read and parsed here, and only the parse result (`{ txHash, currency, date }` rows and
// skip counts) goes back. Nothing here touches the network.
import { KOINLY_MAX_BYTES, parseKoinlyMissingRates, type KoinlyParseResult } from "@/core/exports/koinly-missing-rates";

export type WorkerReply = KoinlyParseResult | { ok: false; error: "read" };

self.onmessage = async (event: MessageEvent<File>) => {
  const file = event.data;
  let reply: WorkerReply;
  try {
    reply = file.size > KOINLY_MAX_BYTES ? { ok: false, error: "too_large" } : parseKoinlyMissingRates(await file.text(), file.size);
  } catch {
    reply = { ok: false, error: "read" };
  }
  self.postMessage(reply);
};

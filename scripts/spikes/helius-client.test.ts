// Spike client credit metering (BL-01 7461715717): DAS calls are metered at 10, not 1.
import { describe, expect, it } from "vitest";
import { estimateCredits } from "./helius-client.ts";

const ok = { jsonrpc: "2.0", id: 1, result: {} };

describe("estimateCredits", () => {
  it("meters DAS calls at 10 credits and other standard RPC calls at 1", () => {
    expect(estimateCredits({ method: "getAsset", params: [] }, 200, ok)).toBe(10);
    expect(estimateCredits({ method: "getAssetsByOwner", params: [] }, 200, ok)).toBe(10);
    expect(estimateCredits({ method: "getTransaction", params: [] }, 200, ok)).toBe(1);
  });

  it("meters gTFA by mode and failed responses at 0", () => {
    const full = { method: "getTransactionsForAddress", params: ["a", { transactionDetails: "full" }] };
    expect(estimateCredits(full, 200, { result: { data: new Array(150).fill(0) } })).toBe(20);
    expect(estimateCredits({ method: "getAsset", params: [] }, 429, null)).toBe(0);
  });
});

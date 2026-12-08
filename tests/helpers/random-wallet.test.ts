import { describe, expect, it } from "vitest";
import { isSolanaAddress } from "@/core/scans/api-schemas";
import { randomWallet } from "./random-wallet";

describe("randomWallet (BL-01 7509301590)", () => {
  it("is always a valid Solana address (the old encoder failed about 1 in 256)", () => {
    // 20 000 draws: the old encoder failed ~78 of them.
    const invalid = Array.from({ length: 20_000 }, randomWallet).filter((w) => !isSolanaAddress(w));
    expect(invalid).toEqual([]);
  });
});

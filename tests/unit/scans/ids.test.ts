import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { base32, isScanId, newScanId, scanDedupeKey, SCAN_ID_LENGTH, utcDay } from "@/core/scans/ids";

const N = 2_000;

describe("scan ids (M1-02)", () => {
  const ids = Array.from({ length: N }, () => newScanId());

  it("are at least 26 characters and match the id pattern", () => {
    expect(SCAN_ID_LENGTH).toBeGreaterThanOrEqual(26);
    for (const id of ids) {
      expect(id.length).toBe(SCAN_ID_LENGTH);
      expect(isScanId(id)).toBe(true);
    }
  });

  it("carry 160 random bits: every bit position varies, and each is ~50% set", () => {
    // Decode back to bits and count ones per position. A timestamp, counter or fixed suffix would pin
    // some positions; 160 positions must all vary across 2000 ids.
    const alphabet = "0123456789abcdefghjkmnpqrstvwxyz";
    const ones = new Array<number>(SCAN_ID_LENGTH * 5).fill(0);
    for (const id of ids) {
      [...id].forEach((c, i) => {
        const v = alphabet.indexOf(c);
        for (let b = 0; b < 5; b++) if ((v >> (4 - b)) & 1) ones[i * 5 + b]! += 1;
      });
    }
    expect(ones.length).toBeGreaterThanOrEqual(128);
    for (const count of ones) {
      // Binomial(2000, 0.5): mean 1000, sd ≈ 22. ±200 is > 9 sd, so a flake is out of the question.
      expect(count).toBeGreaterThan(N / 2 - 200);
      expect(count).toBeLessThan(N / 2 + 200);
    }
  });

  it("two consecutive ids share no predictable suffix or prefix", () => {
    expect(new Set(ids).size).toBe(N);
    let sharedSuffix4 = 0;
    let sharedPrefix4 = 0;
    for (let i = 1; i < N; i++) {
      if (ids[i]!.slice(-4) === ids[i - 1]!.slice(-4)) sharedSuffix4++;
      if (ids[i]!.slice(0, 4) === ids[i - 1]!.slice(0, 4)) sharedPrefix4++;
    }
    // A 4-char match by chance is 1 in 2^20; in 1999 pairs expect ~0.002.
    expect(sharedSuffix4).toBe(0);
    expect(sharedPrefix4).toBe(0);
  });

  it("are built only from the random source", () => {
    const fixed = newScanId((b) => b.fill(0xff));
    expect(fixed).toBe("z".repeat(32));
    expect(newScanId((b) => b.fill(0))).toBe("0".repeat(32));
  });

  it("base32 encodes MSB first", () => {
    expect(base32(Uint8Array.from([0b00001_000, 0b10_00011_0]))).toBe("1230");
  });
});

describe("dedupe key (M1-02)", () => {
  const wallet = "9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM";

  it("is sha256(wallet + matched-row hash + UTC day)", async () => {
    const now = new Date("2026-12-05T23:59:59Z");
    const expected = createHash("sha256").update(`${wallet}\n\n2026-12-05`).digest("hex");
    expect(await scanDedupeKey(wallet, "", now)).toBe(expected);
  });

  it("is the same within a UTC day and differs across days and wallets", async () => {
    const a = await scanDedupeKey(wallet, "", new Date("2026-12-05T00:00:00Z"));
    const b = await scanDedupeKey(wallet, "", new Date("2026-12-05T23:59:59.999Z"));
    const c = await scanDedupeKey(wallet, "", new Date("2026-12-06T00:00:00Z"));
    const d = await scanDedupeKey("So11111111111111111111111111111111111111112", "", new Date("2026-12-05T00:00:00Z"));
    const e = await scanDedupeKey(wallet, "rows", new Date("2026-12-05T00:00:00Z"));
    expect(a).toBe(b);
    expect(new Set([a, c, d, e]).size).toBe(4);
  });

  it("uses the UTC day, not local time", () => {
    expect(utcDay(new Date("2026-12-05T23:30:00-05:00"))).toBe("2026-12-06");
  });
});

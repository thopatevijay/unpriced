import { describe, expect, it } from "vitest";
import {
  apiErrorSchema,
  base58Decode,
  createScanBodySchema,
  isSolanaAddress,
  scanIdSchema,
} from "@/core/scans/api-schemas";
import { newScanId } from "@/core/scans/ids";
import { parsePositiveInt, resolveDailyCap, SCAN_DAILY_CAP } from "@/core/scans/limits";

describe("wallet validation (M1-02)", () => {
  it.each([
    "9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM",
    "So11111111111111111111111111111111111111112",
    "11111111111111111111111111111111", // system program: 32 zero bytes
    "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA",
  ])("accepts %s", (wallet) => {
    expect(isSolanaAddress(wallet)).toBe(true);
    expect(createScanBodySchema.safeParse({ wallet }).success).toBe(true);
  });

  it.each([
    "not-a-wallet",
    "",
    "0OIl0OIl0OIl0OIl0OIl0OIl0OIl0OIl0OIl", // characters outside base58
    "1".repeat(33), // 33 zero bytes: right length, wrong size
    "1".repeat(31), // 31 bytes
    "9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWMM", // 45 chars
    "0x52908400098527886E0F7030069857D2E4169EE7", // EVM address
  ])("rejects %j", (wallet) => {
    expect(isSolanaAddress(wallet)).toBe(false);
    expect(createScanBodySchema.safeParse({ wallet }).success).toBe(false);
  });

  it("decodes base58 with leading-zero bytes", () => {
    expect(base58Decode("11")).toEqual(Uint8Array.from([0, 0]));
    expect(base58Decode("2")).toEqual(Uint8Array.from([1]));
    expect(base58Decode("5R")).toEqual(Uint8Array.from([1, 0]));
  });
});

describe("api schemas (M1-02)", () => {
  it("accepts generated scan ids and rejects others", () => {
    expect(scanIdSchema.safeParse(newScanId()).success).toBe(true);
    expect(scanIdSchema.safeParse("abc").success).toBe(false);
    expect(scanIdSchema.safeParse("../../etc/passwd").success).toBe(false);
  });

  it("has one error shape", () => {
    expect(apiErrorSchema.safeParse({ code: "invalid_wallet", message: "x" }).success).toBe(true);
    expect(apiErrorSchema.safeParse({ code: "nope", message: "x" }).success).toBe(false);
  });
});

describe("limits (M1-02)", () => {
  it("daily cap defaults to 100 and only a positive integer overrides it", () => {
    expect(SCAN_DAILY_CAP).toBe(100);
    expect(resolveDailyCap(undefined)).toBe(100);
    expect(resolveDailyCap("3")).toBe(3);
    for (const bad of ["0", "-1", "abc", "1.5", ""]) expect(resolveDailyCap(bad)).toBe(100);
    expect(parsePositiveInt(" 7 ", 1)).toBe(7);
  });
});

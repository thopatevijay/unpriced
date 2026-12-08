// M4-03 AC4: the devnet proof refuses any cluster but devnet, before building anything (genesis-hash guard).
import { describe, expect, it, vi } from "vitest";
import { assertDevnet, DEVNET_GENESIS_HASH, NotDevnetError, safeUrl } from "./devnet-guard";

// The other public clusters' genesis hashes (`solana genesis-hash --url <cluster>`).
const MAINNET_BETA = "5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d";
const TESTNET = "4uhcVJyU9pJkvQyS88uRDiswHXSCkY3zQawwpjk2NsNY";

describe("assertDevnet", () => {
  it("passes for devnet's genesis hash", async () => {
    await expect(assertDevnet(async () => DEVNET_GENESIS_HASH, "https://api.devnet.solana.com")).resolves.toBeUndefined();
  });

  it.each([MAINNET_BETA, TESTNET, "localValidatorHash111111111111111111111111"])("refuses genesis %s and names devnet", async (hash) => {
    const err = await assertDevnet(async () => hash, "https://example.invalid/rpc").catch((e: unknown) => e);
    expect(err).toBeInstanceOf(NotDevnetError);
    expect((err as Error).message).toMatch(/devnet only/);
  });

  it("refuses when the genesis hash cannot be read", async () => {
    await expect(assertDevnet(() => Promise.reject(new Error("ECONNREFUSED")), "http://127.0.0.1:1")).rejects.toThrow(/confirm it is devnet/);
  });

  it("asks the RPC once and builds nothing else first", async () => {
    const get = vi.fn(async () => MAINNET_BETA);
    await assertDevnet(get, "https://x.invalid").catch(() => undefined);
    expect(get).toHaveBeenCalledTimes(1);
  });

  it("never prints a URL query (api keys)", () => {
    expect(safeUrl("https://devnet.example.com/?api-key=SECRET")).toBe("https://devnet.example.com/");
  });
});

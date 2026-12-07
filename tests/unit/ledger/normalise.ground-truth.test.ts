// Regressions found by the M2-08 ground-truth eval, on recorded mainnet transactions.
import { describe, expect, it } from "vitest";
import { gtfaFullItemSchema } from "@/adapters/helius/gtfa-schema";
import { normalise } from "@/core/ledger/normalise";
import { readPage } from "../../eval/dataset";

const SOL = "So11111111111111111111111111111111111111112";

function tradeLegs(page: string, signature: string, owner: string): [string, string, string][] {
  const tx = readPage(page).response.result.data.find((t) => t.transaction.signatures[0] === signature);
  if (!tx) throw new Error(`no ${signature} in ${page}`);
  const swap = normalise(gtfaFullItemSchema.parse(tx), owner).find((e) => e.kind === "swap");
  return (swap?.legs ?? []).filter((l) => l.role === "trade").map((l) => [l.direction, l.mint, l.rawAmount]);
}

describe("normalise: ground-truth regressions (M2-08)", () => {
  it("a Phoenix fill: the self-owned wSOL vault is the pool, not a platform fee", () => {
    const legs = tradeLegs(
      "tests/fixtures/ground-truth/helius/large-wallet-cont-p1.json",
      "5q2MczL3boVBhDp6P3Yw6bCV3gkPfzuqUP3PK7U8SPF5HvnGXb1UTESmuS57DCpW2xaDLdcgmQ8v5isr7vdQC9gd",
      "3TamJQZhGHJtiVPoBdSy9wHY7EHm6THJJ4oKAhgYXhUP",
    );
    expect(legs).toContainEqual(["out", SOL, "200000000"]);
    expect(legs).toContainEqual(["in", "HRPzFNK7FBQKNJqNRL8ERFbUcMR7BjX9f3dY9Ph3i9jo", "53695492542"]);
  });

  it("a token launch with the first buy: the wallet's top-up of the new mint is rent, not trade", () => {
    const page = ["tests/fixtures/helius/pumpfun-trader/full-p1.json", "tests/fixtures/helius/pumpfun-trader/full-p2.json",
      "tests/fixtures/ground-truth/helius/pumpfun-trader-cont-p1.json", "tests/fixtures/ground-truth/helius/pumpfun-trader-cont-p2.json",
      "tests/fixtures/ground-truth/helius/pumpfun-trader-cont-p3.json"].find((p) =>
      readPage(p).response.result.data.some((t) => t.transaction.signatures[0]?.startsWith("4AovtNEE")));
    if (!page) throw new Error("launch transaction not recorded");
    const legs = tradeLegs(page, "4AovtNEEWQUXWUrShPZGHV7XqEGWGdjLhTa6ucKKW3NzBGcgbJUhVhzTsETYSwn7yeLRvQL1dsHEfXWLUsKGFKhK",
      "3v1tQuLu9wPLqUg7NpwggLfmkgnCdx6nacZhPoQPvBNj");
    expect(legs).toContainEqual(["out", SOL, "23604244"]);
    expect(legs).toContainEqual(["in", "8iJKm1AHK2nShLWpexdQ6U9qtL5PNvL1a8ES4KSFpump", "843581364799"]);
  });
});

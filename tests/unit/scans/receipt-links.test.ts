// M2-07 AC4: every public link a receipt shows is well-formed and points to its expected host. Built from the
// recorded wallet trade the design specs use (tests/fixtures/coingecko/wallet-trades/pump-trader-recent.json,
// first row) and from the links M2-02 stores on receipts (`publicLinks`).
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { publicLinks } from "@/core/market/receipt";
import { SOL_MINT, USDT_MINT } from "@/core/pricing/reference-assets";
import { isWellFormedLink, LINK_HOSTS, receiptLinks, type ReceiptLink } from "@/core/scans/receipt-links";

interface TradeRow {
  attributes: { pool_address: string; tx_hash: string; from_token_address: string; to_token_address: string };
}
const recorded = JSON.parse(readFileSync("tests/fixtures/coingecko/wallet-trades/pump-trader-recent.json", "utf8")) as { data: TradeRow[] } | { body: { data: TradeRow[] } };
const row = ("body" in recorded ? recorded.body : recorded).data[0]!.attributes;

const hostOf = (l: ReceiptLink) => new URL(l.url).host;

describe("receiptLinks on a recorded receipt", () => {
  it("the token sold: GeckoTerminal pool + Solscan transaction; no coin link without a known coin id", () => {
    const links = receiptLinks({ signature: row.tx_hash, mint: row.from_token_address, pools: [row.pool_address], stored: publicLinks({ pool: row.pool_address, token: row.from_token_address }) });
    expect(links).toEqual([
      { kind: "geckoterminal_pool", url: `https://www.geckoterminal.com/solana/pools/${row.pool_address}` },
      { kind: "explorer_tx", url: `https://solscan.io/tx/${row.tx_hash}` },
    ]);
    for (const l of links) {
      expect(isWellFormedLink(l)).toBe(true);
      expect(hostOf(l)).toBe(LINK_HOSTS[l.kind]);
    }
  });

  it("SOL gets its CoinGecko coin page from the coin id CoinGecko itself reported (wrapped-solana)", () => {
    const links = receiptLinks({ signature: row.tx_hash, mint: row.to_token_address, pools: [null, row.pool_address], stored: [] });
    expect(row.to_token_address).toBe(SOL_MINT);
    expect(links.map((l) => [l.kind, l.url])).toEqual([
      ["geckoterminal_pool", `https://www.geckoterminal.com/solana/pools/${row.pool_address}`],
      ["coingecko_coin", "https://www.coingecko.com/en/coins/wrapped-solana"],
      ["explorer_tx", `https://solscan.io/tx/${row.tx_hash}`],
    ]);
    expect(links.every(isWellFormedLink)).toBe(true);
  });

  it("a coin id carried by a stored receipt link is used for other tokens", () => {
    const stored = publicLinks({ coinId: "dogwifcoin" });
    const links = receiptLinks({ signature: row.tx_hash, mint: "EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm", pools: [], stored });
    expect(links.find((l) => l.kind === "coingecko_coin")?.url).toBe("https://www.coingecko.com/en/coins/dogwifcoin");
    expect(receiptLinks({ signature: row.tx_hash, mint: "EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm", pools: [], stored: [] }).map((l) => l.kind)).toEqual(["explorer_tx"]);
    expect(receiptLinks({ signature: row.tx_hash, mint: USDT_MINT, pools: [], stored: [] }).find((l) => l.kind === "coingecko_coin")?.url).toBe("https://www.coingecko.com/en/coins/tether");
  });

  it("drops anything that is not a validated identifier on its fixed host", () => {
    const links = receiptLinks({
      signature: "not a signature?x=1",
      mint: SOL_MINT,
      pools: ["evil.example/pools/x", "../../etc", "javascript:alert(1)"],
      stored: [{ label: "CoinGecko", url: "https://www.coingecko.com/en/coins/Bad_ID?x=1" }],
    });
    expect(links).toEqual([{ kind: "coingecko_coin", url: "https://www.coingecko.com/en/coins/wrapped-solana" }]);
  });
});

describe("isWellFormedLink", () => {
  const pool = "https://www.geckoterminal.com/solana/pools/61hur8wWNCMmaQ6ZAdAZYfaN6Lrtfkf6beUgXS8eudAp";
  it.each([
    ["http scheme", pool.replace("https:", "http:")],
    ["another host", pool.replace("www.geckoterminal.com", "geckoterminal.com.evil.example")],
    ["a query", `${pool}?ref=x`],
    ["a fragment", `${pool}#x`],
    ["credentials", pool.replace("https://", "https://user:pw@")],
    ["another path", "https://www.geckoterminal.com/solana/tokens/61hur8wWNCMmaQ6ZAdAZYfaN6Lrtfkf6beUgXS8eudAp"],
    ["not a URL", "geckoterminal pool"],
  ])("rejects %s", (_name, url) => {
    expect(isWellFormedLink({ kind: "geckoterminal_pool", url })).toBe(false);
  });

  it("accepts each kind on its host", () => {
    expect(isWellFormedLink({ kind: "geckoterminal_pool", url: pool })).toBe(true);
    expect(isWellFormedLink({ kind: "coingecko_coin", url: "https://www.coingecko.com/en/coins/usd-coin" })).toBe(true);
    expect(isWellFormedLink({ kind: "explorer_tx", url: `https://solscan.io/tx/${row.tx_hash}` })).toBe(true);
    expect(isWellFormedLink({ kind: "explorer_tx", url: pool })).toBe(false);
  });
});

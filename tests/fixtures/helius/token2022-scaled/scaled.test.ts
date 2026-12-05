/**
 * M0-05: Token-2022 ScaledUiAmount replay. Offline, from responses recorded by
 * scripts/spikes/record-scaled.ts (Helius) and scripts/spikes/record-scaled-cg.ts (CoinGecko).
 *
 * Finding (decision b): stored transaction meta (`uiTokenAmount.uiAmountString`) is raw / 10^decimals
 * with NO multiplier, before and after a multiplier change. The multiplier in force at a `blockTime`
 * comes from replaying UpdateMultiplier history; a live RPC balance read applies today's multiplier.
 * CoinGecko pool trades quote the same unscaled amount.
 */
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { getBase64Encoder } from "@solana/kit";
import { amountToUiAmountForScaledUiAmountMintWithoutSimulation, getMintDecoder } from "@solana-program/token-2022";
import { describe, expect, it } from "vitest";

const DIR = join(process.cwd(), "tests/fixtures/helius/token2022-scaled");
const CG_DIR = join(process.cwd(), "tests/fixtures/coingecko/token2022-scaled");
const EVIDENCE = join(process.cwd(), "docs/evidence/token2022-scaled-ui-amount.md");
const SNDKX = "Xswbpc8UqU6e1j9QZEWCjBMjyvz4twqD7PCy6j2e7jj";
const GOOGLX = "XsCPL9dNWBMvFtTmwcCA5v3xWPSMEBCszbQdiLLq6aN";
const TSLAX = "XsDoVfqeBukxuZHWhdvWHBhgEHjGNst4MLodqsJHzoB";

type UiTokenAmount = { amount: string; decimals: number; uiAmountString: string };
type Balance = { accountIndex: number; mint: string; owner: string; uiTokenAmount: UiTokenAmount };
type ParsedIx = { parsed?: { type?: string; info?: Record<string, unknown> } };
type Tx = {
  slot: number;
  blockTime: number;
  meta: { preTokenBalances: Balance[]; postTokenBalances: Balance[] };
  transaction: { signatures: string[]; message: { instructions: ParsedIx[] } };
};
type ScaledConfig = { multiplier: number; newMultiplier: number; newMultiplierEffectiveTimestamp: number };

const read = <T>(path: string): T => JSON.parse(readFileSync(path, "utf8")) as T;
const response = <T>(file: string): T => read<{ response: { result: T } }>(join(DIR, file)).response.result;
const tx = (file: string) => response<Tx>(file);

/** raw / 10^decimals as a trimmed decimal string: the shape Solana writes into uiAmountString. */
function unscaledUi(amount: string, decimals: number): string {
  const digits = amount.padStart(decimals + 1, "0");
  const int = digits.slice(0, digits.length - decimals);
  const frac = digits.slice(digits.length - decimals).replace(/0+$/, "");
  return frac ? `${int}.${frac}` : int;
}

/** Token-2022 UpdateMultiplier semantics, replayed over the recorded update instructions. */
function applyUpdate(s: ScaledConfig, at: number, multiplier: number, effective: number): ScaledConfig {
  const rolled = at >= s.newMultiplierEffectiveTimestamp ? s.newMultiplier : s.multiplier;
  return { multiplier: at >= effective ? multiplier : rolled, newMultiplier: multiplier, newMultiplierEffectiveTimestamp: effective };
}

const updates = (file: string, mint: string) => {
  const t = tx(file);
  return t.transaction.message.instructions
    .filter((ix) => ix.parsed?.type === "updateMultiplier" && ix.parsed.info?.mint === mint)
    .map((ix) => ({ at: t.blockTime, multiplier: Number(ix.parsed?.info?.newMultiplier),
      effective: Number(ix.parsed?.info?.newMultiplierTimestamp) }));
};

/**
 * State after replaying the recorded updates. Each issuer update transaction first re-asserts the
 * multiplier already in force with its original timestamp (0 = since initialisation), then schedules
 * the next one; so the first instruction seeds the state that held before the transaction.
 */
function timeline(file: string, mint: string) {
  const ups = updates(file, mint);
  const first = ups[0]!;
  const seed: ScaledConfig = { multiplier: first.multiplier, newMultiplier: first.multiplier, newMultiplierEffectiveTimestamp: 0 };
  const after = ups.reduce((s, u) => applyUpdate(s, u.at, u.multiplier, u.effective), seed);
  const at = (t: number): number => {
    const s = t >= first.at ? after : seed;
    return t >= s.newMultiplierEffectiveTimestamp ? s.newMultiplier : s.multiplier;
  };
  return { after, at, updateBlockTime: first.at };
}

const scaledConfigOf = (file: string): ScaledConfig => {
  type Ext = { extension: string; state: Record<string, string | number> };
  const exts = response<{ value: { data: { parsed: { info: { extensions: Ext[] } } } } }>(file).value.data.parsed.info.extensions;
  const s = exts.find((e) => e.extension === "scaledUiAmountConfig")!.state;
  return { multiplier: Number(s.multiplier), newMultiplier: Number(s.newMultiplier),
    newMultiplierEffectiveTimestamp: Number(s.newMultiplierEffectiveTimestamp) };
};

const SWAPS = [
  { file: "tx-sndkx-before.json", mint: SNDKX, update: "tx-sndkx-update-multiplier.json", multiplier: 1 },
  { file: "tx-sndkx-pending.json", mint: SNDKX, update: "tx-sndkx-update-multiplier.json", multiplier: 1 },
  { file: "tx-sndkx-after.json", mint: SNDKX, update: "tx-sndkx-update-multiplier.json", multiplier: 8 },
  { file: "tx-googlx-before.json", mint: GOOGLX, update: "tx-googlx-update-multiplier.json", multiplier: 1.0023772500603487 },
  { file: "tx-googlx-after.json", mint: GOOGLX, update: "tx-googlx-update-multiplier.json", multiplier: 1.0029181453141018 },
] as const;

describe("Token-2022 ScaledUiAmount mint config (M0-05)", () => {
  it("decodes the base64 mint with @solana-program/token-2022 to the same config as jsonParsed", () => {
    for (const sym of ["sndkx", "googlx", "tslax"]) {
      const [b64] = response<{ value: { data: [string, string] } }>(`mint-${sym}-base64.json`).value.data;
      const mint = getMintDecoder().decode(getBase64Encoder().encode(b64));
      const ext = mint.extensions.__option === "Some" ? mint.extensions.value : [];
      const cfg = ext.find((e) => e.__kind === "ScaledUiAmountConfig");
      if (cfg?.__kind !== "ScaledUiAmountConfig") throw new Error(`${sym}: no ScaledUiAmountConfig`);
      const parsed = scaledConfigOf(`mint-${sym}-jsonparsed.json`);
      expect({ multiplier: cfg.multiplier, newMultiplier: cfg.newMultiplier,
        newMultiplierEffectiveTimestamp: Number(cfg.newMultiplierEffectiveTimestamp) }).toEqual(parsed);
    }
  });

  it("TSLAx (M0-03's mint) has never changed its multiplier, so it cannot answer the question", () => {
    expect(scaledConfigOf("mint-tslax-jsonparsed.json")).toEqual({ multiplier: 1, newMultiplier: 1, newMultiplierEffectiveTimestamp: 0 });
    expect(TSLAX).toMatch(/^Xs/);
  });

  it("replaying the recorded UpdateMultiplier instructions reproduces each mint's live config", () => {
    expect(timeline("tx-sndkx-update-multiplier.json", SNDKX).after).toEqual(scaledConfigOf("mint-sndkx-jsonparsed.json"));
    expect(timeline("tx-googlx-update-multiplier.json", GOOGLX).after).toEqual(scaledConfigOf("mint-googlx-jsonparsed.json"));
  });
});

describe("historical uiAmountString vs the multiplier in force (decision b)", () => {
  it("the swaps straddle each multiplier change and the update transaction", () => {
    const sndk = timeline("tx-sndkx-update-multiplier.json", SNDKX);
    expect(tx("tx-sndkx-before.json").blockTime).toBeLessThan(sndk.updateBlockTime);
    expect(tx("tx-sndkx-pending.json").blockTime).toBeGreaterThan(sndk.updateBlockTime);
    expect(tx("tx-sndkx-pending.json").blockTime).toBeLessThan(1795167000);
    expect(tx("tx-sndkx-after.json").blockTime).toBeGreaterThanOrEqual(1795167000);
    expect(tx("tx-googlx-before.json").blockTime).toBeLessThan(1796434200);
    expect(tx("tx-googlx-after.json").blockTime).toBeGreaterThanOrEqual(1796434200);
  });

  it("the rule gives the multiplier active at each blockTime", () => {
    for (const s of SWAPS) expect(timeline(s.update, s.mint).at(tx(s.file).blockTime), s.file).toBe(s.multiplier);
  });

  it("every recorded uiAmountString is raw / 10^decimals, with no multiplier, on both sides of the change", () => {
    let checked = 0;
    for (const s of SWAPS) {
      const t = tx(s.file);
      for (const b of [...t.meta.preTokenBalances, ...t.meta.postTokenBalances].filter((x) => x.mint === s.mint)) {
        expect(b.uiTokenAmount.uiAmountString, `${s.file} #${b.accountIndex}`).toBe(unscaledUi(b.uiTokenAmount.amount, b.uiTokenAmount.decimals));
        checked++;
      }
    }
    expect(checked).toBeGreaterThanOrEqual(20);
  });

  it("after SNDKx's 8x change the meta differs from raw x multiplier, so the multiplier must be replayed", () => {
    const t = tx("tx-sndkx-after.json");
    const vault = t.meta.postTokenBalances.find((b) => b.mint === SNDKX && b.owner === "8i7eHkYWCT6drxktZVSbJYHgbFjeYyz1q9mJRkvSokMQ")!;
    const scaled = amountToUiAmountForScaledUiAmountMintWithoutSimulation(BigInt(vault.uiTokenAmount.amount), 8, 8);
    expect(vault.uiTokenAmount.uiAmountString).toBe("18.43166573");
    expect(scaled).toBe("147.45332584");
    expect(vault.uiTokenAmount.uiAmountString).not.toBe(scaled);
  });

  it("a live getTokenAccountBalance applies the current multiplier (raw x multiplier / 10^decimals)", () => {
    for (const [file, mint, update] of [
      ["balance-sndkx-pool-vault.json", SNDKX, "tx-sndkx-update-multiplier.json"],
      ["balance-googlx-pool-vault.json", GOOGLX, "tx-googlx-update-multiplier.json"],
    ] as const) {
      const fx = read<{ recordedAt: string; response: { result: { value: UiTokenAmount } } }>(join(DIR, file));
      const v = fx.response.result.value;
      const m = timeline(update, mint).at(Math.floor(Date.parse(fx.recordedAt) / 1000));
      expect(v.uiAmountString, file).toBe(amountToUiAmountForScaledUiAmountMintWithoutSimulation(BigInt(v.amount), v.decimals, m));
      expect(v.uiAmountString, file).not.toBe(unscaledUi(v.amount, v.decimals));
    }
  });
});

describe("CoinGecko unit basis: unscaled (raw / 10^decimals)", () => {
  type Trade = { attributes: { tx_hash: string; from_token_address: string; to_token_address: string;
    from_token_amount: string; to_token_amount: string; price_from_in_usd: string; price_to_in_usd: string } };
  const trades = readdirSync(CG_DIR).filter((f) => f.startsWith("pool-trades-"))
    .flatMap((f) => read<{ data: Trade[] }>(join(CG_DIR, f)).data);
  const POOLS: Record<string, string> = { [SNDKX]: "8i7eHkYWCT6drxktZVSbJYHgbFjeYyz1q9mJRkvSokMQ", [GOOGLX]: "GxgCVoHKS4yWz2DqYML2vgXDLVHCwGSy76MMjbKejnZk" };

  const cgLeg = (sig: string, mint: string) => {
    const a = trades.find((t) => t.attributes.tx_hash === sig)!.attributes;
    return a.from_token_address === mint
      ? { amount: a.from_token_amount, usd: Number(a.price_from_in_usd) }
      : { amount: a.to_token_amount, usd: Number(a.price_to_in_usd) };
  };

  it("matches each swap's pool-vault delta as raw / 10^decimals, not raw x multiplier", () => {
    for (const s of SWAPS) {
      const t = tx(s.file);
      const sig = t.transaction.signatures[0]!;
      const vault = (list: Balance[]) => list.find((b) => b.mint === s.mint && b.owner === POOLS[s.mint])!;
      const delta = BigInt(vault(t.meta.postTokenBalances).uiTokenAmount.amount) - BigInt(vault(t.meta.preTokenBalances).uiTokenAmount.amount);
      const abs = (delta < 0n ? -delta : delta).toString();
      const leg = cgLeg(sig, s.mint);
      expect(Number(leg.amount), s.file).toBe(Number(unscaledUi(abs, 8)));
      if (s.multiplier !== 1) expect(Number(leg.amount), s.file).not.toBe(Number(amountToUiAmountForScaledUiAmountMintWithoutSimulation(BigInt(abs), 8, s.multiplier)));
    }
  });

  it("prices the unscaled unit: SNDKx's USD price is continuous across its 8x multiplier change", () => {
    const before = cgLeg(tx("tx-sndkx-pending.json").transaction.signatures[0]!, SNDKX).usd;
    const after = cgLeg(tx("tx-sndkx-after.json").transaction.signatures[0]!, SNDKX).usd;
    expect(after / before).toBeGreaterThan(0.9);
    expect(after / before).toBeLessThan(1.1);
  });
});

describe("M0-05 key guard", () => {
  const keyParam = ["api", "key="].join("-");
  const files = [...readdirSync(DIR).map((f) => join(DIR, f)), ...readdirSync(CG_DIR).map((f) => join(CG_DIR, f)),
    ...(existsSync(EVIDENCE) ? [EVIDENCE] : [])];
  it("no fixture or the evidence doc contains a key or the key query parameter", () => {
    for (const p of files) {
      const text = readFileSync(p, "utf8");
      expect(text.includes(keyParam), p).toBe(false);
      for (const k of [process.env.HELIUS_API_KEY, process.env.COINGECKO_API_KEY]) if (k) expect(text.includes(k), p).toBe(false);
    }
  });
});

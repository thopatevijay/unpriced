// M4-03 component tests (AC1, AC5). The plan is the dead-token wallet's real one (recorded getTokenAccountsByOwner)
// and Simulate runs the page's own `simulateCleanup` over the recorded /api/rpc responses (getLatestBlockhash,
// getMultipleAccounts jsonParsed, simulateTransaction), exactly what the keyless e2e replays.
import { readFileSync } from "node:fs";
import { getBase64Encoder, getCompiledTransactionMessageDecoder, getTransactionDecoder } from "@solana/kit";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { parseTokenAccounts } from "@/adapters/helius/token-accounts";
import { parseFreshTokenAccounts } from "@/adapters/solana/token-account-state";
import { signBatch, simulateCleanup, type SimulatedCleanup } from "@/adapters/solana/cleanup-run";
import { EXCLUSION_MESSAGES, planClose, recheckPlan, type CleanupPlanResponse, type TokenAccountState } from "@/core/cleanup";
import { replayRpc } from "../../../../../../tests/helpers/rpc-proxy-replay";
import { CleanupView, type CleanupViewProps } from "./CleanupView";
import { initialModel, reduce, signBlock, type Action, type CleanupModel, type WalletView } from "./model";

const FX = "tests/fixtures/helius/rpc-proxy";
const read = <T,>(f: string): T => JSON.parse(readFileSync(`${FX}/${f}`, "utf8")) as T;
const byOwner = read<{ request: { params: [string] }; body: { result: unknown } }>("cleanup-dead-token.json");
const OWNER = byOwner.request.params[0];
const OTHER = "21Nhije5m5j9hCdwLiksG7kvz6QM2V5wD1z99VSxM2Hk";
const accounts = [...parseTokenAccounts(byOwner.body.result, "token").accounts, ...parseTokenAccounts(read<{ body: { result: unknown } }>("cleanup-dead-token-2022.json").body.result, "token-2022").accounts];
const plan = planClose(accounts, OWNER);
const data: CleanupPlanResponse = { plan, reasons: EXCLUSION_MESSAGES, readAt: "2026-12-08T00:00:00.000Z" };
const simulated: SimulatedCleanup = await simulateCleanup(replayRpc(), plan);

const run = (actions: Action[]): CleanupModel => actions.reduce(reduce, initialModel);
const loaded = run([{ type: "loaded", data }]);
const simDone = reduce(loaded, { type: "simDone", result: simulated });
const connected = (address: string): WalletView => ({ status: "connected", address, canSend: true });
const noop = () => undefined;
const DISABLED = 'disabled=""';

function html(model: CleanupModel, wallet: WalletView = connected(OWNER), online = true): string {
  const props: CleanupViewProps = { scanId: "a".repeat(32), model, wallet, wallets: [], online, connectError: false, onConnect: noop, onDisconnect: noop, onSimulate: noop, onSign: noop, onRetry: noop };
  return renderToStaticMarkup(createElement(CleanupView, props));
}
const signButton = (h: string): string => /<button[^>]*data-testid="cleanup-sign"[^>]*>[^<]*<\/button>/.exec(h)?.[0] ?? "";

describe("wallet == scanned wallet (ADR 0008)", () => {
  it("disables signing with a visible reason when the connected wallet is not the scanned one", () => {
    const h = html(simDone, connected(OTHER));
    expect(signBlock(simDone, connected(OTHER), true)).toBe("mismatch");
    expect(signButton(h)).toContain(DISABLED);
    expect(signButton(h)).toContain('aria-describedby="cleanup-sign-reason"');
    expect(h).toContain("This is not the scanned wallet. Signing is off.");
    expect(h).toContain('data-match="false"');
  });

  it("enables signing for the scanned wallet once simulated, and not before", () => {
    expect(signButton(html(simDone))).not.toContain(DISABLED);
    expect(signButton(html(simDone))).toContain("Sign batch 1 of 1");
    expect(html(simDone)).toContain("This is the scanned wallet.");
    expect(signButton(html(loaded))).toContain(DISABLED);
    expect(html(loaded)).toContain("Simulate first");
  });

  it("keeps signing off with no wallet connected or while offline", () => {
    expect(signBlock(simDone, { status: "disconnected", address: null, canSend: false }, true)).toBe("connect");
    expect(signBlock(simDone, connected(OWNER), false)).toBe("offline");
    expect(html(simDone, connected(OWNER), false)).toContain("You&#x27;re offline. Nothing will be sent until you reconnect.");
  });
});

describe("state changed since planning", () => {
  it("flags the changed account and leaves it out of the batches", () => {
    const fresh = new Map<string, TokenAccountState | null>(accounts.map((a) => [a.address, a]));
    const victim = plan.accounts[2]!.address;
    fresh.set(victim, { ...accounts.find((a) => a.address === victim)!, amount: "5" });
    const rechecked = recheckPlan(plan, fresh);
    const result: SimulatedCleanup = { ...simulated, changed: rechecked.changed, batches: simulated.batches.map((b) => ({ ...b, accounts: b.accounts.filter((a) => a.address !== victim) })) };
    const h = html(reduce(loaded, { type: "simDone", result }));
    expect(rechecked.changed).toEqual([{ address: victim, kind: "not_closable" }]);
    const rows = [...h.matchAll(/data-testid="cleanup-row" data-address="([^"]+)"[\s\S]*?data-status="([a-zA-Z]+)"/g)].map((m) => [m[1], m[2]]);
    expect(rows).toContainEqual([victim, "changed"]);
    expect(rows.filter(([, s]) => s === "changed")).toHaveLength(1);
    expect(h).toContain("Changed since planning");
    expect(h).toContain("1 account changed since planning and is left out.");
  });
});

describe("a declined signature stops the sequence", () => {
  it("records the decline, sends nothing, and offers the same batch again", async () => {
    let prompts = 0;
    const outcome = await signBatch(simulated.batches[0]!, OWNER, {
      latestBlockhash: async () => ({ blockhash: plan.owner, lastValidBlockHeight: 1n }),
      signAndSend: async () => {
        prompts += 1;
        throw Object.assign(new Error("User rejected the request."), { code: 4001 });
      },
      signatureState: async () => {
        throw new Error("never asked: nothing was sent");
      },
    });
    expect(prompts).toBe(1);
    expect(outcome).toEqual({ status: "rejected" });
    const model = run([{ type: "loaded", data }, { type: "simDone", result: simulated }, { type: "signStart", index: 0 }, { type: "outcome", index: 0, outcome }]);
    const h = html(model);
    expect(model.closed).toEqual({});
    expect(h).toContain("You declined batch 1 in your wallet. Nothing was sent for it; batches already closed stay closed.");
    expect(signButton(h)).toContain("Sign batch 1 again");
    expect(h).not.toContain('data-status="closed"');
  });

  it("stops after an unconfirmed batch: signing stays off until a fresh Simulate", () => {
    const model = run([{ type: "loaded", data }, { type: "simDone", result: simulated }, { type: "outcome", index: 0, outcome: { status: "unconfirmed", signature: "5".repeat(64) } }]);
    expect(signBlock(model, connected(OWNER), true)).toBe("stopped");
    expect(html(model)).toContain("Batch 1 wasn&#x27;t confirmed. Check it on Solscan before trying again.");
  });
});

describe("lamports per account match the simulation (AC5)", () => {
  // Independent of the app code: decode the recorded simulateTransaction request and read pre − post per account key.
  const sims = ["cleanup-dead-simulateTransaction-2.json"].map((f) => read<{ request: { params: [string] }; body: { result: { value: { preBalances: number[]; postBalances: number[] } } } }>(f));
  const expected = new Map<string, string>();
  for (const s of sims) {
    const tx = getTransactionDecoder().decode(getBase64Encoder().encode(s.request.params[0]));
    const keys = getCompiledTransactionMessageDecoder().decode(tx.messageBytes).staticAccounts;
    const { preBalances: pre, postBalances: post } = s.body.result.value;
    keys.forEach((k, i) => expected.set(k, String(pre[i]! - post[i]!)));
  }

  it("shows each account's lamports from the replayed simulation", () => {
    const h = html(simDone);
    const shown = [...h.matchAll(/data-testid="cleanup-row" data-address="([^"]+)"[\s\S]*?data-testid="cleanup-lamports">([^<]+)</g)].map((m) => [m[1]!, m[2]!.replace(/,/g, "")] as [string, string]);
    expect(simulated.batches).toHaveLength(1);
    expect(shown).toHaveLength(plan.accounts.length);
    for (const [address, lamports] of shown) {
      expect(expected.get(address), address).toBe(lamports);
      expect(BigInt(lamports)).toBeGreaterThan(0n);
    }
    const total = shown.reduce((t, [, l]) => t + BigInt(l), 0n).toString();
    expect(simulated.batches[0]!.simulatedLamports).toBe(total);
    expect(h).toContain("Simulation confirms 0.0203928 SOL back from 10 accounts.");
  });

  it("renders the plan: promise copy, total under the double rule, exclusions collapsed with plain reasons", () => {
    const h = html(loaded);
    expect(h).toContain("Only empty accounts. Nothing is sold or burned.");
    expect(h).toContain("10 empty accounts");
    expect(h).toContain("0.0203928 SOL to get back");
    expect(h).toContain(`${plan.exclusions.length} accounts left alone`);
    expect(h).toContain("Holds a balance");
  });
});

describe("loading, empty and error states", () => {
  it("loading keeps the headings and disables Simulate with its reason", () => {
    const h = html(initialModel);
    expect(h).toContain("Get back SOL from empty accounts");
    expect(h).toContain("Loading your empty accounts…");
    expect(h).toMatch(/<button[^>]*disabled[^>]*aria-describedby="cleanup-loading-reason"/);
  });

  it("empty shows the plain line and still lists the excluded accounts", () => {
    const empty = { ...data, plan: { ...plan, accounts: [], batches: [], totalLamports: "0" } };
    const h = html(run([{ type: "loaded", data: empty }]));
    expect(h).toContain("This wallet has no empty token accounts. Nothing to close.");
    expect(h).toContain('data-testid="cleanup-excluded"');
    expect(h).not.toContain('data-testid="cleanup-sign"');
  });

  it("error offers a retry", () => {
    const h = html(run([{ type: "loadFailed" }]));
    expect(h).toContain("Couldn&#x27;t load your token accounts. Nothing was sent.");
    expect(h).toContain("Try again");
  });
});

describe("a wallet with no SOL for the network fee (production 2026-12-08, demo scan tz4a7qqj…)", () => {
  // The demo wallet 21Nhije… holds 13 empty accounts and 0 SOL. Recorded from mainnet on 2026-12-08: its
  // getMultipleAccounts (the plan) and the page's own simulateTransaction, which fails with InvalidAccountForFee.
  const DEMO = OTHER;
  const gma = read<{ request: { params: [string[]] }; body: { result: { value: unknown[] } } }>("cleanup-demo-getMultipleAccounts-1.json");
  const addresses = gma.request.params[0];
  const fresh = [...parseFreshTokenAccounts(addresses, gma.body.result.value as never).values()].filter((v): v is TokenAccountState => v !== null);
  const demoPlan = planClose(fresh, DEMO);
  const demoData: CleanupPlanResponse = { plan: demoPlan, reasons: EXCLUSION_MESSAGES, readAt: "2026-12-08T00:00:00.000Z" };

  it("says the wallet cannot pay the fee instead of 'the simulation failed' and '0 SOL back from 0 accounts'", async () => {
    const result = await simulateCleanup(replayRpc(), demoPlan);
    expect(demoPlan.accounts).toHaveLength(13);
    expect(demoPlan.totalLamports).toBe("19654520");
    expect(result.batches).toEqual([]);
    expect(result.failed.map((f) => f.simulation.err)).toEqual(Array(13).fill("InvalidAccountForFee"));
    expect(result.noFeeSol).toBe(true);
    const h = html(run([{ type: "loaded", data: demoData }, { type: "simDone", result }]), connected(DEMO));
    expect(h).toContain('data-testid="cleanup-no-fee-sol"');
    expect(h).toContain("This wallet has no SOL to pay the network fee");
    expect(h).toContain("Add a little SOL to this wallet, then simulate again. Nothing was sent.");
    expect(h).not.toContain("Simulation confirms");
    expect(h).not.toContain("the simulation failed");
    // Each account renders twice: the card (375) and the table row (md+).
    expect(h.match(/Not closed: this wallet has no SOL for the network fee/g)).toHaveLength(2 * 13);
    // Step 2 offers no batch to sign and gives the fee reason, connected or not.
    const model = run([{ type: "loaded", data: demoData }, { type: "simDone", result }]);
    for (const wallet of [connected(DEMO), { status: "disconnected", address: null, canSend: false } as WalletView]) {
      expect(signBlock(model, wallet, true)).toBe("noFeeSol");
      const w = html(model, wallet);
      expect(signButton(w)).toBe("");
      expect(w).toContain('data-block="noFeeSol"');
      expect(w).toContain("Nothing to sign yet. Add a little SOL to this wallet, then simulate again.");
    }
  });

  it("a wallet that can pay keeps the plain result and no fee banner", () => {
    expect(simulated.noFeeSol).toBe(false);
    expect(html(simDone)).not.toContain('data-testid="cleanup-no-fee-sol"');
  });
});

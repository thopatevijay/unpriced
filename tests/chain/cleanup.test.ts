// M4-02: the close-empty-accounts planner and builder against the real SPL Token and Token-2022 programs in
// LiteSVM (ADR 0008). Every transaction here comes from src/adapters/solana/cleanup-tx.ts unchanged; only the
// signing (an in-process test keypair) and the send are test-side.
import {
  AccountRole,
  appendTransactionMessageInstruction,
  compileTransaction,
  createNoopSigner,
  createTransactionMessage,
  decompileTransactionMessage,
  getCompiledTransactionMessageDecoder,
  pipe,
  setTransactionMessageFeePayer,
  setTransactionMessageLifetimeUsingBlockhash,
  type Instruction,
  type Transaction,
} from "@solana/kit";
import { getCloseAccountInstruction, getTransferInstruction } from "@solana-program/token";
import { getCloseAccountInstruction as getT22Close } from "@solana-program/token-2022";
import { describe, expect, it } from "vitest";
import { buildCleanupTransactions, type BuiltCleanupTransaction } from "@/adapters/solana/cleanup-tx";
import { NATIVE_MINTS, planClose, priorityFeeLamports, validateInstructions, type CloseAccountPlan } from "@/core/cleanup";
import {
  address,
  balance,
  BASE_FEE_LAMPORTS,
  FailedTransactionMetadata,
  feeMint,
  lifetimeOf,
  newChain,
  randomAddress,
  readState,
  mintWithheld,
  signAndSend,
  splMint,
  svmSimulate,
  tokenAccount,
  type Chain,
} from "./svm";

async function build(chain: Chain, plan: CloseAccountPlan): Promise<Extract<BuiltCleanupTransaction, { ok: true }>[]> {
  const built = await buildCleanupTransactions({ plan, lifetime: lifetimeOf(chain.svm), simulate: svmSimulate(chain) });
  for (const b of built) if (!b.ok) throw new Error(`batch ${b.batchIndex} failed simulation: ${String(b.simulation.err)} ${b.simulation.logs?.join("\n")}`);
  return built.filter((b): b is Extract<BuiltCleanupTransaction, { ok: true }> => b.ok);
}

/** Network fee of a built transaction: 5 000 lamports per signature + the priority fee it sets. */
const feeOf = (b: Extract<BuiltCleanupTransaction, { ok: true }>) => BASE_FEE_LAMPORTS + priorityFeeLamports(1_000n, BigInt(b.computeUnitLimit));

async function landed(chain: Chain, tx: Transaction): Promise<void> {
  const out = await signAndSend(chain, tx);
  if (out instanceof FailedTransactionMetadata) throw new Error(`transaction failed: ${out.toString()}\n${out.meta().logs().join("\n")}`);
}

function rawTransaction(chain: Chain, ix: Instruction): Transaction {
  return compileTransaction(
    pipe(
      createTransactionMessage({ version: 0 }),
      (m) => setTransactionMessageFeePayer(chain.owner.address, m),
      (m) => setTransactionMessageLifetimeUsingBlockhash(lifetimeOf(chain.svm), m),
      (m) => appendTransactionMessageInstruction(ix, m),
    ),
  );
}

const instructionsOf = (tx: Transaction): Instruction[] => [...decompileTransactionMessage(getCompiledTransactionMessageDecoder().decode(tx.messageBytes)).instructions];

describe("cleanup on LiteSVM (real SPL Token + Token-2022)", () => {
  it("1. an empty SPL account closes and its rent goes to the owner", async () => {
    const chain = await newChain();
    const acct = tokenAccount(chain.svm, { program: "token", mint: splMint(chain.svm), owner: chain.owner.address });
    const rent = balance(chain.svm, acct);
    const plan = planClose([readState(chain.svm, acct)], chain.owner.address);
    expect(plan.accounts).toHaveLength(1);
    expect(plan.totalLamports).toBe(rent.toString());
    const [tx] = await build(chain, plan);
    const before = balance(chain.svm, chain.owner.address);
    await landed(chain, tx!.transaction);
    expect(chain.svm.getAccount(acct).exists).toBe(false);
    expect(balance(chain.svm, chain.owner.address)).toBe(before + rent - feeOf(tx!));
  });

  it("2. an empty Token-2022 account with a withheld fee: harvest, then close, succeeds", async () => {
    const chain = await newChain();
    const mint = feeMint(chain.svm);
    const acct = tokenAccount(chain.svm, {
      program: "token-2022",
      mint,
      owner: chain.owner.address,
      extensions: [{ __kind: "TransferFeeAmount", withheldAmount: 500n }],
    });
    // Without the harvest the program refuses the close (the withheld fee would be lost).
    const bare = await signAndSend(chain, rawTransaction(chain, getT22Close({ account: acct, destination: chain.owner.address, owner: createNoopSigner(chain.owner.address) })));
    expect(bare).toBeInstanceOf(FailedTransactionMetadata);

    const plan = planClose([readState(chain.svm, acct)], chain.owner.address);
    expect(plan.accounts).toEqual([expect.objectContaining({ address: acct, program: "token-2022", harvest: true })]);
    const [tx] = await build(chain, plan);
    expect(validateInstructions(instructionsOf(tx!.transaction), chain.owner.address)).toMatchObject({ ok: true, kinds: ["setComputeUnitLimit", "setComputeUnitPrice", "harvestWithheldTokensToMint", "closeAccount"] });
    const rent = balance(chain.svm, acct);
    const before = balance(chain.svm, chain.owner.address);
    await landed(chain, tx!.transaction);
    expect(chain.svm.getAccount(acct).exists).toBe(false);
    expect(mintWithheld(chain.svm, mint)).toBe(500n);
    expect(balance(chain.svm, chain.owner.address)).toBe(before + rent - feeOf(tx!));
  });

  it("3. a non-zero account is excluded, and closing it directly fails with 0xb (NonNativeHasBalance)", async () => {
    const chain = await newChain();
    const acct = tokenAccount(chain.svm, { program: "token", mint: splMint(chain.svm), owner: chain.owner.address, amount: 1n });
    const plan = planClose([readState(chain.svm, acct)], chain.owner.address);
    expect(plan.accounts).toEqual([]);
    expect(plan.exclusions).toEqual([expect.objectContaining({ address: acct, amount: "1", reasons: ["non_zero_balance"] })]);
    const out = await signAndSend(chain, rawTransaction(chain, getCloseAccountInstruction({ account: acct, destination: chain.owner.address, owner: createNoopSigner(chain.owner.address) })));
    expect(out).toBeInstanceOf(FailedTransactionMetadata);
    expect((out as FailedTransactionMetadata).meta().logs().join("\n")).toContain("custom program error: 0xb");
    expect(chain.svm.getAccount(acct).exists).toBe(true);
  });

  it("4. wSOL, frozen, foreign closeAuthority and confidential-transfer accounts are excluded", async () => {
    const chain = await newChain();
    const owner = chain.owner.address;
    const ok = tokenAccount(chain.svm, { program: "token", mint: splMint(chain.svm), owner });
    const wsol = tokenAccount(chain.svm, { program: "token", mint: address(NATIVE_MINTS[0]!), owner, isNative: 2_039_280n });
    const frozen = tokenAccount(chain.svm, { program: "token", mint: splMint(chain.svm, randomAddress()), owner, frozen: true });
    const foreign = tokenAccount(chain.svm, { program: "token", mint: splMint(chain.svm), owner, closeAuthority: randomAddress() });
    const zeros = (n: number) => new Uint8Array(n);
    const confidential = tokenAccount(chain.svm, {
      program: "token-2022",
      mint: feeMint(chain.svm),
      owner,
      extensions: [
        {
          __kind: "ConfidentialTransferAccount",
          approved: true,
          elgamalPubkey: randomAddress(),
          pendingBalanceLow: zeros(64),
          pendingBalanceHigh: zeros(64),
          availableBalance: zeros(64),
          decryptableAvailableBalance: zeros(36),
          allowConfidentialCredits: true,
          allowNonConfidentialCredits: true,
          pendingBalanceCreditCounter: 0n,
          maximumPendingBalanceCreditCounter: 65_536n,
          expectedPendingBalanceCreditCounter: 0n,
          actualPendingBalanceCreditCounter: 0n,
        },
      ],
    });
    const plan = planClose([ok, wsol, frozen, foreign, confidential].map((a) => readState(chain.svm, a)), owner);
    expect(plan.accounts.map((a) => a.address)).toEqual([ok]);
    expect(Object.fromEntries(plan.exclusions.map((e) => [e.address, e.reasons]))).toEqual({
      [wsol]: ["native_wsol"],
      [frozen]: ["frozen"],
      [foreign]: ["foreign_close_authority"],
      [confidential]: ["confidential_transfer"],
    });
    // The one candidate still lands; the excluded accounts are untouched.
    const [tx] = await build(chain, plan);
    await landed(chain, tx!.transaction);
    for (const a of [wsol, frozen, foreign, confidential]) expect(chain.svm.getAccount(a).exists).toBe(true);
  });

  it("5. a tampered transaction (destination ≠ owner, or an injected transfer) is rejected by validateInstructions", async () => {
    const chain = await newChain();
    const owner = chain.owner.address;
    const mint = splMint(chain.svm);
    const acct = tokenAccount(chain.svm, { program: "token", mint, owner });
    const [tx] = await build(chain, planClose([readState(chain.svm, acct)], owner));
    const ixs = instructionsOf(tx!.transaction);
    expect(validateInstructions(ixs, owner).ok).toBe(true);

    const attacker = randomAddress();
    const redirected = ixs.map((ix) => (ix.data?.[0] === 9 && ix.accounts ? { ...ix, accounts: [ix.accounts[0]!, { address: attacker, role: AccountRole.WRITABLE }, ix.accounts[2]!] } : ix));
    expect(validateInstructions(redirected, owner)).toMatchObject({ ok: false, reason: "closeAccount destination is not the owner" });

    const funded = tokenAccount(chain.svm, { program: "token", mint, owner, amount: 1_000n });
    const tokenTransfer = getTransferInstruction({ source: funded, destination: tokenAccount(chain.svm, { program: "token", mint, owner: attacker }), authority: createNoopSigner(owner), amount: 1_000n });
    const systemTransfer: Instruction = {
      programAddress: address("11111111111111111111111111111111"),
      accounts: [
        { address: owner, role: AccountRole.WRITABLE_SIGNER },
        { address: attacker, role: AccountRole.WRITABLE },
      ],
      data: Uint8Array.of(2, 0, 0, 0, 0, 0x65, 0xcd, 0x1d, 0, 0, 0, 0),
    };
    expect(validateInstructions([...ixs, tokenTransfer], owner)).toMatchObject({ ok: false, index: ixs.length });
    expect(validateInstructions([systemTransfer, ...ixs], owner)).toMatchObject({ ok: false, index: 0 });
  });
});

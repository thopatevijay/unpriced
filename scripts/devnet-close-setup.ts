// Devnet set-up for the M4-03 close proof: fresh SPL Token and Token-2022 accounts owned by the test keypair, in the
// shapes ADR 0008 must handle. Devnet only (the caller has passed the genesis-hash guard).
//   SPL Token mint (freeze authority = owner): 3 empty accounts, 1 holding 5 tokens, 1 empty but frozen
//   Token-2022 mint with a 1% transfer fee: 1 plain empty account, 1 empty account holding a withheld fee (the
//   fee of a transfer into it, then everything moved back out), and the source, which keeps a balance
import {
  AccountRole,
  appendTransactionMessageInstructions,
  createTransactionMessage,
  generateKeyPairSigner,
  getAddressEncoder,
  getBase64EncodedWireTransaction,
  getSignatureFromTransaction,
  pipe,
  setTransactionMessageFeePayerSigner,
  setTransactionMessageLifetimeUsingBlockhash,
  signTransactionMessageWithSigners,
  type Address,
  type GetLatestBlockhashApi,
  type GetMinimumBalanceForRentExemptionApi,
  type GetSignatureStatusesApi,
  type Instruction,
  type KeyPairSigner,
  type Rpc,
  type SendTransactionApi,
  type TransactionSigner,
} from "@solana/kit";
import * as spl from "@solana-program/token";
import * as t22 from "@solana-program/token-2022";

export type SetupRpc = Rpc<GetLatestBlockhashApi & GetMinimumBalanceForRentExemptionApi & GetSignatureStatusesApi & SendTransactionApi>;

export interface SetupResult {
  emptySpl: Address[];
  emptyT22: Address[];
  /** The Token-2022 empty account that holds a withheld transfer fee (closed after a harvest). */
  withheldT22: Address;
  nonZero: Address[];
  frozen: Address;
  signatures: string[];
}

const SYSTEM_PROGRAM = "11111111111111111111111111111111" as Address;
const SPL_PROGRAM = spl.TOKEN_PROGRAM_ADDRESS;
const T22_PROGRAM = t22.TOKEN_2022_PROGRAM_ADDRESS;
const FEE_BPS = 100;
const MAX_FEE = 1_000_000n;
const SPL_ACCOUNT_SIZE = 165;
const SPL_MINT_SIZE = 82;
const T22_ACCOUNT_SIZE = t22.getTokenSize([t22.extension("TransferFeeAmount", { withheldAmount: 0n })]);

/** System `createAccount`, encoded by hand (index 0, lamports u64, space u64, owner program). */
function createAccountIx(payer: TransactionSigner, account: TransactionSigner, lamports: bigint, space: number, owner: Address): Instruction {
  const data = new Uint8Array(52);
  const view = new DataView(data.buffer);
  view.setUint32(0, 0, true);
  view.setBigUint64(4, lamports, true);
  view.setBigUint64(12, BigInt(space), true);
  data.set(getAddressEncoder().encode(owner), 20);
  const accounts = [
    { address: payer.address, role: AccountRole.WRITABLE_SIGNER, signer: payer },
    { address: account.address, role: AccountRole.WRITABLE_SIGNER, signer: account },
  ];
  return { programAddress: SYSTEM_PROGRAM, accounts, data };
}

/** Sends one transaction signed by every signer its instructions name, and waits for `confirmed`. */
export async function sendAndConfirm(rpc: SetupRpc, payer: KeyPairSigner, instructions: Instruction[]): Promise<string> {
  const { value: lifetime } = await rpc.getLatestBlockhash({ commitment: "confirmed" }).send();
  const message = pipe(
    createTransactionMessage({ version: 0 }),
    (m) => setTransactionMessageFeePayerSigner(payer, m),
    (m) => setTransactionMessageLifetimeUsingBlockhash(lifetime, m),
    (m) => appendTransactionMessageInstructions(instructions, m),
  );
  const signed = await signTransactionMessageWithSigners(message);
  await rpc.sendTransaction(getBase64EncodedWireTransaction(signed), { encoding: "base64", preflightCommitment: "confirmed" }).send();
  const signature = getSignatureFromTransaction(signed);
  for (let i = 0; i < 60; i += 1) {
    const { value } = await rpc.getSignatureStatuses([signature]).send();
    const s = value[0];
    if (s?.err) throw new Error(`set-up transaction ${signature} failed`);
    if (s && (s.confirmationStatus === "confirmed" || s.confirmationStatus === "finalized")) return signature;
    await new Promise((r) => setTimeout(r, 1_000));
  }
  throw new Error(`set-up transaction ${signature} was not confirmed in 60 s`);
}

const rent = (rpc: SetupRpc, space: number): Promise<bigint> => rpc.getMinimumBalanceForRentExemption(BigInt(space)).send();

async function splMint(rpc: SetupRpc, owner: KeyPairSigner, log: string[]): Promise<Address> {
  const mint = await generateKeyPairSigner();
  log.push(
    await sendAndConfirm(rpc, owner, [
      createAccountIx(owner, mint, await rent(rpc, SPL_MINT_SIZE), SPL_MINT_SIZE, SPL_PROGRAM),
      spl.getInitializeMint2Instruction({ mint: mint.address, decimals: 0, mintAuthority: owner.address, freezeAuthority: owner.address }),
    ]),
  );
  return mint.address;
}

async function feeMint(rpc: SetupRpc, owner: KeyPairSigner, log: string[]): Promise<Address> {
  const mint = await generateKeyPairSigner();
  const fee = { epoch: 0n, maximumFee: MAX_FEE, transferFeeBasisPoints: FEE_BPS };
  const size = t22.getMintSize([
    t22.extension("TransferFeeConfig", { transferFeeConfigAuthority: owner.address, withdrawWithheldAuthority: owner.address, withheldAmount: 0n, olderTransferFee: fee, newerTransferFee: fee }),
  ]);
  log.push(
    await sendAndConfirm(rpc, owner, [
      createAccountIx(owner, mint, await rent(rpc, size), size, T22_PROGRAM),
      t22.getInitializeTransferFeeConfigInstruction({ mint: mint.address, transferFeeConfigAuthority: owner.address, withdrawWithheldAuthority: owner.address, transferFeeBasisPoints: FEE_BPS, maximumFee: MAX_FEE }),
      t22.getInitializeMint2Instruction({ mint: mint.address, decimals: 0, mintAuthority: owner.address, freezeAuthority: null }),
    ]),
  );
  return mint.address;
}

async function tokenAccount(rpc: SetupRpc, owner: KeyPairSigner, mint: Address, program: "spl" | "t22", log: string[]): Promise<Address> {
  const account = await generateKeyPairSigner();
  const size = program === "spl" ? SPL_ACCOUNT_SIZE : T22_ACCOUNT_SIZE;
  const init = program === "spl" ? spl.getInitializeAccount3Instruction({ account: account.address, mint, owner: owner.address }) : t22.getInitializeAccount3Instruction({ account: account.address, mint, owner: owner.address });
  log.push(await sendAndConfirm(rpc, owner, [createAccountIx(owner, account, await rent(rpc, size), size, program === "spl" ? SPL_PROGRAM : T22_PROGRAM), init]));
  return account.address;
}

/** Creates every account of the proof, then gives them their balances, freeze and withheld fee in one transaction. */
export async function setUpAccounts(rpc: SetupRpc, owner: KeyPairSigner): Promise<SetupResult> {
  const signatures: string[] = [];
  const m1 = await splMint(rpc, owner, signatures);
  const emptySpl = [];
  for (let i = 0; i < 3; i += 1) emptySpl.push(await tokenAccount(rpc, owner, m1, "spl", signatures));
  const held = await tokenAccount(rpc, owner, m1, "spl", signatures);
  const frozen = await tokenAccount(rpc, owner, m1, "spl", signatures);
  const m2 = await feeMint(rpc, owner, signatures);
  const source = await tokenAccount(rpc, owner, m2, "t22", signatures);
  const withheld = await tokenAccount(rpc, owner, m2, "t22", signatures);
  const plain = await tokenAccount(rpc, owner, m2, "t22", signatures);
  const fee = (amount: bigint) => (amount * BigInt(FEE_BPS) + 9_999n) / 10_000n;
  signatures.push(
    await sendAndConfirm(rpc, owner, [
      spl.getMintToInstruction({ mint: m1, token: held, mintAuthority: owner, amount: 5n }),
      spl.getFreezeAccountInstruction({ account: frozen, mint: m1, owner }),
      t22.getMintToInstruction({ mint: m2, token: source, mintAuthority: owner, amount: 1_000n }),
      t22.getTransferCheckedWithFeeInstruction({ source, mint: m2, destination: withheld, authority: owner, amount: 1_000n, decimals: 0, fee: fee(1_000n) }),
      // Everything that arrived (1 000 − 10 fee) goes back: the account is empty, its 10 withheld stays.
      t22.getTransferCheckedWithFeeInstruction({ source: withheld, mint: m2, destination: source, authority: owner, amount: 990n, decimals: 0, fee: fee(990n) }),
    ]),
  );
  return { emptySpl, emptyT22: [withheld, plain], withheldT22: withheld, nonZero: [held, source], frozen, signatures };
}

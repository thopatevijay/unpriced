// LiteSVM harness for the cleanup tests (M4-02). The SPL Token and Token-2022 programs are the real ones LiteSVM
// ships; accounts are written with the programs' own codecs. Keypairs are generated in-process and never leave the
// test. No network, no mainnet.
import {
  address,
  generateKeyPairSigner,
  getAddressDecoder,
  getBase64Encoder,
  getTransactionDecoder,
  lamports,
  signTransaction,
  some,
  type Address,
  type Base64EncodedWireTransaction,
  type KeyPairSigner,
  type Transaction,
} from "@solana/kit";
import { AccountState, getMintEncoder as getSplMintEncoder, getTokenEncoder as getSplTokenEncoder, TOKEN_PROGRAM_ADDRESS } from "@solana-program/token";
import {
  getMintDecoder as getT22MintDecoder,
  getMintEncoder as getT22MintEncoder,

  getTokenDecoder as getT22TokenDecoder,
  getTokenEncoder as getT22TokenEncoder,
  getTokenSize,
  TOKEN_2022_PROGRAM_ADDRESS,
  type ExtensionArgs,
} from "@solana-program/token-2022";
import { FailedTransactionMetadata, LiteSVM, type TransactionMetadata } from "litesvm";
import type { CleanupSimulation, SimulateCleanup } from "@/adapters/solana/cleanup-tx";
import type { TokenAccountState } from "@/core/cleanup";

export const SOL = 1_000_000_000n;
export const BASE_FEE_LAMPORTS = 5_000n;

export function randomAddress(): Address {
  return getAddressDecoder().decode(crypto.getRandomValues(new Uint8Array(32)));
}

export interface Chain {
  svm: LiteSVM;
  owner: KeyPairSigner;
}

export async function newChain(): Promise<Chain> {
  const svm = new LiteSVM();
  const owner = await generateKeyPairSigner();
  svm.airdrop(owner.address, lamports(10n * SOL));
  return { svm, owner };
}

function put(svm: LiteSVM, at: Address, programAddress: Address, data: Uint8Array): bigint {
  const rent = svm.minimumBalanceForRentExemption(BigInt(data.length));
  svm.setAccount({ address: at, programAddress, data, executable: false, lamports: lamports(rent), space: BigInt(data.length) });
  return rent;
}

export function splMint(svm: LiteSVM, freezeAuthority: Address | null = null): Address {
  const mint = randomAddress();
  const data = getSplMintEncoder().encode({ mintAuthority: randomAddress(), supply: 1_000_000n, decimals: 6, isInitialized: true, freezeAuthority });
  put(svm, mint, TOKEN_PROGRAM_ADDRESS, new Uint8Array(data));
  return mint;
}

/** A Token-2022 mint with the TransferFee extension (1%, max 1 000 000), so its accounts can carry withheld fees. */
export function feeMint(svm: LiteSVM): Address {
  const mint = randomAddress();
  const fee = { epoch: 0n, maximumFee: 1_000_000n, transferFeeBasisPoints: 100 };
  const extensions: ExtensionArgs[] = [
    { __kind: "TransferFeeConfig", transferFeeConfigAuthority: randomAddress(), withdrawWithheldAuthority: randomAddress(), withheldAmount: 0n, olderTransferFee: fee, newerTransferFee: fee },
  ];
  const data = getT22MintEncoder().encode({ mintAuthority: randomAddress(), supply: 1_000_000n, decimals: 6, isInitialized: true, freezeAuthority: null, extensions });
  put(svm, mint, TOKEN_2022_PROGRAM_ADDRESS, new Uint8Array(data));
  return mint;
}

export interface TokenAccountSpec {
  program: "token" | "token-2022";
  mint: Address;
  owner: Address;
  amount?: bigint;
  frozen?: boolean;
  closeAuthority?: Address | null;
  isNative?: bigint | null;
  extensions?: ExtensionArgs[];
}

/** Writes a token account with the program's own encoder; returns its address. */
export function tokenAccount(svm: LiteSVM, spec: TokenAccountSpec): Address {
  const at = randomAddress();
  const fields = {
    mint: spec.mint,
    owner: spec.owner,
    amount: spec.amount ?? 0n,
    delegate: null,
    state: spec.frozen ? AccountState.Frozen : AccountState.Initialized,
    isNative: spec.isNative ?? null,
    delegatedAmount: 0n,
    closeAuthority: spec.closeAuthority ?? null,
  };
  if (spec.program === "token") {
    put(svm, at, TOKEN_PROGRAM_ADDRESS, new Uint8Array(getSplTokenEncoder().encode(fields)));
    return at;
  }
  const extensions = spec.extensions ?? [{ __kind: "ImmutableOwner" }];
  const data = new Uint8Array(getT22TokenEncoder().encode({ ...fields, extensions: some(extensions) }));
  if (data.length !== getTokenSize(extensions)) throw new Error("unexpected Token-2022 account size");
  put(svm, at, TOKEN_2022_PROGRAM_ADDRESS, data);
  return at;
}

const lowerFirst = (s: string) => s.charAt(0).toLowerCase() + s.slice(1);

/** Fresh state of a token account, read back from LiteSVM and decoded (what the server read gives the planner). */
export function readState(svm: LiteSVM, at: Address): TokenAccountState {
  const account = svm.getAccount(at);
  if (!account.exists) throw new Error(`no account ${at}`);
  const program = account.programAddress === TOKEN_2022_PROGRAM_ADDRESS ? "token-2022" : "token";
  // Token-2022's decoder reads SPL Token accounts too (same 165-byte base layout, no extensions).
  const token = getT22TokenDecoder().decode(account.data);
  const extensions = token.extensions.__option === "Some" ? token.extensions.value : [];
  const fee = extensions.find((e) => e.__kind === "TransferFeeAmount");
  return {
    address: at,
    program,
    mint: token.mint,
    amount: token.amount.toString(),
    owner: token.owner,
    closeAuthority: token.closeAuthority.__option === "Some" ? token.closeAuthority.value : null,
    state: token.state === AccountState.Frozen ? "frozen" : "initialized",
    extensions: extensions.map((e) => lowerFirst(e.__kind)),
    withheldAmount: fee && fee.__kind === "TransferFeeAmount" ? fee.withheldAmount.toString() : "0",
    lamports: account.lamports.toString(),
  };
}

export function mintWithheld(svm: LiteSVM, mint: Address): bigint {
  const account = svm.getAccount(mint);
  if (!account.exists) throw new Error(`no mint ${mint}`);
  const decoded = getT22MintDecoder().decode(account.data);
  const ext = decoded.extensions.__option === "Some" ? decoded.extensions.value : [];
  const config = ext.find((e) => e.__kind === "TransferFeeConfig");
  return config && config.__kind === "TransferFeeConfig" ? config.withheldAmount : 0n;
}

export const decodeWire = (wire: Base64EncodedWireTransaction): Transaction => getTransactionDecoder().decode(getBase64Encoder().encode(wire));

/** LiteSVM verifies signatures, so the test signs (in-process) before simulating, like a wallet's preflight. */
export function svmSimulate(chain: Chain): SimulateCleanup {
  return async (wire): Promise<CleanupSimulation> => {
    const signed = await signTransaction([chain.owner.keyPair], decodeWire(wire));
    const out = chain.svm.simulateTransaction(signed);
    if (out instanceof FailedTransactionMetadata) return { err: out.err(), unitsConsumed: null, logs: out.meta().logs() };
    return { err: null, unitsConsumed: out.meta().computeUnitsConsumed(), logs: out.meta().logs() };
  };
}

export async function signAndSend(chain: Chain, tx: Transaction): Promise<TransactionMetadata | FailedTransactionMetadata> {
  return chain.svm.sendTransaction(await signTransaction([chain.owner.keyPair], tx));
}

export function balance(svm: LiteSVM, at: Address): bigint {
  return svm.getBalance(at) ?? 0n;
}

export const lifetimeOf = (svm: LiteSVM) => ({ blockhash: svm.latestBlockhash(), lastValidBlockHeight: 1_000_000n });

export { address, FailedTransactionMetadata, TOKEN_2022_PROGRAM_ADDRESS, TOKEN_PROGRAM_ADDRESS };

// Wallet cleanup (ADR 0008, M4-02): the shapes the planner reads and writes. Pure data: amounts and lamports
// are raw u64 decimal strings, addresses are base58 strings. Token metadata never appears here: an account is
// identified by its address and mint only.

export const TOKEN_PROGRAM_ADDRESS = "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA";
export const TOKEN_2022_PROGRAM_ADDRESS = "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb";
export const COMPUTE_BUDGET_PROGRAM_ADDRESS = "ComputeBudget111111111111111111111111111111";

/** wSOL under SPL Token and Token-2022. Excluded: unwrapping is the wallet's job, not a cleanup close. */
export const NATIVE_MINTS: readonly string[] = [
  "So11111111111111111111111111111111111111112",
  "9pan9bMn5HatX4EJdBwg9VgCa7Uz5HL8N1m5D3NdXejP",
];

export type TokenProgramKind = "token" | "token-2022";

export const PROGRAM_ADDRESS_OF: Record<TokenProgramKind, string> = {
  token: TOKEN_PROGRAM_ADDRESS,
  "token-2022": TOKEN_2022_PROGRAM_ADDRESS,
};

/** Fresh on-chain state of one token account, as read just before planning. */
export interface TokenAccountState {
  address: string;
  program: TokenProgramKind;
  mint: string;
  /** Raw token amount (u64 string). */
  amount: string;
  /** The token-account owner (the wallet that may close it when no closeAuthority is set). */
  owner: string;
  /** Null when unset: the owner is then the close authority. */
  closeAuthority: string | null;
  state: "initialized" | "frozen";
  /** Token-2022 extension names in the RPC's camelCase (`transferFeeAmount`, `confidentialTransferAccount`, …). */
  extensions: readonly string[];
  /** Token-2022 withheld transfer fee (raw u64 string); "0" when none. */
  withheldAmount: string;
  /** Lamports held by the account: all of them go to the owner on close. */
  lamports: string;
}

export const EXCLUSION_REASONS = [
  "not_owner",
  "non_zero_balance",
  "native_wsol",
  "frozen",
  "foreign_close_authority",
  "confidential_transfer",
] as const;
export type ExclusionReason = (typeof EXCLUSION_REASONS)[number];

/** Plain-language reason shown to the user next to an account that will not be closed. Facts only. */
export const EXCLUSION_MESSAGES: Record<ExclusionReason, string> = {
  not_owner: "This account belongs to a different wallet.",
  non_zero_balance: "This account still holds tokens. Only empty accounts are closed, and nothing is burned.",
  native_wsol: "This is wrapped SOL. Unwrap it in your wallet instead.",
  frozen: "The token's issuer has frozen this account, so it cannot be closed.",
  foreign_close_authority: "Another address has the right to close this account.",
  confidential_transfer: "This account uses confidential transfers, which need steps this tool does not take.",
};

export interface CloseCandidate {
  address: string;
  program: TokenProgramKind;
  mint: string;
  /** Lamports returned to the owner when this account closes. */
  lamports: string;
  /** Token-2022 withheld fees are harvested to the mint first (`harvestWithheldTokensToMint`). */
  harvest: boolean;
}

export interface CloseExclusion {
  address: string;
  program: TokenProgramKind;
  mint: string;
  amount: string;
  lamports: string;
  /** Every reason that applies, most important first; never empty. */
  reasons: ExclusionReason[];
}

export interface CloseBatch {
  accounts: CloseCandidate[];
  /** Sum of the accounts' lamports. */
  lamports: string;
}

export interface CloseAccountPlan {
  owner: string;
  accounts: CloseCandidate[];
  /** Lamports returned over every batch. */
  totalLamports: string;
  /** One transaction each, signed one at a time (ADR 0008). */
  batches: CloseBatch[];
  exclusions: CloseExclusion[];
}

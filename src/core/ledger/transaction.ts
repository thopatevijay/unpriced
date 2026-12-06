// The fields of a Helius gTFA `full` item (jsonParsed encoding) that the normaliser reads.
// A structural subset of `GtfaFullItem` (src/adapters/helius/gtfa-schema.ts), so core imports no adapter.

export interface LedgerTokenBalance {
  accountIndex: number;
  mint: string;
  /** Absent on transactions before slot 111,491,819 (Dec 2022): the owner is then read from instructions. */
  owner?: string | undefined;
  programId?: string | undefined;
  uiTokenAmount: { amount: string; decimals: number };
}

export interface LedgerTransaction {
  slot: number;
  blockTime?: number | null | undefined;
  meta: {
    err: unknown;
    /** Lamports charged to the fee payer (account 0). */
    fee?: number | undefined;
    preBalances: readonly number[];
    postBalances: readonly number[];
    preTokenBalances?: readonly LedgerTokenBalance[] | undefined;
    postTokenBalances?: readonly LedgerTokenBalance[] | undefined;
    innerInstructions?: readonly unknown[] | null | undefined;
  } | null;
  transaction: {
    signatures: readonly string[];
    message: {
      accountKeys: readonly (string | { pubkey: string; signer?: boolean | undefined })[];
      instructions?: readonly unknown[] | undefined;
    };
  };
}

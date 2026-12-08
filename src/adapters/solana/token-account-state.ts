// A jsonParsed SPL Token / Token-2022 account → the planner's `TokenAccountState` (ADR 0008). Browser-safe and
// shared: the server reads accounts with `getTokenAccountsByOwner` (src/adapters/helius/token-accounts.ts), the
// cleanup page re-reads them with `getMultipleAccounts` before simulating (M4-03), and the devnet proof does both.
// Integers arrive as JSON numbers (raw fetch) or bigints (@solana/kit's RPC); both are accepted and carried as
// u64 strings, never as floats. Token metadata is never read: accounts are identified by address and mint only.
import { z } from "zod";
import { PROGRAM_ADDRESS_OF, TOKEN_2022_PROGRAM_ADDRESS, TOKEN_PROGRAM_ADDRESS, type TokenAccountState, type TokenProgramKind } from "@/core/cleanup";

const u64String = z.string().regex(/^\d{1,20}$/);
const u64Int = z.union([z.number().int().nonnegative(), z.bigint().nonnegative()]);
const base58 = z.string().min(32).max(44);

const extensionSchema = z.object({ extension: z.string().max(64), state: z.unknown().optional() });

/** The account object of a jsonParsed token account (the `account` of a by-owner item, or a getMultipleAccounts value). */
export const parsedTokenAccountSchema = z.object({
  lamports: u64Int,
  owner: base58,
  data: z.object({
    program: z.enum(["spl-token", "spl-token-2022"]),
    parsed: z.object({
      type: z.literal("account"),
      info: z.object({
        mint: base58,
        owner: base58,
        state: z.enum(["initialized", "frozen"]),
        isNative: z.boolean().optional(),
        tokenAmount: z.object({ amount: u64String }),
        closeAuthority: base58.optional(),
        extensions: z.array(extensionSchema).max(64).optional(),
      }),
    }),
  }),
});
export type ParsedTokenAccount = z.infer<typeof parsedTokenAccountSchema>;

const PROGRAM_KIND_OF: Record<string, TokenProgramKind> = { [TOKEN_PROGRAM_ADDRESS]: "token", [TOKEN_2022_PROGRAM_ADDRESS]: "token-2022" };

function withheldOf(extensions: z.infer<typeof extensionSchema>[]): string {
  const fee = extensions.find((e) => e.extension === "transferFeeAmount");
  const parsed = z.object({ withheldAmount: u64Int }).safeParse(fee?.state);
  return parsed.success ? BigInt(parsed.data.withheldAmount).toString() : "0";
}

/** Maps one validated account; `program` must be the account's owning program (checked by the callers). */
export function toTokenAccountState(address: string, account: ParsedTokenAccount, program: TokenProgramKind): TokenAccountState {
  const { info } = account.data.parsed;
  const extensions = info.extensions ?? [];
  return {
    address,
    program,
    mint: info.mint,
    amount: info.tokenAmount.amount,
    owner: info.owner,
    closeAuthority: info.closeAuthority ?? null,
    state: info.state,
    extensions: extensions.map((e) => e.extension),
    withheldAmount: withheldOf(extensions),
    lamports: BigInt(account.lamports).toString(),
  };
}

/**
 * One `getMultipleAccounts` (jsonParsed) value per address, in order → the fresh state of each, or null when the
 * account no longer exists, is not a token account, or is owned by a program other than the two token programs.
 */
export function parseFreshTokenAccounts(addresses: readonly string[], values: readonly unknown[]): Map<string, TokenAccountState | null> {
  const out = new Map<string, TokenAccountState | null>();
  addresses.forEach((address, i) => {
    const parsed = parsedTokenAccountSchema.safeParse(values[i]);
    const program = parsed.success ? PROGRAM_KIND_OF[parsed.data.owner] : undefined;
    out.set(address, parsed.success && program ? toTokenAccountState(address, parsed.data, program) : null);
  });
  return out;
}

/** True when `account` is owned by `program`'s token program id. */
export const ownedBy = (account: ParsedTokenAccount, program: TokenProgramKind): boolean => account.owner === PROGRAM_ADDRESS_OF[program];

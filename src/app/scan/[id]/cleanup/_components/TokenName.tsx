// A token by its known symbol (sans), or by its shortened mint address (mono, middle ellipsis; README §9).
import { displaySymbol, shortenMiddle } from "@/core/ledger/symbol";

export function TokenName({ mint }: { mint: string }) {
  const symbol = displaySymbol(mint);
  if (symbol) return <span className="font-semibold">{symbol}</span>;
  return (
    <span className="whitespace-nowrap font-mono text-sm" title={mint}>
      {shortenMiddle(mint)}
    </span>
  );
}

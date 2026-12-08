// Batch progress (cleanup.md "BatchRunner"): one line per batch after Simulate, with its state and, once sent, a
// Solscan link. The latest change is announced politely; failures are announced once by the StopNotice alert.
import { Icon } from "@/app/_components/Icon";
import { t } from "@/app/lib/messages";
import { rowsOf, type BatchRow, type CleanupModel } from "./model";

export const solscanTx = (signature: string): string => `https://solscan.io/tx/${encodeURIComponent(signature)}`;

function stateText(row: BatchRow, n: number): string {
  switch (row.state) {
    case "waiting":
      return t("cleanup.sign.waiting");
    case "signing":
      return t("cleanup.sign.signing", { n });
    case "confirming":
      return t("cleanup.sign.confirming");
    case "closed":
      return t("cleanup.sign.closed", { count: row.batch.accounts.length });
    case "rejected":
      return t("cleanup.sign.declined");
    default:
      return row.signature ? t("cleanup.sign.notConfirmed") : t("cleanup.sign.notSent");
  }
}

function Line({ row, n, total }: { row: BatchRow; n: number; total: number }) {
  const done = row.state === "closed";
  const bad = row.state === "rejected" || row.state === "failed" || row.state === "unconfirmed";
  return (
    <li className="grid gap-1 border-t border-line pt-2" data-testid="cleanup-batch" data-state={row.state}>
      <span className="font-semibold">{t("cleanup.sign.batch", { n, total })}</span>
      <span className="flex items-start gap-2">
        {done ? <Icon name="status-success" className="mt-1 text-success" /> : bad ? <Icon name="status-error" className="mt-1 text-error" /> : null}
        <span>{stateText(row, n)}</span>
      </span>
      {row.signature ? (
        <a href={solscanTx(row.signature)} target="_blank" rel="noreferrer" className="inline-flex min-h-target items-center gap-1 justify-self-start underline">
          {t("cleanup.sign.explorer", { n })}
          <Icon name="external" />
        </a>
      ) : null}
    </li>
  );
}

export function BatchList({ model }: { model: CleanupModel }) {
  const rows = rowsOf(model);
  if (rows.length === 0) return null;
  return (
    <section className="grid gap-2" aria-labelledby="cleanup-batches-heading">
      <h3 id="cleanup-batches-heading" className="font-semibold">
        {t("cleanup.sign.heading")}
      </h3>
      <ol className="grid gap-2" aria-live="polite">
        {rows.map((row, i) => (
          <Line key={i} row={row} n={i + 1} total={rows.length} />
        ))}
      </ol>
    </section>
  );
}

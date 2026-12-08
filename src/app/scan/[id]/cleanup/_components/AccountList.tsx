// The planned accounts (cleanup.md "AccountList"): cards at 375, a table from md. Per account: the token label (known
// symbol or shortened mint; metadata is never shown raw), the account address with copy, the exact lamports and the
// SOL, and after Simulate a status word with an icon. Lamports shown after Simulate are the simulation's own.
import { Address } from "@/app/_components/Address";
import { Icon, type IconName } from "@/app/_components/Icon";
import { exactAmount } from "@/app/lib/format";
import { t } from "@/app/lib/messages";
import type { CloseCandidate } from "@/core/cleanup";
import { TokenName } from "./TokenName";
import { accountStatus, type AccountStatus, type CleanupModel } from "./model";

const STATUS_ICON: Record<AccountStatus["kind"], { icon: IconName; tone: string } | null> = {
  planned: null,
  ready: { icon: "step-next", tone: "text-ink-muted" },
  changed: { icon: "status-warning", tone: "text-warning" },
  closed: { icon: "status-success", tone: "text-success" },
  notClosed: { icon: "status-error", tone: "text-error" },
};

function statusText(s: AccountStatus): string {
  if (s.kind === "notClosed") return t("cleanup.status.notClosed", { reason: t(`cleanup.status.${s.reason}`) });
  return t(`cleanup.status.${s.kind}`);
}

export function StatusWord({ status }: { status: AccountStatus }) {
  const icon = STATUS_ICON[status.kind];
  return (
    <span className="inline-flex items-center gap-1" data-testid="cleanup-status" data-status={status.kind}>
      {icon ? <Icon name={icon.icon} className={icon.tone} /> : null}
      <span className={status.kind === "planned" ? "text-ink-muted" : undefined}>{statusText(status)}</span>
    </span>
  );
}

/** The lamports to show: the simulation's figure once simulated, the plan's before. */
const shownLamports = (c: CloseCandidate, s: AccountStatus): string => (s.kind === "ready" ? s.simulated : c.lamports);

function Lamports({ value }: { value: string }) {
  return (
    <span className="grid justify-items-end">
      <span className="font-mono tabular-nums" data-testid="cleanup-lamports">
        {exactAmount(value, 0)}
      </span>
      <span className="text-sm text-ink-muted tabular-nums">{t("cleanup.sol", { sol: exactAmount(value, 9) })}</span>
    </span>
  );
}

function Card({ c, status }: { c: CloseCandidate; status: AccountStatus }) {
  return (
    <li className="grid gap-2 rounded-md border border-line p-3" data-testid="cleanup-account" data-address={c.address}>
      <div className="flex items-start justify-between gap-3">
        <TokenName mint={c.mint} />
        <Lamports value={shownLamports(c, status)} />
      </div>
      <Address value={c.address} copyLabel={t("cleanup.copy")} />
      <StatusWord status={status} />
    </li>
  );
}

function Row({ c, status }: { c: CloseCandidate; status: AccountStatus }) {
  return (
    <tr className="border-t border-line align-top" data-testid="cleanup-row" data-address={c.address}>
      <td className="py-2 pr-3"><TokenName mint={c.mint} /></td>
      <td className="py-2 pr-3">
        <Address value={c.address} copyLabel={t("cleanup.copy")} />
      </td>
      <td className="py-2 pr-3 text-right">
        <Lamports value={shownLamports(c, status)} />
      </td>
      <td className="py-2">
        <StatusWord status={status} />
      </td>
    </tr>
  );
}

export function AccountList({ model, accounts }: { model: CleanupModel; accounts: readonly CloseCandidate[] }) {
  const items = accounts.map((c) => ({ c, status: accountStatus(model, c.address) }));
  return (
    <>
      <ul className="grid gap-3 md:hidden">
        {items.map(({ c, status }) => (
          <Card key={c.address} c={c} status={status} />
        ))}
      </ul>
      <table className="hidden w-full text-left md:table">
        <thead>
          <tr className="text-sm text-ink-muted">
            <th scope="col" className="py-2 pr-3 font-semibold">{t("cleanup.col.token")}</th>
            <th scope="col" className="py-2 pr-3 font-semibold">{t("cleanup.col.account")}</th>
            <th scope="col" className="py-2 pr-3 text-right font-semibold">{t("cleanup.col.deposit")}</th>
            <th scope="col" className="py-2 font-semibold">{t("cleanup.col.status")}</th>
          </tr>
        </thead>
        <tbody>
          {items.map(({ c, status }) => (
            <Row key={c.address} c={c} status={status} />
          ))}
        </tbody>
      </table>
    </>
  );
}

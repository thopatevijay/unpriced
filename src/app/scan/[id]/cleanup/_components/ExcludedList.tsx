// Accounts left alone (cleanup.md "ExcludedList"): collapsed, grouped by their most important plain reason. Shown in
// the empty state too, so the user sees why other accounts are not listed.
import { Address } from "@/app/_components/Address";
import { t } from "@/app/lib/messages";
import type { CloseExclusion, ExclusionReason } from "@/core/cleanup";
import { TokenName } from "./TokenName";

function groups(exclusions: readonly CloseExclusion[]): [ExclusionReason, CloseExclusion[]][] {
  const out = new Map<ExclusionReason, CloseExclusion[]>();
  for (const e of exclusions) {
    const reason = e.reasons[0]!;
    out.set(reason, [...(out.get(reason) ?? []), e]);
  }
  return [...out.entries()];
}

export function ExcludedList({ exclusions }: { exclusions: readonly CloseExclusion[] }) {
  if (exclusions.length === 0) return null;
  return (
    <details className="group rounded-md border border-line" data-testid="cleanup-excluded">
      <summary className="flex min-h-target cursor-pointer list-none items-center gap-2 px-3 font-semibold [&::-webkit-details-marker]:hidden">
        <span aria-hidden="true" className="inline-block h-0 w-0 border-y-[5px] border-l-[7px] border-y-transparent border-l-current group-open:rotate-90" />
        {t("cleanup.excluded.toggle", { count: exclusions.length })}
      </summary>
      <div className="grid gap-4 px-3 pb-3">
        {groups(exclusions).map(([reason, items]) => (
          <section key={reason} className="grid gap-1" data-reason={reason}>
            <h3 className="font-semibold">{t(`cleanup.excluded.${reason}`)}</h3>
            <ul className="grid gap-1">
              {items.map((e) => (
                <li key={e.address} className="flex flex-wrap items-center gap-x-3">
                  <TokenName mint={e.mint} />
                  <Address value={e.address} copyLabel={t("cleanup.copy")} />
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>
    </details>
  );
}

// Shared pieces of the dead-token screens (dead-tokens.md): RuleMet, CoverageGap, the attribution and the fixed
// disclaimer, and the banners for incomplete history and a partial recording.
import { Banner } from "@/app/_components/Banner";
import { Icon } from "@/app/_components/Icon";
import { t } from "@/app/lib/messages";
import type { RecordFact } from "@/core/records/types";
import type { Scan } from "@/core/scans/types";
import { ruleSentence, type RuleMet as Rule } from "./view-model";

export function RuleMet({ rules }: { rules: readonly Rule[] }) {
  return (
    <ul className="grid gap-1" data-testid="dead-rule">
      {rules.map((r) => (
        <li key={r.kind} className="flex items-start gap-2">
          <Icon name={r.kind === "noTrades" ? "tier-inactive-source" : "reason-no-market"} className="mt-1 text-ink-muted" />
          <span>{ruleSentence(r)}</span>
        </li>
      ))}
    </ul>
  );
}

/** "CoinGecko had no data for {fact}." in place of a missing fact; never blank. */
export function CoverageGap({ fact }: { fact: RecordFact }) {
  return (
    <p className="text-ink-muted" data-testid={`dead-gap-${fact}`}>
      {t("deadTokens.record.gap", { fact: t(`deadTokens.fact.${fact}`) })}
    </p>
  );
}

export function Attribution() {
  return (
    <p className="text-sm text-ink-muted" data-testid="dead-attribution">
      <a href="https://www.coingecko.com/en/api" className="text-ink-muted underline underline-offset-2 hover:text-ink">
        {t("attribution.text")}
      </a>
    </p>
  );
}

export function Disclaimer() {
  return (
    <p className="font-medium" data-testid="dead-disclaimer">
      {t("deadTokens.disclaimer.notTaxAdvice")}
    </p>
  );
}

/** The one-line history summary (also printed in the record footer); null when history is complete. */
export function historySummary(scan: Pick<Scan, "historyCoverage">): string | null {
  if (scan.historyCoverage === "complete") return null;
  return scan.historyCoverage === "pre_2022_gap" ? t("coverage.history.pre_2022_gap.title") : t("coverage.history.truncated.title");
}

export function ScanNotes({ scan }: { scan: Pick<Scan, "historyCoverage" | "status"> }) {
  const history = historySummary(scan);
  return (
    <>
      {history ? <Banner tone="warning" title={history} testId="dead-history-banner" /> : null}
      {scan.status === "partial" ? (
        <Banner tone="warning" title={t("scanState.partial.label")} testId="dead-partial-banner">
          <p>{t("deadTokens.partial")}</p>
        </Banner>
      ) : null}
    </>
  );
}

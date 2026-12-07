// Loading states (dead-tokens.md "States"): the list keeps its headings and rule line with rows "Loading…"; the
// record shows its section headings with "Loading…" values and reserves the chart's height.
import { t } from "@/app/lib/messages";

export function ListLoading() {
  return (
    <main className="mx-auto grid max-w-content gap-6 px-4 pt-8 pb-12" aria-busy="true" data-testid="dead-loading">
      <h1 className="font-serif text-2xl lg:text-3xl">{t("deadTokens.list.title")}</h1>
      <p className="max-w-measure">{t("deadTokens.list.intro")}</p>
      <p className="text-ink-muted" role="status">
        {t("deadTokens.loading")}
      </p>
    </main>
  );
}

const SECTIONS = ["rule", "lastTrade", "held", "reserve", "pools", "holders"] as const;

export function RecordLoading() {
  return (
    <main className="mx-auto grid max-w-content gap-6 px-4 pt-8 pb-12" aria-busy="true" data-testid="dead-loading">
      <h1 className="font-serif text-2xl lg:text-3xl">{t("deadTokens.record.title", { symbol: "…" })}</h1>
      <p className="font-medium">{t("deadTokens.disclaimer.notTaxAdvice")}</p>
      <div className="grid gap-6 lg:grid-cols-12">
        <dl className="grid content-start gap-4 lg:col-span-7">
          {SECTIONS.map((s) => (
            <div key={s} className="grid gap-1 md:grid-cols-[minmax(10rem,14rem)_1fr] md:gap-x-4">
              <dt className="font-semibold">{t(`deadTokens.record.section.${s}`)}</dt>
              <dd className="text-ink-muted">{t("deadTokens.loading")}</dd>
            </div>
          ))}
        </dl>
        <section className="grid content-start gap-3 lg:col-span-5">
          <h2 className="text-lg font-semibold">{t("deadTokens.record.section.series")}</h2>
          <div className="grid aspect-[14/5] place-items-center rounded-md border border-line text-ink-muted" role="status">
            {t("deadTokens.record.chart.loading")}
          </div>
        </section>
      </div>
      <section className="grid gap-3">
        <h2 className="text-lg font-semibold">{t("deadTokens.record.section.sources")}</h2>
        <p className="text-ink-muted">{t("deadTokens.loading")}</p>
      </section>
    </main>
  );
}

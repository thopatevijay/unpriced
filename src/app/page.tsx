// Start screen (docs/design/screens/start.md). Server-rendered text with one client island (the form), so
// the hero paints without waiting for JavaScript (LCP budget 1.5 s).
import { ExampleReceipt } from "./_components/ExampleReceipt";
import { Icon, type IconName } from "./_components/Icon";
import { WalletForm } from "./_components/WalletForm";
import { t } from "./lib/messages";
import { KoinlyDropZone } from "./scan/[id]/_components/koinly/KoinlyDropZone";

const READS: Array<[IconName, string]> = [
  ["state-reading", "start.reads.history"],
  ["tier-candle", "start.reads.market"],
  ["device", "start.reads.nothingElse"],
];

export default function HomePage() {
  return (
    <main className="mx-auto grid max-w-content gap-10 px-4 pt-8 pb-4 lg:grid-cols-12 lg:gap-12 lg:pt-12">
      <div className="grid content-start gap-6 md:max-w-[36rem] lg:col-span-7 lg:max-w-none">
        <div className="grid gap-3">
          <h1 className="font-serif text-2xl lg:text-3xl">{t("start.hero.title")}</h1>
          <p className="max-w-measure text-ink-muted">{t("start.hero.subline")}</p>
        </div>
        <WalletForm />
        <section aria-labelledby="reads-title" className="grid gap-3 border-t border-line pt-5">
          <h2 id="reads-title" className="text-lg font-semibold">
            {t("start.reads.title")}
          </h2>
          <ul className="grid gap-2">
            {READS.map(([icon, key]) => (
              <li key={key} className="grid grid-cols-[1.25rem_1fr] gap-3">
                <span className="mt-1 text-ink-muted">
                  <Icon name={icon} />
                </span>
                <span>{t(key)}</span>
              </li>
            ))}
          </ul>
        </section>
        <KoinlyDropZone />
      </div>
      <div className="hidden lg:col-span-5 lg:block">
        <ExampleReceipt />
      </div>
    </main>
  );
}

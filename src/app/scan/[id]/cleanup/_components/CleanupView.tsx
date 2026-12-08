// The cleanup screen (docs/design/screens/cleanup.md): presentational only, rendered from the model. 375: one column;
// md: wallet gate and summary side by side, the accounts as a table; lg: accounts left (7/12), a sticky action panel
// right (5/12). States: loading, empty, error, partial, success, offline (the controller passes `online`).
import type { Ref } from "react";
import Link from "next/link";
import { Banner } from "@/app/_components/Banner";
import { exactAmount } from "@/app/lib/format";
import { t } from "@/app/lib/messages";
import type { CleanupPlanResponse } from "@/core/cleanup";
import { AccountList } from "./AccountList";
import { ActionPanel } from "./ActionPanel";
import { ExcludedList } from "./ExcludedList";
import { progress, rowsOf, type CleanupModel, type WalletView } from "./model";
import { WalletGate, type WalletChoice } from "./WalletGate";

export interface CleanupViewProps {
  scanId: string;
  model: CleanupModel;
  wallet: WalletView;
  wallets: readonly WalletChoice[];
  online: boolean;
  connectError: boolean;
  onConnect: (name: string) => void;
  onDisconnect: () => void;
  onSimulate: () => void;
  onSign: () => void;
  onRetry: () => void;
  signRef?: Ref<HTMLButtonElement>;
}

function Header({ scanId }: { scanId: string }) {
  return (
    <header className="grid gap-2">
      <Link href={`/scan/${encodeURIComponent(scanId)}`} className="inline-flex min-h-target items-center justify-self-start text-sm">
        {t("cleanup.back")}
      </Link>
      <h1 className="font-serif text-2xl lg:text-3xl">{t("cleanup.title")}</h1>
      <p className="max-w-measure font-semibold" data-testid="cleanup-promise">
        {t("cleanup.promise")}
      </p>
      <p className="max-w-measure text-ink-muted">{t("cleanup.explain")}</p>
    </header>
  );
}

function Summary({ data }: { data: CleanupPlanResponse }) {
  return (
    <section className="grid content-start gap-1" data-testid="cleanup-summary">
      <p>{t("cleanup.summary.count", { count: data.plan.accounts.length })}</p>
      <p className="border-t-[3px] border-double border-ink pt-2 text-lg font-semibold tabular-nums" data-testid="cleanup-total">
        {t("cleanup.summary.total", { sol: exactAmount(data.plan.totalLamports, 9) })}
      </p>
    </section>
  );
}

function Outcome({ model }: { model: CleanupModel }) {
  const p = progress(model);
  const rows = rowsOf(model);
  if (p.closedCount === 0) return null;
  const sol = exactAmount(p.closedLamports, 9);
  if (rows.length > 0 && rows.every((r) => r.state === "closed") && p.closedCount === p.count) {
    return <Banner tone="success" title={t("cleanup.success", { count: p.closedCount, sol })} role="status" testId="cleanup-success" />;
  }
  return (
    <p role="status" className="font-semibold" data-testid="cleanup-partial">
      {t("cleanup.partial", { closed: p.closedCount, count: p.count, sol })}
    </p>
  );
}

function Loading() {
  return (
    <div className="grid gap-4" aria-busy="true" data-testid="cleanup-loading">
      <h2 className="text-lg font-semibold">{t("cleanup.wallet.heading")}</h2>
      <h2 className="text-lg font-semibold">{t("cleanup.step.heading")}</h2>
      <button type="button" disabled aria-describedby="cleanup-loading-reason" className="inline-flex min-h-target items-center justify-center justify-self-start rounded-sm bg-primary px-4 font-semibold text-on-primary opacity-60">
        {t("cleanup.simulate.button")}
      </button>
      <p id="cleanup-loading-reason" role="status" className="text-ink-muted">
        {t("cleanup.loading")}
      </p>
    </div>
  );
}

function Ready(props: CleanupViewProps & { data: CleanupPlanResponse }) {
  const { data, model } = props;
  const empty = data.plan.accounts.length === 0;
  return (
    <div className="grid gap-6 lg:grid-cols-12">
      <div className="grid gap-4 md:grid-cols-2 lg:col-span-5 lg:col-start-8 lg:row-start-1 lg:grid-cols-1">
        <WalletGate wallet={props.wallet} owner={data.plan.owner} wallets={props.wallets} onConnect={props.onConnect} onDisconnect={props.onDisconnect} connectError={props.connectError} />
        {empty ? null : <Summary data={data} />}
      </div>
      <div className="grid content-start gap-4 lg:col-span-7 lg:col-start-1 lg:row-span-2 lg:row-start-1">
        {empty ? <Banner tone="info" title={t("cleanup.empty")} testId="cleanup-empty" /> : <AccountList model={model} accounts={data.plan.accounts} />}
        <ExcludedList exclusions={data.plan.exclusions} />
      </div>
      {empty ? null : (
        <div className="grid content-start gap-4 self-start lg:sticky lg:top-4 lg:col-span-5 lg:col-start-8 lg:row-start-2">
          <Outcome model={model} />
          <ActionPanel model={model} wallet={props.wallet} online={props.online} onSimulate={props.onSimulate} onSign={props.onSign} signRef={props.signRef} />
        </div>
      )}
    </div>
  );
}

export function CleanupView(props: CleanupViewProps) {
  const { load } = props.model;
  return (
    <main className="mx-auto grid max-w-content gap-6 px-4 pt-8 pb-12" data-testid="cleanup" data-load={load.status}>
      <Header scanId={props.scanId} />
      {props.online ? null : <Banner tone="warning" title={t("cleanup.offline")} role="status" testId="cleanup-offline" />}
      {load.status === "loading" ? <Loading /> : null}
      {load.status === "error" ? (
        <Banner tone="error" title={t("cleanup.error.load")} role="alert" testId="cleanup-load-error">
          <button type="button" onClick={props.onRetry} className="inline-flex min-h-target items-center underline">
            {t("cleanup.error.retry")}
          </button>
        </Banner>
      ) : null}
      {load.status === "ready" ? <Ready {...props} data={load.data} /> : null}
      <p className="text-sm text-ink-muted">{t("cleanup.source")}</p>
    </main>
  );
}

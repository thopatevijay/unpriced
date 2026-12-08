// The action side of the cleanup screen (cleanup.md "StepList", "SimulateButton", "BatchRunner"): 1 Simulate, 2 Sign
// batches. Every disabled button has its visible reason next to it (aria-describedby). One Sign click = one wallet
// prompt = one batch; a declined, failed or unconfirmed batch stops the sequence with its own message.
import type { Ref } from "react";
import { Banner } from "@/app/_components/Banner";
import { exactAmount, shortenMiddle } from "@/app/lib/format";
import { t } from "@/app/lib/messages";
import { BatchList, solscanTx } from "./BatchList";
import { nextBatchIndex, rowsOf, signBlock, type CleanupModel, type SignBlock, type WalletView } from "./model";

const PRIMARY = "inline-flex min-h-target items-center justify-center rounded-sm bg-primary px-4 font-semibold text-on-primary hover:bg-primary-hover disabled:cursor-not-allowed disabled:opacity-60";

export interface ActionPanelProps {
  model: CleanupModel;
  wallet: WalletView;
  online: boolean;
  onSimulate: () => void;
  onSign: () => void;
  signRef?: Ref<HTMLButtonElement>;
}

function blockText(block: SignBlock | null, owner: string): string | null {
  switch (block) {
    case "noFeeSol":
      return t("cleanup.sign.noFeeSol");
    case "connect":
      return t("cleanup.wallet.notConnected");
    case "mismatch":
      return t("cleanup.wallet.mismatch", { short: shortenMiddle(owner) });
    case "cannotSend":
      return t("cleanup.wallet.cannotSend");
    case "simulate":
      return t("cleanup.simulate.first");
    case "offline":
      return t("cleanup.offline");
    default:
      return null;
  }
}

function SimulateStep({ model, online, onSimulate }: Pick<ActionPanelProps, "model" | "online" | "onSimulate">) {
  const busy = rowsOf(model).some((r) => r.state === "signing" || r.state === "confirming");
  const running = model.sim.status === "running";
  const reason = !online ? t("cleanup.offline") : null;
  return (
    <li className="grid gap-2">
      <h3 className="font-semibold">1. {t("cleanup.step.simulate")}</h3>
      <button type="button" className={`${PRIMARY} justify-self-start`} disabled={running || busy || !online} aria-describedby={reason ? "cleanup-sim-reason" : undefined} onClick={onSimulate} data-testid="cleanup-simulate">
        {running ? t("cleanup.simulate.running") : model.sim.status === "done" ? t("cleanup.simulate.again") : t("cleanup.simulate.button")}
      </button>
      {reason ? <p id="cleanup-sim-reason" className="text-ink-muted">{reason}</p> : null}
      <SimulateResult model={model} />
    </li>
  );
}

function SimulateResult({ model }: { model: CleanupModel }) {
  if (model.sim.status === "error") return <Banner tone="error" title={t("cleanup.error.simulate")} role="alert" headingLevel={3} testId="cleanup-sim-error" />;
  if (model.sim.status !== "done") return null;
  const accounts = model.sim.rows.flatMap((r) => r.batch.accounts).length;
  const lamports = model.sim.rows.reduce((total, r) => total + BigInt(r.batch.simulatedLamports), 0n).toString();
  return (
    <div className="grid gap-1" data-testid="cleanup-sim-result">
      {accounts > 0 || !model.sim.noFeeSol ? <p>{t("cleanup.simulate.result", { sol: exactAmount(lamports, 9), count: accounts })}</p> : null}
      {model.sim.noFeeSol ? (
        <Banner tone="warning" title={t("cleanup.simulate.noFeeSol")} headingLevel={3} testId="cleanup-no-fee-sol">
          <p>{t("cleanup.simulate.noFeeSolBody")}</p>
        </Banner>
      ) : null}
      {model.sim.changed.length > 0 ? <Banner tone="warning" title={t("cleanup.simulate.changed", { count: model.sim.changed.length })} headingLevel={3} testId="cleanup-changed" /> : null}
    </div>
  );
}

function SignStep({ model, wallet, online, onSign, signRef }: Omit<ActionPanelProps, "onSimulate">) {
  const owner = model.load.status === "ready" ? model.load.data.plan.owner : "";
  const block = signBlock(model, wallet, online);
  const next = nextBatchIndex(model);
  const rows = rowsOf(model);
  const reason = blockText(block, owner);
  const label = next !== null && rows[next]?.state === "rejected" ? t("cleanup.error.rejectedRetry", { n: next + 1 }) : t("cleanup.sign.button", { n: (next ?? 0) + 1, total: Math.max(rows.length, 1) });
  return (
    <li className="grid gap-2">
      <h3 className="font-semibold">2. {t("cleanup.step.sign")}</h3>
      {block !== "done" && block !== "noFeeSol" ? (
        <button ref={signRef} type="button" className={`${PRIMARY} justify-self-start`} disabled={block !== null} aria-describedby={reason ? "cleanup-sign-reason" : undefined} onClick={onSign} data-testid="cleanup-sign">
          {label}
        </button>
      ) : null}
      {reason ? (
        <p id="cleanup-sign-reason" className="text-ink-muted" data-testid="cleanup-sign-reason" data-block={block}>
          {reason}
        </p>
      ) : null}
    </li>
  );
}

export function StopNotice({ model }: { model: CleanupModel }) {
  const rows = rowsOf(model);
  const i = rows.findIndex((r) => r.state === "rejected" || r.state === "failed" || r.state === "unconfirmed");
  if (i < 0) return null;
  const row = rows[i]!;
  const n = i + 1;
  if (row.state === "rejected") return <Banner tone="error" title={t("cleanup.error.rejected", { n })} role="alert" headingLevel={3} testId="cleanup-stop" />;
  if (!row.signature) return <Banner tone="error" title={t("cleanup.error.notSent", { n })} role="alert" headingLevel={3} testId="cleanup-stop" />;
  return (
    <Banner tone="error" title={t("cleanup.error.unconfirmed", { n })} role="alert" headingLevel={3} testId="cleanup-stop">
      <a href={solscanTx(row.signature)} className="inline-flex min-h-target items-center underline" target="_blank" rel="noreferrer">
        {t("cleanup.sign.explorer", { n })}
      </a>
    </Banner>
  );
}

export function ActionPanel(props: ActionPanelProps) {
  return (
    <section className="grid gap-4" aria-labelledby="cleanup-steps-heading">
      <h2 id="cleanup-steps-heading" className="text-lg font-semibold">
        {t("cleanup.step.heading")}
      </h2>
      <ol className="grid gap-4">
        <SimulateStep model={props.model} online={props.online} onSimulate={props.onSimulate} />
        <SignStep model={props.model} wallet={props.wallet} online={props.online} onSign={props.onSign} signRef={props.signRef} />
      </ol>
      <StopNotice model={props.model} />
      <BatchList model={props.model} />
    </section>
  );
}

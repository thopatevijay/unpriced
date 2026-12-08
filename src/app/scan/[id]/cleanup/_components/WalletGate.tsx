// WalletGate (cleanup.md): connect a Wallet Standard wallet; once connected, the address and a match line. Signing is
// only possible when the connected wallet IS the scanned wallet (ADR 0008); otherwise the line says why it is off.
import { Icon } from "@/app/_components/Icon";
import { shortenMiddle } from "@/app/lib/format";
import { t } from "@/app/lib/messages";
import type { WalletView } from "./model";

export interface WalletChoice {
  name: string;
}

export interface WalletGateProps {
  wallet: WalletView;
  owner: string;
  wallets: readonly WalletChoice[];
  onConnect: (name: string) => void;
  onDisconnect: () => void;
  connectError: boolean;
}

const BUTTON = "inline-flex min-h-target items-center justify-center rounded-sm border border-line-strong bg-secondary px-4 font-semibold text-ink disabled:opacity-60";

export function MatchLine({ wallet, owner }: { wallet: WalletView; owner: string }) {
  if (wallet.status !== "connected" || !wallet.address) return null;
  const match = wallet.address === owner;
  return (
    <p id="cleanup-wallet-line" className="flex items-start gap-2" data-testid="cleanup-wallet-match" data-match={match}>
      <Icon name={match ? "status-success" : "status-error"} className={`mt-1 ${match ? "text-success" : "text-error"}`} />
      <span>{match ? t("cleanup.wallet.match") : t("cleanup.wallet.mismatch", { short: shortenMiddle(owner) })}</span>
    </p>
  );
}

function Choices({ wallets, onConnect, connecting }: { wallets: readonly WalletChoice[]; onConnect: (name: string) => void; connecting: boolean }) {
  if (wallets.length === 0) {
    return (
      <div className="grid gap-1 text-ink-muted" data-testid="cleanup-no-wallet">
        <p>{t("cleanup.wallet.none")}</p>
        <p>{t("cleanup.wallet.mobile")}</p>
      </div>
    );
  }
  return (
    <div className="flex flex-wrap gap-2">
      {wallets.map((w) => (
        <button key={w.name} type="button" className={BUTTON} disabled={connecting} onClick={() => onConnect(w.name)}>
          {connecting ? t("cleanup.wallet.connecting") : t("cleanup.wallet.connectWith", { name: w.name })}
        </button>
      ))}
    </div>
  );
}

export function WalletGate({ wallet, owner, wallets, onConnect, onDisconnect, connectError }: WalletGateProps) {
  return (
    <section className="grid gap-2" aria-labelledby="cleanup-wallet-heading" data-testid="cleanup-wallet">
      <h2 id="cleanup-wallet-heading" className="text-lg font-semibold">
        {t("cleanup.wallet.heading")}
      </h2>
      {wallet.status === "connected" && wallet.address ? (
        <div className="flex flex-wrap items-center gap-3">
          <span className="font-mono text-sm" title={wallet.address}>
            {t("cleanup.wallet.connected", { short: shortenMiddle(wallet.address) })}
          </span>
          <button type="button" className={BUTTON} onClick={onDisconnect}>
            {t("cleanup.wallet.disconnect")}
          </button>
        </div>
      ) : (
        <Choices wallets={wallets} onConnect={onConnect} connecting={wallet.status === "connecting"} />
      )}
      <MatchLine wallet={wallet} owner={owner} />
      {connectError ? (
        <p role="alert" className="text-error">
          {t("cleanup.wallet.error")}
        </p>
      ) : null}
    </section>
  );
}

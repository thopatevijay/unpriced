"use client";
// The cleanup screen's controller (M4-03, ADR 0008): loads the plan, connects a Wallet Standard wallet
// (@solana/kit-plugin-wallet), runs Simulate through /api/rpc and signs one batch per click. The connected wallet
// must be the scanned wallet; the wallet signs AND sends (solana:signAndSendTransaction): /api/rpc has no send.
import { createClient, getBase58Decoder, isTransactionSendingSigner, type TransactionSendingSigner } from "@solana/kit";
import { walletSigner } from "@solana/kit-plugin-wallet";
import { useConnect, useConnectedWallet, useDisconnect, useWallets, useWalletStatus } from "@solana/kit-plugin-wallet/react";
import { useCallback, useEffect, useReducer, useRef, useState } from "react";
import { rpcSignReads, signBatch, simulateCleanup } from "@/adapters/solana/cleanup-run";
import { t } from "@/app/lib/messages";
import { createBrowserRpc } from "@/app/lib/solana-rpc";
import { cleanupPlanResponseSchema, type CleanupPlanResponse } from "@/core/cleanup";
import { CleanupView } from "./CleanupView";
import { initialModel, midSequence, nextBatchIndex, reduce, remainingPlan, type WalletView } from "./model";
import { useOnline } from "./use-online";

async function fetchPlan(scanId: string): Promise<CleanupPlanResponse> {
  const res = await fetch(`/api/scans/${encodeURIComponent(scanId)}/cleanup-plan`, { method: "POST", headers: { "content-type": "application/json" }, body: "{}" });
  if (!res.ok) throw new Error(`cleanup plan: HTTP ${res.status}`);
  return cleanupPlanResponseSchema.parse(await res.json());
}

function useWallet() {
  const [client] = useState(() => createClient().use(walletSigner({ chain: "solana:mainnet" })));
  const status = useWalletStatus(client);
  const connected = useConnectedWallet(client);
  const wallets = useWallets(client);
  const connect = useConnect(client);
  const disconnect = useDisconnect(client);
  const signer = connected?.signer && isTransactionSendingSigner(connected.signer) ? (connected.signer as TransactionSendingSigner) : null;
  const view: WalletView = {
    status: connected ? "connected" : status === "connecting" ? "connecting" : status === "pending" ? "unavailable" : "disconnected",
    address: connected?.account.address ?? null,
    canSend: signer !== null && (connected?.supportedTransactionVersions.has(0) ?? false),
  };
  const onConnect = (name: string) => {
    const w = wallets.find((x) => x.name === name);
    if (w) connect.dispatch(w);
  };
  return { view, signer, wallets: wallets.map((w) => ({ name: w.name })), onConnect, onDisconnect: () => disconnect.dispatch(), connectError: Boolean(connect.error) };
}

function useLeaveGuard(active: boolean) {
  useEffect(() => {
    if (!active) return;
    const warn = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = t("cleanup.leave.confirm");
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [active]);
}

export function CleanupPage({ scanId }: { scanId: string }) {
  const [model, dispatch] = useReducer(reduce, initialModel);
  const wallet = useWallet();
  const online = useOnline();
  const signRef = useRef<HTMLButtonElement>(null);
  useLeaveGuard(midSequence(model));

  useEffect(() => {
    if (model.load.status !== "loading") return;
    let live = true;
    fetchPlan(scanId).then(
      (data) => live && dispatch({ type: "loaded", data }),
      () => live && dispatch({ type: "loadFailed" }),
    );
    return () => {
      live = false;
    };
  }, [scanId, model.load.status]);

  const onSimulate = useCallback(async () => {
    if (model.load.status !== "ready") return;
    dispatch({ type: "simStart" });
    try {
      dispatch({ type: "simDone", result: await simulateCleanup(createBrowserRpc(), remainingPlan(model.load.data.plan, model.closed)) });
    } catch {
      dispatch({ type: "simFailed" });
    }
  }, [model.load, model.closed]);

  const onSign = useCallback(async () => {
    const index = nextBatchIndex(model);
    const signer = wallet.signer;
    if (index === null || model.sim.status !== "done" || !signer || model.load.status !== "ready") return;
    dispatch({ type: "signStart", index });
    const outcome = await signBatch(model.sim.rows[index]!.batch, model.load.data.plan.owner, {
      ...rpcSignReads(createBrowserRpc()),
      signAndSend: async (tx) => getBase58Decoder().decode((await signer.signAndSendTransactions([tx]))[0]!),
      onSent: (signature) => dispatch({ type: "sent", index, signature }),
    });
    dispatch({ type: "outcome", index, outcome });
    // Focus returns to the Sign button (the next batch, or the retry) once the wallet popup is gone.
    requestAnimationFrame(() => signRef.current?.focus());
  }, [model, wallet.signer]);

  return (
    <CleanupView
      scanId={scanId}
      model={model}
      wallet={wallet.view}
      wallets={wallet.wallets}
      online={online}
      connectError={wallet.connectError}
      onConnect={wallet.onConnect}
      onDisconnect={wallet.onDisconnect}
      onSimulate={() => void onSimulate()}
      onSign={() => void onSign()}
      onRetry={() => dispatch({ type: "reload" })}
      signRef={signRef}
    />
  );
}

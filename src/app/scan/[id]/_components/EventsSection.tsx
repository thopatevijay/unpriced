"use client";
// The event list's section: title, empty / loading / error states, and the refresh while the scan reads
// (the first pages are refetched whenever the scan's read counter or status changes).
import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { t } from "@/app/lib/messages";
import type { ScanStatusResponse } from "@/core/scans/api-schemas";
import { RawEventList } from "./RawEventList";
import { useScanEvents } from "./use-scan";

interface Props {
  id: string;
  scan: ScanStatusResponse;
  onOldest: (blockTime: string | null) => void;
}

export function EventsSection({ id, scan, onOldest }: Props) {
  const client = useQueryClient();
  const events = useScanEvents(id);
  const [focusIndex, setFocusIndex] = useState<number | null>(null);
  const { txRead } = scan.counters;
  const readDone = scan.historyCoverage !== null;

  useEffect(() => {
    void client.invalidateQueries({ queryKey: ["events", id] });
  }, [client, id, txRead, scan.status]);

  const rows = events.data?.pages.flatMap((p) => p.events) ?? [];
  const oldest = rows[0]?.blockTime ?? null;
  useEffect(() => onOldest(oldest), [oldest, onOldest]);

  async function more() {
    const before = rows.length;
    await events.fetchNextPage();
    setFocusIndex(before);
  }

  const done = scan.status === "complete" || scan.status === "partial" || (readDone && scan.status !== "reading");
  let content;
  if (events.isPending) content = <p className="text-ink-muted">{t("scanProgress.events.loading")}</p>;
  else if (events.isError && rows.length === 0) content = <p className="text-error">{t("scanProgress.error.events")}</p>;
  else if (rows.length === 0) content = <p className="text-ink-muted" data-testid="events-empty">{t("scanProgress.empty.noEventsYet")}</p>;
  else
    content = (
      <RawEventList
        events={rows}
        focusIndex={focusIndex}
        done={done}
        txRead={txRead}
        hasMore={events.hasNextPage}
        loadingMore={events.isFetchingNextPage}
        onMore={more}
      />
    );

  return (
    <section aria-labelledby="events-title" className="grid gap-3">
      <h2 id="events-title" className="text-lg font-semibold">
        {done ? t("scanProgress.events.titleDone") : t("scanProgress.events.title")}
      </h2>
      {content}
    </section>
  );
}

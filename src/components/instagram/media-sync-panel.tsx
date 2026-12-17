"use client";

import { RefreshCw } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useState, useTransition } from "react";
import { toast } from "sonner";

import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import type { MediaSync, SyncState } from "@/lib/instagram/media";
import { syncMediaAction } from "@/lib/instagram/media-actions";
import { callAction } from "@/lib/utils/call-action";
import { formatDateTime } from "@/lib/utils/format";

const POLL_MS = 3000;

/** Sync button, last sync time and result. Refreshes itself while a sync runs. */
export function MediaSyncPanel({
  sync,
  state,
  canSync,
}: {
  sync: MediaSync | null;
  state: SyncState;
  canSync: boolean;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const running = state === "running";

  useEffect(() => {
    if (!running) return;
    const timer = setInterval(() => router.refresh(), POLL_MS);
    return () => clearInterval(timer);
  }, [running, router]);

  const start = () =>
    startTransition(async () => {
      setError(null);
      const result = await callAction(syncMediaAction);
      if (result.ok) toast.success(result.message);
      else setError(result.error);
      router.refresh();
    });

  return (
    <section
      aria-label="Synchronization"
      className="flex flex-col gap-3 rounded-xl border bg-surface p-4 shadow-xs"
    >
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="text-sm" aria-live="polite">
          <p className="font-medium">
            {running
              ? `Syncing: ${sync?.fetched_count ?? 0} posts read so far`
              : sync?.last_completed_at
                ? `Last full sync: ${formatDateTime(sync.last_completed_at)}`
                : "Never fully synced"}
          </p>
          <p className="text-muted">
            {state === "completed" && sync
              ? `${sync.fetched_count} posts read${
                  sync.missing_count > 0 ? `, ${sync.missing_count} no longer found` : ""
                }.`
              : "Details and links come from Instagram. Images and videos aren't copied."}
          </p>
        </div>
        <Button loading={pending || running} disabled={!canSync} onClick={start}>
          {pending || running ? null : <RefreshCw className="size-4" aria-hidden />}
          {running ? "Syncing…" : "Sync now"}
        </Button>
      </div>
      {error ? <Alert tone="danger" title={error} /> : null}
      {state === "failed" || state === "partial" ? (
        <Alert
          tone={state === "failed" ? "danger" : "warning"}
          title={state === "failed" ? "The last sync failed" : "The last sync is incomplete"}
        >
          {sync?.status === "running" ? "It stopped before finishing. " : sync?.error}{" "}
          {sync?.retry_at ? `You can sync again after ${formatDateTime(sync.retry_at)}.` : null}
        </Alert>
      ) : null}
      {sync && !sync.captions_available ? (
        <Alert tone="info" title="Instagram didn't provide captions">
          Meta refused the caption field for this account. Use Open on Instagram to read them.
        </Alert>
      ) : null}
    </section>
  );
}

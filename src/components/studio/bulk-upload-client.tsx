"use client";

import { ArrowRight, CheckCircle2, RotateCcw, Trash2, Upload, XCircle } from "lucide-react";
import Link from "next/link";
import { useRef, useState } from "react";
import { toast } from "sonner";

import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { routes } from "@/lib/constants/routes";
import {
  inspectVideoFile,
  uploadReelVideoToStudio,
  type VideoMetadata,
} from "@/lib/studio/client";

type QueueItem = {
  localId: string;
  file: File;
  meta: VideoMetadata | null;
  status: "inspecting" | "ready" | "uploading" | "verifying" | "done" | "error";
  progress: number;
  error: string | null;
  reelId: string | null;
  message: string | null;
};

export function BulkUploadClient({
  disabled,
  disabledReason,
}: {
  disabled?: boolean;
  disabledReason?: string;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const abortRef = useRef<AbortController | null>(null);
  const [items, setItems] = useState<QueueItem[]>([]);
  const [uploading, setUploading] = useState(false);

  const addFiles = async (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    const files = Array.from(fileList);
    const placeholders: QueueItem[] = files.map((file) => ({
      localId: crypto.randomUUID(),
      file,
      meta: null,
      status: "inspecting",
      progress: 0,
      error: null,
      reelId: null,
      message: null,
    }));
    setItems((prev) => [...prev, ...placeholders]);

    for (const placeholder of placeholders) {
      const inspected = await inspectVideoFile(placeholder.file);
      setItems((prev) =>
        prev.map((item) =>
          item.localId === placeholder.localId
            ? inspected.ok
              ? { ...item, meta: inspected.meta, status: "ready" }
              : { ...item, status: "error", error: inspected.error }
            : item,
        ),
      );
    }
  };

  const removeItem = (localId: string) => {
    setItems((prev) => prev.filter((item) => item.localId !== localId));
  };

  const uploadSingle = async (item: QueueItem, signal?: AbortSignal) => {
    setItems((prev) =>
      prev.map((it) =>
        it.localId === item.localId ? { ...it, status: "uploading", progress: 0, error: null } : it,
      ),
    );
    const result = await uploadReelVideoToStudio({
      file: item.file,
      meta: item.meta!,
      signal,
      onProgress: (fraction) => {
        setItems((prev) =>
          prev.map((it) =>
            it.localId === item.localId ? { ...it, progress: Math.round(fraction * 100) } : it,
          ),
        );
      },
      onVerifying: () => {
        setItems((prev) =>
          prev.map((it) =>
            it.localId === item.localId ? { ...it, status: "verifying", progress: 100 } : it,
          ),
        );
      },
    });
    if (result.ok) {
      setItems((prev) =>
        prev.map((it) =>
          it.localId === item.localId
            ? {
                ...it,
                status: "done",
                progress: 100,
                reelId: result.data.id,
                message: result.message ?? "Ready to configure",
              }
            : it,
        ),
      );
      return true;
    }
    setItems((prev) =>
      prev.map((it) =>
        it.localId === item.localId ? { ...it, status: "error", error: result.error } : it,
      ),
    );
    return false;
  };

  const retryItem = async (item: QueueItem) => {
    if (!item.meta || uploading) return;
    setUploading(true);
    const ok = await uploadSingle(item);
    setUploading(false);
    if (ok) toast.success(`Uploaded ${item.file.name}.`);
  };

  const uploadAll = async () => {
    const ready = items.filter((item) => item.status === "ready" && item.meta);
    if (ready.length === 0) return;

    setUploading(true);
    const controller = new AbortController();
    abortRef.current = controller;
    let succeeded = 0;

    for (const item of ready) {
      if (controller.signal.aborted) break;
      if (await uploadSingle(item, controller.signal)) succeeded += 1;
    }

    abortRef.current = null;
    setUploading(false);
    if (succeeded > 0) {
      toast.success(`Uploaded ${succeeded} reel video${succeeded === 1 ? "" : "s"} to staging.`);
    }
  };

  const readyCount = items.filter((item) => item.status === "ready").length;
  const doneCount = items.filter((item) => item.status === "done").length;

  return (
    <div className="flex flex-col gap-6">
      {disabled && disabledReason ? <Alert tone="warning" title={disabledReason} /> : null}

      <Card
        className="flex flex-col items-center justify-center gap-4 border-2 border-dashed p-10 text-center"
        onDragOver={(e) => e.preventDefault()}
        onDrop={(e) => {
          e.preventDefault();
          if (!disabled && !uploading) void addFiles(e.dataTransfer.files);
        }}
      >
        <span className="flex size-12 items-center justify-center rounded-full bg-surface-muted text-muted">
          <Upload className="size-6" aria-hidden />
        </span>
        <div>
          <p className="text-base font-medium">Drop Reel videos here, or select files</p>
          <p className="mt-1 text-sm text-muted">
            MP4 or MOV · 9:16 vertical recommended · 3–90 seconds · max 100 MB per file (Cloudinary Free).
            Videos are stored temporarily and automatically deleted 24 hours after verified publishing.
          </p>
        </div>
        <input
          ref={inputRef}
          type="file"
          accept="video/mp4,video/quicktime,.mp4,.mov"
          multiple
          className="hidden"
          onChange={(e) => {
            void addFiles(e.target.files);
            e.target.value = "";
          }}
        />
        <Button
          variant="secondary"
          disabled={disabled || uploading}
          onClick={() => inputRef.current?.click()}
        >
          Choose videos
        </Button>
      </Card>

      {items.length > 0 ? (
        <Card className="flex flex-col gap-4 p-5">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b pb-3">
            <div>
              <h2 className="font-semibold">Upload queue ({items.length})</h2>
              <p className="text-xs text-muted">
                {readyCount} ready · {doneCount} uploaded
              </p>
            </div>
            <div className="flex items-center gap-2">
              {uploading ? (
                <Button variant="danger" size="sm" onClick={() => abortRef.current?.abort()}>
                  Stop uploads
                </Button>
              ) : (
                <Button size="sm" disabled={disabled || readyCount === 0} onClick={() => void uploadAll()}>
                  <Upload className="size-4" aria-hidden />
                  Upload {readyCount} video{readyCount === 1 ? "" : "s"}
                </Button>
              )}
              {doneCount > 0 ? (
                <Link
                  href={routes.admin.studio}
                  className={buttonVariants({ variant: "secondary", size: "sm" })}
                >
                  Open queue
                  <ArrowRight className="size-4" aria-hidden />
                </Link>
              ) : null}
            </div>
          </div>

          <ul className="divide-y">
            {items.map((item) => (
              <li key={item.localId} className="flex flex-col gap-2 py-3">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="min-w-0 flex-1">
                    <p className="truncate font-medium">{item.file.name}</p>
                    <p className="text-xs text-muted">
                      {(item.file.size / (1024 * 1024)).toFixed(1)} MB
                      {item.meta?.durationSec ? ` · ${item.meta.durationSec}s` : ""}
                      {item.meta?.width && item.meta?.height
                        ? ` · ${item.meta.width}×${item.meta.height}`
                        : ""}
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    {item.status === "inspecting" ? <Badge>Checking…</Badge> : null}
                    {item.status === "ready" ? <Badge tone="brand">Ready</Badge> : null}
                    {item.status === "uploading" ? <Badge tone="brand">{item.progress}%</Badge> : null}
                    {item.status === "verifying" ? <Badge tone="brand">Verifying…</Badge> : null}
                    {item.status === "done" ? (
                      <>
                        <Badge tone="success">
                          <CheckCircle2 className="mr-1 size-3.5" aria-hidden />
                          Uploaded
                        </Badge>
                        {item.reelId ? (
                          <Link
                            href={routes.admin.studioReel(item.reelId)}
                            className={buttonVariants({ variant: "secondary", size: "sm" })}
                          >
                            Configure
                          </Link>
                        ) : null}
                      </>
                    ) : null}
                    {item.status === "error" ? (
                      <>
                        <Badge tone="danger">
                          <XCircle className="mr-1 size-3.5" aria-hidden />
                          Failed
                        </Badge>
                        {item.meta && !uploading ? (
                          <Button
                            variant="secondary"
                            size="sm"
                            onClick={() => void retryItem(item)}
                          >
                            <RotateCcw className="size-3.5" aria-hidden />
                            Retry
                          </Button>
                        ) : null}
                      </>
                    ) : null}
                    {!uploading && item.status !== "done" ? (
                      <Button
                        variant="ghost"
                        size="sm"
                        aria-label={`Remove ${item.file.name}`}
                        onClick={() => removeItem(item.localId)}
                      >
                        <Trash2 className="size-4" aria-hidden />
                      </Button>
                    ) : null}
                  </div>
                </div>

                {item.status === "uploading" || item.status === "verifying" ? (
                  <div className="h-1.5 w-full overflow-hidden rounded-full bg-surface-muted">
                    <div
                      className="h-full bg-brand transition-all"
                      style={{ width: `${item.progress}%` }}
                    />
                  </div>
                ) : null}

                {item.meta?.warnings.map((warning) => (
                  <p key={warning} className="text-xs text-warning">
                    {warning}
                  </p>
                ))}
                {item.error ? <p className="text-xs text-danger">{item.error}</p> : null}
                {item.status === "done" && item.message ? (
                  <p className="text-xs text-muted">{item.message}</p>
                ) : null}
              </li>
            ))}
          </ul>
        </Card>
      ) : null}
    </div>
  );
}

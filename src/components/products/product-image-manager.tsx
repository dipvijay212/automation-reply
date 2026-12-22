"use client";

import { ImageIcon, ImagePlus, Trash2 } from "lucide-react";
import Image from "next/image";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";

import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { deleteProductImage } from "@/lib/product-images/actions";
import { uploadProductImage } from "@/lib/product-images/upload-flow";
import { callAction } from "@/lib/utils/call-action";
import type { AdminProductImage } from "@/services/product-images.service";

import {
  ProductImagePicker,
  describeImage,
  pickedProblem,
  pickedUpload,
  type PickedImage,
} from "./product-image-picker";

type Phase = "idle" | "uploading" | "verifying" | "removing";

/** Progress bar for an image upload, then "Verifying…" while the server checks it. */
export function UploadProgress({
  phase,
  progress,
}: {
  phase: "uploading" | "verifying";
  progress: number;
}) {
  const percent = Math.round(progress * 100);
  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex justify-between text-xs text-muted">
        <span>{phase === "verifying" ? "Verifying image…" : "Uploading image…"}</span>
        <span>{percent}%</span>
      </div>
      <div
        role="progressbar"
        aria-label="Image upload progress"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={percent}
        className="h-2 overflow-hidden rounded-full bg-surface-muted"
      >
        <div
          className="h-full rounded-full bg-brand transition-[width]"
          style={{ width: `${percent}%` }}
        />
      </div>
    </div>
  );
}

/** Warns before leaving the page while `active` (an upload is running). */
export function useWarnBeforeUnload(active: boolean) {
  useEffect(() => {
    if (!active) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [active]);
}

/**
 * Image of an existing product: preview, upload, replace (with progress and
 * cancel) and remove. Each operation takes effect immediately.
 */
export function ProductImageManager({
  productId,
  productName,
  isPublic,
  initialImage,
  maxBytes,
}: {
  productId: string;
  productName: string;
  isPublic: boolean;
  initialImage: AdminProductImage | null;
  maxBytes: number;
}) {
  const abortRef = useRef<AbortController | null>(null);
  const [image, setImage] = useState(initialImage);
  const [picked, setPicked] = useState<PickedImage | null>(null);
  const [phase, setPhase] = useState<Phase>("idle");
  const [progress, setProgress] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [confirmRemove, setConfirmRemove] = useState(false);

  const transferring = phase === "uploading" || phase === "verifying";
  useWarnBeforeUnload(transferring);
  useEffect(() => () => abortRef.current?.abort(), []);

  async function upload() {
    const prepared = picked ? pickedUpload(picked) : null;
    if (!picked || !prepared || phase !== "idle") return;
    const problem = pickedProblem(picked, maxBytes);
    if (problem) {
      setError(problem);
      return;
    }

    setError(null);
    setProgress(0);
    setPhase("uploading");
    const controller = new AbortController();
    abortRef.current = controller;
    const replacing = image !== null;

    const result = await uploadProductImage({
      productId,
      image: prepared,
      rightsConfirmed: picked.rightsConfirmed,
      onProgress: setProgress,
      onVerifying: () => setPhase("verifying"),
      signal: controller.signal,
    });
    abortRef.current = null;
    setPhase("idle");

    if (!result.ok) {
      setProgress(0);
      if ("aborted" in result) toast.info(result.error);
      else setError(result.error);
      return;
    }
    setImage(result.data);
    setPicked(null);
    toast.success(replacing ? "Image replaced." : "Image uploaded.");
  }

  async function remove() {
    setPhase("removing");
    const result = await callAction(() => deleteProductImage({ productId }));
    setPhase("idle");
    setConfirmRemove(false);
    if (!result.ok) {
      setError(result.error);
      return;
    }
    setImage(null);
    toast.success("Image removed.");
  }

  const problem = picked ? pickedProblem(picked, maxBytes) : null;

  return (
    <div className="grid gap-6 lg:grid-cols-2">
      <div className="flex flex-col gap-3">
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-sm font-medium">Current image</h3>
          {image ? (
            <Badge tone={isPublic ? "success" : "neutral"}>
              {isPublic ? "Visible on the public page" : "Not public"}
            </Badge>
          ) : null}
        </div>
        <div className="relative flex aspect-square max-h-80 items-center justify-center overflow-hidden rounded-lg border bg-surface-muted">
          {image?.previewUrl ? (
            <Image
              src={image.previewUrl}
              alt={`Current image of ${productName}`}
              fill
              unoptimized
              sizes="(min-width: 1024px) 40vw, 100vw"
              className="object-contain"
            />
          ) : (
            <div className="flex flex-col items-center gap-2 text-muted">
              <ImageIcon className="size-8" aria-hidden />
              <p className="text-sm">{image ? "Preview unavailable" : "No image yet"}</p>
            </div>
          )}
        </div>
        {image ? (
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-xs text-muted">
              {describeImage({ ...image, type: image.mimeType, size: image.sizeBytes })}
            </p>
            <Button
              variant="secondary"
              size="sm"
              onClick={() => setConfirmRemove(true)}
              disabled={phase !== "idle"}
            >
              <Trash2 className="size-4" aria-hidden />
              Remove image
            </Button>
          </div>
        ) : null}
      </div>

      <div className="flex flex-col gap-3">
        <h3 className="text-sm font-medium">{image ? "Replace image" : "Upload image"}</h3>
        <ProductImagePicker
          value={picked}
          onChange={(value) => {
            setPicked(value);
            setError(null);
          }}
          maxBytes={maxBytes}
          disabled={transferring}
        />
        {transferring ? <UploadProgress phase={phase} progress={progress} /> : null}
        {picked ? (
          <div className="flex flex-col gap-2">
            <div className="flex flex-wrap gap-2">
              <Button
                onClick={() => void upload()}
                loading={transferring}
                disabled={problem !== null || phase === "removing"}
              >
                <ImagePlus className="size-4" aria-hidden />
                {image ? "Replace image" : "Upload image"}
              </Button>
              {phase === "uploading" ? (
                <Button variant="secondary" onClick={() => abortRef.current?.abort()}>
                  Cancel upload
                </Button>
              ) : null}
            </div>
            {!transferring ? (
              <p className="text-xs text-muted">
                Click &ldquo;{image ? "Replace image" : "Upload image"}&rdquo; to save this image.
                &ldquo;Save changes&rdquo; below only updates product details.
              </p>
            ) : null}
          </div>
        ) : null}
        {error ? (
          <Alert tone="danger" title="Image not saved">
            {error}
          </Alert>
        ) : null}
      </div>

      <ConfirmDialog
        open={confirmRemove}
        onClose={() => setConfirmRemove(false)}
        onConfirm={remove}
        loading={phase === "removing"}
        tone="danger"
        title="Remove this image?"
        description={
          isPublic
            ? "The product is live, so the public page will show it without an image. The file is deleted."
            : "The file is deleted. You can upload a new image at any time."
        }
        confirmLabel="Remove image"
      />
    </div>
  );
}

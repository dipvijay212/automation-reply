"use client";

import { UploadCloud, X } from "lucide-react";
import Image from "next/image";
import { useEffect, useId, useRef, useState, type DragEvent } from "react";
import { toast } from "sonner";

import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import {
  SOURCE_MAX_BYTES,
  compressImage,
  inspectImageFile,
  type PreparedImage,
} from "@/lib/product-images/client";
import {
  COMPRESSION_MAX_EDGE,
  COMPRESSION_SKIP_BELOW_BYTES,
  PRODUCT_IMAGE_ACCEPT,
  PRODUCT_IMAGE_EXTENSIONS,
  formatBytes,
  type ProductImageType,
} from "@/lib/product-images/config";
import { cn } from "@/lib/utils/cn";

/** An image chosen in the browser, not uploaded yet. */
export type PickedImage = {
  file: File;
  previewUrl: string;
  original: PreparedImage;
  /** Null while compressing. */
  compressed: PreparedImage | null;
  optimize: boolean;
  rightsConfirmed: boolean;
};

/** The version that will be uploaded (null while it's being prepared). */
export function pickedUpload(picked: PickedImage): PreparedImage | null {
  return picked.optimize ? picked.compressed : picked.original;
}

/** Why the picked image can't be uploaded yet, or null when it's ready. */
export function pickedProblem(picked: PickedImage, maxBytes: number): string | null {
  const upload = pickedUpload(picked);
  if (!upload) return "The image is still being optimized.";
  if (upload.blob.size > maxBytes) {
    return `This image is ${formatBytes(upload.blob.size)}; the limit is ${formatBytes(maxBytes)}.${
      picked.optimize
        ? " Choose a smaller image."
        : " Turn on optimization or choose a smaller image."
    }`;
  }
  if (!picked.rightsConfirmed) {
    return "Confirm that you own this image or are authorised to use it.";
  }
  return null;
}

export function describeImage(image: {
  width: number;
  height: number;
  type: string;
  size: number;
}) {
  const ext = PRODUCT_IMAGE_EXTENSIONS[image.type as ProductImageType] ?? image.type;
  return `${image.width}×${image.height} · ${ext.toUpperCase()} · ${formatBytes(image.size)}`;
}

/**
 * Drag-and-drop / browse picker with preview, optional optimization and the
 * rights confirmation. Checks the real file type from its bytes. Controlled:
 * the parent owns the PickedImage and decides when to upload it.
 */
export function ProductImagePicker({
  value,
  onChange,
  maxBytes,
  disabled = false,
  className,
}: {
  value: PickedImage | null;
  onChange: (value: PickedImage | null) => void;
  maxBytes: number;
  disabled?: boolean;
  className?: string;
}) {
  const inputId = useId();
  const helpId = useId();
  const rightsId = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const latest = useRef(value);
  const [reading, setReading] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    latest.current = value;
  });

  function commit(next: PickedImage | null) {
    latest.current = next;
    onChange(next);
  }

  // Release each preview URL when it's replaced or the picker unmounts.
  const previewUrl = value?.previewUrl;
  useEffect(
    () => () => {
      if (previewUrl) URL.revokeObjectURL(previewUrl);
    },
    [previewUrl],
  );

  async function select(files: FileList | null) {
    if (disabled || reading || !files || files.length === 0) return;
    setError(null);
    const file = files[0]!;
    if (files.length > 1) toast.info("Only the first file was used.");
    if (file.size > SOURCE_MAX_BYTES) {
      setError(
        `That file is ${formatBytes(file.size)}. Choose one under ${formatBytes(SOURCE_MAX_BYTES)}.`,
      );
      return;
    }

    setReading(true);
    try {
      // The real type comes from the bytes; names and browser-reported types can lie.
      const info = await inspectImageFile(file);
      if (!info) {
        setError("That file isn't a valid JPG, PNG or WebP image.");
        return;
      }
      const original: PreparedImage = { blob: file, ...info, compressed: false };
      const skipCompression =
        file.size <= COMPRESSION_SKIP_BELOW_BYTES &&
        Math.max(info.width, info.height) <= COMPRESSION_MAX_EDGE;
      commit({
        file,
        previewUrl: URL.createObjectURL(file),
        original,
        compressed: skipCompression ? original : null,
        optimize: true,
        rightsConfirmed: false,
      });
      if (skipCompression) return;

      const compressed = await compressImage(file, info).catch(() => original);
      const current = latest.current;
      if (current?.file === file) commit({ ...current, compressed });
    } catch {
      setError("Couldn't read that file. Try another one.");
    } finally {
      setReading(false);
      if (inputRef.current) inputRef.current.value = "";
    }
  }

  function onDrag(event: DragEvent, active: boolean) {
    event.preventDefault();
    event.stopPropagation();
    if (!disabled) setDragging(active);
  }

  if (!value) {
    return (
      <div className={cn("flex flex-col gap-3", className)}>
        <label
          htmlFor={inputId}
          onDragEnter={(e) => onDrag(e, true)}
          onDragOver={(e) => onDrag(e, true)}
          onDragLeave={(e) => onDrag(e, false)}
          onDrop={(e) => {
            onDrag(e, false);
            void select(e.dataTransfer.files);
          }}
          className={cn(
            "flex min-h-48 cursor-pointer flex-col items-center justify-center gap-3 rounded-lg border-2 border-dashed p-6 text-center transition-colors",
            "has-[input:focus-visible]:ring-2 has-[input:focus-visible]:ring-ring has-[input:focus-visible]:ring-offset-2",
            dragging ? "border-brand bg-brand/5" : "border-border-strong hover:bg-surface-muted",
            (disabled || reading) && "pointer-events-none opacity-60",
          )}
        >
          <UploadCloud className="size-8 text-muted" aria-hidden />
          <span className="text-sm font-medium">
            {reading ? "Reading image…" : "Drag an image here, or click to browse"}
          </span>
          <span id={helpId} className="text-xs text-muted">
            JPG, PNG or WebP · up to {formatBytes(maxBytes)} after optimization
          </span>
          <input
            ref={inputRef}
            id={inputId}
            type="file"
            accept={PRODUCT_IMAGE_ACCEPT}
            aria-describedby={helpId}
            className="sr-only"
            disabled={disabled || reading}
            onChange={(e) => void select(e.target.files)}
          />
        </label>
        {error ? <Alert tone="danger">{error}</Alert> : null}
      </div>
    );
  }

  const upload = pickedUpload(value);
  const tooLarge = upload ? upload.blob.size > maxBytes : false;

  return (
    <div className={cn("flex flex-col gap-3", className)}>
      <div className="relative flex aspect-square max-h-80 items-center justify-center overflow-hidden rounded-lg border bg-surface-muted">
        <Image
          src={value.previewUrl}
          alt="Preview of the selected image"
          fill
          unoptimized
          sizes="(min-width: 1024px) 40vw, 100vw"
          className="object-contain"
        />
        {!disabled ? (
          <Button
            variant="secondary"
            size="icon-sm"
            className="absolute top-2 right-2"
            aria-label="Remove selected image"
            onClick={() => commit(null)}
          >
            <X className="size-4" aria-hidden />
          </Button>
        ) : null}
      </div>

      <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-xs">
        <dt className="text-muted">Original</dt>
        <dd>{describeImage({ ...value.original, size: value.original.blob.size })}</dd>
        <dt className="text-muted">Will upload</dt>
        <dd className={cn(tooLarge && "font-medium text-danger")}>
          {upload ? describeImage({ ...upload, size: upload.blob.size }) : "Optimizing…"}
          {upload?.compressed ? " (optimized)" : null}
        </dd>
      </dl>

      <Switch
        size="sm"
        checked={value.optimize}
        onCheckedChange={(optimize) => commit({ ...value, optimize })}
        disabled={disabled}
        label="Optimize before upload"
        description="Resizes to at most 2000 px, converts to WebP where the browser supports it, and strips metadata such as location."
      />

      <div className="flex items-start gap-2 text-sm">
        <input
          id={rightsId}
          type="checkbox"
          className="mt-0.5 size-4 accent-brand"
          checked={value.rightsConfirmed}
          disabled={disabled}
          onChange={(e) => commit({ ...value, rightsConfirmed: e.target.checked })}
        />
        <label htmlFor={rightsId}>
          I own this image or am authorised to use it for this product (for example, the
          retailer&apos;s official product photo used under their affiliate terms).
        </label>
      </div>

      {tooLarge ? <Alert tone="warning">{pickedProblem(value, maxBytes)}</Alert> : null}
    </div>
  );
}

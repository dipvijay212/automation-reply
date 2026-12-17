"use client";

import { Camera } from "lucide-react";
import Image from "next/image";
import { useState } from "react";

/** Meta's image address can stop working; a check stores a new one. */
export function InstagramAvatar({ url, username }: { url: string | null; username: string }) {
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  if (!url || url === failedUrl) {
    return (
      <span className="flex size-12 shrink-0 items-center justify-center rounded-full bg-surface-muted text-muted">
        <Camera className="size-5" aria-hidden />
      </span>
    );
  }
  return (
    <Image
      src={url}
      alt={`Profile picture of ${username}`}
      width={48}
      height={48}
      unoptimized
      referrerPolicy="no-referrer"
      onError={() => setFailedUrl(url)}
      className="size-12 shrink-0 rounded-full object-cover"
    />
  );
}

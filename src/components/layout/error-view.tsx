"use client";

import { useEffect } from "react";

import { ErrorState } from "@/components/ui/error-state";

/** Shared UI for `error.tsx` boundaries. */
export function ErrorView({ error, retry }: { error: unknown; retry: () => void }) {
  useEffect(() => {
    console.error(error);
  }, [error]);

  return (
    <div className="flex flex-1 items-center justify-center px-4 py-16">
      <ErrorState className="w-full max-w-lg" onRetry={retry} />
    </div>
  );
}

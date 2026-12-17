"use client";

import "./globals.css";

import { ErrorView } from "@/components/layout/error-view";

export default function GlobalError({ error, retry }: { error: unknown; retry: () => void }) {
  return (
    <html lang="en">
      <body className="flex min-h-dvh flex-col">
        <ErrorView error={error} retry={retry} />
      </body>
    </html>
  );
}

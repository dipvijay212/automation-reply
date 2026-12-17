import Link from "next/link";

import { siteConfig } from "@/lib/constants/site";
import { cn } from "@/lib/utils/cn";

/** Brand mark: blue tile with an orange accent dot. */
export function LogoMark({ className }: { className?: string }) {
  return (
    <span
      aria-hidden
      className={cn(
        "relative flex size-9 shrink-0 items-center justify-center rounded-xl bg-brand text-sm font-bold tracking-tight text-brand-foreground shadow-sm",
        className,
      )}
    >
      DK
      <span className="absolute -top-0.5 -right-0.5 size-2.5 rounded-full bg-accent ring-2 ring-surface" />
    </span>
  );
}

export function Logo({
  href = "/",
  showWordmark = true,
  className,
}: {
  href?: string;
  showWordmark?: boolean;
  className?: string;
}) {
  return (
    <Link
      href={href}
      aria-label={`${siteConfig.name} home`}
      className={cn(
        "inline-flex items-center gap-2.5 rounded-lg focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none",
        className,
      )}
    >
      <LogoMark />
      {showWordmark ? (
        <span className="text-lg font-semibold tracking-tight">
          Deal<span className="text-accent-strong">Khoj</span>
        </span>
      ) : null}
    </Link>
  );
}

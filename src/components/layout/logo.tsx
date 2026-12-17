import Link from "next/link";

import { siteConfig } from "@/lib/constants/site";
import { cn } from "@/lib/utils/cn";

/** Brand mark: custom logo image if configured, else blue tile with orange accent dot. */
export function LogoMark({
  className,
  brandName = siteConfig.name,
  logoUrl = "",
}: {
  className?: string;
  brandName?: string;
  logoUrl?: string;
}) {
  if (logoUrl && (logoUrl.startsWith("https://") || logoUrl.startsWith("/"))) {
    return (
      // eslint-disable-next-line @next/next/no-img-element
      <img
        src={logoUrl}
        alt=""
        aria-hidden
        className={cn("size-9 shrink-0 rounded-xl border bg-surface object-contain p-0.5", className)}
      />
    );
  }
  const initials =
    brandName
      .trim()
      .split(/\s+/)
      .slice(0, 2)
      .map((w) => w[0]?.toUpperCase() ?? "")
      .join("") || "DK";
  return (
    <span
      aria-hidden
      className={cn(
        "relative flex size-9 shrink-0 items-center justify-center rounded-xl bg-brand text-sm font-bold tracking-tight text-brand-foreground shadow-sm",
        className,
      )}
    >
      {initials}
      <span className="absolute -top-0.5 -right-0.5 size-2.5 rounded-full bg-accent ring-2 ring-surface" />
    </span>
  );
}

export function Logo({
  href = "/",
  showWordmark = true,
  brandName = siteConfig.name,
  logoUrl = "",
  className,
}: {
  href?: string;
  showWordmark?: boolean;
  brandName?: string;
  logoUrl?: string;
  className?: string;
}) {
  return (
    <Link
      href={href}
      aria-label={`${brandName} home`}
      className={cn(
        "inline-flex items-center gap-2.5 rounded-lg focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none",
        className,
      )}
    >
      <LogoMark brandName={brandName} logoUrl={logoUrl} />
      {showWordmark ? (
        brandName === "DealKhoj" ? (
          <span className="text-lg font-semibold tracking-tight">
            Deal<span className="text-accent-strong">Khoj</span>
          </span>
        ) : (
          <span className="text-lg font-semibold tracking-tight">{brandName}</span>
        )
      ) : null}
    </Link>
  );
}

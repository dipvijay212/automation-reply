import { Link2, MessageCircleReply, MousePointerClick, ShieldCheck } from "lucide-react";
import { type ReactNode } from "react";

import { Logo, LogoMark } from "@/components/layout/logo";
import { siteConfig } from "@/lib/constants/site";

const highlights = [
  { icon: Link2, text: "Link-in-bio shop with tracked affiliate links" },
  { icon: MessageCircleReply, text: "Keyword replies to Instagram comments and DMs" },
  { icon: MousePointerClick, text: "Click analytics without third-party trackers" },
];

export default function AuthLayout({ children }: { children: ReactNode }) {
  return (
    <div className="grid min-h-dvh lg:grid-cols-[minmax(0,5fr)_minmax(0,6fr)]">
      {/* Brand panel (desktop) */}
      <aside className="relative hidden overflow-hidden bg-brand text-white lg:flex lg:flex-col lg:justify-between lg:p-12">
        <div
          aria-hidden
          className="pointer-events-none absolute -top-24 -right-24 size-96 rounded-full bg-white/10 blur-2xl"
        />
        <div
          aria-hidden
          className="pointer-events-none absolute -bottom-32 -left-16 size-96 rounded-full bg-accent/30 blur-3xl"
        />
        <div className="relative flex items-center gap-3">
          <LogoMark className="bg-white text-brand" />
          <span className="text-xl font-semibold tracking-tight">{siteConfig.name}</span>
        </div>
        <div className="relative max-w-md space-y-8">
          <div className="space-y-3">
            <h2 className="text-3xl font-semibold tracking-tight text-balance xl:text-4xl">
              Your deals and Instagram replies, in one place.
            </h2>
            <p className="text-white/80">
              Manage products, affiliate links and automations for {siteConfig.name}.
            </p>
          </div>
          <ul className="space-y-4">
            {highlights.map(({ icon: Icon, text }) => (
              <li key={text} className="flex items-center gap-3 text-sm text-white/90">
                <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-white/15">
                  <Icon className="size-[18px]" aria-hidden />
                </span>
                {text}
              </li>
            ))}
          </ul>
        </div>
        <p className="relative flex items-center gap-2 text-xs text-white/70">
          <ShieldCheck className="size-4" aria-hidden />
          Admin access only. All sign-ins are verified on the server.
        </p>
      </aside>

      {/* Form column */}
      <main className="flex flex-col items-center justify-center bg-background px-4 py-10 sm:px-6">
        <div className="w-full max-w-[400px]">
          <Logo className="mb-8 lg:hidden" />
          <div className="rounded-2xl border bg-surface p-6 shadow-sm sm:p-8">{children}</div>
        </div>
      </main>
    </div>
  );
}

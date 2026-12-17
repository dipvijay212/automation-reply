import { Link2 } from "lucide-react";

import { EmptyState } from "@/components/ui/empty-state";
import { siteConfig } from "@/lib/constants/site";

/**
 * Public link-in-bio page (replaces Linktree). The links module will render
 * published links here from Supabase using a cached query.
 */
export default function HomePage() {
  return (
    <div className="flex flex-col gap-8 py-8">
      <section className="flex flex-col items-center gap-3 text-center">
        <div className="flex size-20 items-center justify-center rounded-full bg-brand text-2xl font-bold text-brand-foreground">
          DK
        </div>
        <h1 className="text-2xl font-semibold tracking-tight">{siteConfig.name}</h1>
        <p className="max-w-md text-sm text-muted">{siteConfig.tagline}</p>
      </section>

      <EmptyState
        icon={Link2}
        title="Deals are on the way"
        description="Product links from our Instagram posts and reels will appear here."
      />
    </div>
  );
}

import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({
  usePathname: () => "/admin",
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));

import { MobileNav } from "@/components/layout/mobile-nav";
import { WhatsappShareSection } from "@/components/products/whatsapp-share-section";
import { ProductGrid } from "@/components/shop/product-grid";
import { DataTable } from "@/components/ui/data-table";
import { postgrestIlikePattern } from "@/lib/utils/postgrest";
import type { PublishedProduct } from "@/lib/validations/shop";

describe("PostgREST .or() filter escaping", () => {
  it("quotes and escapes commas, parentheses, dots, quotes, backslashes, and wildcards", () => {
    expect(postgrestIlikePattern("earbuds")).toBe('"%earbuds%"');
    expect(postgrestIlikePattern("a,status.eq.accepted,(or)")).toBe(
      '"%a,status.eq.accepted,(or)%"',
    );
    expect(postgrestIlikePattern('50%_off "deal"\\now')).toBe(
      '"%50\\\\%\\\\_off \\"deal\\"\\\\\\\\now%"',
    );
  });
});

describe("WhatsappShareSection URL safety", () => {
  const product = {
    name: "Earbuds",
    product_code: "DK-0001",
    display_price: 999,
    original_price: 1999,
    currency: "INR",
  };
  const links = [
    {
      id: "link-1",
      retailer: "amazon",
      affiliate_url: "https://amzn.to/earbuds?tag=dk-21",
      is_active: true,
      verification_status: "verified",
      allowed_channels: ["whatsapp"],
    },
  ];

  it("renders the channel anchor only for https:// URLs", () => {
    const safeHtml = renderToStaticMarkup(
      <WhatsappShareSection
        product={product}
        productId="prod-1"
        links={links}
        disclosure="Affiliate link."
        channelUrl="https://whatsapp.com/channel/0029Va12345"
      />,
    );
    expect(safeHtml).toContain("Open WhatsApp Channel");
    expect(safeHtml).toContain('href="https://whatsapp.com/channel/0029Va12345"');
    expect(safeHtml).toContain("https://api.whatsapp.com/send?text=");

    for (const unsafeUrl of ["javascript:alert(1)", "http://insecure.example/channel", "data:text/html,hi"]) {
      const unsafeHtml = renderToStaticMarkup(
        <WhatsappShareSection
          product={product}
          productId="prod-1"
          links={links}
          disclosure="Affiliate link."
          channelUrl={unsafeUrl}
        />,
      );
      expect(unsafeHtml).not.toContain("Open WhatsApp Channel");
      expect(unsafeHtml).not.toContain("javascript:");
    }
  });
});

describe("Mobile responsiveness layout primitives", () => {
  it("renders a mobile-only admin navigation toggle drawer trigger", () => {
    const html = renderToStaticMarkup(<MobileNav />);
    expect(html).toContain("lg:hidden");
    expect(html).toContain('aria-label="Open navigation"');
    expect(html).toContain('aria-expanded="false"');
  });

  it("wraps DataTable in a horizontal scroll container and hides secondary columns below breakpoints", () => {
    type Row = { id: string; primary: string; secondary: string; tertiary: string };
    const html = renderToStaticMarkup(
      <DataTable<Row>
        caption="Responsive table"
        rows={[{ id: "1", primary: "A", secondary: "B", tertiary: "C" }]}
        getRowId={(r) => r.id}
        columns={[
          { id: "primary", header: "Primary", cell: (r) => r.primary },
          { id: "secondary", header: "Secondary", hideBelow: "md", cell: (r) => r.secondary },
          { id: "tertiary", header: "Tertiary", hideBelow: "lg", cell: (r) => r.tertiary },
        ]}
      />,
    );
    expect(html).toContain("overflow-x-auto");
    expect(html).toContain("hidden md:table-cell");
    expect(html).toContain("hidden lg:table-cell");
  });

  it("renders the public catalog grid with responsive 2/3/4 column classes", () => {
    const sample: PublishedProduct = {
      product_code: "DK-0001",
      name: "Sample Product",
      description: null,
      category: "audio",
      image_path: null,
      display_price: 999,
      original_price: 1499,
      currency: "INR",
      price_last_verified_at: "2026-12-20T10:00:00Z",
      is_featured: false,
      updated_at: "2026-12-20T10:00:00Z",
      links: [],
    };
    const html = renderToStaticMarkup(<ProductGrid products={[sample]} />);
    expect(html).toContain("grid-cols-2");
    expect(html).toContain("sm:grid-cols-3");
    expect(html).toContain("lg:grid-cols-4");
  });
});

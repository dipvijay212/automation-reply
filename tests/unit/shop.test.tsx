import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { AffiliateDisclosure } from "@/components/shop/affiliate-disclosure";
import { ShopButtons } from "@/components/shop/shop-buttons";
import { VerifiedPrice } from "@/components/shop/verified-price";
import {
  contactEmailSchema,
  parseProductCode,
  shopHref,
  shopParamsSchema,
  type PublishedProduct,
} from "@/lib/validations/shop";

const product: PublishedProduct = {
  product_code: "DK-0001",
  name: "Earbuds",
  description: null,
  category: null,
  image_path: null,
  display_price: 1299,
  original_price: 2999,
  currency: "INR",
  // 17 December in India, still 16 December in UTC.
  price_last_verified_at: "2026-12-16T20:00:00+00:00",
  is_featured: false,
  updated_at: "2026-12-16T20:00:00+00:00",
  links: [],
};
const link = (retailer: string, network: string, url: string) => ({ retailer, network, url });

describe("shop URL parameters", () => {
  it("drop anything invalid", () => {
    expect(
      shopParamsSchema.parse({ q: "  ", category: ["home", "x"], retailer: "A'--", page: "-1" }),
    ).toEqual({ q: undefined, category: "home", retailer: undefined, page: 1 });
  });

  it("round-trip through shopHref", () => {
    const params = { q: "50% & more", category: "home", retailer: "amazon", page: 3 };
    const query = new URL(shopHref(params), "https://x.test").searchParams;
    expect(shopParamsSchema.parse(Object.fromEntries(query))).toEqual(params);
    expect(shopHref({ page: 1 })).toBe("/shop");
  });

  it("accept product codes in any case", () => {
    expect(parseProductCode("dk-0001")).toBe("DK-0001");
    expect(parseProductCode("../x")).toBeNull();
  });
});

describe("shopping buttons", () => {
  it("link straight to the stored URL, marked as sponsored", () => {
    const url = "https://www.amazon.in/dp/B0TEST?tag=deal-21&ref_=a%2Fb&&x=#frag";
    const html = renderToStaticMarkup(
      <ShopButtons product={{ ...product, links: [link("amazon", "amazon_associates", url)] }} />,
    );
    expect(html).toContain(`href="${url.replaceAll("&", "&amp;")}"`);
    expect(html).toContain('rel="sponsored nofollow noopener"');
    expect(html).toContain("Shop on Amazon");
  });
});

describe("disclosure", () => {
  const render = (network: string) =>
    renderToStaticMarkup(
      <AffiliateDisclosure
        products={[{ ...product, links: [link("amazon", network, "https://x.test")] }]}
      />,
    );

  it("always covers commission, prices and availability", () => {
    expect(render("earnkaro")).toMatch(/earn a commission.*Prices and availability may change/);
  });

  it("adds Amazon's required sentence only for Associates links", () => {
    const sentence = "As an Amazon Associate I earn from qualifying purchases.";
    expect(render("amazon_associates")).toContain(sentence);
    expect(render("earnkaro")).not.toContain(sentence);
  });
});

describe("price", () => {
  it("shows the Indian date it was last verified", () => {
    const html = renderToStaticMarkup(<VerifiedPrice product={product} />);
    expect(html).toContain("₹1,299");
    expect(html).toMatch(/Last verified.*17 Dec 2026/);
  });

  it("is left out when there is none, or no date", () => {
    for (const missing of [{ display_price: null }, { price_last_verified_at: null }]) {
      const html = renderToStaticMarkup(<VerifiedPrice product={{ ...product, ...missing }} />);
      expect(html).not.toContain("₹");
    }
  });
});

it("contact address must be an email address", () => {
  expect(contactEmailSchema.safeParse(" hi@dealkhoj.test ").data).toBe("hi@dealkhoj.test");
  expect(contactEmailSchema.safeParse("").success).toBe(false);
  expect(contactEmailSchema.safeParse("x").success).toBe(false);
});

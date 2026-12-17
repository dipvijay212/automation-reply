import { describe, expect, it } from "vitest";

import { productListHref } from "@/lib/products/list-params";
import {
  pricesChanged,
  productFormSchema,
  productListParamsSchema,
} from "@/lib/validations/products";

const base = {
  name: "Bottle",
  slug: "bottle",
  isActive: true,
  isPublished: false,
  isFeatured: false,
};

describe("productFormSchema", () => {
  it("accepts a product without any price", () => {
    expect(productFormSchema.safeParse(base).success).toBe(true);
  });

  it("converts empty inputs to undefined and prices to numbers", () => {
    const parsed = productFormSchema.parse({
      ...base,
      description: "  ",
      displayPrice: "449.50",
      originalPrice: "",
      priceVerifiedOn: "2026-12-01",
    });
    expect(parsed).toMatchObject({
      description: undefined,
      displayPrice: 449.5,
      originalPrice: undefined,
    });
  });

  it.each([
    ["a negative price", { displayPrice: "-1", priceVerifiedOn: "2026-12-01" }, "displayPrice"],
    [
      "more than 2 decimals",
      { displayPrice: "1.234", priceVerifiedOn: "2026-12-01" },
      "displayPrice",
    ],
    ["an MRP without a price", { originalPrice: "999" }, "displayPrice"],
    [
      "a future check date",
      { displayPrice: "10", priceVerifiedOn: "2999-01-01" },
      "priceVerifiedOn",
    ],
    ["a bad slug", { slug: "Not A Slug" }, "slug"],
  ])("rejects %s", (_name, override, field) => {
    const result = productFormSchema.safeParse({ ...base, ...override });
    expect(result.success).toBe(false);
    expect(result.error!.issues.map((i) => i.path[0])).toContain(field);
  });

  it("allows an MRP equal to the price (no discount shown)", () => {
    expect(
      productFormSchema.safeParse({
        ...base,
        displayPrice: "500",
        originalPrice: "500",
        priceVerifiedOn: "2026-12-01",
      }).success,
    ).toBe(true);
  });
});

describe("pricesChanged", () => {
  it("compares stored nulls with empty form values", () => {
    expect(pricesChanged({ displayPrice: 10, originalPrice: null }, { displayPrice: 10 })).toBe(
      false,
    );
    expect(pricesChanged({ displayPrice: 10, originalPrice: null }, { displayPrice: 11 })).toBe(
      true,
    );
  });
});

describe("product list URL parameters", () => {
  it("falls back to defaults for invalid values instead of failing", () => {
    expect(
      productListParamsSchema.parse({
        status: "bogus",
        sort: "drop table",
        page: "-3",
        view: "cards",
        min: "abc",
        retailer: "Not Valid!",
        q: ["earbuds", "ignored"],
      }),
    ).toEqual({
      q: "earbuds",
      category: undefined,
      status: undefined,
      retailer: undefined,
      min: undefined,
      max: undefined,
      sort: "updated_desc",
      page: 1,
      view: "table",
    });
  });

  it("round-trips through the URL, omitting defaults", () => {
    const params = productListParamsSchema.parse({
      q: "shoes",
      retailer: "myntra",
      max: "2000",
      sort: "price_asc",
      view: "grid",
    });
    const href = productListHref(params, { page: 3 });
    expect(href).toBe(
      "/admin/products?q=shoes&retailer=myntra&max=2000&sort=price_asc&page=3&view=grid",
    );
    const reparsed = productListParamsSchema.parse(
      Object.fromEntries(new URL(href, "https://x.test").searchParams),
    );
    expect(reparsed).toEqual({ ...params, page: 3 });
    expect(productListHref(productListParamsSchema.parse({}))).toBe("/admin/products");
  });
});

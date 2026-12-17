"use client";

import { useEffect } from "react";

import { routes } from "@/lib/constants/routes";

type ShopEvent = "product_view" | "product_click" | "list_click";

/**
 * Tells our own server that a product page was viewed or a shopping button
 * was used: the product code and nothing else. The links stay as they are and
 * the browser opens them directly; if this fails, only the count is wrong.
 *
 * Rendered only while the admin has click counting on. Visitors who send Do
 * Not Track or Global Privacy Control aren't counted.
 */
export function ClickCounter({
  productCode,
}: {
  /** On a product's own page: also counts the view. */
  productCode?: string;
}) {
  useEffect(() => {
    const { doNotTrack, globalPrivacyControl } = navigator as Navigator & {
      globalPrivacyControl?: boolean;
    };
    if (doNotTrack === "1" || globalPrivacyControl) return;

    const send = (event: ShopEvent, code: string) =>
      navigator.sendBeacon?.(routes.api.shopEvents, JSON.stringify({ event, code }));
    // At most one click per product and page view.
    const clicked = new Set<string>();
    const onClick = (event: MouseEvent) => {
      // auxclick is every other button; the middle one opens a link.
      if (event.type === "auxclick" && event.button !== 1) return;
      const link = event.target instanceof Element && event.target.closest("a[data-shop-code]");
      const code = link && link.getAttribute("data-shop-code");
      if (!code || clicked.has(code)) return;
      clicked.add(code);
      send(productCode ? "product_click" : "list_click", code);
    };

    if (productCode) send("product_view", productCode);
    document.addEventListener("click", onClick);
    document.addEventListener("auxclick", onClick);
    return () => {
      document.removeEventListener("click", onClick);
      document.removeEventListener("auxclick", onClick);
    };
  }, [productCode]);

  return null;
}

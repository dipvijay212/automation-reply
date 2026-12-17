import { AFFILIATE_DISCLOSURE } from "@/lib/automations/template";
import { RETAILER_LABELS, labelFor } from "@/lib/constants/domain";
import { formatCurrency } from "@/lib/utils/format";

export type WhatsappShareProduct = {
  name: string;
  product_code: string;
  display_price: number | null;
  original_price: number | null;
  currency: string;
};

export type WhatsappShareLink = {
  id: string;
  retailer: string;
  affiliate_url: string;
  is_active: boolean;
  verification_status: string;
  allowed_channels: string[];
};

export function filterWhatsappApprovedLinks<T extends WhatsappShareLink>(links: T[]): T[] {
  return links.filter(
    (link) =>
      link.is_active &&
      link.verification_status !== "broken" &&
      link.allowed_channels.includes("whatsapp"),
  );
}

export function buildWhatsappShareText({
  product,
  link,
  disclosure = AFFILIATE_DISCLOSURE,
}: {
  product: WhatsappShareProduct;
  link: Pick<WhatsappShareLink, "retailer" | "affiliate_url">;
  disclosure?: string;
}): string {
  const lines: string[] = [`${product.name} (${product.product_code})`];
  if (product.display_price !== null) {
    const priceStr = formatCurrency(product.display_price, product.currency);
    if (product.original_price !== null && product.original_price > product.display_price) {
      const mrpStr = formatCurrency(product.original_price, product.currency);
      lines.push(`Price: ${priceStr} (MRP ${mrpStr})`);
    } else {
      lines.push(`Price: ${priceStr}`);
    }
  }
  lines.push(`Buy on ${labelFor(RETAILER_LABELS, link.retailer)}: ${link.affiliate_url}`);
  const cleanDisclosure = disclosure.trim() || AFFILIATE_DISCLOSURE;
  lines.push(cleanDisclosure);
  return lines.join("\n");
}

/** Official WhatsApp click-to-chat sharing URL (manual user send only). */
export function buildWhatsappShareUrl(message: string): string {
  return `https://api.whatsapp.com/send?text=${encodeURIComponent(message)}`;
}


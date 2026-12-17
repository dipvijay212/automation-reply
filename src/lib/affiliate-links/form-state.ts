import type { PROMOTION_CHANNELS } from "@/lib/constants/domain";
import { toIstDate } from "@/lib/products/price-verification";
import type { AffiliateLink } from "@/types/domain";

type Channel = (typeof PROMOTION_CHANNELS)[number];

/** Raw link form state: inputs hold strings; the schema converts them. */
export type AffiliateLinkFormState = {
  productId: string;
  retailer: string;
  affiliateNetwork: string;
  originalUrl: string;
  affiliateUrl: string;
  commissionRate: string;
  channels: Channel[];
  confirmedChannels: Channel[];
  isActive: boolean;
  verificationStatus: "unverified" | "verified" | "broken";
  lastVerifiedOn: string;
  notes: string;
};

export function emptyLinkForm(productId = ""): AffiliateLinkFormState {
  return {
    productId,
    retailer: "",
    affiliateNetwork: "",
    originalUrl: "",
    affiliateUrl: "",
    commissionRate: "",
    channels: [],
    confirmedChannels: [],
    isActive: true,
    verificationStatus: "unverified",
    lastVerifiedOn: "",
    notes: "",
  };
}

export function linkToFormState(link: AffiliateLink): AffiliateLinkFormState {
  return {
    productId: link.product_id,
    retailer: link.retailer,
    affiliateNetwork: link.affiliate_network,
    originalUrl: link.original_url,
    affiliateUrl: link.affiliate_url,
    commissionRate: link.commission_rate?.toString() ?? "",
    channels: link.allowed_channels as Channel[],
    confirmedChannels: [],
    isActive: link.is_active,
    verificationStatus: link.verification_status as AffiliateLinkFormState["verificationStatus"],
    lastVerifiedOn: link.last_verified_at ? toIstDate(link.last_verified_at) : "",
    notes: link.notes ?? "",
  };
}

import { describe, expect, it } from "vitest";

import { buildCsv, formatCsvCell } from "@/lib/utils/csv";
import {
  maskHandle,
  maskIdentifier,
  sanitizeAuditSnapshot,
  sanitizeEventPayload,
} from "@/lib/utils/privacy";
import {
  buildWhatsappShareText,
  buildWhatsappShareUrl,
  filterWhatsappApprovedLinks,
} from "@/lib/whatsapp/share";
import { retryIneligibilityReason } from "@/services/messages.service";

describe("CSV escaping and formula injection protection", () => {
  it("quotes commas, quotes, and newlines per RFC 4180", () => {
    expect(formatCsvCell('hello, "world"')).toBe('"hello, ""world"""');
    expect(formatCsvCell("line1\nline2")).toBe('"line1\nline2"');
    expect(formatCsvCell(null)).toBe("");
  });

  it("neutralizes cells starting with formula prefixes", () => {
    expect(formatCsvCell("=SUM(A1:A2)")).toBe("'=SUM(A1:A2)");
    expect(formatCsvCell("+cmd|' /C calc'!A0")).toBe("'+cmd|' /C calc'!A0");
    expect(formatCsvCell("-10+20")).toBe("'-10+20");
    expect(formatCsvCell("@IMPORTXML()")).toBe("'@IMPORTXML()");
    expect(formatCsvCell("\t=1+1")).toBe("'\t=1+1");
  });

  it("builds a complete CSV document with CRLF line endings", () => {
    const csv = buildCsv(["code", "name"], [["DK-0001", "Wireless Earbuds"]]);
    expect(csv).toBe("code,name\r\nDK-0001,Wireless Earbuds\r\n");
  });
});

describe("privacy masking and log sanitization", () => {
  it("masks customer IDs and handles", () => {
    expect(maskIdentifier("17841400123456789")).toBe("***6789");
    expect(maskIdentifier("123")).toBe("****");
    expect(maskHandle("johndoe")).toBe("j***e");
    expect(maskHandle("@ab")).toBe("a*");
  });

  it("sanitizes webhook payloads and audit snapshots", () => {
    const payload = sanitizeEventPayload({
      access_token: "secret-abc",
      value: {
        id: "c1",
        text: "link please",
        from: { id: "9988776655", username: "customer_one" },
      },
    });
    expect(payload).toEqual({
      access_token: "[REDACTED]",
      value: {
        id: "c1",
        text: "link please",
        from: { id: "***6655", username: "c***e" },
      },
    });

    const audit = sanitizeAuditSnapshot({
      secret_id: "uuid-secret",
      counterpart_id: "9988776655",
      counterpart_username: "customer_one",
      name: "Earbuds",
    });
    expect(audit).toEqual({
      secret_id: "[REDACTED]",
      counterpart_id: "***6655",
      counterpart_username: "c***e",
      name: "Earbuds",
    });
  });
});

describe("WhatsApp manual sharing", () => {
  const product = {
    name: "Wireless Earbuds",
    product_code: "DK-0007",
    display_price: 1299,
    original_price: 2499,
    currency: "INR",
  };
  const links = [
    {
      id: "1",
      retailer: "amazon",
      affiliate_url: "https://amzn.to/abc?tag=dk-21",
      is_active: true,
      verification_status: "verified",
      allowed_channels: ["whatsapp", "instagram_dm"],
    },
    {
      id: "2",
      retailer: "flipkart",
      affiliate_url: "https://fkrt.it/xyz",
      is_active: true,
      verification_status: "verified",
      allowed_channels: ["instagram_dm"],
    },
    {
      id: "3",
      retailer: "amazon",
      affiliate_url: "https://amzn.to/broken",
      is_active: true,
      verification_status: "broken",
      allowed_channels: ["whatsapp"],
    },
  ];

  it("includes only active, non-broken links approved for WhatsApp", () => {
    expect(filterWhatsappApprovedLinks(links).map((l) => l.id)).toEqual(["1"]);
  });

  it("builds promotional copy with verbatim link and disclosure", () => {
    const text = buildWhatsappShareText({
      product,
      link: links[0]!,
      disclosure: "Affiliate link — we may earn a commission.",
    });
    expect(text).toContain("Wireless Earbuds (DK-0007)");
    expect(text).toContain("https://amzn.to/abc?tag=dk-21");
    expect(text).toContain("Affiliate link — we may earn a commission.");
    expect(buildWhatsappShareUrl(text)).toMatch(/^https:\/\/api\.whatsapp\.com\/send\?text=/);
  });
});

describe("retry eligibility rules", () => {
  const future = new Date(Date.now() + 86_400_000).toISOString();
  const past = new Date(Date.now() - 1000).toISOString();

  it("rejects permanent failures, capped attempts, and expired windows", () => {
    expect(
      retryIneligibilityReason({
        status: "failed",
        reason_code: "comment_not_found",
        attempts: 1,
        expires_at: future,
      }),
    ).toMatch(/Permanent/);

    expect(
      retryIneligibilityReason({
        status: "failed",
        reason_code: "rate_limited",
        attempts: 10,
        expires_at: future,
      }),
    ).toMatch(/10 attempts/);

    expect(
      retryIneligibilityReason({
        status: "failed",
        reason_code: "rate_limited",
        attempts: 1,
        expires_at: past,
      }),
    ).toMatch(/expired/);
  });

  it("allows eligible transient failed jobs", () => {
    expect(
      retryIneligibilityReason({
        status: "failed",
        reason_code: "rate_limited",
        attempts: 3,
        expires_at: future,
      }),
    ).toBeNull();
  });
});


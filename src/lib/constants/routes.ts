/** Single source of truth for internal paths. */
export const routes = {
  home: "/",
  shop: "/shop",
  shopProduct: (code: string) => `/shop/${encodeURIComponent(code)}`,
  privacy: "/privacy",
  terms: "/terms",
  affiliateDisclosure: "/affiliate-disclosure",
  dataDeletion: "/data-deletion",

  login: "/login",
  forgotPassword: "/forgot-password",
  resetPassword: "/reset-password",
  unauthorized: "/unauthorized",
  authConfirm: "/auth/confirm",

  admin: {
    root: "/admin",
    dashboard: "/admin/dashboard",
    products: "/admin/products",
    productNew: "/admin/products/new",
    product: (id: string) => `/admin/products/${id}`,
    productEdit: (id: string) => `/admin/products/${id}/edit`,
    affiliateLinks: "/admin/affiliate-links",
    affiliateLinkNew: "/admin/affiliate-links/new",
    affiliateLinkEdit: (id: string) => `/admin/affiliate-links/${id}/edit`,
    instagram: "/admin/instagram",
    studio: "/admin/studio",
    studioUpload: "/admin/studio/upload",
    studioReel: (id: string) => `/admin/studio/${id}`,
    reels: "/admin/reels",
    automations: "/admin/automations",
    automationsForReel: (id: string) => `/admin/automations?reel=${id}`,
    automationNew: "/admin/automations/new",
    automationNewForReel: (id: string) => `/admin/automations/new?reel=${id}`,
    automation: (id: string) => `/admin/automations/${id}`,
    automationEdit: (id: string) => `/admin/automations/${id}/edit`,
    messages: "/admin/messages",
    webhookEvents: "/admin/webhook-events",
    analytics: "/admin/analytics",
    earnings: "/admin/earnings",
    settings: "/admin/settings",
    systemHealth: "/admin/system-health",
    auditLogs: "/admin/audit-logs",
  },

  api: {
    health: "/api/health",
    shopEvents: "/api/shop-events",
    instagramWebhook: "/api/webhooks/instagram",
    productImagesCleanup: "/api/cron/product-images-cleanup",
    exportProducts: "/api/admin/export/products",
    exportAnalytics: "/api/admin/export/analytics",
  },
} as const;

export const ADMIN_HOME = routes.admin.dashboard;

/** Paths that require an authenticated admin (checked optimistically in proxy.ts). */
export const PROTECTED_PREFIXES = [routes.admin.root] as const;

/** Auth pages that signed-in users should be redirected away from. */
export const AUTH_PAGES = [routes.login, routes.forgotPassword] as const;

/** Reasons shown on the login page (`/login?reason=…`). */
export const LOGIN_REASONS = ["session_expired", "signed_out", "password_updated"] as const;
export type LoginReason = (typeof LOGIN_REASONS)[number];

import {
  Activity,
  BarChart3,
  Bot,
  Camera,
  Clapperboard,
  Film,
  IndianRupee,
  LayoutDashboard,
  Link2,
  MessageSquare,
  ScrollText,
  Settings,
  ShoppingBag,
  Webhook,
} from "lucide-react";

import type { NavItem, NavSection } from "@/types/common";

import { routes } from "./routes";

/** Admin sidebar, in display order. Logout is rendered separately by the sidebar. */
export const adminNavigation: NavSection[] = [
  {
    items: [{ title: "Dashboard", href: routes.admin.dashboard, icon: LayoutDashboard }],
  },
  {
    title: "Catalog",
    items: [
      {
        title: "Products",
        href: routes.admin.products,
        icon: ShoppingBag,
        description: "Deals shown in the shop",
      },
      {
        title: "Affiliate Links",
        href: routes.admin.affiliateLinks,
        icon: Link2,
        description: "Tracked short links and link-in-bio",
      },
    ],
  },
  {
    title: "Instagram",
    items: [
      {
        title: "Instagram",
        href: routes.admin.instagram,
        icon: Camera,
        description: "Account connection and webhooks",
      },
      {
        title: "Content Studio",
        href: routes.admin.studio,
        icon: Film,
        description: "Upload, schedule and publish Reels",
      },
      {
        title: "Reels",
        href: routes.admin.reels,
        icon: Clapperboard,
        description: "Reels and posts mapped to products",
      },
      {
        title: "Automations",
        href: routes.admin.automations,
        icon: Bot,
        description: "Keyword-triggered comment and DM replies",
      },
      {
        title: "Messages",
        href: routes.admin.messages,
        icon: MessageSquare,
        description: "Log of automated replies",
      },
      {
        title: "Webhook Events",
        href: routes.admin.webhookEvents,
        icon: Webhook,
        description: "Events received from Meta",
      },
    ],
  },
  {
    title: "Insights",
    items: [
      { title: "Analytics", href: routes.admin.analytics, icon: BarChart3 },
      { title: "Earnings", href: routes.admin.earnings, icon: IndianRupee },
    ],
  },
  {
    title: "System",
    items: [
      { title: "Settings", href: routes.admin.settings, icon: Settings },
      { title: "System Health", href: routes.admin.systemHealth, icon: Activity },
      { title: "Audit Logs", href: routes.admin.auditLogs, icon: ScrollText },
    ],
  },
];

export function isNavItemActive(pathname: string, href: string): boolean {
  return pathname === href || pathname.startsWith(`${href}/`);
}

/** The nav item (and its section title) matching a pathname, if any. */
export function findNavMatch(
  pathname: string,
): { item: NavItem; sectionTitle?: string } | undefined {
  for (const section of adminNavigation) {
    for (const item of section.items) {
      if (isNavItemActive(pathname, item.href)) return { item, sectionTitle: section.title };
    }
  }
  return undefined;
}

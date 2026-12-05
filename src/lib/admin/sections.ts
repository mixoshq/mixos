/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

import {
  AppWindow,
  BarChart3,
  Bot,
  Clock,
  GitPullRequest,
  LayoutGrid,
  Palette,
  Plug,
  Search,
  Settings,
  SlidersHorizontal,
  UserCog,
  Users,
  type LucideIcon,
} from "lucide-react";

/**
 * The navigable sections of the settings area, in the order they are shown.
 *
 * ONE definition, read by the admin sidebar, the account sidebar and the header
 * menu. They were each written out separately, which is the arrangement where a
 * new page gets added to one and not the others — and the one it misses is
 * whichever the author did not happen to be looking at.
 *
 * `/admin` itself is absent deliberately: it only redirects to the first real
 * page.
 */
export interface NavSection {
  label: string;
  href: string;
  icon: LucideIcon;
}

export const ADMIN_SECTIONS: NavSection[] = [
  { label: "Users", href: "/admin/users", icon: Users },
  { label: "Apps", href: "/admin/apps", icon: AppWindow },
  { label: "Connectors", href: "/admin/connectors", icon: Plug },
  { label: "Themes", href: "/admin/themes", icon: Palette },
  { label: "Scheduled Jobs", href: "/admin/scheduled-jobs", icon: Clock },
  { label: "Analytics", href: "/admin/analytics", icon: BarChart3 },
  { label: "Configuration", href: "/admin/configuration", icon: SlidersHorizontal },
];

/**
 * How changes reach this deployed instance: Production Updates, which turns
 * an app, connector or theme installed, updated or removed here into a pull
 * request on the repository it's built from, through a GitHub App. Not
 * called that here: an "App" in the menu would read as one of the apps. An admin page still (`/admin/github`, behind
 * `requireAdmin`), at the URL it always had. A group left empty isn't shown.
 */
export const DEPLOYMENT_SECTIONS: NavSection[] = [
  { label: "Production Updates", href: "/admin/github", icon: GitPullRequest },
];

/**
 * The signed-in user's own settings. App Manager belongs here rather than with
 * Administration: installing an app is a personal choice, where the admin Apps
 * page decides what exists to install at all.
 */
export const ACCOUNT_SECTIONS: NavSection[] = [
  { label: "Account", href: "/account", icon: UserCog },
  { label: "Preferences", href: "/account/preferences", icon: Settings },
  { label: "Search", href: "/account/search", icon: Search },
  {
    label: "App Manager",
    href: "/apps",
    icon: LayoutGrid,
  },
  { label: "My Connections", href: "/account/connections", icon: Plug },
  { label: "MCP Connections", href: "/account/mcp", icon: Bot },
];

/**
 * The section a path belongs to: the LONGEST href that matches it.
 *
 * Longest wins because these hrefs nest. `/account` is a prefix of
 * `/account/preferences`, so a plain `startsWith` lights up two entries at once
 * while the user is on one page — which the hand-written navs each worked
 * around with their own `href !== "/account"` special case. Comparing lengths
 * needs no special case and cannot be forgotten by the next nested route.
 */
export function activeHref(
  pathname: string,
  sections: NavSection[],
): string | null {
  let best: string | null = null;
  let bestLength = -1;
  for (const section of sections) {
    const matches =
      pathname === section.href || pathname.startsWith(`${section.href}/`);
    if (matches && section.href.length > bestLength) {
      best = section.href;
      bestLength = section.href.length;
    }
  }
  return best;
}

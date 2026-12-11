import type { ReactNode } from "react";
import { Link, useLocation } from "react-router";

import { Logomark, ProductBadge, Wordmark } from "@intuition-box/ui/brand";
import {
  cookiePersist,
  Sidebar,
  SidebarContent,
  SidebarGroup,
  SidebarGroupContent,
  SidebarHeader,
  SidebarInset,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarRail,
  SidebarProvider,
  SidebarTrigger,
  useSidebar,
} from "@waveso/ui/sidebar";
import { Tooltip, TooltipContent, TooltipTrigger } from "@waveso/ui/tooltip";
import {
  BookOpen,
  Calendar,
  CirclePlus,
  CircleUserRound,
  LayoutGrid,
  Link2,
  ListChecks,
  Megaphone,
  Rocket,
  Users,
  Zap,
  type LucideIcon,
} from "lucide-react";

import { useIsAdmin } from "@/quests/use-is-admin";

import { AuthButton } from "./auth-button";
import { LowBalanceBadge } from "./low-balance-badge";

/** The cookie Wave UI's sidebar keeps its open state in, which the root loader reads. */
export const SIDEBAR_COOKIE = "sidebar-state";

interface NavItem {
  to: string;
  label: string;
  icon: LucideIcon;
  /** Where this item is the current page, when that is more than its own URL and the ones under it. */
  current?: (path: string) => boolean;
  adminOnly?: boolean;
}

const NAV: NavItem[] = [
  {
    to: "/app",
    label: "Quests",
    icon: LayoutGrid,
    current: (path) => path === "/app" || path.startsWith("/app/quest/"),
  },
  { to: "/app/proposals", label: "Proposals", icon: Megaphone },
  { to: "/app/activity", label: "Activity", icon: Zap },
  { to: "/app/members", label: "Members", icon: Users },
  { to: "/app/delegations", label: "Delegations", icon: Link2 },
  { to: "/app/onboarding", label: "Get started", icon: Rocket },
  { to: "/docs", label: "Docs", icon: BookOpen }, // laid out by Fumadocs, outside this shell
  { to: "/app/profile", label: "Profile", icon: CircleUserRound },
  { to: "/app/vote-list", label: "All claims", icon: ListChecks },
  { to: "/app/propose", label: "Propose a quest", icon: CirclePlus },
  {
    to: "/app/schedule",
    label: "Schedule a quest",
    icon: Calendar,
    adminOnly: true,
  },
];

const isCurrent = (item: NavItem, path: string) =>
  item.current
    ? item.current(path)
    : path === item.to || path.startsWith(`${item.to}/`);

export interface RootLayoutProps {
  children: ReactNode;
  /** The sidebar's open state from its cookie, so the server renders it as the browser left it. */
  sidebarOpen: boolean;
}

/** The app's shell: the sidebar, the wallet bar, and the page. */
export function RootLayout({ children, sidebarOpen }: RootLayoutProps) {
  return (
    <SidebarProvider
      defaultOpen={sidebarOpen}
      persist={cookiePersist(SIDEBAR_COOKIE)}
    >
      <AppSidebar />
      <SidebarInset className="min-w-0">
        <header className="flex items-center gap-3 px-4 pt-4">
          <SidebarTrigger aria-label="Show or hide the menu" />
          <div className="ml-auto flex items-center gap-3">
            <LowBalanceBadge />
            <AuthButton />
          </div>
        </header>
        {/* one centered column for every page, as tall as the page or the
            screen under the header; min-w-0 lets pages shrink to the screen.
            Pages lay out by its width (`@3xl:` and the rest), not the
            screen's, since the sidebar takes part of the screen. */}
        <div className="@container mx-auto flex w-full max-w-300 min-w-0 flex-1 flex-col px-4">
          {children}
        </div>
      </SidebarInset>
    </SidebarProvider>
  );
}

/** The sidebar: the brand, then a link to each page, the current one marked. */
function AppSidebar() {
  const { isAdmin } = useIsAdmin();
  const { pathname } = useLocation();
  // a link chosen in the phone's drawer closes it
  const { setOpenMobile } = useSidebar();

  return (
    <Sidebar collapsible="icon">
      <SidebarHeader>
        <SidebarMenu>
          <SidebarMenuItem>
            <SidebarMenuButton
              render={<Link to="/app" aria-label="Intuition.box Quest, home" />}
              onClick={() => setOpenMobile(false)}
              className="gap-2.5"
            >
              <Logomark size={22} className="shrink-0 text-contrast" />
              <Wordmark className="text-base text-contrast" />
              <ProductBadge />
            </SidebarMenuButton>
          </SidebarMenuItem>
        </SidebarMenu>
      </SidebarHeader>
      <SidebarContent>
        <SidebarGroup>
          <SidebarGroupContent>
            <SidebarMenu>
              {NAV.filter((item) => !item.adminOnly || isAdmin).map((item) => (
                <SidebarMenuItem key={item.to}>
                  <SidebarLink
                    item={item}
                    current={isCurrent(item, pathname)}
                    onNavigate={() => setOpenMobile(false)}
                  />
                </SidebarMenuItem>
              ))}
            </SidebarMenu>
          </SidebarGroupContent>
        </SidebarGroup>
      </SidebarContent>
      <SidebarRail />
    </Sidebar>
  );
}

/**
 * One page in the sidebar: a link, with its label as a tooltip while the
 * sidebar is folded to icons. Wave UI's SidebarMenuButton drops its `render`
 * when given a `tooltip`, so the link and the tooltip are composed here.
 */
function SidebarLink({
  item,
  current,
  onNavigate,
}: {
  item: NavItem;
  current: boolean;
  onNavigate: () => void;
}) {
  const { state, isMobile } = useSidebar();
  return (
    <Tooltip>
      <TooltipTrigger>
        <SidebarMenuButton
          render={
            <Link to={item.to} aria-current={current ? "page" : undefined} />
          }
          isActive={current}
          onClick={onNavigate}
        >
          <item.icon aria-hidden />
          <span>{item.label}</span>
        </SidebarMenuButton>
      </TooltipTrigger>
      <TooltipContent side="right" hidden={state !== "collapsed" || isMobile}>
        {item.label}
      </TooltipContent>
    </Tooltip>
  );
}

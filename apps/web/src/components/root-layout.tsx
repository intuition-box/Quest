import type { ReactNode } from "react";
import { Link, useLocation } from "react-router";

import { Logomark, ProductBadge, Wordmark } from "@intuition-box/ui/brand";
import {
  cookiePersist,
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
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
  CircleUserRound,
  LayoutGrid,
  Link2,
  Megaphone,
  Rocket,
  SquarePen,
  Users,
  Zap,
  type LucideIcon,
} from "lucide-react";

import { useIsAdmin } from "@/quests/use-is-admin";

import { AuthButton } from "./auth-button";
import { Composer } from "./composer";
import { LowBalanceBadge } from "./low-balance-badge";
import { useComposerHref } from "./use-composer-href";

/** The cookie Wave UI's sidebar keeps its open state in, which the root loader reads. */
export const SIDEBAR_COOKIE = "sidebar-state";

export interface NavItem {
  to: string;
  label: string;
  icon: LucideIcon;
  /** Where this item is the current page, when that is more than its own URL and the ones under it. */
  current?: (path: string) => boolean;
  adminOnly?: boolean;
}

/**
 * The one way to write something new for the DAO, at the top of the menu: it
 * opens the composer over the current page, on a quest proposal.
 */
const NEW = { label: "New proposal", icon: SquarePen } as const;

/** What is yours. */
const YOURS: NavItem[] = [
  { to: "/profile", label: "Profile", icon: CircleUserRound },
];

/** The DAO's pages. */
const DAO: NavItem[] = [
  {
    to: "/",
    label: "Quests",
    icon: LayoutGrid,
    current: (path) => path === "/" || path.startsWith("/quests/"),
  },
  { to: "/proposals", label: "Proposals", icon: Megaphone },
  { to: "/members", label: "Members", icon: Users },
  { to: "/delegations", label: "Delegations", icon: Link2 },
  { to: "/activity", label: "Activity", icon: Zap },
  {
    to: "/schedule",
    label: "Schedule a quest",
    icon: Calendar,
    adminOnly: true,
  },
];

/** Help, at the foot of the menu. */
const HELP: NavItem[] = [
  { to: "/onboarding", label: "Get started", icon: Rocket },
  { to: "/docs", label: "Docs", icon: BookOpen }, // laid out by Fumadocs, outside this shell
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
      <Composer />
    </SidebarProvider>
  );
}

/**
 * The sidebar: the brand and the New button, what is yours, the DAO's pages,
 * then help at the foot. The current page is marked.
 */
function AppSidebar() {
  const { isAdmin } = useIsAdmin();
  const { pathname } = useLocation();
  // a link chosen in the phone's drawer closes it
  const { setOpenMobile } = useSidebar();
  const newHref = useComposerHref("quest");
  const link = (item: NavItem, variant?: SidebarLinkProps["variant"]) => (
    <SidebarMenuItem key={item.to}>
      <SidebarLink
        item={item}
        current={isCurrent(item, pathname)}
        onNavigate={() => setOpenMobile(false)}
        variant={variant}
      />
    </SidebarMenuItem>
  );

  return (
    <Sidebar collapsible="icon">
      <SidebarHeader>
        <SidebarMenu>
          <SidebarMenuItem>
            <SidebarMenuButton
              render={<Link to="/" aria-label="Intuition.box Quest, home" />}
              onClick={() => setOpenMobile(false)}
              className="gap-2.5"
            >
              <Logomark size={22} className="shrink-0 text-contrast" />
              <Wordmark className="text-base text-contrast" />
              <ProductBadge />
            </SidebarMenuButton>
          </SidebarMenuItem>
          {link({ ...NEW, to: newHref }, "outline")}
        </SidebarMenu>
      </SidebarHeader>
      <SidebarContent>
        <SidebarGroup>
          <SidebarGroupLabel>You</SidebarGroupLabel>
          <SidebarGroupContent>
            <SidebarMenu>{YOURS.map((item) => link(item))}</SidebarMenu>
          </SidebarGroupContent>
        </SidebarGroup>
        <SidebarGroup>
          <SidebarGroupLabel>The DAO</SidebarGroupLabel>
          <SidebarGroupContent>
            <SidebarMenu>
              {DAO.filter((item) => !item.adminOnly || isAdmin).map((item) =>
                link(item),
              )}
            </SidebarMenu>
          </SidebarGroupContent>
        </SidebarGroup>
      </SidebarContent>
      <SidebarFooter>
        <SidebarMenu>{HELP.map((item) => link(item))}</SidebarMenu>
      </SidebarFooter>
      <SidebarRail />
    </Sidebar>
  );
}

export interface SidebarLinkProps {
  item: NavItem;
  current: boolean;
  onNavigate: () => void;
  /** The New button stands out with an outline; the pages don't. */
  variant?: "default" | "outline";
}

/**
 * One page in the sidebar: a link, with its label as a tooltip while the
 * sidebar is folded to icons. Wave UI's SidebarMenuButton drops its `render`
 * when given a `tooltip`, so the link and the tooltip are composed here.
 */
function SidebarLink({ item, current, onNavigate, variant }: SidebarLinkProps) {
  const { state, isMobile } = useSidebar();
  return (
    <Tooltip>
      <TooltipTrigger>
        <SidebarMenuButton
          render={
            <Link to={item.to} aria-current={current ? "page" : undefined} />
          }
          isActive={current}
          variant={variant}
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

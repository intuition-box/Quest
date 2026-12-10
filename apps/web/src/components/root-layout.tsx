import React from "react";
import { Link } from "react-router";

import {
  IconName,
  SidebarLayout,
  SidebarLayoutContent,
  SidebarLayoutNav,
  SidebarLayoutNavBody,
  SidebarLayoutNavHeader,
  SidebarLayoutNavHeaderButton,
  SidebarLayoutProvider,
  SidebarNavItem,
} from "@0xintuition/buildproof_ui";
import { Logomark, ProductBadge, Wordmark } from "@intuition-box/ui/brand";

import { useIsAdmin } from "@/quests/use-is-admin";

import { AuthButton } from "./auth-button";
import { LowBalanceBadge } from "./low-balance-badge";

interface RootLayoutProps {
  children: React.ReactNode;
}

const RootLayout: React.FC<RootLayoutProps> = ({ children }) => {
  const { isAdmin } = useIsAdmin();

  return (
    <SidebarLayoutProvider>
      <SidebarLayout>
        <SidebarLayoutNav>
          <SidebarLayoutNavHeader>
            <SidebarLayoutNavHeaderButton
              aria-label="Intuition.box Quest"
              imgLogo={<Logomark size={26} className="shrink-0 text-white" />}
              textLogo={<Wordmark className="text-lg" />}
              productLogo={<ProductBadge />}
            />
            {/* mobile: wallet button in the top bar, next to the menu toggle */}
            <div className="mr-1 ml-auto flex shrink-0 items-center gap-2 min-[1100px]:hidden">
              <LowBalanceBadge />
              <AuthButton compact />
            </div>
          </SidebarLayoutNavHeader>
          <SidebarLayoutNavBody>
            <Link to="/app">
              <SidebarNavItem iconName={IconName.layoutGrid} label="Quests" />
            </Link>
            <Link to="/app/proposals">
              <SidebarNavItem iconName={IconName.megaphone} label="Proposals" />
            </Link>
            <Link to="/app/activity">
              <SidebarNavItem
                iconName={IconName.lightningBolt}
                label="Activity"
              />
            </Link>
            <Link to="/app/members">
              <SidebarNavItem iconName={IconName.people} label="Members" />
            </Link>
            <Link to="/app/delegations">
              <SidebarNavItem
                iconName={IconName.chainLink}
                label="Delegations"
              />
            </Link>
            <Link to="/app/onboarding">
              <SidebarNavItem iconName={IconName.rocket} label="Get started" />
            </Link>
            <Link to="/app/docs">
              <SidebarNavItem iconName={IconName.book} label="Docs" />
            </Link>
            <Link to="/app/profile">
              <SidebarNavItem
                iconName={IconName.personCircle}
                label="Profile"
              />
            </Link>
            <Link to="/app/vote-list">
              <SidebarNavItem
                iconName={IconName.squareChecklist}
                label="All claims"
              />
            </Link>
            {/* wallet actions: only once connected */}
            <Link to="/app/propose">
              <SidebarNavItem
                iconName={IconName.circlePlus}
                label="Propose a quest"
              />
            </Link>
            {isAdmin && (
              <Link to="/app/schedule">
                <SidebarNavItem
                  iconName={IconName.calendar}
                  label="Schedule a quest"
                />
              </Link>
            )}
          </SidebarLayoutNavBody>
        </SidebarLayoutNav>
        <SidebarLayoutContent>
          <div className="flex w-full min-w-0 flex-col">
            {/* desktop: wallet button in its own row, so it never covers
                page content (the shared layout goes mobile < 1100px) */}
            <div className="hidden items-center justify-end gap-3 px-4 pt-4 min-[1100px]:flex">
              <LowBalanceBadge />
              <AuthButton />
            </div>
            {/* one centered container for every page; min-w-0 lets pages
                shrink to the screen instead of being clipped */}
            <div className="mx-auto w-full max-w-[1200px] min-w-0 px-4">
              {children}
            </div>
          </div>
        </SidebarLayoutContent>
      </SidebarLayout>
    </SidebarLayoutProvider>
  );
};

export default RootLayout;

import React from 'react'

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
} from '@0xintuition/buildproof_ui'

import { useAuth } from '@lib/hooks/useAuth'
import { Link } from '@remix-run/react'

import buildproofLogo from '../assets/svg/buildproof-logo.svg'
import { AuthButton } from '../components/auth-button'

interface RootLayoutProps {
  children: React.ReactNode
}

const RootLayout: React.FC<RootLayoutProps> = ({ children }) => {
  const { authenticated, ready } = useAuth()

  return (
    <SidebarLayoutProvider>
      <SidebarLayout>
        <SidebarLayoutNav>
          <SidebarLayoutNavHeader>
            <SidebarLayoutNavHeaderButton
              imgLogo={<img src={buildproofLogo} alt="BuildProof Logo" />}
              textLogo={<span>BuildProof</span>}
              productLogo={<span>Dapp</span>}
            />
            {/* mobile: wallet button in the top bar, next to the menu toggle */}
            <div className="ml-auto mr-1 shrink-0 min-[1100px]:hidden">
              <AuthButton compact />
            </div>
          </SidebarLayoutNavHeader>
          <SidebarLayoutNavBody>
            <Link to="/app">
              <SidebarNavItem iconName={IconName.layoutGrid} label="Home" />
            </Link>
            <Link to="/app/activity">
              <SidebarNavItem iconName={IconName.lightningBolt} label="Activity" />
            </Link>
            <Link to="/app/vote-list">
              <SidebarNavItem iconName={IconName.medal} label="Vote List" />
            </Link>
            {/* wallet actions: only once connected */}
            {authenticated && (
              <>
                <Link to="/app/submit-project">
                  <SidebarNavItem
                    iconName={IconName.medal}
                    label="Submit Project"
                  />
                </Link>
                <Link to="/app/submit-hackathon">
                  <SidebarNavItem
                    iconName={IconName.medal}
                    label="Submit Hackathon"
                  />
                </Link>
                <Link to="/app/verify">
                  <SidebarNavItem iconName={IconName.medal} label="Verify" />
                </Link>
                <Link to="/app/profile">
                  <SidebarNavItem
                    iconName={IconName.personCircle}
                    label="Profile"
                  />
                </Link>
              </>
            )}
          </SidebarLayoutNavBody>
        </SidebarLayoutNav>
        <SidebarLayoutContent>
          <div className="flex w-full min-w-0 flex-col">
            {/* desktop: wallet button in its own row, so it never covers
                page content (the shared layout goes mobile < 1100px) */}
            <div className="hidden justify-end px-4 pt-4 min-[1100px]:flex">
              <AuthButton />
            </div>
            {/* one centered container for every page; min-w-0 lets pages
                shrink to the screen instead of being clipped */}
            <div className="mx-auto w-full min-w-0 max-w-[1200px] px-4">
              {children}
            </div>
          </div>
        </SidebarLayoutContent>
      </SidebarLayout>
    </SidebarLayoutProvider>
  )
}

export default RootLayout

import { useNavigate } from "react-router";

import { ConnectButton } from "@rainbow-me/rainbowkit";
import { Button } from "@waveso/ui/button";
import { Menu, MenuContent, MenuItem, MenuTrigger } from "@waveso/ui/menu";
import { CircleUserRound, Link2, LogOut, Wallet } from "lucide-react";

import { useAuth } from "@/lib/use-auth";

/** The wallet button in the top bar: connect, or the connected wallet's menu. */
export function AuthButton() {
  const { logout } = useAuth();
  const navigate = useNavigate();

  return (
    <ConnectButton.Custom>
      {({ account, chain, openConnectModal, openChainModal, mounted }) => {
        // RainbowKit knows the wallet only once mounted: the server renders nothing here.
        if (!mounted) return null;

        if (!account || !chain) {
          return (
            <Button onClick={openConnectModal} className="rounded-full">
              <span className="sm:hidden">Connect</span>
              <span className="max-sm:hidden">Connect wallet</span>
            </Button>
          );
        }

        if (chain.unsupported) {
          return (
            <Button
              variant="danger"
              onClick={openChainModal}
              className="rounded-full"
            >
              Wrong network
            </Button>
          );
        }

        return (
          <Menu>
            <MenuTrigger render={<Button className="rounded-full" />}>
              <Wallet aria-hidden />
              {account.ensName ?? account.displayName}
            </MenuTrigger>
            <MenuContent align="end" className="w-48">
              <MenuItem onClick={() => void navigate("/app/profile")}>
                <CircleUserRound aria-hidden />
                Profile
              </MenuItem>
              <MenuItem onClick={openChainModal}>
                <Link2 aria-hidden />
                {chain.name ?? "Switch network"}
              </MenuItem>
              <MenuItem onClick={logout}>
                <LogOut aria-hidden />
                Disconnect
              </MenuItem>
            </MenuContent>
          </Menu>
        );
      }}
    </ConnectButton.Custom>
  );
}

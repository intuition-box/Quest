import { NavLink, NavLinkProps } from "react-router";

import { buttonVariants } from "@0xintuition/buildproof_ui";
import { type VariantProps } from "class-variance-authority";

import { cn } from "@/lib/misc";

interface NavigationButtonProps
  extends NavLinkProps, VariantProps<typeof buttonVariants> {
  disabled?: boolean;
}

const NavigationButton = ({
  variant,
  size,
  disabled,
  className,
  ...props
}: NavigationButtonProps) => {
  return (
    <NavLink
      aria-disabled={disabled}
      className={cn(buttonVariants({ variant, size, className }))}
      {...props}
    />
  );
};

export default NavigationButton;

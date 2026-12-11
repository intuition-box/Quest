/** Deterministic two-color gradient from an address: the same account always looks the same. */
const gradientOf = (address: string) => {
  const hue = parseInt(address.slice(2, 8), 16) % 360;
  return `linear-gradient(135deg, hsl(${hue} 70% 60%), hsl(${(hue + 60) % 360} 70% 40%))`;
};

/** Inline sits in a line of text; the others are Wave UI's avatar sizes. */
const SIZE = {
  inline: "size-4",
  xs: "size-5",
  default: "size-8",
  lg: "size-10",
} as const;

export interface AccountAvatarProps {
  /** The account, by address: its face is drawn from it. */
  address: string;
  size?: keyof typeof SIZE;
  /** A member wears the brand's ring. */
  member?: boolean;
  /** In a row of faces that overlap: a ring of the card's color parts it from the next one. */
  stacked?: boolean;
}

/**
 * An account's face: a gradient drawn from its address, the same everywhere
 * the account is shown. Decorative: the name or address beside it says who
 * it is.
 */
export function AccountAvatar({
  address,
  size = "default",
  member = false,
  stacked = false,
}: AccountAvatarProps) {
  const ring = member
    ? "ring-2 ring-primary"
    : stacked
      ? "ring-2 ring-surface"
      : "";
  return (
    <span
      aria-hidden
      className={`inline-block shrink-0 rounded-full ${SIZE[size]} ${ring}`}
      // computed at runtime from the address, so an inline style (CLAUDE.md)
      style={{ background: gradientOf(address) }}
    />
  );
}

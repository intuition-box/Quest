import { useEffect, useRef } from "react";
import { Link, useLocation, useParams } from "react-router";

const TABS = [
  { path: "overview", label: "Overview" },
  { path: "vote", label: "Vote" },
  { path: "details", label: "Details" },
  { path: "activity", label: "Activity" },
] as const;

/** Tabs of one quest page. */
export const QuestNavbar = () => {
  const { id } = useParams();
  const location = useLocation();
  const navRef = useRef<HTMLElement>(null);

  // On narrow screens, keep the current tab in view.
  useEffect(() => {
    navRef.current
      ?.querySelector('a[aria-current="page"]')
      ?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [location.pathname]);

  return (
    <nav
      ref={navRef}
      aria-label="Quest sections"
      className="inline-flex max-w-full [scrollbar-width:none] gap-1 overflow-x-auto rounded-full border border-edge bg-surface p-1 text-sm whitespace-nowrap [&::-webkit-scrollbar]:hidden"
    >
      {TABS.map((tab) => {
        const active = location.pathname.endsWith(`/${tab.path}`);
        return (
          <Link
            key={tab.path}
            to={`/app/quest/${id}/${tab.path}`}
            aria-current={active ? "page" : undefined}
            className={`rounded-full px-4 py-1.5 motion-color ${
              active
                ? "bg-selected text-white"
                : "text-muted hover:bg-highlighted hover:text-contrast"
            }`}
          >
            {tab.label}
          </Link>
        );
      })}
    </nav>
  );
};

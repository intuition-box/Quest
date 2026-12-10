import { Link, useRouteError } from "react-router";

import { Logomark } from "@intuition-box/ui/brand";
import { Button, buttonVariants } from "@waveso/ui/button";

import { DISCORD_URL } from "@/lib/constants";
import logger from "@/lib/logger";
import { cn } from "@/lib/misc";
import { PATHS } from "@/lib/paths";

function ErrorPageTitle({
  statusCode,
  title,
}: {
  statusCode?: number;
  title?: string;
}) {
  if (!title) return <Logomark size={56} className="mb-4 text-muted" />;
  return (
    <h1
      className={cn(
        "text-4xl font-medium text-contrast",
        statusCode && "sm:text-6xl",
      )}
    >
      {title}
    </h1>
  );
}

export interface ErrorPageProps {
  /** The root's own error page, whose way out is home rather than a reload. */
  isAtRoot?: boolean;
  routeName: string;
  statusCode?: number;
  title?: string;
  description?: string;
}

export function ErrorPage({
  isAtRoot,
  routeName,
  statusCode,
  title,
  description,
}: ErrorPageProps) {
  const error = useRouteError();
  logger(`ERROR BOUNDARY (${routeName}):`, error);

  const lines = description
    ? description.split("\n")
    : [
        "Something went wrong on our side. Refresh the page, or come back in a moment.",
      ];

  return (
    <div className="flex min-h-svh w-full items-center justify-center gap-12 p-6 max-lg:flex-col-reverse max-lg:gap-2">
      <div
        className={cn(
          "flex max-w-125 flex-col gap-2 max-lg:items-center max-lg:text-center max-sm:gap-6",
          !statusCode && "items-center gap-4 text-center",
        )}
      >
        <ErrorPageTitle statusCode={statusCode} title={title} />
        <div className="flex flex-col max-lg:text-center">
          {lines.map((line) => (
            <p
              key={line}
              className={cn("text-muted", statusCode ? "text-base" : "text-xl")}
            >
              {line}
            </p>
          ))}
        </div>
        <div className="mt-5 flex gap-6 max-sm:w-full max-sm:flex-col">
          {isAtRoot ? (
            // a link that looks like a button: Wave UI's Button would make it role="button"
            <Link to={PATHS.ROOT} className={buttonVariants({ size: "lg" })}>
              Back to home
            </Link>
          ) : (
            <Button size="lg" onClick={() => window.location.reload()}>
              Refresh
            </Button>
          )}
          <a
            href={DISCORD_URL}
            target="_blank"
            rel="noreferrer"
            className={buttonVariants({ variant: "ghost", size: "lg" })}
          >
            Ask on Discord
          </a>
        </div>
      </div>
      {statusCode && (
        <p className="text-7xl font-bold text-contrast sm:text-9xl">
          {statusCode}
        </p>
      )}
    </div>
  );
}

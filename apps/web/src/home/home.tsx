import { useState } from "react";
import { Link } from "react-router";

import { Logomark } from "@intuition-box/ui/brand";
import { Badge } from "@waveso/ui/badge";
import { buttonVariants } from "@waveso/ui/button";
import { Card, CardDescription, CardHeader, CardTitle } from "@waveso/ui/card";
import { Input } from "@waveso/ui/input";
import { Skeleton } from "@waveso/ui/skeleton";
import { ToggleGroup, ToggleGroupItem } from "@waveso/ui/toggle-group";
import { ArrowRight, Plus } from "lucide-react";

import { OnboardingBanner } from "@/onboarding/onboarding-banner";
import { QuestCard } from "@/quests/quest-card";
import { useQuests, type Quest } from "@/quests/use-quests";

type Filter = "all" | Quest["status"];

const FILTERS: { value: Filter; label: string }[] = [
  { value: "all", label: "All" },
  { value: "ongoing", label: "Live" },
  { value: "upcoming", label: "Upcoming" },
  { value: "past", label: "Ended" },
  { value: "proposed", label: "Proposals" },
];

const isFilter = (value: unknown): value is Filter =>
  FILTERS.some((f) => f.value === value);

const HOW = [
  {
    title: "One quest a week",
    body: "A new quest goes live every week, with $250 for three winners. Anyone in the Intuition.box community can take it on.",
  },
  {
    title: "Submit and vote",
    body: "Link your work before the week ends. Every entry is a claim on the Intuition graph, and members vote on the entries to pick the winners.",
  },
  {
    title: "Propose the next one",
    body: "The first two quests come from the team. From the third on, the community proposes the quests and votes on what runs next.",
  },
];

export function Home() {
  const [filter, setFilter] = useState<Filter>("all");
  const [search, setSearch] = useState("");

  const { quests, isLoading: isLoadingQuests, error } = useQuests();

  const q = search.toLowerCase();
  // Proposals live on their own page; the grid shows them only when asked.
  const visible = quests.filter(
    (quest) =>
      (filter === "all"
        ? quest.status !== "proposed"
        : quest.status === filter) &&
      (quest.title.toLowerCase().includes(q) ||
        quest.description.toLowerCase().includes(q)),
  );
  const loading = isLoadingQuests;

  return (
    <div className="w-full pb-16">
      <Hero />
      <OnboardingBanner />

      <section className="mt-12" aria-labelledby="quests-title">
        <div className="flex flex-col gap-4 @4xl:flex-row @4xl:items-end @4xl:justify-between">
          <h2
            id="quests-title"
            className="text-2xl font-semibold tracking-tight text-contrast"
          >
            Quests
          </h2>
          <div className="flex flex-col gap-3 @2xl:flex-row @2xl:items-center">
            <ToggleGroup
              aria-label="Filter quests by status"
              size="sm"
              // five filters are wider than a phone: they wrap instead of overflowing
              className="max-w-full flex-wrap"
              value={[filter]}
              // pressing the current filter again would leave none: it stays on
              onValueChange={([next]) => {
                if (isFilter(next)) setFilter(next);
              }}
            >
              {FILTERS.map((f) => (
                <ToggleGroupItem key={f.value} value={f.value}>
                  {f.label}
                </ToggleGroupItem>
              ))}
            </ToggleGroup>
            <div className="@2xl:w-64">
              <Input
                type="search"
                placeholder="Search quests…"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                aria-label="Search quests"
              />
            </div>
          </div>
        </div>

        <div className="mt-6">
          {loading ? (
            <div className="grid gap-5 @xl:grid-cols-2 @4xl:grid-cols-3">
              {[0, 1, 2].map((i) => (
                <Skeleton key={i} className="h-80 rounded-lg" />
              ))}
            </div>
          ) : error ? (
            <Empty
              title="Quests couldn’t be loaded"
              body="Check your connection and refresh the page."
            />
          ) : quests.length === 0 ? (
            <Empty
              title="The first quest is coming"
              body="The first quest goes live in December. It will appear here as soon as it is scheduled."
            />
          ) : filter === "all" && visible.length === 0 && !search ? (
            <Empty
              title="No quest scheduled yet"
              body="Proposals are open: vote for the one you want to see next."
              action={{ to: "/app/proposals", label: "See the proposals" }}
            />
          ) : visible.length === 0 ? (
            <Empty
              title="No quest matches"
              body="Try another filter or search term."
            />
          ) : (
            <div className="grid gap-5 @xl:grid-cols-2 @4xl:grid-cols-3">
              {visible.map((quest) => (
                <Link
                  key={quest.id}
                  to={`/app/quest/${quest.id}/overview`}
                  className="block rounded-lg focus-visible:ring-3 focus-visible:ring-focus/50 focus-visible:outline-hidden"
                >
                  <QuestCard quest={quest} />
                </Link>
              ))}
              {!search && <ProposeCard />}
            </div>
          )}
        </div>
      </section>
    </div>
  );
}

/** Last card of the grid: invites anyone to propose the next quest. */
function ProposeCard() {
  return (
    <Link
      to="/app/propose"
      className="group relative isolate flex min-h-80 flex-col justify-between overflow-hidden rounded-lg border border-dashed border-primary/40 bg-primary/5 p-6 motion-color hover:border-primary/70 hover:bg-primary/10 focus-visible:ring-3 focus-visible:ring-focus/50 focus-visible:outline-hidden md:p-7"
    >
      <div
        aria-hidden
        className="pointer-events-none absolute -top-24 -right-24 -z-10 size-72 rounded-full bg-accent/20 blur-3xl"
      />
      <span className="grid size-14 place-items-center rounded-lg bg-primary text-white shadow-md motion-safe:transition-transform motion-safe:duration-(--duration-sm) motion-safe:ease-(--ease) motion-safe:group-hover:scale-105">
        <Plus aria-hidden className="size-7" />
      </span>
      <div className="mt-10">
        <h3 className="text-2xl font-semibold tracking-tight text-contrast md:text-3xl">
          Propose the next quest
        </h3>
        <p className="mt-3 max-w-sm text-base leading-relaxed text-muted">
          From quest 3 on, the community decides. Link a brief, members vote,
          and the most supported proposal runs next, with $250 for three
          winners.
        </p>
        {/* the whole card is the link: this only looks like its button */}
        <span className={buttonVariants({ className: "mt-6" })}>
          Propose a quest
          <ArrowRight
            aria-hidden
            className="motion-safe:transition-transform motion-safe:duration-(--duration-sm) motion-safe:ease-(--ease) motion-safe:group-hover:translate-x-0.5"
          />
        </span>
      </div>
    </Link>
  );
}

function Hero() {
  return (
    <header className="relative isolate">
      <div
        aria-hidden
        className="pointer-events-none absolute inset-x-0 -top-24 -z-10 h-225 bg-hero-glow-mint mask-b-from-55%"
      />
      <div className="mx-auto max-w-3xl pt-10 text-center md:pt-16">
        <Logomark size={44} className="mx-auto text-contrast" />
        <h1 className="mt-6 ib-title pb-2 text-5xl leading-tight font-bold tracking-tight md:text-6xl">
          Intuition.box Quest
        </h1>
        <p className="mx-auto mt-3 max-w-xl text-lg leading-relaxed text-muted">
          One quest every week, $250 for three winners. Take it on, and let the
          community decide who wins.
        </p>
        <div className="mt-6 flex flex-wrap justify-center gap-3">
          {/* links that look like buttons: Wave UI's Button would make them role="button" */}
          <a href="#quests-title" className={buttonVariants({ size: "lg" })}>
            See the quests
          </a>
          <Link
            to="/app/propose"
            className={buttonVariants({ size: "lg", variant: "outline" })}
          >
            Propose a quest
          </Link>
        </div>
      </div>

      <ol className="mx-auto mt-10 grid max-w-4xl gap-4 @3xl:grid-cols-3">
        {HOW.map((step, i) => (
          <Card key={step.title} size="sm" render={<li />}>
            <CardHeader>
              <Badge>{i + 1}</Badge>
              <CardTitle
                render={({ children, ...props }) => (
                  <h3 {...props}>{children}</h3>
                )}
              >
                {step.title}
              </CardTitle>
              <CardDescription>{step.body}</CardDescription>
            </CardHeader>
          </Card>
        ))}
      </ol>
    </header>
  );
}

function Empty({
  title,
  body,
  action,
}: {
  title: string;
  body: string;
  action?: { to: string; label: string };
}) {
  return (
    <div className="rounded-lg border border-dashed border-edge px-6 py-14 text-center">
      <p className="text-lg font-semibold text-contrast">{title}</p>
      <p className="mt-1 text-sm text-muted">{body}</p>
      {action && (
        <Link
          to={action.to}
          className={buttonVariants({ variant: "outline", className: "mt-4" })}
        >
          {action.label}
        </Link>
      )}
    </div>
  );
}

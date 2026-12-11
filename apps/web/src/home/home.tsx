import { ChangeEvent, useState } from "react";
import { Link } from "react-router";

import { Input } from "@0xintuition/buildproof_ui";
import { Logomark } from "@intuition-box/ui/brand";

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
        <div className="flex flex-col gap-4 md:flex-row md:items-end md:justify-between">
          <h2
            id="quests-title"
            className="text-2xl font-semibold tracking-tight text-white"
          >
            Quests
          </h2>
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
            <div
              className="flex rounded-full border border-white/10 bg-ib-card p-1"
              role="radiogroup"
              aria-label="Filter quests by status"
            >
              {FILTERS.map((f) => (
                <button
                  key={f.value}
                  type="button"
                  role="radio"
                  aria-checked={filter === f.value}
                  onClick={() => setFilter(f.value)}
                  className={`rounded-full px-3.5 py-1.5 text-sm transition-colors ${
                    filter === f.value
                      ? "bg-white/10 text-white"
                      : "text-white/55 hover:text-white"
                  }`}
                >
                  {f.label}
                </button>
              ))}
            </div>
            <div className="sm:w-64">
              <Input
                type="search"
                placeholder="Search quests…"
                value={search}
                onChange={(e: ChangeEvent<HTMLInputElement>) =>
                  setSearch(e.target.value)
                }
                aria-label="Search quests"
              />
            </div>
          </div>
        </div>

        <div className="mt-6">
          {loading ? (
            <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
              {[0, 1, 2].map((i) => (
                <div
                  key={i}
                  className="h-80 animate-pulse rounded-2xl border border-white/10 bg-ib-card"
                />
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
            <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
              {visible.map((quest) => (
                <Link
                  key={quest.id}
                  to={`/app/quest/${quest.id}/overview`}
                  className="block rounded-2xl focus-visible:ring-2 focus-visible:ring-ib-brand/60 focus-visible:outline-hidden"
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
      className="group relative isolate flex min-h-80 flex-col justify-between overflow-hidden rounded-2xl border border-dashed border-ib-brand/35 bg-ib-brand/[0.04] p-6 transition-colors hover:border-ib-brand/70 hover:bg-ib-brand/[0.08] focus-visible:ring-2 focus-visible:ring-ib-brand/60 focus-visible:outline-hidden md:p-7"
    >
      <div
        aria-hidden
        className="pointer-events-none absolute -top-24 -right-24 -z-10 h-72 w-72 rounded-full bg-ib-brand/20 blur-3xl transition-opacity group-hover:opacity-80"
      />
      <span className="grid h-14 w-14 place-items-center rounded-2xl bg-ib-brand text-ib-brand-dark shadow-lg shadow-ib-brand/20 transition-transform group-hover:scale-105">
        <svg
          aria-hidden
          viewBox="0 0 24 24"
          className="h-7 w-7"
          fill="none"
          stroke="currentColor"
          strokeWidth="2.2"
          strokeLinecap="round"
        >
          <path d="M12 5v14M5 12h14" />
        </svg>
      </span>
      <div className="mt-10">
        <h3 className="text-2xl font-semibold tracking-tight text-white md:text-[28px]">
          Propose the next quest
        </h3>
        <p className="mt-3 max-w-[38ch] text-[15px] leading-relaxed text-ib-text">
          From quest 3 on, the community decides. Link a brief, members vote,
          and the most supported proposal runs next, with $250 for three
          winners.
        </p>
        <span className="mt-6 inline-flex items-center gap-2 rounded-full bg-ib-brand px-5 py-2.5 text-sm font-medium text-ib-brand-dark transition-colors group-hover:bg-ib-brand/85">
          Propose a quest
          <span
            aria-hidden
            className="transition-transform group-hover:translate-x-0.5"
          >
            →
          </span>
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
        className="pointer-events-none absolute inset-x-0 -top-24 -z-10 h-[900px] bg-hero-glow-mint [mask-image:linear-gradient(to_bottom,black_55%,transparent)]"
      />
      <div className="mx-auto max-w-3xl pt-10 text-center md:pt-16">
        <Logomark size={44} className="mx-auto text-white" />
        <h1 className="mt-6 ib-title pb-2 text-5xl leading-tight font-bold tracking-tight md:text-6xl">
          Intuition.box Quest
        </h1>
        <p className="mx-auto mt-3 max-w-xl text-lg leading-relaxed text-ib-text">
          One quest every week, $250 for three winners. Take it on, and let the
          community decide who wins.
        </p>
        <div className="mt-6 flex flex-wrap justify-center gap-3">
          <a
            href="#quests-title"
            className="rounded-full bg-ib-brand px-5 py-2.5 text-sm font-medium text-ib-brand-dark transition-colors hover:bg-ib-brand/85"
          >
            See the quests
          </a>
          <Link
            to="/app/propose"
            className="rounded-full border border-white/15 px-5 py-2.5 text-sm font-medium text-white transition-colors hover:bg-white/5"
          >
            Propose a quest
          </Link>
        </div>
      </div>

      <ol className="mx-auto mt-10 grid max-w-4xl gap-4 md:grid-cols-3">
        {HOW.map((step, i) => (
          <li
            key={step.title}
            className="rounded-2xl border border-white/10 bg-ib-card/80 p-5 backdrop-blur"
          >
            <span className="grid h-7 w-7 place-items-center rounded-full bg-ib-brand/10 text-sm font-semibold text-ib-brand">
              {i + 1}
            </span>
            <h3 className="mt-3 font-semibold text-white">{step.title}</h3>
            <p className="mt-1 text-sm leading-relaxed text-ib-text">
              {step.body}
            </p>
          </li>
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
    <div className="rounded-2xl border border-dashed border-white/10 px-6 py-14 text-center">
      <p className="text-lg font-semibold text-white">{title}</p>
      <p className="mt-1 text-sm text-ib-text">{body}</p>
      {action && (
        <Link
          to={action.to}
          className="mt-4 inline-flex rounded-full border border-white/15 px-4 py-2 text-sm text-white hover:bg-white/5"
        >
          {action.label}
        </Link>
      )}
    </div>
  );
}

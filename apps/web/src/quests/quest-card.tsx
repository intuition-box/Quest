import type { Quest } from "./use-quests";

const STATUS: Record<Quest["status"], { label: string; cls: string }> = {
  ongoing: {
    label: "Live",
    cls: "border-ib-brand/40 bg-ib-brand/10 text-ib-brand",
  },
  upcoming: {
    label: "Upcoming",
    cls: "border-ib-teal/40 bg-ib-teal/10 text-ib-teal",
  },
  past: { label: "Ended", cls: "border-white/15 bg-white/5 text-white/60" },
  proposed: {
    label: "Proposal",
    cls: "border-ib-lilac/40 bg-ib-lilac/10 text-ib-lilac",
  },
};

const formatDate = (value: string, timeZone?: string) => {
  const d = new Date(value);
  return Number.isNaN(d.getTime())
    ? value
    : d.toLocaleDateString(undefined, {
        day: "numeric",
        month: "short",
        timeZone,
      });
};

/** One quest in the list: image, status, title, reward and dates. */
export function QuestCard({ quest }: { quest: Quest }) {
  const status = STATUS[quest.status];
  const isDefaultImage = quest.imgSrc.startsWith("/brand/");

  return (
    <div className="group flex h-full flex-col overflow-hidden rounded-2xl border border-white/10 bg-ib-card transition-colors hover:border-ib-brand/40">
      <div className="relative aspect-[16/9] overflow-hidden bg-ib-black">
        {isDefaultImage ? (
          <div className="absolute inset-0 grid place-items-center bg-hero-glow-mint [background-position:50%_-600px,50%_-160px]">
            <img src={quest.imgSrc} alt="" className="h-14 w-14 rounded-xl" />
          </div>
        ) : (
          <img
            src={quest.imgSrc}
            alt=""
            className="h-full w-full object-cover transition-transform duration-500 group-hover:scale-[1.03]"
          />
        )}
        <span
          className={`absolute top-3 left-3 inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-medium backdrop-blur ${status.cls}`}
        >
          {quest.status === "ongoing" && (
            <span className="h-1.5 w-1.5 rounded-full bg-ib-brand motion-safe:animate-pulse" />
          )}
          {status.label}
        </span>
      </div>

      <div className="flex flex-1 flex-col gap-2 p-5">
        <h3 className="text-lg leading-snug font-semibold tracking-tight text-white">
          {quest.title}
        </h3>
        <p className="line-clamp-3 text-sm leading-relaxed text-ib-text">
          {quest.description}
        </p>
        <div className="mt-auto flex items-center justify-between gap-3 pt-4 text-sm">
          <span className="font-medium text-ib-brand">
            {quest.reward ||
              (quest.status === "proposed" ? "Open for votes" : "")}
          </span>
          {quest.startDate && (
            <span className="font-mono text-xs text-white/50 tabular-nums">
              {formatDate(quest.startDate, quest.timeZone)} →{" "}
              {formatDate(quest.endDate, quest.timeZone)}
            </span>
          )}
        </div>
      </div>
    </div>
  );
}

import type { ScheduleBlocker } from "@intuition-box/core/quests/schedule";

import { shortAddress } from "@/components/account-picker";

const day = (seconds: number) =>
  new Date(seconds * 1000).toLocaleDateString(undefined, {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  });

/**
 * The other admins still holding a later schedule of the quest (ADR 0075):
 * the new dates do not count until each redeems it.
 */
export function ScheduleBlockers({
  blockers,
}: {
  blockers: ScheduleBlocker[];
}) {
  if (blockers.length === 0) return null;
  return (
    <div role="alert" className="space-y-1 text-sm text-ib-orange">
      {blockers.map((b) => (
        <p key={b.tripleId}>
          <span className="font-mono" title={b.admin}>
            {shortAddress(b.admin)}
          </span>{" "}
          still holds {b.schedule === "starts-on" ? "a start" : "an end"} on{" "}
          {day(b.seconds)}: ask them to redeem it.
        </p>
      ))}
    </div>
  );
}

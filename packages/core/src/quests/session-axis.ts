/**
 * The time axis of a quest's session, shared by the charts of its Overview so
 * they line up. Pure, no React.
 *
 * A running quest: what has happened takes most of the width, and the days
 * still to come are squeezed on the right, so the reader sees both the detail
 * so far and how long is left. Two linear scales that meet at "now". An ended
 * quest, or one nearly over, has one linear scale over the whole session.
 */

export const HOUR = 60 * 60 * 1000;
export const DAY = 24 * HOUR;
/** While the quest runs, the time elapsed fills this part of the width; the days to come share the rest. */
export const ELAPSED_WIDTH = 0.8;
/** Steps aimed for on the detailed part: the hour step is the smallest that stays under it. */
const MAX_STEPS = 9;

const MINUTE = 60 * 1000;
/** The steps a zoomed axis is cut in: the smallest that stays under MAX_STEPS. */
const ZOOM_STEPS = [1, 2, 5, 10, 15, 30]
  .map((m) => m * MINUTE)
  .concat([1, 2, 3, 6, 12].map((h) => h * HOUR));
/** The shortest timeframe the reader can zoom into. */
export const MIN_VIEW = 5 * MINUTE;

/** A timeframe the reader zoomed into, in milliseconds. */
export type AxisView = { from: number; to: number };

export type SessionAxis = {
  /** start of the first day shown: the days before the first activity, with nothing on them, are skipped */
  t0: number;
  /** the end of the session */
  t1: number;
  /** the present moment for a running quest (never less than an hour after `t0`) */
  tNow: number;
  /** whole days skipped before `t0` */
  skipped: number;
  /** the days to come are squeezed after "now" */
  squeezed: boolean;
  /** where the detailed part stops: now for a squeezed axis, the end otherwise */
  tDetail: number;
  /** the detailed part is cut in steps of this many hours; undefined when it is cut in days */
  hourStep: number | undefined;
  /** the length of one step of the detailed part */
  stepMs: number;
  /** the instants where a step of the detailed part begins, from `t0` */
  steps: number[];
  /** the instants where a day to come begins, on the squeezed part */
  ahead: number[];
  /** what is left of the session, in words; empty when the axis is not squeezed */
  toGo: string;
  /** the start of the first day of the session shown: days are counted from it, whatever the zoom */
  origin: number;
  /** the reader zoomed into a timeframe: `t0` and `t1` are its bounds, nothing is squeezed */
  zoomed: boolean;
  /** position of an instant on the axis, 0 (left) to 1 (right); outside 0 to 1 for an instant outside a zoomed axis */
  frac: (t: number) => number;
  /** the instant at a position on the axis, 0 (left) to 1 (right) */
  invert: (f: number) => number;
};

export function sessionAxis({
  start,
  end,
  now,
  firstActivity,
  view,
}: {
  start: Date;
  end: Date;
  now: Date;
  firstActivity?: Date;
  /** a timeframe to zoom into: one linear scale over it */
  view?: AxisView | null;
}): SessionAxis {
  const skipped = firstActivity
    ? Math.max(0, Math.floor((firstActivity.getTime() - start.getTime()) / DAY))
    : 0;
  const origin = start.getTime() + skipped * DAY;
  if (view) {
    const t0 = view.from;
    const t1 = Math.max(view.to, t0 + 1);
    const stepMs = ZOOM_STEPS.find((ms) => (t1 - t0) / ms <= MAX_STEPS) ?? DAY;
    const steps: number[] = [];
    // steps on round instants, counted from the start of the first day
    for (
      let t = origin + Math.ceil((t0 - origin) / stepMs) * stepMs;
      t < t1;
      t += stepMs
    )
      steps.push(t);
    return {
      t0,
      t1,
      tNow: now.getTime(),
      skipped,
      squeezed: false,
      tDetail: t1,
      hourStep: stepMs < DAY ? stepMs / HOUR : undefined,
      stepMs,
      steps,
      ahead: [],
      toGo: "",
      origin,
      zoomed: true,
      frac: (t) => (t - t0) / (t1 - t0),
      invert: (f) => t0 + f * (t1 - t0),
    };
  }
  const t0 = origin;
  const t1 = Math.max(end.getTime(), t0 + 1);
  const running = now.getTime() < end.getTime();
  const tNow = Math.max(now.getTime(), t0 + HOUR);
  const squeezed =
    running && tNow < t1 && (tNow - t0) / (t1 - t0) < ELAPSED_WIDTH;
  const tDetail = squeezed ? tNow : t1;
  const hourStep = [1, 2, 3, 6, 12].find(
    (h) => (tDetail - t0) / (h * HOUR) <= MAX_STEPS,
  );
  const stepMs = hourStep ? hourStep * HOUR : DAY;
  const steps: number[] = [];
  for (let t = t0; t < tDetail; t += stepMs) steps.push(t);
  const ahead: number[] = [];
  if (squeezed) for (let t = t0; t < t1; t += DAY) if (t > tNow) ahead.push(t);
  const left = t1 - tNow;
  const toGo = !squeezed
    ? ""
    : left >= DAY
      ? `${Math.ceil(left / DAY)} days to go`
      : `${Math.max(1, Math.ceil(left / HOUR))} h to go`;
  const frac = (t: number) => {
    const c = Math.min(Math.max(t, t0), t1);
    if (!squeezed) return (c - t0) / (t1 - t0);
    return c <= tNow
      ? ((c - t0) / (tNow - t0)) * ELAPSED_WIDTH
      : ELAPSED_WIDTH + ((c - tNow) / (t1 - tNow)) * (1 - ELAPSED_WIDTH);
  };
  const invert = (f: number) => {
    const c = Math.min(Math.max(f, 0), 1);
    if (!squeezed) return t0 + c * (t1 - t0);
    return c <= ELAPSED_WIDTH
      ? t0 + (c / ELAPSED_WIDTH) * (tNow - t0)
      : tNow + ((c - ELAPSED_WIDTH) / (1 - ELAPSED_WIDTH)) * (t1 - tNow);
  };
  return {
    t0,
    t1,
    tNow,
    skipped,
    squeezed,
    tDetail,
    hourStep,
    stepMs,
    steps,
    ahead,
    toGo,
    origin,
    zoomed: false,
    frac,
    invert,
  };
}

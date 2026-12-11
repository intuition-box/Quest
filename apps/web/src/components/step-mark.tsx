import { Spinner } from "@waveso/ui/spinner";
import { Check, Circle, Minus, X, type LucideIcon } from "lucide-react";

/** Where a step stands: to do, running, done, failed, or not run. */
export type StepState = "todo" | "running" | "done" | "failed" | "skipped";

const MARK: Record<
  Exclude<StepState, "running">,
  { Icon: LucideIcon; tone: string }
> = {
  todo: { Icon: Circle, tone: "text-subtle" },
  done: { Icon: Check, tone: "text-primary" },
  failed: { Icon: X, tone: "text-danger" },
  skipped: { Icon: Minus, tone: "text-subtle" },
};

export interface StepMarkProps {
  state: StepState;
  /** A step inside another step: a size smaller. */
  nested?: boolean;
}

/**
 * The mark before a step in a list of steps: a ring to do, Wave UI's spinner
 * while it runs, a check once done, a cross if it failed, a bar if it didn't
 * run. Only a picture: the list says where the step stands in words.
 */
export function StepMark({ state, nested = false }: StepMarkProps) {
  const size = nested ? "size-3.5" : "size-4";
  if (state === "running")
    return <Spinner aria-hidden className={`${size} text-contrast`} />;
  const { Icon, tone } = MARK[state];
  return <Icon aria-hidden className={`${size} shrink-0 ${tone}`} />;
}

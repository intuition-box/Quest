import { useEffect } from "react";
import { useNavigate, useSearchParams } from "react-router";

import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@waveso/ui/dialog";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@waveso/ui/select";

import { NominateForm } from "@/members/nominate-form";
import { ProposeQuestForm } from "@/quests/propose-quest-form";
import { SubmitEntry } from "@/quests/submit-entry";

import {
  COMPOSER_PARAM as PARAM,
  COMPOSER_QUEST_PARAM as QUEST_PARAM,
  type ComposerType,
} from "./use-composer-href";

const TYPES: { value: ComposerType; label: string }[] = [
  { value: "quest", label: "Quest proposal" },
  { value: "member", label: "Nomination" },
  { value: "entry", label: "Entry" },
];

const isComposerType = (value: unknown): value is ComposerType =>
  TYPES.some((t) => t.value === value);

/** Typing in a field, where `C` is a letter and not a shortcut. */
const isTyping = (target: EventTarget | null) =>
  target instanceof HTMLElement &&
  (target.isContentEditable ||
    ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName));

/**
 * The one editor that creates everything the DAO has: a quest proposal, a
 * nomination, an entry. It opens over the current page from `?new=<type>`,
 * so the New button, a link in Discord and `C` all open it, and the browser's
 * back button closes it. Picking another type swaps the form.
 */
export function Composer() {
  const [params, setParams] = useSearchParams();
  const navigate = useNavigate();
  const open = params.get(PARAM);
  const type = isComposerType(open) ? open : null;
  const quest = params.get(QUEST_PARAM) ?? undefined;

  const show = (next: ComposerType | null) =>
    setParams(
      (prev) => {
        const p = new URLSearchParams(prev);
        if (next) p.set(PARAM, next);
        else {
          p.delete(PARAM);
          p.delete(QUEST_PARAM);
        }
        return p;
      },
      // switching type replaces the entry; opening and closing add one, so back closes
      { replace: !!type && !!next, preventScrollReset: true },
    );

  // `C` opens it from anywhere, as in Linear
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "c" || e.metaKey || e.ctrlKey || e.altKey) return;
      if (isTyping(e.target) || e.defaultPrevented) return;
      // not over the composer itself or another dialog
      if (document.querySelector('[role="dialog"]')) return;
      e.preventDefault();
      setParams(
        (prev) => {
          const p = new URLSearchParams(prev);
          p.set(PARAM, "quest");
          return p;
        },
        { preventScrollReset: true },
      );
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [setParams]);

  return (
    <Dialog open={type !== null} onOpenChange={(next) => !next && show(null)}>
      <DialogContent className="max-h-[90vh] max-w-xl overflow-y-auto">
        <DialogHeader className="flex-row items-center gap-3">
          <DialogTitle>New</DialogTitle>
          <Select
            items={TYPES}
            value={type}
            onValueChange={(next) => {
              if (isComposerType(next)) show(next);
            }}
          >
            <SelectTrigger size="sm" aria-label="What to create">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {TYPES.map((t) => (
                <SelectItem key={t.value} value={t.value}>
                  {t.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </DialogHeader>
        {type === "quest" && (
          // the new quest's page replaces the one under the composer
          <ProposeQuestForm
            onPublished={(id) => void navigate(`/quests/${id}/details`)}
          />
        )}
        {type === "member" && <NominateForm />}
        {type === "entry" && <SubmitEntry key={quest} questId={quest} />}
      </DialogContent>
    </Dialog>
  );
}

import { useState, type FormEvent } from "react";

import { useQueryClient } from "@tanstack/react-query";
import { Input } from "@waveso/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@waveso/ui/select";
import { Textarea } from "@waveso/ui/textarea";
import type { Hex } from "viem";

import { Field, SubmitButton, TX_NOTE, TxError } from "@/components/forms";
import { useTxAction } from "@/components/use-tx-action";
import { refreshAfterTx } from "@/intuition/indexer";
import { isHttpUrl } from "@/lib/is-http-url";

import { useQuestWrites } from "./ontology";
import { useQuests } from "./use-quests";

export interface SubmitEntryProps {
  /** The quest the composer was opened from; without one, the person picks a live quest. */
  questId?: string;
}

/**
 * Submit an entry to a live quest: a URL atom for the deliverable, claimed as
 * (entry, "best of", quest). Shown in the composer.
 */
export function SubmitEntry({ questId }: SubmitEntryProps) {
  const queryClient = useQueryClient();
  const { submitEntry, lastHash } = useQuestWrites();
  const { state, run, authenticated, reset } = useTxAction();
  const { quests, isLoading } = useQuests();
  const live = quests.filter((q) => q.status === "ongoing");

  const [picked, setPicked] = useState(questId);
  const [name, setName] = useState("");
  const [url, setUrl] = useState("");
  const [description, setDescription] = useState("");

  // the quest asked for, if it is live, or the only live one
  const quest =
    live.find((q) => q.id === picked) ?? (live.length === 1 ? live[0] : null);

  const urlError =
    url && !isHttpUrl(url) ? "Enter a full link, starting with https://" : "";
  const valid = !!quest && name.trim().length > 2 && isHttpUrl(url);

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (!valid || !quest) return;
    void run(async () => {
      // a quest's id is its atom's bytes32 term ID, a hex string
      await submitEntry(quest.id as Hex, {
        name: name.trim(),
        url: url.trim(),
        description: description.trim() || undefined,
      });
      setName("");
      setUrl("");
      setDescription("");
      // refresh the lists once the indexer has the new entry
      void refreshAfterTx(queryClient, [lastHash()]);
    });
  };

  if (state.kind === "done") {
    return (
      <div className="rounded-lg border border-primary/30 bg-primary/10 p-4 text-sm text-contrast">
        <p className="font-medium text-primary">Your entry is in.</p>
        <p className="mt-1 text-muted">
          It appears on the quest as soon as the graph has indexed it, usually
          within seconds. Members can now vote on it.
        </p>
        <button
          type="button"
          onClick={reset}
          className="mt-3 text-sm text-muted underline-offset-4 hover:text-contrast hover:underline"
        >
          Submit another entry
        </button>
      </div>
    );
  }

  if (!isLoading && live.length === 0) {
    return (
      <p className="text-sm text-muted">
        No quest is live right now. Entries open when the next quest starts.
      </p>
    );
  }

  return (
    <form onSubmit={onSubmit} className="space-y-5">
      <p className="text-sm leading-relaxed text-muted">
        Link your work. Your entry becomes a claim on the Intuition graph that
        members vote on.
      </p>
      <Field id="e-quest" label="Quest">
        <Select
          items={live.map((q) => ({ value: q.id, label: q.title }))}
          value={quest?.id ?? null}
          onValueChange={(next) => next && setPicked(next)}
        >
          <SelectTrigger id="e-quest" className="w-full">
            <SelectValue
              placeholder={isLoading ? "Loading…" : "Choose a live quest"}
            />
          </SelectTrigger>
          <SelectContent>
            {live.map((q) => (
              <SelectItem key={q.id} value={q.id}>
                {q.title}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </Field>
      <Field id="e-name" label="Entry title">
        <Input
          id="e-name"
          value={name}
          onChange={(e) => setName(e.target.value)}
          maxLength={80}
          required
        />
      </Field>
      <Field
        id="e-url"
        label="Link"
        hint={urlError || "Your PR, video, article or doc."}
      >
        <Input
          id="e-url"
          type="url"
          inputMode="url"
          placeholder="https://"
          value={url}
          onChange={(e) => setUrl(e.target.value)}
          aria-invalid={!!urlError}
          required
        />
      </Field>
      <Field id="e-desc" label="Short note (optional)" hint={TX_NOTE}>
        <Textarea
          rows={3}
          id="e-desc"
          value={description}
          onChange={(e) => setDescription(e.target.value)}
          maxLength={400}
        />
      </Field>
      {state.kind === "error" && <TxError message={state.message} />}
      <SubmitButton
        busy={state.kind === "busy"}
        authenticated={authenticated}
        disabled={authenticated && !valid}
      >
        Submit entry
      </SubmitButton>
    </form>
  );
}

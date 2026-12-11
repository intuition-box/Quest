import { useState, type FormEvent } from "react";

import { useQueryClient } from "@tanstack/react-query";
import { Input } from "@waveso/ui/input";
import { Textarea } from "@waveso/ui/textarea";
import type { Hex } from "viem";

import { Field, SubmitButton, TX_NOTE, TxError } from "@/components/forms";
import { useTxAction } from "@/components/use-tx-action";
import { refreshAfterTx } from "@/intuition/indexer";
import { isHttpUrl } from "@/lib/is-http-url";

import { useQuestWrites } from "./ontology";

/**
 * Submit an entry to a live quest: a URL atom for the deliverable, claimed as
 * (entry, "best of", quest).
 */
export function SubmitEntry({
  questId,
  questName,
}: {
  questId: string;
  questName: string;
}) {
  const queryClient = useQueryClient();
  const { submitEntry, lastHash } = useQuestWrites();
  const { state, run, authenticated, reset } = useTxAction();

  const [name, setName] = useState("");
  const [url, setUrl] = useState("");
  const [description, setDescription] = useState("");

  const urlError =
    url && !isHttpUrl(url) ? "Enter a full link, starting with https://" : "";
  const valid = name.trim().length > 2 && isHttpUrl(url);

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (!valid) return;
    void run(async () => {
      await submitEntry(questId as Hex, {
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
          It appears in the list below as soon as the graph has indexed it,
          usually within seconds. Members can now vote on it.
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

  return (
    <form
      onSubmit={onSubmit}
      className="space-y-4"
      aria-labelledby="submit-entry-title"
    >
      <div>
        <h2 id="submit-entry-title" className="text-xl font-bold text-contrast">
          Submit your entry
        </h2>
        <p className="mt-1 text-sm text-muted">
          Link your work for “{questName}”. Your entry becomes a claim on the
          Intuition graph that members vote on.
        </p>
      </div>
      <div className="grid gap-4 @2xl:grid-cols-2">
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
      </div>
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

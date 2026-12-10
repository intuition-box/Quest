import { useState, type FormEvent } from "react";

import { useQueryClient } from "@tanstack/react-query";
import type { Hex } from "viem";

import {
  Field,
  inputCls,
  isHttpUrl,
  SubmitButton,
  TX_NOTE,
  TxError,
  useTxAction,
} from "@/components/forms";
import { refreshAfterTx } from "@/intuition/indexer";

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
      <div className="rounded-xl border border-ib-brand/30 bg-ib-brand/10 p-4 text-sm text-white">
        <p className="font-medium text-ib-brand">Your entry is in.</p>
        <p className="mt-1 text-white/70">
          It appears in the list below as soon as the graph has indexed it,
          usually within seconds. Members can now vote on it.
        </p>
        <button
          type="button"
          onClick={reset}
          className="mt-3 text-sm text-white/70 underline-offset-4 hover:text-white hover:underline"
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
        <h2 id="submit-entry-title" className="text-xl font-bold text-white">
          Submit your entry
        </h2>
        <p className="mt-1 text-sm text-ib-text">
          Link your work for “{questName}”. Your entry becomes a claim on the
          Intuition graph that members vote on.
        </p>
      </div>
      <div className="grid gap-4 md:grid-cols-2">
        <Field id="e-name" label="Entry title">
          <input
            id="e-name"
            className={inputCls}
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
          <input
            id="e-url"
            type="url"
            inputMode="url"
            placeholder="https://"
            className={inputCls}
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            aria-invalid={!!urlError}
            required
          />
        </Field>
      </div>
      <Field id="e-desc" label="Short note (optional)" hint={TX_NOTE}>
        <textarea
          id="e-desc"
          className={`${inputCls} min-h-20 resize-y`}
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

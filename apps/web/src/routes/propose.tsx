import { useState, type FormEvent } from "react";
import { Link, useNavigate } from "react-router";

import {
  BEST_OF,
  QUEST_COLLECTION,
} from "@intuition-box/core/quests/constants";
import { useQueryClient } from "@tanstack/react-query";
import { Input } from "@waveso/ui/input";
import { Textarea } from "@waveso/ui/textarea";

import { Field, SubmitButton, TX_NOTE, TxError } from "@/components/forms";
import { useTxAction } from "@/components/use-tx-action";
import { refreshAfterTx } from "@/intuition/indexer";
import { isHttpUrl } from "@/lib/is-http-url";
import { useQuestWrites } from "@/quests/ontology";

/**
 * Anyone proposes a quest: a URL atom pointing to the brief, claimed as
 * (quest, "best of", "Intuition.box Quest"). Members then vote on proposals,
 * and admins schedule the next one.
 */
export default function ProposeQuest() {
  const navigate = useNavigate();
  const { proposeQuest, lastHash } = useQuestWrites();
  const queryClient = useQueryClient();
  const { state, run, authenticated } = useTxAction();

  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [url, setUrl] = useState("");
  const [image, setImage] = useState("");

  const urlError =
    url && !isHttpUrl(url) ? "Enter a full link, starting with https://" : "";
  const imageError =
    image && !isHttpUrl(image)
      ? "Enter a full link, starting with https://"
      : "";
  const valid =
    name.trim().length > 2 &&
    description.trim().length > 10 &&
    isHttpUrl(url) &&
    !imageError;

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (!valid) return;
    void run(async () => {
      const id = await proposeQuest({
        name: name.trim(),
        description: description.trim(),
        url: url.trim(),
        image: image.trim() || undefined,
      });
      // open the quest once the graph has it (the button stays busy meanwhile)
      await refreshAfterTx(queryClient, [lastHash()]);
      void navigate(`/app/quest/${id}/details`);
    });
  };

  return (
    <div className="mx-auto w-full max-w-2xl py-6">
      <h1 className="text-3xl font-semibold tracking-tight text-contrast">
        Propose a quest
      </h1>
      <p className="mt-2 max-w-prose text-base leading-relaxed text-muted">
        One quest runs every week, with $250 for three winners. Write the brief
        somewhere public (a GitHub issue, a Discord post, a doc), then add it
        here. Members vote on the proposals, and the most supported ones are
        scheduled next.
      </p>

      <form
        onSubmit={onSubmit}
        className="mt-8 space-y-5 rounded-lg border border-edge bg-surface p-5 md:p-6"
      >
        <Field
          id="q-name"
          label="Quest title"
          hint="Short and specific, e.g. “Give actionable feedback”."
        >
          <Input
            id="q-name"
            value={name}
            onChange={(e) => setName(e.target.value)}
            maxLength={80}
            required
          />
        </Field>

        <Field
          id="q-desc"
          label="What to do"
          hint="One or two sentences: the task, the deliverable, and why it helps the DAO."
        >
          <Textarea
            rows={4}
            id="q-desc"
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            maxLength={600}
            required
          />
        </Field>

        <Field
          id="q-url"
          label="Brief"
          hint={
            urlError ||
            "Link to the full brief: rules, deliverable, how entries are judged."
          }
        >
          <Input
            id="q-url"
            type="url"
            inputMode="url"
            placeholder="https://"
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            aria-invalid={!!urlError}
            required
          />
        </Field>

        <Field
          id="q-image"
          label="Cover image (optional)"
          hint={imageError || "A public image link."}
        >
          <Input
            id="q-image"
            type="url"
            inputMode="url"
            placeholder="https://"
            value={image}
            onChange={(e) => setImage(e.target.value)}
            aria-invalid={!!imageError}
          />
        </Field>

        <div className="rounded-lg border border-edge bg-surface p-4 text-sm text-muted">
          <p className="font-medium text-contrast">What gets published</p>
          <p className="mt-1 font-mono text-xs leading-relaxed text-muted">
            ({name.trim() || "your quest"}, {BEST_OF}, {QUEST_COLLECTION})
          </p>
          <p className="mt-2 text-xs leading-relaxed text-muted">{TX_NOTE}</p>
        </div>

        {state.kind === "error" && <TxError message={state.message} />}

        <div className="flex flex-wrap items-center gap-4">
          <SubmitButton
            busy={state.kind === "busy"}
            authenticated={authenticated}
            disabled={authenticated && !valid}
          >
            Publish the proposal
          </SubmitButton>
          <Link
            to="/app/proposals"
            className="text-sm text-muted hover:text-contrast"
          >
            See the proposals
          </Link>
        </div>
      </form>
    </div>
  );
}

# Quest

## Specs

Plans and design notes live in `spec/`, not at the repo root. This overrides the global
rule of saving `plan-<description>.md` in the current directory.

- `spec/brainstorm/<topic>.md`: ideas being explored, open points not settled.
- `spec/plan/<topic>.md`: decided, ready to build, being built or done.
- `spec/research/`: external research, reports in `reports/`, sourced notes in
  `research_notes/<report title>/`.
- `spec/adr/NNNN-<decision>.md`: one decision per file (context, decision, alternatives,
  consequences). Number them in order.

Add every new document to the index in `spec/README.md`, with its status. Move a brainstorm
to `plan/` once its open points are settled, and update its status when the work is done.

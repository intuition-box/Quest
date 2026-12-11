# Intuition.box Quest

One quest every week, $250 for three winners. Members take it on, and the community
decides who wins, on the Intuition graph.

Live: https://quest.dao.intuition.box · Explainer: https://explainer.dao.intuition.box

Forked from [BuildProof](https://github.com/intuition-box/BuildProof) (hackathon
voting on Intuition) and reworked for the Intuition.box Quest.

## How it works

The rule: one quest every week, $250 for three winners. The first two quests come from
the team (1. give actionable feedback, 2. implement one of those feedbacks in a PR).
From the third on, the community proposes the quests.

Everything is a claim on [Intuition](https://intuition.systems), with one predicate,
`best of`:

| Claim | Who | Meaning |
|---|---|---|
| `(quest, best of, Intuition.box Quest)` | anyone | a quest proposal, voted on like an entry |
| `(entry, best of, quest)` | anyone, while the quest is live | an entry; staking FOR / AGAINST is the vote |
| `(quest, starts_on / ends_on, YYYY-MM-DD)` | quest admins | schedules the quest |
| `(quest, total cash prize, amount)` | quest admins | the reward |
| `(account, is member of, intuition.box)` + a FOR stake from a quest admin | quest admins | membership: who counts for the winner split |

- Quests and entries are URL atoms (schema.org Things with a `url`): the quest's URL is
  its brief, the entry's URL is the deliverable.
- **Winner split:** only members' votes count, and each member's stakes on a quest's entries
  weigh 100% in total, whatever the amounts (AGAINST subtracts). The top 3 entries share
  the reward in proportion to these scores. The vote page has a perspective dropdown
  (Global, Intuition.box members, My current vote) that re-sorts the list, swaps its
  figures and pre-fills the sliders with that perspective's votes: a starting point the
  visitor adjusts and submits as their own vote.
  Code: `apps/web/src/quests/standings.ts`.
- Schedule and reward claims count only when a wallet in `VITE_QUEST_ADMINS` made them.
  A quest without one is a proposal.
- Pages: `/app/propose` (anyone), `/app/proposals` (vote on proposals),
  `/app/quest/:id` (brief, entry form while live, votes), `/app/schedule` (admins).

Test data: `cd packages/core && bun --env-file=../../apps/web/.env scripts/seed-testnet.ts` seeds testnet
from ten OWS wallets (see the script header).

Recommended setup for the test wallets: give each one **its own mnemonic** (`ows wallet create --name
trust-testing-account4`), so that its name alone selects its key. If you derive them from one shared
mnemonic instead, OWS signs at HD index 0 by default and every wallet signs as account 1 unless the
index is passed (`--index 3` for account 4). In that case keep nothing of value and no identity you
care about at index 0, and check the recovered signer before any transaction is sent (see "Test
wallets" in `CLAUDE.md`).

The labels live in `packages/core/src/quests/constants.ts`, the reads and writes in
`apps/web/src/quests/ontology.ts`.

## Repository

A small bun workspace:

| Path | What |
|---|---|
| `apps/web` | The app: React Router 8 on Vite 8, React 19, Wave UI on Tailwind CSS 4, wagmi / RainbowKit, rendered on the server |
| `packages/core` | The rules with no React (quests, delegation, Intuition), the deployments and the testnet scripts |
| `packages/ui` | intuition.box components on Wave UI, the brand marks, and `theme.css`, the brand on Wave UI's tokens |

The intuition.box brand (colors, Google Sans Flex, logomark) is in `packages/ui/src/theme.css`,
on Wave UI's tokens, and `packages/ui/src/brand.tsx`. `apps/web/src/globals.css` keeps the app's
own ib-* colors until step 7 of the foundation plan. Logos and icons are in `apps/web/public`.

## Run locally

You need bun 1.3 and Node 26 (see `.nvmrc`). bun installs the packages and starts the scripts. The
app's tools (React Router, Vitest, TypeScript) run on Node, and the testnet scripts in
`packages/core` run on bun.

```sh
bun install
cp .env.example apps/web/.env     # then fill it in (NODE_ENV=development, VITE_DEPLOY_ENV=development for testnet)
bun dev                           # http://localhost:8080
```

`bun run build` builds the app, `bun run typecheck` generates the route types and runs TypeScript.

## Deploy (Coolify)

- Build pack: **Dockerfile**, base directory `/`, Dockerfile location `/Dockerfile`. The image
  installs with bun and serves the app with Node 26.
- Port: **8080**.
- Domain: `https://quest.dao.intuition.box`.
- Environment variables: see [`.env.example`](./.env.example).
  - `VITE_*` are read at build time: mark them as **Build Variable**. They end up in the
    browser bundle, so never put a secret in them.
  - `VITE_QUEST_ADMINS` lists the wallets that schedule quests. Without it, every quest
    stays a proposal.
  - `INTUITION_PIN_API_KEY` is a runtime variable; without it, nothing can be published
    (proposals, entries, schedules all pin their atoms first).
  - `QUEST_PUBLISHER_WALLET`, `QUEST_PUBLISHER_OWS_TOKEN` and `OWS_VAULT_PATH` run the Quest
    publisher (ADR 0027): the server shares signed delegations from an OWS wallet, so owners
    only sign. Mount the OWS vault as a persistent volume at `OWS_VAULT_PATH`, and give the
    server an OWS API key scoped to that one wallet and the Intuition chain, never the key
    itself. The wallet must be the `publisher` of `packages/core/deployments/<chainId>.json`
    and hold a little TRUST (it refuses under 0.05 and the app falls back to the owner's
    wallet).

## License

MIT, see [LICENSE](./LICENSE).

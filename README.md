# Intuition.box Quest

One quest every week, $250 for three winners. Members take it on, and the community
decides who wins, on the Intuition graph.

Live: https://quest.dao.intuition.box · Explainer: https://explainer.dao.intuition.box

Forked from [BuildProof](https://github.com/intuition-box/BuildProof) (hackathon
voting on Intuition) and reworked for the Intuition.box Quest.

## How it works

Everything is a claim on [Intuition](https://intuition.systems):

- **A quest** is an atom tagged `(quest, "has tag", "Intuition.box Quest")`, with
  `starts_on`, `ends_on`, `total cash prize` and one claim per winning place
  (`First Place`, `Second Place`, `Third Place`).
- **An entry** is the claim `(entry, "best entry", quest)`.
- **Voting** is staking FOR or AGAINST an entry's claim.

The tag and predicate labels live in `apps/quest/app/consts/general.ts`.

## Repository

A small bun workspace:

| Path | What |
|---|---|
| `apps/quest` | The app: Remix + Vite, wagmi / RainbowKit, Tailwind |
| `packages/buildproof_ui`, `packages/1ui` | Shared UI components and the Tailwind theme preset |
| `packages/graphql`, `packages/api` | Intuition GraphQL documents and API types |

The intuition.box brand (colours, Google Sans Flex, logomark) is applied in
`apps/quest/brand.tailwind.ts`, `apps/quest/app/styles/globals.css` and
`apps/quest/app/components/brand.tsx`. Logos and icons are in `apps/quest/public`.

## Run locally

```sh
bun install
cp .env.example apps/quest/.env   # then fill it in (NODE_ENV=development, DEPLOY_ENV=development for testnet)
bun dev                           # http://localhost:8080
```

`bun run build` builds the app, `bun run typecheck` runs TypeScript.

## Deploy (Coolify)

- Build pack: **Dockerfile**, base directory `/`, Dockerfile location `/Dockerfile`.
- Port: **8080**.
- Domain: `https://quest.dao.intuition.box`.
- Environment variables: see [`.env.example`](./.env.example).
  - `VITE_*` are read at build time: mark them as **Build Variable**. They end up in the
    browser bundle, so never put a secret in them.
  - `INTUITION_PIN_API_KEY` is a runtime variable; without it, publishing a quest fails.

## License

MIT, see [LICENSE](./LICENSE).

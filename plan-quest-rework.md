# plan — rework BuildProof into Intuition.box Quest

Repo: `intuition-box/Quest` (fork of `intuition-box/BuildProof`), branch `rework/quest`.
Target: deployed by Coolify (Dockerfile build pack) at https://quest.dao.intuition.box.

## Goal

Same mechanics as BuildProof (atoms + triples on Intuition, staking FOR / AGAINST an
entry is voting for it), re-themed from hackathons to the weekly Intuition.box Quest,
re-branded with the intuition.box identity, and the monorepo trimmed to what the app uses.

## Done

1. **Monorepo trimmed** (commit 1): removed portal, template, data-populator, graphql_bp,
   protocol, sdk, nx / pnpm / jest / storybook / husky / verdaccio / render and their CI.
   The root is now a bun workspace (`apps/quest` + `packages/{1ui,api,buildproof_ui,graphql}`),
   `bun.lock` and `Dockerfile` at the root. Toaster no longer imports Storybook at runtime.
2. **Branding** (source: `intuition.box` repo)
   - Logomark component (`app/components/brand.tsx`), favicon / icons in `apps/quest/public`.
   - Colours: 1ui CSS variables overridden for `[data-theme="dark"]` in `globals.css`
     (bg `rgb(9 9 11)`, card `rgb(18 18 18)`, brand mint `rgb(141 241 201)`; FOR = mint,
     AGAINST = orange); `ib-*` Tailwind colours in `apps/quest/brand.tailwind.ts`.
   - Font: Google Sans Flex. Hero glow (`bg-hero-glow-mint`) and title gradient.
   - Meta: title, description, Open Graph / Twitter, `public/og.png`.
   - Error page without the derp faces; support links go to the Intuition Discord.
3. **Theme: hackathon → quest**
   - Routes: `/app/quest/:id/{overview,vote,details,activity}`, `/app/new-quest`.
   - Code: `useQuests`, `useQuestTriples`, `QuestNavbar`, `QuestCard`, `QuestDetailsForm`.
   - Copy: quest / entry / reward. New quest defaults to $250 split 50/30/20 between three
     winners (editable).
   - New home page: hero + how it works + quest grid with status filter and search.
4. **On-chain identifiers**: quests are tagged `"Intuition.box Quest"` (was
   `"BuildProof test"`), so only quests are listed. Entry predicate stays `"best entry"`;
   meta predicates (`starts_on`, `ends_on`, `total cash prize`, `First Place`…) unchanged.
5. **Removed**: Verify page (French debug tool), mock "Submit project" form, Graph tab (no
   route), Profile link (no route), ~40 unused template modules, ETHGlobal CSV, legacy V1
   API setup. `API_URL` and `GTM_TRACKING_ID` are now optional.

## Open points

- **Admin list**: who may publish a quest comes from the BuildProof user/role API
  (`VITE_ADMIN_API_URL`, default `http://217.154.8.211/api/users`). Quest needs its own
  admin source (env list or an Intuition claim) before December.
- **Voting model**: still stake-based. Liquid democracy (one member, one vote, delegation,
  see the explainer's step 1) is not built yet.
- Internal package name `@0xintuition/buildproof_ui` kept (not visitor-facing).
- Two pre-existing TypeScript errors (`providers.tsx`, `types/transaction.ts`) unchanged.

## Verification

- `bun run build` passes; `remix-serve` serves `/app`, `/og.png`, icons (200).
- Screenshots: home (desktop + 390px), quest overview / details / vote (using an existing
  testnet BuildProof hackathon as data), activity, 404.
- `grep -ri "hackathon\|buildproof"` in `apps/quest/app`: only the package import and one
  comment explaining the old tag.

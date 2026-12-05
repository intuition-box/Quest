# plan — rework BuildProof into Intuition.box Quest

Repo: `intuition-box/Quest` (fork of `intuition-box/BuildProof`), branch `rework/quest`.
Target: deployed by Coolify (Dockerfile build pack) at https://quest.dao.intuition.box.

## Goal

Same mechanics as BuildProof (atoms + triples on Intuition, staking FOR / AGAINST a
submission is voting for it), re-themed from hackathons to the weekly Intuition.box Quest
and re-branded with the intuition.box identity.

## Scope

1. **Branding** (source: `intuition.box` repo)
   - Name: "Intuition.box Quest". No "BuildProof" left in anything a visitor sees.
   - Logomark from `intuition.box/public/brand/logomark-*.svg`; favicon + app icons from
     `intuition.box/public` (favicon.ico, apple-touch-icon, icon-192/512).
   - Colours from `intuition.box/src/app/global.css`: background `rgb(9 9 11)`, card
     `rgb(18 18 18)`, muted `rgb(33 33 33)`, brand mint `rgb(141 241 201)`, red / orange /
     yellow / teal / purple accents. Applied by overriding the 1ui CSS variables for
     `[data-theme="dark"]` in the app's `globals.css` (the shared package stays untouched).
   - Font: Google Sans Flex (as on intuition.box).
   - Hero glow (`bg-hero-glow-*` radial gradients) on the quest list page.
   - Meta: title, description, Open Graph / Twitter tags, og image.
   - Error page: drop the derp faces.
2. **Theme: hackathon → quest**
   - Copy: hackathon → quest, project → entry/submission, prizes → reward.
   - Routes: `/app/hackathon/*` → `/app/quest/*`, `/app/submit-hackathon` → `/app/new-quest`,
     `/app/submit-project` → `/app/submit-entry`.
   - Code names: `useHackathons` → `useQuests`, `Hackathon*` components → `Quest*`.
   - App-level `QuestCard` replaces the package's `HackathonCard` on the list page.
   - Default reward for a new quest: $250 split between 3 winners (editable).
3. **On-chain identifiers**
   - Quests are atoms tagged `(quest, "has tag", "Intuition.box Quest")` instead of
     `"BuildProof test"`, so this app lists only quests, not BuildProof hackathons.
   - Submission predicate stays `"best entry"` (semantically fine for a quest).
4. **Packaging / deploy**
   - Rename `apps/buildproof_dapp` → `apps/quest`, package `@intuition-box/quest`.
   - Dockerfile + `docker/` bun workspace paths updated; bun.lock regenerated.
   - Root README rewritten for Quest; Coolify settings documented.
   - Remove the ETHGlobal prize CSV if unused.

## Out of scope (for now)

- Liquid democracy voting (one member, one vote, delegation): the explainer's step 1. The
  vote stays stake-based as in BuildProof until that is built.
- Renaming the internal `packages/buildproof_ui` package (not visitor-facing).
- The other monorepo apps (portal, template, data-populator).

## Verification

- `bun run build` in the docker workspace mirror passes.
- Screenshots of the quest list, a quest page, new-quest form, error page at desktop and
  mobile widths.
- `grep -ri buildproof apps/quest/app` returns nothing visitor-facing.

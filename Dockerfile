# syntax=docker/dockerfile:1
#
# Intuition.box Quest: installed and built with bun, served with bun (remix-serve).
#
#   docker build -t quest .
#   docker run -p 8080:8080 --env-file .env quest
#
# The repository root is a small bun workspace: the app (apps/quest) plus the
# packages it imports as source (packages/*). bun.lock pins every version and
# the image installs with --frozen-lockfile.

ARG BUN_VERSION=1.3.13

# ---- dependencies (dev included: needed to build) -------------------------
FROM oven/bun:${BUN_VERSION} AS deps
WORKDIR /app
COPY package.json bun.lock ./
COPY apps/quest/package.json apps/quest/
COPY packages/1ui/package.json packages/1ui/
COPY packages/api/package.json packages/api/
COPY packages/buildproof_ui/package.json packages/buildproof_ui/
COPY packages/graphql/package.json packages/graphql/
RUN bun install --frozen-lockfile

# ---- build ----------------------------------------------------------------
FROM deps AS build
COPY tsconfig.base.json ./
COPY packages packages
COPY apps/quest apps/quest

# Client-side values, baked into the browser bundle at build time.
# In Coolify, set them as environment variables with "Build Variable" on.
# Anything here is public: never pass a secret as a VITE_ variable.
ARG VITE_DEPLOY_ENV
ARG VITE_IPFS_GATEWAY
ARG VITE_QUEST_ADMINS
ENV VITE_DEPLOY_ENV=${VITE_DEPLOY_ENV} \
    VITE_IPFS_GATEWAY=${VITE_IPFS_GATEWAY} \
    VITE_QUEST_ADMINS=${VITE_QUEST_ADMINS} \
    NODE_ENV=production

WORKDIR /app/apps/quest
RUN bun run build

# ---- runtime: production dependencies + build output only ----------------
FROM oven/bun:${BUN_VERSION} AS runtime
WORKDIR /app
ENV NODE_ENV=production \
    PORT=8080 \
    HOST=0.0.0.0
COPY package.json bun.lock ./
COPY apps/quest/package.json apps/quest/
COPY packages/1ui/package.json packages/1ui/
COPY packages/api/package.json packages/api/
COPY packages/buildproof_ui/package.json packages/buildproof_ui/
COPY packages/graphql/package.json packages/graphql/
RUN bun install --production --frozen-lockfile
COPY --from=build /app/apps/quest/build apps/quest/build

# Server-side settings are runtime environment variables, set in Coolify and
# never baked into the image. INTUITION_PIN_API_KEY is required to create
# quests (atoms are pinned to IPFS through the Intuition pin API).
# The Quest publisher (ADR 0027) is optional: QUEST_PUBLISHER_WALLET and
# QUEST_PUBLISHER_OWS_TOKEN, with the OWS vault mounted as a volume at
# OWS_VAULT_PATH (e.g. /data/ows); without them, wallets publish their own.
# The Discord notifier is optional: QUEST_DISCORD_WEBHOOK_URL (a channel's
# webhook), with QUEST_NOTIFIER_STATE on a mounted volume (e.g.
# /data/quest-notifier.json) and QUEST_APP_URL for links; without the webhook
# it stays off.
USER bun
WORKDIR /app/apps/quest
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD bun -e "fetch('http://127.0.0.1:' + (process.env.PORT || 8080) + '/app').then(r => process.exit(r.ok ? 0 : 1), () => process.exit(1))"
CMD ["bun", "node_modules/@remix-run/serve/dist/cli.js", "./build/server/index.js"]

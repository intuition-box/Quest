# syntax=docker/dockerfile:1
#
# Intuition.box Quest: installed with bun, built and served with Node
# (react-router-serve), the runtime React Router supports and the one `bun run`
# uses locally and in CI.
#
#   docker build -t quest .
#   docker run -p 8080:8080 --env-file .env quest
#
# The repository root is a small bun workspace: the app (apps/web) plus the
# packages it imports as source (packages/*). bun.lock pins every version and
# the image installs with --frozen-lockfile.

ARG BUN_VERSION=1.3.13
ARG NODE_VERSION=26.7.0

FROM oven/bun:${BUN_VERSION} AS bun

# ---- Node, with bun to install packages ----------------------------------
FROM node:${NODE_VERSION}-slim AS base
COPY --from=bun /usr/local/bin/bun /usr/local/bin/bun
WORKDIR /app

# ---- dependencies (dev included: needed to build) -------------------------
FROM base AS deps
COPY package.json bun.lock ./
COPY apps/web/package.json apps/web/
COPY packages/1ui/package.json packages/1ui/
COPY packages/buildproof_ui/package.json packages/buildproof_ui/
COPY packages/core/package.json packages/core/
COPY packages/ui/package.json packages/ui/
RUN bun install --frozen-lockfile

# ---- build ----------------------------------------------------------------
FROM deps AS build
COPY tsconfig.base.json ./
COPY packages packages
COPY apps/web apps/web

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

WORKDIR /app/apps/web
RUN bun run build

# ---- runtime: production dependencies + build output only ----------------
FROM base AS runtime
ENV NODE_ENV=production \
    PORT=8080 \
    HOST=0.0.0.0
COPY package.json bun.lock ./
COPY apps/web/package.json apps/web/
COPY packages/1ui/package.json packages/1ui/
COPY packages/buildproof_ui/package.json packages/buildproof_ui/
COPY packages/core/package.json packages/core/
COPY packages/ui/package.json packages/ui/
RUN bun install --production --frozen-lockfile
COPY --from=build /app/apps/web/build apps/web/build

# Server-side settings are runtime environment variables, set in Coolify and
# never baked into the image. INTUITION_PIN_API_KEY is required to create
# quests (atoms are pinned to IPFS through the Intuition pin API).
# The Quest publisher (ADR 0027) is optional: QUEST_PUBLISHER_WALLET and
# QUEST_PUBLISHER_OWS_TOKEN, with the OWS vault mounted as a volume at
# OWS_VAULT_PATH (e.g. /data/ows); without them, wallets publish their own.
USER node
WORKDIR /app/apps/web
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:' + (process.env.PORT || 8080) + '/app').then(r => process.exit(r.ok ? 0 : 1), () => process.exit(1))"
# Node 25 and later add an experimental localStorage global; the server has no
# use for one, and wagmi's store probes it on every request.
CMD ["node", "--no-experimental-webstorage", "node_modules/.bin/react-router-serve", "./build/server/index.js"]

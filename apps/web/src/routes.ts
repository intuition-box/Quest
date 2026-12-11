import {
  index,
  prefix,
  route,
  type RouteConfig,
} from "@react-router/dev/routes";

export default [
  index("routes/app-redirect.ts"), // sends a visit on to the app
  route("login", "routes/login.tsx"), // connect a wallet
  route("docs/*", "routes/docs-page.tsx"), // the documentation, laid out by Fumadocs
  route("api/docs-search", "routes/resources/docs-search.ts"), // the documentation's search

  route("app", "routes/app-layout.tsx", [
    index("routes/home.tsx"), // this week's quest and the past ones
    route("activity", "routes/activity.tsx"), // every quest's activity, live
    route("delegations", "routes/delegations.tsx"), // who lends their voice to whom
    route("docs", "routes/docs-redirect.ts"), // moved to /docs
    route("members", "routes/members.tsx"), // the members, and nominating one
    route("onboarding", "routes/onboarding.tsx"), // get started: pick your delegates
    route("profile", "routes/profile.tsx"), // your accounts, delegates and voices
    route("proposals", "routes/proposals.tsx"), // quests no admin has scheduled yet
    route("propose", "routes/propose.tsx"), // propose a quest
    route("schedule", "routes/schedule.tsx"), // admins: schedule a quest
    route("vote-list", "routes/vote-list.tsx"), // every claim, to vote on

    ...prefix("quest", [
      index("routes/quest-list-redirect.ts"), // no quest named: back to the quests
      route(":id", "routes/quest-layout.tsx", [
        index("routes/quest-tab-redirect.ts"), // a quest opens on its overview
        route("overview", "routes/quest-overview.tsx"), // the brief, the entries, the standings
        route("details", "routes/quest-details.tsx"), // the quest's facts on the graph
        route("vote", "routes/quest-vote.tsx"), // vote on the entries
        route("activity", "routes/quest-activity.tsx"), // the quest's activity, live
      ]),
    ]),
  ]),

  ...prefix("actions", [
    route("logout", "routes/actions/logout.ts"), // forget the connected wallet
    route("set-theme", "routes/actions/set-theme.ts"), // remember a theme choice
  ]),

  ...prefix("resources", [
    route("eth-price", "routes/resources/eth-price.ts"), // the ETH price in USD
    route("get-vault-details", "routes/resources/get-vault-details.ts"), // a vault's state for a wallet
    route("pin-thing", "routes/resources/pin-thing.ts"), // pin an atom's metadata to IPFS
    route("publish-delegation", "routes/resources/publish-delegation.ts"), // the Quest publisher shares a delegation
    route("unpublish-delegations", "routes/resources/unpublish-delegations.ts"), // the Quest publisher withdraws revoked ones
  ]),
] satisfies RouteConfig;

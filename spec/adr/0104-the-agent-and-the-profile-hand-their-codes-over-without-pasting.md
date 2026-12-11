# 0104 — The agent and the profile hand their codes over without pasting

**Status:** Accepted (user, 2026-12-10: "not a fan of copy pasting signing code between my
browser and agent. That feels scary and unnecessary")
**Date:** 2026-12-11
**Details:** `apps/web/src/profile/agent-handoff.ts`, `use-agent-handoff.ts`, `agent-account.tsx`,
`agent-prompt.ts`; the skill's `await-link` command and `operations/agent-setup-quest.md`
**Follows:** 0102, 0103 (whose pasted codes become the fallback)

## Context

After the first run with a real wallet, the member had pasted two long codes by hand: the setup
code from the agent into the profile, the link code from the profile into the agent. Both codes
are signed by the wallet, usable by the agent key only, and checked on arrival, so carrying them
is safe. It does not feel safe, and it is two steps a program can do.

## Decision

The same pattern as signing in to a command-line tool through the browser.

- **Agent to profile.** When the terminal setup is done, the skill listens on the member's own
  computer (`http://127.0.0.1:<port>/<one-time id>`) and opens the profile at
  `…/app/profile#agent-setup=<setup code>&return=<that address>`. The setup prompt names the
  profile's address (`Quest: …`). The profile reads the fragment, removes it from the address
  bar, checks the setup as it checks a pasted one, and opens the agent card (the agent delegation
  account card, where the limits are signed, once the setup is known).
- **Profile to agent.** Once limits are in force, the profile sends the link code to the return
  address (`POST`, plain text). The skill checks and stores it as `import-link` does, answers,
  and stops listening. The card says "Your agent has its limits".
- **Later changes.** The member tells the agent they changed its limits; the skill opens the
  profile with a return address again, and the profile sends the limits in force.
- **Only this computer.** The profile sends a code nowhere but to plain HTTP on `127.0.0.1` or
  `localhost`, with a port and a path; any other return address is dropped and the limits go by
  hand. The return address is kept for the tab only (session storage) and forgotten once used.
- **Fallback.** The pasted codes of 0103 remain, folded away: "My agent could not open this
  page" for the setup code, and the prompt holding the link code when no agent waits or the
  delivery failed. A failed delivery also offers "Send again" and a link that hands the code over
  as a page (`GET <return>?link=…`), for a browser that blocks the request.

## Consequences

- The only thing the member copies is the first prompt.
- Nothing new is stored on a server or published. A fragment is never sent to a server.
- The transport is not trusted and does not need to be: a page that sends a forged link to the
  listener fails the skill's checks; a program that opens the profile with someone else's setup
  fails the profile's checks (wallet, account, signatures, agent key).
- A program on the member's computer could open the profile with a valid setup naming **its own
  key** as the agent, as it could already ask the member to paste one. The guard is unchanged:
  limits are only signed by the wallet, on a form that shows the agent key. To watch: the form
  must keep showing which key receives the limits.
- An agent on another machine than the browser cannot be reached: it uses the fallback.
- Some browsers ask before a public page reaches a local address, or refuse. The fallbacks cover
  it. Not yet checked on each browser.

## Alternatives considered

- **Publish the agent links through the Quest publisher**, read by the skill from the chain. No
  local listener, but the member's limits become public and each change costs a publication.
- **A relay on the Quest server** keyed by wallet. Works across machines, but adds a store of
  signed permissions to run and protect.
- **Keep pasting** (0103). Rejected by the user.

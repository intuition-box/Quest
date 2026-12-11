type Signer = "wallet" | "key";

const SETUP_STEPS: ReadonlyArray<{ label: string; signer: Signer }> = [
  { label: "One transfer: budget + gas for the key", signer: "wallet" },
  { label: "The key deploys the voting account", signer: "key" },
  { label: "The key sends the budget to the account", signer: "key" },
  { label: "Deposit approval on the MultiVault", signer: "wallet" },
  { label: "Sign adding the key to the delegation account", signer: "wallet" },
  {
    label: "The key deploys the delegation account and adds itself",
    signer: "key",
  },
  { label: "Sign the manager link", signer: "wallet" },
];

const BOXES: ReadonlyArray<{
  x: number;
  y: number;
  w: number;
  title: string;
  sub: string;
  key?: boolean;
}> = [
  {
    x: 30,
    y: 30,
    w: 190,
    title: "Your wallet",
    sub: "MetaMask, owns everything",
  },
  {
    x: 30,
    y: 200,
    w: 190,
    title: "Your voting account",
    sub: "delegated budget, deposit only",
  },
  {
    x: 300,
    y: 200,
    w: 190,
    title: "Your delegation account",
    sub: "signers: wallet + key",
    key: true,
  },
  {
    x: 580,
    y: 200,
    w: 190,
    title: "Delegate's manager",
    sub: "signers: wallet + key",
    key: true,
  },
  {
    x: 860,
    y: 200,
    w: 200,
    title: "Sub-delegate's delegation account",
    sub: "one relay further",
    key: true,
  },
  {
    x: 580,
    y: 30,
    w: 190,
    title: "Delegate's voting account",
    sub: "their own budget",
  },
  { x: 300, y: 380, w: 190, title: "MultiVault", sub: "positions, shares" },
  {
    x: 580,
    y: 380,
    w: 190,
    title: "DelegationManager",
    sub: "checks the whole chain",
  },
];

/** The delegated-vote diagram: who signs each link, from the wallet to the MultiVault. */
function FlowDiagram() {
  return (
    <svg
      viewBox="0 0 1100 470"
      role="img"
      aria-label="Your wallet signs once the link from your voting account to your delegation account; your delegation account's key delegates to the delegate's delegation account, which relays or votes; the vote deposits from your voting account and the shares go to your wallet."
      className="block h-auto w-full text-contrast"
    >
      <defs>
        <marker
          id="doc-arrow"
          viewBox="0 0 10 10"
          refX="9"
          refY="5"
          markerWidth="7"
          markerHeight="7"
          orient="auto-start-reverse"
        >
          <path d="M0 0L10 5L0 10z" fill="currentColor" />
        </marker>
        <marker
          id="doc-arrow-key"
          viewBox="0 0 10 10"
          refX="9"
          refY="5"
          markerWidth="7"
          markerHeight="7"
          orient="auto-start-reverse"
        >
          <path d="M0 0L10 5L0 10z" className="fill-primary" />
        </marker>
      </defs>
      <g fontSize="13" fill="currentColor" style={{ fontFamily: "inherit" }}>
        {BOXES.map((b) => (
          <g key={b.title}>
            <rect
              x={b.x}
              y={b.y}
              width={b.w}
              height={64}
              rx={10}
              fill="none"
              stroke="currentColor"
              className={b.key ? "text-primary" : undefined}
              strokeWidth={b.key ? 2.5 : 1.5}
            />
            <text
              x={b.x + b.w / 2}
              y={b.y + 28}
              textAnchor="middle"
              fontWeight={600}
              fontSize={14}
            >
              {b.title}
            </text>
            <text
              x={b.x + b.w / 2}
              y={b.y + 48}
              textAnchor="middle"
              fontSize={12}
              fillOpacity={0.6}
            >
              {b.sub}
            </text>
          </g>
        ))}

        {/* the wallet owns its voting account */}
        <line
          x1={125}
          y1={94}
          x2={125}
          y2={198}
          stroke="currentColor"
          strokeWidth={1.5}
          strokeOpacity={0.4}
          markerEnd="url(#doc-arrow)"
        />
        <text x={135} y={140}>
          owns
        </text>
        <text x={135} y={157} className="font-mono" fontSize={12}>
          approve(deposit)
        </text>

        {/* manager link, signed once by the wallet */}
        <line
          x1={220}
          y1={232}
          x2={298}
          y2={232}
          stroke="currentColor"
          strokeWidth={2}
          markerEnd="url(#doc-arrow)"
        />
        <text x={259} y={190} textAnchor="middle">
          manager
        </text>
        <text x={259} y={206} textAnchor="middle">
          link
        </text>
        <text
          x={259}
          y={290}
          textAnchor="middle"
          fillOpacity={0.6}
          fontSize={12}
        >
          signed once
        </text>
        <text
          x={259}
          y={305}
          textAnchor="middle"
          fillOpacity={0.6}
          fontSize={12}
        >
          by the wallet
        </text>

        {/* delegation and relay, signed by the browser key */}
        <line
          x1={490}
          y1={232}
          x2={578}
          y2={232}
          stroke="currentColor"
          className="text-primary"
          strokeWidth={2.5}
          markerEnd="url(#doc-arrow-key)"
        />
        <text x={534} y={206} textAnchor="middle">
          delegation
        </text>
        <text
          x={534}
          y={290}
          textAnchor="middle"
          fillOpacity={0.6}
          fontSize={12}
        >
          cap, domain,
        </text>
        <text
          x={534}
          y={305}
          textAnchor="middle"
          fillOpacity={0.6}
          fontSize={12}
        >
          expiry
        </text>
        <line
          x1={770}
          y1={232}
          x2={858}
          y2={232}
          stroke="currentColor"
          className="text-primary"
          strokeWidth={2.5}
          markerEnd="url(#doc-arrow-key)"
        />
        <text x={814} y={206} textAnchor="middle">
          relay
        </text>

        {/* the delegate's own manager link, named in the delegation */}
        <line
          x1={675}
          y1={94}
          x2={675}
          y2={198}
          stroke="currentColor"
          strokeWidth={1.5}
          strokeDasharray="5 4"
          markerEnd="url(#doc-arrow)"
        />
        <text x={685} y={140}>
          their link,
        </text>
        <text x={685} y={157}>
          named in the delegation
        </text>
        <text x={685} y={174} fillOpacity={0.6} fontSize={12}>
          revoked: the voice stops
        </text>

        {/* the vote */}
        <line
          x1={675}
          y1={264}
          x2={675}
          y2={378}
          stroke="currentColor"
          className="text-primary"
          strokeWidth={2.5}
          markerEnd="url(#doc-arrow-key)"
        />
        <text x={685} y={318}>
          vote: the key sends
        </text>
        <text x={685} y={335}>
          the operation, no popup
        </text>

        {/* execution on the MultiVault */}
        <line
          x1={580}
          y1={412}
          x2={492}
          y2={412}
          stroke="currentColor"
          strokeWidth={1.5}
          strokeOpacity={0.4}
          markerEnd="url(#doc-arrow)"
        />
        <text x={536} y={400} textAnchor="middle" fontSize={12}>
          deposits from
        </text>
        <text x={536} y={462} textAnchor="middle" fontSize={12}>
          your account
        </text>

        {/* shares back to the wallet */}
        <polyline
          points="300,412 12,412 12,62 28,62"
          fill="none"
          stroke="currentColor"
          strokeWidth={1.5}
          strokeOpacity={0.4}
          markerEnd="url(#doc-arrow)"
        />
        <text x={156} y={400} textAnchor="middle">
          shares credited to your wallet
        </text>
      </g>
    </svg>
  );
}

/** How a delegated voice flows, and the one-time setup behind it. */
export function DelegationFlowDoc() {
  return (
    <div className="flex flex-col gap-6">
      <section className="rounded-lg border border-edge bg-surface p-5 md:p-6">
        <h2 className="text-xl font-semibold tracking-tight text-contrast">
          How a delegated voice flows
        </h2>
        <div
          // a region that scrolls takes focus, so the keyboard can scroll it
          // oxlint-disable-next-line jsx-a11y/no-noninteractive-tabindex
          tabIndex={0}
          role="region"
          aria-label="Delegation flow diagram"
          className="mt-5 overflow-x-auto rounded-lg focus:ring-2 focus:ring-focus/50 focus:outline-hidden"
        >
          <div className="min-w-160">
            <FlowDiagram />
          </div>
        </div>
        <p className="mt-4 max-w-2xl text-sm leading-relaxed text-muted">
          The wallet signs the link to its delegation account once. That link
          goes through{" "}
          <code className="font-mono text-contrast">QuestVoteEnforcer</code>: it
          only allows deposits on the collection&apos;s entries, credited to the
          wallet. Everything drawn in mint (thick line) is signed by the browser
          key, with no popup. For your own vote, your delegation account uses
          that link alone.
        </p>
        <ul className="mt-4 flex flex-wrap gap-x-6 gap-y-2 text-sm text-contrast">
          <li className="inline-flex items-center gap-2">
            <span aria-hidden className="h-1 w-6 rounded-full bg-contrast" />
            signed by the wallet (popup)
          </li>
          <li className="inline-flex items-center gap-2">
            <span aria-hidden className="h-1 w-6 rounded-full bg-primary" />
            signed by the browser key (no popup)
          </li>
          <li className="inline-flex items-center gap-2">
            <span
              aria-hidden
              className="w-6 border-t-2 border-dashed border-contrast"
            />
            {"the delegate's link, checked at every vote"}
          </li>
          <li className="inline-flex items-center gap-2">
            <span aria-hidden className="h-1 w-6 rounded-full bg-subtle" />
            ownership, execution, shares
          </li>
        </ul>
      </section>

      <section className="rounded-lg border border-edge bg-surface p-5 md:p-6">
        <h2 className="text-xl font-semibold tracking-tight text-contrast">
          Setup: 4 popups
        </h2>
        <ol className="mt-4 grid grid-cols-[repeat(auto-fit,minmax(150px,1fr))] gap-2.5">
          {SETUP_STEPS.map((step, i) => (
            <li
              key={step.label}
              className="flex flex-col rounded-lg border border-edge bg-foundation/40 px-3.5 py-3"
            >
              <span className="font-mono text-xs text-muted">{i + 1}</span>
              <span className="mt-1 text-base leading-snug font-semibold text-contrast">
                {step.label}
              </span>
              <span
                className={
                  step.signer === "wallet"
                    ? "mt-2 w-fit rounded-full bg-surface-inverse px-2 py-0.5 text-xs text-contrast-inverse"
                    : "mt-2 w-fit rounded-full bg-primary px-2 py-0.5 text-xs text-white"
                }
              >
                {step.signer === "wallet" ? "wallet popup" : "key"}
              </span>
            </li>
          ))}
        </ol>
      </section>
    </div>
  );
}

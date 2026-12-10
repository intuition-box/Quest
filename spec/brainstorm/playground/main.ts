import {
  fmt,
  fmtK,
  fmtTrust,
  gasModel,
  isAgent,
  NET,
  OPTIONS,
  POWERS,
  state,
  stolen,
  TX_GAS_CAP,
  type OptionId,
  type Persona,
  type Who,
} from "./model";
import {
  badges,
  LANES,
  MAP,
  story,
  tally,
  visibleNodes,
  worldAfter,
  type Msg,
  type MsgKind,
  type Popup,
  type Step,
} from "./story";

const WHO: Who[] = ["Max", "Saulo", "Zet"];
const ROLE: Record<Who, string> = {
  Max: "delegator",
  Saulo: "delegate, relays to Zet",
  Zet: "delegate’s delegate, votes",
};
const $ = (id: string) => document.getElementById(id)!;
const set = (id: string, html: string) => {
  const el = document.getElementById(id);
  if (el) el.innerHTML = html;
};

// ─── player ───────────────────────────────────────────────────────────────────
// The story is a timeline of beats: each step shows its screen, then each wallet popup
// (only the played persona's, or everyone's), then each message. The player moves along it
// on its own; the stepper seeks, pauses, goes back and forth.

type Beat = {
  step: number;
  kind: "screen" | "popup" | "msg" | "end";
  i: number;
};

const play = {
  steps: [] as Step[],
  beats: [] as Beat[],
  pos: 0,
  playing: true,
  timer: 0 as ReturnType<typeof setTimeout> | 0,
  // derived from pos, read by the map and the panels
  cursor: 0,
  shown: -1,
  activeMsg: -1,
  popup: null as null | { popup: Popup; who: Who },
};

const mine = (st: Step | undefined) =>
  !!st && (state.persona === "all" || st.who === state.persona);

function buildBeats(steps: Step[]): Beat[] {
  const beats: Beat[] = [];
  steps.forEach((st, step) => {
    beats.push({ step, kind: "screen", i: 0 });
    if (mine(st))
      st.popups.forEach((_, i) => beats.push({ step, kind: "popup", i }));
    st.msgs.forEach((_, i) => beats.push({ step, kind: "msg", i }));
  });
  beats.push({ step: steps.length, kind: "end", i: 0 });
  return beats;
}

/** The map and panels follow the beat at `pos`. */
function sync() {
  const b = play.beats[play.pos];
  const next = play.beats[play.pos + 1];
  const lastOfStep = !next || next.step !== b.step;
  play.shown = b.kind === "end" ? -1 : b.step;
  play.cursor =
    b.kind === "end"
      ? play.steps.length
      : b.step + (lastOfStep && b.kind === "msg" ? 1 : 0);
  play.activeMsg = b.kind === "msg" ? b.i : -1;
  play.popup =
    b.kind === "popup"
      ? { popup: play.steps[b.step].popups[b.i], who: play.steps[b.step].who }
      : null;
}

function duration(b: Beat) {
  const base = state.speed;
  const k = b.kind === "screen" ? 1.8 : b.kind === "popup" ? 2.4 : 1;
  const other =
    state.persona !== "all" && b.kind !== "end" && !mine(play.steps[b.step]);
  return base * k * (other ? 0.45 : 1);
}

function schedule() {
  if (play.timer) clearTimeout(play.timer);
  play.timer = 0;
  if (!play.playing) return;
  const b = play.beats[play.pos];
  if (b.kind === "end") {
    play.playing = false;
    return render();
  }
  play.timer = setTimeout(() => {
    play.pos += 1;
    sync();
    render();
    schedule();
  }, duration(b));
}

function seek(pos: number) {
  play.pos = Math.max(0, Math.min(play.beats.length - 1, pos));
  sync();
  render();
  schedule();
}

const stepStart = (step: number) =>
  play.beats.findIndex((b) => b.step === step);

function seekStep(delta: number) {
  const cur = play.beats[play.pos].step;
  const start = stepStart(cur);
  // going back from inside a step first rewinds to its start
  const target = delta < 0 && play.pos > start ? cur : cur + delta;
  seek(
    target >= play.steps.length
      ? play.beats.length - 1
      : stepStart(Math.max(0, target)),
  );
}

function togglePlay() {
  if (play.beats[play.pos].kind === "end") play.pos = 0;
  play.playing = !play.playing;
  sync();
  render();
  schedule();
}

function reset() {
  play.steps = story(state);
  play.beats = buildBeats(play.steps);
  play.pos = 0;
  sync();
  render();
  schedule();
}

// ─── the map ──────────────────────────────────────────────────────────────────

const node = (id: string) => MAP.find((n) => n.id === id)!;
const center = (id: string) => {
  const n = node(id);
  return { x: n.x + n.w / 2, y: n.y + n.h / 2 };
};
function edge(id: string, toward: { x: number; y: number }) {
  const n = node(id);
  const c = center(id);
  const dx = toward.x - c.x;
  const dy = toward.y - c.y;
  const t = Math.min(
    dx ? n.w / 2 / Math.abs(dx) : Infinity,
    dy ? n.h / 2 / Math.abs(dy) : Infinity,
  );
  return { x: c.x + dx * t, y: c.y + dy * t };
}

const KIND_COLOR: Record<MsgKind, string> = {
  sign: "#a371f7",
  http: "#8b949e",
  tx: "#f0883e",
  call: "#58a6ff",
  read: "#6e7681",
};

function arrow(msg: Msg, i: number, active: boolean) {
  const color = KIND_COLOR[msg.kind];
  const dash = msg.kind === "read" || msg.kind === "http" ? "6 5" : "";
  const cls = `msg ${active ? "active" : "past"}`;
  if (msg.from === msg.to) {
    const n = node(msg.from);
    const x = n.x + n.w;
    const y = n.y + n.h / 2;
    const path = `M ${x} ${y - 14} C ${x + 44} ${y - 34}, ${x + 44} ${y + 34}, ${x} ${y + 14}`;
    return `<g class="${cls}" style="--c:${color}"><path d="${path}" stroke="${color}" stroke-dasharray="${dash}" marker-end="url(#ah-${msg.kind})"/>${active ? label(msg.label, i, x + 46, y, color, "start") : ""}</g>`;
  }
  const a0 = center(msg.from);
  const b0 = center(msg.to);
  const a = edge(msg.from, b0);
  const b = edge(msg.to, a0);
  const mx = (a.x + b.x) / 2;
  const my = (a.y + b.y) / 2;
  const len = Math.hypot(b.x - a.x, b.y - a.y) || 1;
  const bend = Math.min(60, len / 5) * (a.x <= b.x ? 1 : -1);
  const cx = mx + (-(b.y - a.y) / len) * bend;
  const cy = my + ((b.x - a.x) / len) * bend;
  const lx = 0.25 * a.x + 0.5 * cx + 0.25 * b.x;
  const ly = 0.25 * a.y + 0.5 * cy + 0.25 * b.y;
  return `<g class="${cls}" style="--c:${color}"><path d="M ${a.x} ${a.y} Q ${cx} ${cy} ${b.x} ${b.y}" stroke="${color}" stroke-dasharray="${dash}" marker-end="url(#ah-${msg.kind})"/>${active ? label(msg.label, i, lx, ly, color, "middle") : ""}</g>`;
}

function label(
  text: string,
  i: number,
  x: number,
  y: number,
  color: string,
  anchor: "start" | "middle",
) {
  const t = `${i + 1}. ${text}`;
  const w = t.length * 6.6 + 14;
  const rx = anchor === "middle" ? x - w / 2 : x;
  return `<rect x="${rx}" y="${y - 12}" width="${w}" height="22" rx="6" class="lbl" stroke="${color}"/><text x="${rx + 7}" y="${y + 4}" class="lbltext">${esc(t)}</text>`;
}

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;");

function mapSvg() {
  const shownStep = play.shown >= 0 ? play.steps[play.shown] : undefined;
  const world = worldAfter(play.steps, play.cursor);
  const visible = visibleNodes(state);
  const involved = new Set<string>();
  if (shownStep)
    shownStep.msgs
      .slice(0, play.activeMsg + 1)
      .forEach((m) => (involved.add(m.from), involved.add(m.to)));
  const active =
    shownStep && play.activeMsg >= 0
      ? shownStep.msgs[play.activeMsg]
      : undefined;

  const lanes = LANES.map(
    (l) =>
      `<rect x="2" y="${l.y}" width="1196" height="${l.h}" rx="12" class="lane ${l.lane}"/><text x="14" y="${l.y + 18}" class="lanetitle">${l.title}</text>`,
  ).join("");
  const nodes = MAP.filter((n) => visible.has(n.id))
    .map((n) => {
      const b = badges(n.id, world, state);
      const who = n.who ? n.who.toLowerCase() : "infra";
      const hot = active && (active.from === n.id || active.to === n.id);
      const persona = state.persona !== "all" && n.who === state.persona;
      const dead =
        n.id.endsWith("BA") || n.id === "maxVA"
          ? !world.deployed.has(n.id)
          : false;
      return `<g class="node ${who} ${involved.has(n.id) ? "involved" : ""} ${hot ? "hot" : ""} ${persona ? "me" : ""} ${dead ? "undeployed" : ""} ${n.id.endsWith("BA") ? "ba" : ""}">
        <rect x="${n.x}" y="${n.y}" width="${n.w}" height="${n.h}" rx="10"/>
        <text x="${n.x + 10}" y="${n.y + 20}" class="nlabel">${esc(n.label)}</text>
        <text x="${n.x + 10}" y="${n.y + 36}" class="nsub">${esc(n.sub)}</text>
        ${b.map((t, i) => `<text x="${n.x + 10}" y="${n.y + 56 + i * 16}" class="nbadge">${esc(t)}</text>`).join("")}
      </g>`;
    })
    .join("");
  const arrows = shownStep
    ? shownStep.msgs
        .slice(0, play.activeMsg + 1)
        .map((m, i) => (i === play.activeMsg ? "" : arrow(m, i, false)))
        .join("") + (active ? arrow(active, play.activeMsg, true) : "")
    : "";
  const markers = (Object.keys(KIND_COLOR) as MsgKind[])
    .map(
      (k) =>
        `<marker id="ah-${k}" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" fill="${KIND_COLOR[k]}"/></marker>`,
    )
    .join("");
  return `<svg viewBox="0 0 1200 600" class="map"><defs>${markers}</defs>${lanes}${nodes}${arrows}</svg>`;
}

// ─── panels ───────────────────────────────────────────────────────────────────

function screenPanel() {
  const p = state.persona;
  const head =
    p === "all"
      ? `<div class="devhead"><b>Everyone</b><span>the whole story</span></div>`
      : `<div class="devhead ${p.toLowerCase()}"><b>${p}</b><span>${ROLE[p]} · ${isAgent(state, p) ? "agent (OWS)" : "MetaMask + this browser"}</span></div>`;
  const b = play.beats[play.pos];
  if (b.kind === "end") {
    return `${head}<div class="screen done"><h3>The end</h3><p>Replay, play as someone else, or change the option.</p><button data-act="replay" class="primary">↺ Replay</button></div>`;
  }
  const st = play.steps[b.step];
  if (!mine(st)) {
    return `${head}<div class="screen wait"><span class="pill ${st.who.toLowerCase()}">${st.who}</span><p>Meanwhile, ${st.who}: <b>${st.title}</b>…</p><p class="hint">${expectLine(st)}</p></div>`;
  }
  const agent = isAgent(state, st.who);
  const pressed = b.kind !== "screen";
  const status =
    b.kind === "popup"
      ? `<div class="waiting">⏳ waiting for MetaMask (${b.i + 1} of ${st.popups.length})</div>`
      : b.kind === "msg"
        ? `<div class="silent">${
            st.silent.length
              ? st.silent
                  .map((t) => `<div>✓ no popup · ${esc(t)}</div>`)
                  .join("")
              : "<div>✓ sent</div>"
          }</div>`
        : "";
  return `${head}<div class="screen">
      ${p === "all" ? `<span class="pill ${st.who.toLowerCase()}">${st.who}</span>` : ""}
      <h3>${st.screen.headline}</h3>
      <p>${st.screen.body}</p>
      ${agent ? '<p class="agentnote">The agent does this through OWS: no popup.</p>' : ""}
      <div class="fakebtn ${pressed ? "pressed" : "pulse"}">${agent ? `Agent: ${st.screen.button.toLowerCase()}` : st.screen.button}</div>
      <div class="expect">${expectLine(st)}</div>
      ${status}
    </div>`;
}

function expectLine(st: Step) {
  if (!st.popups.length) return '<span class="ok">No wallet popup</span>';
  const s = st.popups.filter((x) => x.kind === "signature").length;
  const t = st.popups.filter((x) => x.kind === "transaction").length;
  const c = st.popups.filter((x) => x.kind === "connect").length;
  return `<span class="warn">MetaMask: ${[c && `${c} connect`, s && `${s} signature${s > 1 ? "s" : ""}`, t && `${t} transaction${t > 1 ? "s" : ""}`].filter(Boolean).join(", ")}</span>`;
}

function msgList() {
  const st = play.shown >= 0 ? play.steps[play.shown] : undefined;
  if (!st)
    return '<p class="hint">The messages of the step being played show here.</p>';
  return `<div class="mh"><span class="pill ${st.who.toLowerCase()}">${st.who}</span> ${st.title}</div><ol class="msgs">${st.msgs
    .map(
      (m, i) =>
        `<li class="${i === play.activeMsg ? "active" : i < play.activeMsg || play.cursor > play.shown ? "past" : "todo"}" data-seek="${play.beats.findIndex((b) => b.step === play.shown && b.kind === "msg" && b.i === i)}"><span class="k" style="background:${KIND_COLOR[m.kind]}">${m.kind}</span> ${node(m.from).label} → ${node(m.to).label}: ${esc(m.label)}</li>`,
    )
    .join("")}</ol>`;
}

/** The stepper: one segment per step, one dot per beat; click to seek. */
function stepper() {
  const cur = play.beats[play.pos];
  const segs = play.steps
    .map((st, si) => {
      const idx = play.beats
        .map((b, k) => ({ b, k }))
        .filter((x) => x.b.step === si);
      const n = idx.length;
      const first = idx[0].k;
      const within =
        cur.step === si ? play.pos - first : cur.step > si ? n - 1 : -1;
      const fill = within < 0 ? 0 : n === 1 ? 100 : (within / (n - 1)) * 100;
      const dots = idx
        .map(({ b, k }, j) => {
          const left = n === 1 ? 50 : (j / (n - 1)) * 100;
          return `<i class="dot ${b.kind} ${k <= play.pos ? "passed" : ""}" style="left:${left}%" data-seek="${k}" title="${b.kind === "msg" ? esc(st.msgs[b.i].label) : b.kind === "popup" ? "MetaMask: " + esc(st.popups[b.i].title) : esc(st.screen.headline)}"></i>`;
        })
        .join("");
      const knob =
        cur.step === si ? `<b class="knob" style="left:${fill}%"></b>` : "";
      return `<div class="seg ${st.who.toLowerCase()} ${mine(st) ? "" : "other"} ${cur.step === si ? "now" : ""}" style="flex:${n + 2}">
        <div class="track" data-seek="${first}"><div class="fill" style="width:${fill}%"></div>${dots}${knob}</div>
        <div class="seglabel" data-seek="${first}" title="${st.who}: ${esc(st.title)}"><span class="pill ${st.who.toLowerCase()}">${st.who}</span> ${esc(st.title)}${
          st.popups.length && mine(st)
            ? ` <em class="warn">${st.popups.length}</em>`
            : ""
        }</div>
      </div>`;
    })
    .join("");
  return `<div class="stepper">
    <div class="sbtns">
      <button data-act="step-back" title="Previous step (Shift+←)">⏮</button>
      <button data-act="back" title="Back (←)">‹</button>
      <button data-act="toggle" class="playpause" title="Play / pause (Space)">${play.playing ? "❚❚" : "▶"}</button>
      <button data-act="fwd" title="Forward (→)">›</button>
      <button data-act="step-fwd" title="Next step (Shift+→)">⏭</button>
    </div>
    <div class="segs">${segs}</div>
  </div>`;
}

function popupModal() {
  if (!play.popup) return "";
  const { popup, who } = play.popup;
  const kindLabel =
    popup.kind === "connect"
      ? "Connection request"
      : popup.kind === "signature"
        ? "Signature request"
        : "Transaction request";
  const fee =
    popup.kind === "transaction"
      ? `<div class="fee">Network fee <b>≈ ${fmtTrust(300_000 * NET[state.network].gwei * 1e-9)} TRUST</b></div>`
      : "";
  return `<div class="mm">
    <div class="mm-top"><span class="fox">🦊</span> MetaMask <span class="net">Intuition ${state.network}</span></div>
    <div class="mm-acct">${who}’s wallet · 0x${who === "Max" ? "4b1d…9e02" : who === "Saulo" ? "7a3c…11f4" : "c0de…5a77"}</div>
    <div class="mm-kind">${kindLabel}</div>
    <h3>${esc(popup.title)}</h3>
    <div class="mm-site">quest.intuition.box</div>
    <ul>${popup.lines.map((l) => `<li>${esc(l)}</li>`).join("")}</ul>
    ${fee}
    <div class="mm-btns"><span class="b">Reject</span><span class="b primary ${play.playing ? "auto" : ""}" style="--d:${duration(play.beats[play.pos])}ms">${popup.kind === "connect" ? "Connect" : "Confirm"}</span></div>
  </div>`;
}

function inboxPanel() {
  const world = worldAfter(play.steps, play.cursor);
  const whos =
    state.persona === "all"
      ? WHO.filter((w) => w !== "Zet" || state.relay)
      : [state.persona];
  return whos
    .map((w) => {
      const items = world.inbox[w];
      return `<div class="inbox"><div class="ih"><span class="pill ${w.toLowerCase()}">${w}</span> notifications</div>${
        items.length
          ? items.map((t) => `<div class="note">🔔 ${esc(t)}</div>`).join("")
          : '<div class="note empty">nothing yet</div>'
      }</div>`;
    })
    .join("");
}

function tallyPanel() {
  const whos =
    state.persona === "all"
      ? WHO.filter((w) => w !== "Zet" || state.relay)
      : [state.persona];
  return `<table class="tally"><thead><tr><th></th><th>connect</th><th>signatures</th><th>transactions</th><th>no-popup signatures</th><th>setup / day to day</th></tr></thead><tbody>${whos
    .map((w) => {
      const t = tally(play.steps, w);
      return `<tr><td><span class="pill ${w.toLowerCase()}">${w}</span></td><td>${t.connect}</td><td class="${t.signatures ? "warn" : "ok"}">${t.signatures}</td><td class="${t.transactions ? "warn" : "ok"}">${t.transactions}</td><td class="ok">${t.silent}</td><td>${t.setupPopups} / <b>${t.dailyPopups}</b></td></tr>`;
    })
    .join(
      "",
    )}</tbody></table><p class="hint">Whole story, whatever is played. Agents sign through OWS: their popups move to the no-popup column.</p>`;
}

function delegationsPanel() {
  const world = worldAfter(play.steps, play.cursor);
  if (!world.delegations.length)
    return '<p class="hint">No delegation yet.</p>';
  return world.delegations
    .map(
      (d) =>
        `<div class="deleg ${d.status}"><b>link ${d.n}</b> ${esc(d.label)} <span>${d.status}</span></div>`,
    )
    .join("");
}

// ─── compare tab ──────────────────────────────────────────────────────────────

const SLIDERS: Partial<Record<keyof typeof state, (v: number) => string>> = {
  voices: (v) => `${v}`,
  keyShare: (v) => `${v}%`,
  congestion: (v) => `×${v}`,
  base: fmtK,
  extraLink: fmtK,
  p256: fmtK,
};
function toggle(key: keyof typeof state, label: string, hint = "") {
  return `<label class="toggle"><input type="checkbox" data-key="${key}" ${state[key] ? "checked" : ""}/> <span>${label}</span>${hint ? `<small>${hint}</small>` : ""}</label>`;
}
function slider(
  key: keyof typeof state,
  label: string,
  min: number,
  max: number,
  step: number,
) {
  const v = state[key] as number;
  return `<label class="slider"><span>${label} <b data-show="${key}">${SLIDERS[key]!(v)}</b></span><input type="range" data-key="${key}" min="${min}" max="${max}" step="${step}" value="${v}"/></label>`;
}

function compareShell() {
  return `
  <section class="card"><h2>Popups per person, every option <small>whole story: setup / day to day (signatures + transactions)</small></h2><div id="matrix"></div></section>
  <div class="grid2">
    <section class="card">
      <h2>Gas of one vote</h2>
      <div class="controls">
        ${slider("voices", "Voices the voter carries", 1, 500, 1)}
        ${slider("keyShare", "Share signed in a browser", 0, 100, 5)}
        ${slider("congestion", "Gas price × min base fee", 1, 50, 1)}
        <label class="toggle"><span>Network</span><select data-key="network">${Object.entries(
          NET,
        )
          .map(
            ([k, n]) =>
              `<option value="${k}" ${state.network === k ? "selected" : ""}>${n.label} (${n.gwei} gwei)</option>`,
          )
          .join("")}</select></label>
        ${toggle("rip7212", "P-256 precompile (RIP-7212)", "on: Intuition testnet and mainnet · off: a plain anvil fork, +213k per check")}
      </div>
      <div class="stats" id="stats"></div>
      <details><summary>Assumptions (edit)</summary><div class="controls">
        ${slider("base", "One link, wallet-signed (measured ≈ 411k)", 200_000, 800_000, 10_000)}
        ${slider("extraLink", "Each extra link (estimate)", 20_000, 300_000, 10_000)}
        ${slider("p256", "Extra gas of a key-signed link, with the precompile (estimate ≈ 37k)", 0, 150_000, 1_000)}
      </div></details>
    </section>
    <section class="card"><h2>If Max’s browser key is stolen <small id="stolen-opt"></small></h2><div id="stolen"></div></section>
  </div>`;
}

function renderCompare() {
  for (const key of Object.keys(SLIDERS) as (keyof typeof state)[]) {
    const el = document.querySelector(`[data-show="${key}"]`);
    if (el) el.textContent = SLIDERS[key]!(state[key] as number);
  }
  const whos = WHO.filter((w) => w !== "Zet" || state.relay);
  const rows = (Object.keys(OPTIONS) as OptionId[]).map((id) => {
    const steps = story({ ...state, option: id });
    return `<tr class="${id === state.option ? "on" : ""}"><td>${OPTIONS[id].short}</td>${whos
      .map((w) => {
        const t = tally(steps, w);
        return `<td><span class="dim">${t.setupPopups}</span> / <b class="${t.dailyPopups ? "warn" : "ok"}">${t.dailyPopups}</b></td>`;
      })
      .join("")}</tr>`;
  });
  set(
    "matrix",
    `<table class="matrix"><thead><tr><th>Option</th>${whos.map((w) => `<th><span class="pill ${w.toLowerCase()}">${w}</span></th>`).join("")}</tr></thead><tbody>${rows.join("")}</tbody></table><p class="hint">Toggles above apply (agents, relay, Max in browser). Day to day: delegate, relay, vote, revoke.</p>`,
  );

  const g = gasModel(state);
  set(
    "stats",
    `<div><span>per voice, browser-signed</span><b>${fmtK(g.browser.gas)}</b><small>${g.browser.links} links, ${g.browser.p256Links} P-256</small></div>
    <div><span>per voice, wallet-signed</span><b>${fmtK(g.wallet.gas)}</b><small>${g.wallet.links} links, ${g.wallet.p256Links} P-256</small></div>
    <div><span>whole vote</span><b>${fmtK(g.total)}</b><small>${g.seconds.toFixed(1)} s of the chain’s 7M gas/s</small></div>
    <div class="${g.txs > 1 ? "warn" : ""}"><span>transactions (32M cap)</span><b>${g.txs}</b><small>${g.perTx} voices per tx</small></div>
    <div><span>cost of the vote</span><b>${fmtTrust(g.trust)}</b><small>TRUST</small></div>
    <div class="${g.perVoiceTrust / g.minDeposit > 0.05 ? "warn" : ""}"><span>gas per voice vs 0.001 min deposit</span><b>${((g.perVoiceTrust / g.minDeposit) * 100).toFixed(2)}%</b><small>${fmtTrust(g.perVoiceTrust)} TRUST</small></div>`,
  );
  const st = stolen(state);
  set("stolen-opt", OPTIONS[state.option].short);
  set(
    "stolen",
    `<ul class="powers">${POWERS.map((p, i) => `<li class="${st.can[i] ? "bad" : "good"}">${st.can[i] ? "✗ can" : "✓ cannot"}: ${p}</li>`).join("")}</ul><p class="kill"><b>Kill switch.</b> ${st.kill}</p>`,
  );
}

// ─── layout ───────────────────────────────────────────────────────────────────

function shell() {
  $("app").innerHTML = `
  <header>
    <h1>Popup-free delegation <span>playground</span></h1>
    <p>Max delegates to Saulo, Saulo passes Max’s voice to Zet, Zet votes, then everyone revokes. Companion of <code>spec/brainstorm/popup-free-delegation.md</code>.</p>
  </header>
  <div class="bar">
    <nav class="tabs"><button data-tab="play">▶ Play</button><button data-tab="compare">⇄ Compare</button></nav>
    <nav class="options">${(Object.keys(OPTIONS) as OptionId[]).map((id) => `<button data-option="${id}">${OPTIONS[id].short}</button>`).join("")}</nav>
  </div>
  <section class="card intro">
    <h2 id="opt-title"></h2>
    <p id="opt-blurb"></p>
    <div class="controls">
      ${toggle("relay", "Saulo passes the voice to Zet")}
      ${toggle("maxBrowser", "Max signs in his browser", "off: MetaMask for everything")}
      ${toggle("sauloAgent", "Saulo is an agent (OWS)", "option 5")}
      ${toggle("zetAgent", "Zet is an agent (OWS)")}
    </div>
  </section>
  <div id="tab"></div>
  <footer>Gas: ${fmt(TX_GAS_CAP)} per transaction and 7M/s read from ArbGasInfo on 13579 and 1155 (2026-12-07); 661k per key-signed voice measured on a fork; extra-link and envelope costs are estimates. Option 1 + publisher, 2, 3 and 4 are proposals: the publisher relaying user operations is not built.</footer>`;
  tabShell();
}

function tabShell() {
  if (state.tab === "compare") {
    $("tab").innerHTML = compareShell();
    return;
  }
  $("tab").innerHTML = `
  <div class="playbar">
    <span>Play as</span>
    <nav class="personas">${(["all", ...WHO] as Persona[]).map((p) => `<button data-persona="${p}" class="${p === "all" ? "" : p.toLowerCase()}">${p === "all" ? "Everyone" : p}</button>`).join("")}</nav>
    <label class="slider small"><span>Speed <b id="speed-show"></b></span><input type="range" data-key="speed" min="150" max="1500" step="50" value="${state.speed}"/></label>
    <span class="hint">Space: play / pause · ← →: beat · Shift + ← →: step · click the stepper to jump</span>
  </div>
  <div class="sticky" id="stepper"></div>
  <div class="playgrid">
    <aside>
      <section class="card device" id="screen"></section>
      <div id="modal"></div>
      <section class="card" id="inbox"></section>
    </aside>
    <main>
      <section class="card mapcard">
        <div class="legend">${(Object.keys(KIND_COLOR) as MsgKind[]).map((k) => `<span><i style="background:${KIND_COLOR[k]}"></i>${{ sign: "signature (off chain)", http: "request to the server", tx: "transaction", call: "contract call", read: "read / check" }[k]}</span>`).join("")}</div>
        <div id="map"></div>
      </section>
      <div class="grid2">
        <section class="card" id="msgs"></section>
        <section class="card"><h2>Delegations</h2><div id="delegs"></div></section>
      </div>
    </main>
  </div>
  <section class="card"><h2>Popups per person <small>whole story</small></h2><div id="tally"></div></section>`;
}

function render() {
  document
    .querySelectorAll<HTMLElement>("[data-option]")
    .forEach((b) =>
      b.classList.toggle("on", b.dataset.option === state.option),
    );
  document
    .querySelectorAll<HTMLElement>("[data-tab]")
    .forEach((b) => b.classList.toggle("on", b.dataset.tab === state.tab));
  document
    .querySelectorAll<HTMLElement>("[data-persona]")
    .forEach((b) =>
      b.classList.toggle("on", b.dataset.persona === state.persona),
    );
  set("opt-title", OPTIONS[state.option].title);
  set("opt-blurb", OPTIONS[state.option].blurb);
  if (state.tab === "compare") return renderCompare();
  set("speed-show", `${state.speed} ms`);
  set("stepper", stepper());
  set("screen", screenPanel());
  set("modal", popupModal());
  set("inbox", inboxPanel());
  set("map", mapSvg());
  set("msgs", `<h2>Messages</h2>${msgList()}`);
  set("delegs", delegationsPanel());
  set("tally", tallyPanel());
}

// ─── events ───────────────────────────────────────────────────────────────────

document.addEventListener("click", (e) => {
  const t = e.target as HTMLElement;
  const get = (attr: string) =>
    t.closest<HTMLElement>(`[data-${attr}]`)?.dataset[attr];
  const seekTo = get("seek");
  if (seekTo !== undefined && Number(seekTo) >= 0) return seek(Number(seekTo));
  const tab = get("tab");
  if (tab) {
    state.tab = tab as typeof state.tab;
    tabShell();
    return reset();
  }
  const opt = get("option");
  if (opt) {
    state.option = opt as OptionId;
    return reset();
  }
  const persona = get("persona");
  if (persona) {
    state.persona = persona as Persona;
    return reset();
  }
  switch (get("act")) {
    case "toggle":
      return togglePlay();
    case "back":
      return seek(play.pos - 1);
    case "fwd":
      return seek(play.pos + 1);
    case "step-back":
      return seekStep(-1);
    case "step-fwd":
      return seekStep(1);
    case "replay":
      play.playing = true;
      return seek(0);
  }
});

document.addEventListener("keydown", (e) => {
  if (
    state.tab !== "play" ||
    (e.target as HTMLElement).tagName === "INPUT" ||
    (e.target as HTMLElement).tagName === "SELECT"
  )
    return;
  if (e.key === " ") {
    e.preventDefault();
    togglePlay();
  } else if (e.key === "ArrowLeft") {
    e.preventDefault();
    e.shiftKey ? seekStep(-1) : seek(play.pos - 1);
  } else if (e.key === "ArrowRight") {
    e.preventDefault();
    e.shiftKey ? seekStep(1) : seek(play.pos + 1);
  }
});

document.addEventListener("input", (e) => {
  const t = e.target as HTMLInputElement | HTMLSelectElement;
  const key = t.dataset.key as keyof typeof state | undefined;
  if (!key) return;
  const s = state as Record<string, unknown>;
  if (t instanceof HTMLInputElement && t.type === "checkbox") {
    s[key] = t.checked;
    return reset();
  }
  s[key] =
    t instanceof HTMLInputElement && t.type === "range"
      ? Number(t.value)
      : t.value;
  render();
});

shell();
reset();

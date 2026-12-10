/*
 * The vote-flow scene's steps: where every voice goes at each one. The
 * onboarding's timeline lists their captions; the scene draws them.
 */

export type Target = "quest" | "A" | "B" | "C";

export type Step = {
  caption: string;
  sub: string;
  /** Where each member's voice goes: two halves. The same target twice is a whole voice. */
  members: Array<[Target, Target]>;
  /** Members who voted themselves: their own vote goes straight to the quest, their delegates only back it. */
  voted?: number[];
  /** Where each delegate sends what it carries. Missing means it stakes on the quest. */
  route?: Partial<Record<"A" | "B" | "C", Target>>;
  /** Members whose second half goes to a delegate named for this quest only: drawn in another colour. */
  scoped?: number[];
  /** The quest the voices go to: its number, and what to say of it. */
  quest: { n: number; note: string };
};

/** Members on the left of the scene. */
export const MEMBER_COUNT = 12;

const DIRECT: [Target, Target] = ["quest", "quest"];
/** Every member votes itself, except those listed: `[member indexes, first half, second half]`. */
const lend = (
  ...groups: Array<[number[], Target, Target]>
): Array<[Target, Target]> =>
  Array.from({ length: MEMBER_COUNT }, (_, i) => {
    const hit = groups.find(([idx]) => idx.includes(i));
    return hit ? [hit[1], hit[2]] : DIRECT;
  });

const SPLIT = lend(
  [[0, 1, 2, 3], "A", "A"],
  [[4, 5], "A", "B"],
  [[7, 8, 9], "B", "B"],
);

/** The quest the scene opens on. */
export const NOW = { n: 7, note: "this week" };
const NEXT = { n: 8, note: "next week" };
const AFTER = { n: 9, note: "the week after" };
/** The five members who, for quest 8 only, add B. */
const ONE_QUEST = [0, 1, 3, 4, 5];

export const STEPS: Step[] = [
  {
    caption: "Every member has one voice on each quest.",
    sub: "Whatever the amount staked, a member weighs the same. Everyone can vote directly.",
    members: lend(),
    quest: NOW,
  },
  {
    caption: "Everyone names delegates.",
    sub: "Seven members give their whole voice to A or to B. Two split theirs between both. The others voted themselves this week.",
    members: SPLIT,
    quest: NOW,
  },
  {
    caption: "Vote yourself, and your vote leads.",
    sub: "One member votes on this quest. Their delegates still add a little beside it, never against it.",
    members: SPLIT,
    voted: [2],
    quest: NOW,
  },
  {
    caption: "A delegate has delegates too.",
    sub: "A trusts C and passes on everything A carries. The voices lent to A follow.",
    members: SPLIT,
    voted: [2],
    route: { A: "C" },
    quest: NOW,
  },
  {
    caption: "Trust forms chains.",
    sub: "B passes on to C as well. C now carries most of the room: a reason to spread your voice between several delegates.",
    members: SPLIT,
    voted: [2],
    route: { A: "C", B: "C" },
    quest: NOW,
  },
  {
    caption: "A new week, a new quest: your delegates are still there.",
    sub: "By default a delegation covers every quest. Nothing to sign again: the same people stake for you on quest 8.",
    members: SPLIT,
    quest: NEXT,
  },
  {
    caption: "Or name someone for one quest only.",
    sub: "Quest 8 is about a subject B knows well. Five members add B for this quest alone, beside the delegates they keep for every quest.",
    members: lend(
      [ONE_QUEST, "A", "B"],
      [[2], "A", "A"],
      [[7, 8, 9], "B", "B"],
    ),
    scoped: ONE_QUEST,
    quest: NEXT,
  },
  {
    caption: "The quest ends, and so does that delegation.",
    sub: "On quest 9 those five voices are back with their usual delegates. The one for every quest never stopped.",
    members: SPLIT,
    quest: AFTER,
  },
  {
    caption: "On every quest, the last day is yours alone.",
    sub: "Delegates stop one day before the end. Any member can still change or withdraw what was staked for them.",
    members: SPLIT,
    voted: [2, 4, 8],
    quest: { ...AFTER, note: "last day" },
  },
];

/** The scene's steps, as the onboarding's timeline lists them. */
export const VOTE_FLOW_STEPS: readonly string[] = STEPS.map((x) => x.caption);

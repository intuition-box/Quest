import { getAddress, type Address } from "viem";
import { describe, expect, it } from "vitest";

import {
  LOADED_SHARE,
  liveVoices,
  memberShare,
  voicesCarried,
  type VoiceLink,
} from "./voices-carried";

const addr = (n: number): Address =>
  getAddress(`0x${n.toString(16).padStart(40, "0")}`);
const [MAX, ANA, SAULO, ZET, EVE] = [1, 2, 3, 4, 5].map(addr);
const NOW = 1_800_000_000n;

/** A delegation of `owner` to `to`. */
const gives = (
  owner: Address | null,
  to: Address,
  rest: Partial<VoiceLink> = {},
): VoiceLink => ({
  from: owner ?? MAX,
  to,
  kind: "delegation",
  owner,
  expiresAt: null,
  ...rest,
});
/** A relay of `owner`'s voice, from its carrier `from` to `to`. */
const relays = (
  owner: Address,
  from: Address,
  to: Address,
  rest: Partial<VoiceLink> = {},
): VoiceLink => ({
  from,
  to,
  kind: "relay",
  owner,
  expiresAt: null,
  ...rest,
});

describe("liveVoices: the voices that stand now", () => {
  it("keeps a delegation and the relay that stands on it", () => {
    expect(
      liveVoices([gives(MAX, SAULO), relays(MAX, SAULO, ZET)], NOW),
    ).toEqual([
      { owner: MAX, delegate: SAULO },
      { owner: MAX, delegate: ZET },
    ]);
  });

  it("follows a voice relayed twice, whatever the order of the links", () => {
    expect(
      liveVoices(
        [relays(MAX, ZET, EVE), relays(MAX, SAULO, ZET), gives(MAX, SAULO)],
        NOW,
      ),
    ).toEqual([
      { owner: MAX, delegate: EVE },
      { owner: MAX, delegate: ZET },
      { owner: MAX, delegate: SAULO },
    ]);
  });

  it("drops an expired link, and every relay under it", () => {
    const links = [
      gives(ANA, SAULO, { expiresAt: NOW }),
      relays(ANA, SAULO, ZET),
      gives(EVE, SAULO, { expiresAt: NOW + 1n }),
    ];
    expect(liveVoices(links, NOW)).toEqual([{ owner: EVE, delegate: SAULO }]);
  });

  it("drops a relay whose carrier does not hold the voice, a link whose terms do not decode, and a voice handed back to its owner", () => {
    // the delegation MAX gave ZET's carrier was revoked: only its relay is still read
    const links = [
      relays(MAX, EVE, ZET),
      gives(null, SAULO),
      gives(MAX, SAULO),
      relays(MAX, SAULO, MAX),
    ];
    expect(liveVoices(links, NOW)).toEqual([{ owner: MAX, delegate: SAULO }]);
  });

  it("gives up on relays that never reach a delegation", () => {
    expect(
      liveVoices([relays(MAX, SAULO, ZET), relays(MAX, ZET, SAULO)], NOW),
    ).toEqual([]);
  });
});

describe("voicesCarried: the count per delegate", () => {
  const isMember = (a: string) => a === MAX || a === ANA;

  it("counts distinct owners, and the members among them", () => {
    const voices = [
      { owner: MAX, delegate: SAULO },
      { owner: MAX, delegate: SAULO }, // a second delegation of the same owner, on another quest
      { owner: ANA, delegate: SAULO },
      { owner: EVE, delegate: SAULO },
      { owner: MAX, delegate: ZET },
    ];
    expect(voicesCarried(voices, isMember)).toEqual({
      [SAULO]: { voices: 3, members: 2 },
      [ZET]: { voices: 1, members: 1 },
    });
  });

  it("reads the load as a share of the members’ voices", () => {
    expect(memberShare({ voices: 3, members: 2 }, 8)).toBe(0.25);
    expect(memberShare({ voices: 3, members: 2 }, 8) > LOADED_SHARE).toBe(
      false,
    );
    expect(memberShare({ voices: 3, members: 3 }, 8) > LOADED_SHARE).toBe(true);
    expect(memberShare(undefined, 8)).toBe(0);
    expect(memberShare({ voices: 1, members: 1 }, 0)).toBe(0);
  });
});

import { describe, expect, it } from "vitest";
import { Agent } from "@hearthkit/core";
import { createWebAdapter } from "@hearthkit/adapter-web";
import { createCecTransport, createMockCecBus, MOCK_LIVING_ROOM } from "@hearthkit/adapter-cec";
import { createScriptedClient } from "@hearthkit/llm-connectors";
import { parseArgs } from "./args.js";
import { assembleRoom } from "./room.js";
import { runReport } from "./report.js";
import { answerTurn } from "./voice-loop.js";
import { createListenClock } from "./local-listener.js";
import {
  createTurnLog, outcomesOf, summarizeTurns, turnNotes, watchTurn, type TurnLogDeps, type TurnRecord, type TurnWatched,
} from "./turn-log.js";

/**
 * The second half of the turn record: the room before and after, who planned and what it cost, and how long the
 * person took to say it. The first half — steps, outcomes, stage timings, the privacy rules — is turn-log.test.ts.
 */
async function livingRoom() {
  const platform = createWebAdapter();
  await platform.init();
  await platform.system.setInputSource("hdmi1");
  const room = await assembleRoom(parseArgs(["--room", "demo"]), platform, {
    persist: false,
    transports: async () => [createCecTransport(createMockCecBus(MOCK_LIVING_ROOM))],
  });
  const agent = new Agent({
    platform, llm: createScriptedClient(), devices: room.devices, capabilities: room.capabilities, tools: room.tools,
    confirm: async () => true,
  });
  await agent.probeCapabilities();
  return { platform, agent };
}

function disk() {
  const files: Record<string, string> = {};
  const deps: TurnLogDeps = {
    appendFile: async (path, text) => { files[path] = (files[path] ?? "") + text; },
    mkdir: async () => {},
    size: async (path) => Buffer.byteLength(files[path] ?? ""),
    rename: async (from, to) => { files[to] = files[from]!; delete files[from]; },
  };
  return { files, deps };
}

/** An agent reduced to what the record reads of it, with counters a test can move. */
function counted(start: Record<string, unknown> = {}) {
  const facts: Record<string, { value: unknown }> = Object.fromEntries(Object.entries(start).map(([k, value]) => [k, { value }]));
  const meter = { deterministic: 0, model: 0, remote: 0, localFallback: 0, chatTurns: 0, observedCost: 0 };
  const agent: TurnWatched = {
    world: { dump: () => ({ ...facts }), summarize: () => Object.entries(facts).map(([k, f]) => `${k}: ${String(f.value)}`).join("\n") },
    planning: { snapshot: () => ({ ...meter }) },
  };
  return { agent, facts, meter };
}

describe("the room before and after a turn", () => {
  it("records what the box believed when the turn began, and only the facts the turn changed", async () => {
    const { agent } = await livingRoom();
    // A box that has just started believes nothing about the room: it has read nothing yet. The first record says
    // exactly that — no `before`, and facts that arrive with no `from` — rather than a state nobody observed.
    const first = watchTurn(agent);
    expect((await answerTurn(agent, "play ps5")).record).toHaveLength(2);
    const one = first();
    expect(one.world).toEqual({ changed: { "devices.ps5.power": { to: "on" }, "tv.input": { to: "hdmi2" } } });
    expect(one.model).toEqual({ local: 1 });             // planned on this box, no model, nothing to cost

    await answerTurn(agent, "set the volume to 20");
    const third = watchTurn(agent);
    await answerTurn(agent, "turn it down");
    const { world } = third();
    expect(world?.before).toEqual(["devices.ps5.power: on", "tv.input: hdmi2", "tv.muted: false", "tv.volume: 20"]);
    expect(world?.changed).toEqual({ "tv.volume": { from: 20, to: 10 } });   // and nothing that stayed as it was
  });

  it("a turn that changes nothing says so by saying nothing", () => {
    const { agent } = counted({ "tv.volume": 30 });
    expect(watchTurn(agent)()).toEqual({ world: { before: ["tv.volume: 30"] } });
  });

  it("a fact learned during the turn has no `from`; one that was known has both ends", () => {
    const { agent, facts } = counted({ "tv.volume": 30 });
    const done = watchTurn(agent);
    facts["tv.volume"] = { value: 45 };
    facts["tv.muted"] = { value: false };
    expect(done().world?.changed).toEqual({ "tv.muted": { to: false }, "tv.volume": { from: 30, to: 45 } });
  });

  it("an empty room at the start is not written down as a list of nothing", () => {
    const { agent } = counted();
    expect(watchTurn(agent)()).toEqual({});
  });
});

describe("who planned, and what it said it cost", () => {
  it("counts only this turn's planning, and carries ModelPilot's reported cost", () => {
    const { agent, meter } = counted();
    meter.deterministic = 7; meter.remote = 2; meter.observedCost = 0.004;      // earlier turns
    const done = watchTurn(agent);
    meter.remote++; meter.observedCost += 0.0012;
    expect(done().model).toEqual({ remote: 1, cost: 0.0012 });
  });

  it("a plan ModelPilot could not make is not counted as one it made, and reports no cost", () => {
    const { agent, meter } = counted();
    const done = watchTurn(agent);
    meter.localFallback++;
    expect(done().model).toEqual({ fallback: 1 });
  });

  it("a conversation turn is a model call and is counted as one", () => {
    const { agent, meter } = counted();
    const done = watchTurn(agent);
    meter.chatTurns++;
    expect(done().model).toEqual({ chat: 1 });
  });
});

describe("wake word → end of speech", () => {
  /** A clock the test moves, and the listen clock reading it. */
  const timed = () => {
    let t = 0;
    const clock = createListenClock(() => t);
    return (event: string, at: number): number | undefined => { t = at; return clock({ event }); };
  };

  it("is the time between the two as they arrive, reported with the transcript", () => {
    const at = timed();
    expect(at("wake", 4_000)).toBeUndefined();
    expect(at("speech_started", 4_300)).toBeUndefined();
    expect(at("speech_ended", 6_100)).toBeUndefined();
    expect(at("stt_result", 11_000)).toBe(2_100);          // however long recognition then took
  });

  it("does not use the events' own at_ms: the voice detector's restarts at the wake word and the wake's does not", () => {
    // As logged on the Pi: wake at 3000 on the stream's clock, speech_ended at 2600 on the detector's.
    let t = 50_000;
    const clock = createListenClock(() => t);
    clock({ event: "wake", at_ms: 3_000 } as { event: string });
    t = 52_700;
    clock({ event: "speech_ended", at_ms: 2_600 } as { event: string });
    expect(clock({ event: "stt_result" })).toBe(2_700);
  });

  it("counts through a wake word that was followed by a pause, to the end of the sentence that came after", () => {
    const at = timed();
    at("wake", 1_000); at("speech_ended", 1_600); at("wake_tail", 1_600); at("speech_ended", 4_200);
    expect(at("stt_result", 9_000)).toBe(3_200);
  });

  it("counts from the window opened after a question, when there was no wake word", () => {
    const at = timed();
    at("armed", 10_000); at("speech_ended", 11_500);
    expect(at("stt_result", 12_000)).toBe(1_500);
  });

  it("gives no number when there was no wake to count from, and never carries one into the next utterance", () => {
    const at = timed();
    at("speech_ended", 2_000);
    expect(at("stt_result", 3_000)).toBeUndefined();
    at("wake", 5_000); at("speech_ended", 6_000);
    expect(at("stt_result", 7_000)).toBe(1_000);
    at("speech_ended", 9_000);
    expect(at("stt_result", 9_500)).toBeUndefined();
  });
});

describe("ten commands, ten records", () => {
  it("each has the goal, the steps with their outcomes, the room before and what changed, who planned, and the times", async () => {
    const { agent } = await livingRoom();
    const d = disk();
    const log = createTurnLog({ dir: "state", deps: d.deps });
    const commands = ["play ps5", "set the volume to 20", "mute", "unmute", "set the volume to 35", "switch to hdmi 1", "mute", "unmute", "set the volume to 25", "switch to hdmi 2"];
    for (const [i, command] of commands.entries()) {
      const began = Date.now();
      const done = watchTurn(agent);
      const turn = await answerTurn(agent, command);
      const record: TurnRecord = {
        at: new Date(began).toISOString(), session: "hs-1", from: "typed", heard: command, reply: turn.text,
        steps: turn.record, outcomes: outcomesOf(turn.record), ms: { answer: Date.now() - began, turn: Date.now() - began },
        ...done(),
      };
      await log.write(record);
      expect(turn.record.length, `"${command}" (#${i}) ran no step`).toBeGreaterThan(0);
    }
    const text = Object.values(d.files).join("");
    const records = text.trim().split("\n").map((l) => JSON.parse(l) as TurnRecord);
    expect(records).toHaveLength(10);
    expect(records[0]!.world!.before).toBeUndefined();   // nothing was known before the first turn, and nothing is claimed
    for (const [i, r] of records.entries()) {
      expect(r.heard).toBeTruthy();
      expect(r.reply).toBeTruthy();
      expect(r.steps!.length).toBeGreaterThan(0);
      expect(Object.keys(r.outcomes!).length).toBeGreaterThan(0);
      if (i > 0) expect(r.world!.before!.length).toBeGreaterThan(0);
      expect(Object.keys(r.world!.changed!).length).toBeGreaterThan(0);
      expect(r.model).toEqual({ local: 1 });
      expect(typeof r.ms.turn).toBe("number");
    }
    // No recording, frame or credential has a way in: a record is text, numbers and flags.
    expect(text).not.toMatch(/RIFF|data:audio|data:image|MODELPILOT|api[_-]?key/i);
  });
});

const turn = (more: Partial<TurnRecord> = {}): TurnRecord => ({
  at: "2026-11-19T08:00:00.000Z", session: "hs-1", from: "spoken", language: "en", heard: "volume up please, it's grandma's programme",
  steps: ["tv.audio.set_volume(level=45) — verified · wanted tv.volume = 45 ±8 · read 45"], outcomes: { verified: 1 },
  reply: "The volume is now 45.", ms: { listen: 2100, audio: 1900, recognise: 5600, answer: 900, firstSound: 300, turn: 15200 },
  world: { before: ["tv.volume: 37"], changed: { "tv.volume": { from: 37, to: 45 } } }, model: { local: 1 }, ...more,
});

describe("hearth turns, with the second half", () => {
  it("says who planned and what was reported, how many turns changed the room, and how long people took to speak", () => {
    const text = summarizeTurns([
      turn(),
      turn({ model: { remote: 1, cost: 0.0012 }, ms: { listen: 3100, turn: 9000 } }),
      turn({ model: { chat: 1 }, world: { before: ["tv.volume: 45"] }, steps: [], outcomes: {}, ms: { turn: 4000 } }),
      turn({ model: { fallback: 1 }, ms: { turn: 5000 } }),
    ]);
    expect(text).toMatch(/Planned: 1 on this box with no model, 1 by ModelPilot \(\$0\.0012 reported\), 1 on this box after ModelPilot gave nothing usable, 1 conversation turn\./);
    expect(text).toMatch(/3 turns changed what the box knows about the room\./);
    expect(text).toMatch(/listening → end of speech\s+2\s+2100\s+3100/);
  });

  it("does not call a plan free because nothing was reported for it", () => {
    expect(summarizeTurns([turn({ model: { remote: 1 } })])).toMatch(/1 by ModelPilot \(no cost reported\)/);
  });

  it("says nothing about planning or the room for records written before either was kept", () => {
    const { world: _w, model: _m, ...old } = turn();
    const text = summarizeTurns([old]);
    expect(text).not.toMatch(/Planned|changed what the box knows/);
  });
});

describe("the turn record in hearth report", () => {
  it("is counts and times in the notes — and none of what was said or answered", async () => {
    const platform = createWebAdapter();
    await platform.init();
    const out: string[] = [];
    await runReport(parseArgs(["report", "--room", "demo", "--yes", "--quiet"]), platform, { out: (t) => { out.push(t); }, err: () => {} }, {
      turns: async () => [turn(), turn({ at: "2026-11-20T08:00:00.000Z", from: "typed", outcomes: { failed: 1 }, ms: { answer: 700, turn: 8000 } })],
    });
    const md = out.join("");
    expect(md).toContain("turn log: 2 turns recorded on this box, 2026-11-19 to 2026-11-20 (1 spoken, 1 typed); steps: 1 verified, 1 failed");
    expect(md).toContain("turn log: planned 2 on this box with no model");
    expect(md).toMatch(/turn log: listening → end of speech median 2100 ms, p95 2100 \(n 1\); end of speech → transcript median 5600 ms/);
    expect(md).not.toMatch(/grandma|The volume is now 45/);
  });

  it("a box with no record, or one that cannot be read, adds nothing", async () => {
    expect(turnNotes([])).toEqual([]);
    const platform = createWebAdapter();
    await platform.init();
    const out: string[] = [];
    await runReport(parseArgs(["report", "--room", "demo", "--quiet"]), platform, { out: (t) => { out.push(t); }, err: () => {} }, {
      turns: async () => { throw new Error("EACCES"); },
    });
    expect(out.join("")).not.toContain("turn log");
  });
});

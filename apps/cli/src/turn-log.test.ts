import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  createTurnLog, forgetTurns, outcomesOf, percentile, plain, readTurns, summarizeTurns, turnLogDir, type TurnLogDeps, type TurnRecord,
} from "./turn-log.js";

/** A disk in memory: what was appended, and what was moved where. */
function disk(start: Record<string, string> = {}) {
  const files: Record<string, string> = { ...start };
  const made: string[] = [];
  const deps: TurnLogDeps = {
    appendFile: async (path, text) => { files[path] = (files[path] ?? "") + text; },
    mkdir: async (path) => { made.push(path); },
    size: async (path) => Buffer.byteLength(files[path] ?? ""),
    rename: async (from, to) => { files[to] = files[from]!; delete files[from]; },
  };
  return { files, made, deps };
}

const turn = (more: Partial<TurnRecord> = {}): TurnRecord => ({
  at: "2026-11-19T08:00:00.000Z", session: "hs-1", from: "spoken", language: "en", heard: "volume up",
  steps: ["tv.audio.set_volume(level=45) — verified · wanted tv.volume = 45 ±8 · read 45"], outcomes: { verified: 1 },
  reply: "The volume is now 45.", ms: { audio: 1900, recognise: 5600, answer: 900, firstSound: 300, turn: 15200 }, ...more,
});

const at = (dir: string, name: string) => join(dir, name);

describe("the turn log", () => {
  it("appends one line per turn, in a directory it makes on first use", async () => {
    const d = disk();
    const log = createTurnLog({ dir: "state", deps: d.deps });
    await log.write(turn());
    await log.write(turn({ heard: "volume down" }));
    expect(d.made).toEqual(["state"]);
    const lines = d.files[at("state", "turns.jsonl")]!.trim().split("\n").map((l) => JSON.parse(l) as TurnRecord);
    expect(lines.map((l) => l.heard)).toEqual(["volume up", "volume down"]);
    expect(lines[0]!.ms.recognise).toBe(5600);
  });

  it("with --quiet-transcripts keeps the outcomes and the timings, and none of the words", async () => {
    const d = disk();
    await createTurnLog({ dir: "state", deps: d.deps, redact: true }).write(turn());
    const text = d.files[at("state", "turns.jsonl")]!;
    expect(text).not.toMatch(/volume up|The volume is now/);
    const kept = JSON.parse(text) as TurnRecord;
    expect(kept.outcomes).toEqual({ verified: 1 });
    expect(kept.ms.turn).toBe(15200);
  });

  it("never writes a recording, a frame or anything else that is not text, a number or a flag", async () => {
    const d = disk();
    const leaky = { ...turn(), audio: new Uint8Array([1, 2, 3]), frame: Buffer.from("jpeg"), speak: () => "x", when: new Date(0), ms: { turn: 1, wav: new Uint8Array(4) } } as unknown as TurnRecord;
    await createTurnLog({ dir: "state", deps: d.deps }).write(leaky);
    const kept = JSON.parse(d.files[at("state", "turns.jsonl")]!) as Record<string, unknown>;
    expect(Object.keys(kept).sort()).toEqual(["at", "from", "heard", "language", "ms", "outcomes", "reply", "session", "steps"]);
    expect(kept.ms).toEqual({ turn: 1 });
  });

  it("is bounded: past the limit the file is moved aside, replacing the one before", async () => {
    const d = disk({ [at("state", "turns.jsonl")]: "x".repeat(600), [at("state", "turns.1.jsonl")]: "older" });
    await createTurnLog({ dir: "state", deps: d.deps, maxBytes: 500 }).write(turn());
    expect(d.files[at("state", "turns.1.jsonl")]).toBe("x".repeat(600));
    expect(d.files[at("state", "turns.jsonl")]!.trim().split("\n")).toHaveLength(1);
  });

  it("a record that cannot be written does not fail the turn, and is said once", async () => {
    const said: string[] = [];
    const deps: TurnLogDeps = { ...disk().deps, appendFile: async () => { throw new Error("EROFS: read-only file system"); } };
    const log = createTurnLog({ dir: "state", deps, onError: (m) => said.push(m) });
    await expect(log.write(turn())).resolves.toBeUndefined();
    await log.write(turn());
    expect(said).toEqual(["EROFS: read-only file system"]);
  });

  it("lives under the state directory, the XDG one when it is set", () => {
    expect(turnLogDir({ HOME: "/home/pi" })).toBe(join("/home/pi", ".local", "state", "hearth"));
    expect(turnLogDir({ HOME: "/home/pi", XDG_STATE_HOME: "/var/state" })).toBe(join("/var/state", "hearth"));
  });
});

describe("plain", () => {
  it("passes text, numbers, flags and plain nests of them; cuts long text; drops the rest", () => {
    expect(plain({ a: 1, b: "x", c: true, d: [1, "y"], e: { f: null } })).toEqual({ a: 1, b: "x", c: true, d: [1, "y"], e: { f: null } });
    expect(plain({ a: NaN, b: undefined, c: new Map(), d: Symbol("s") })).toEqual({});
    expect((plain("z".repeat(3000)) as string).length).toBe(2001);
  });
});

describe("reading the log back", () => {
  it("reads the older file first, and skips a torn line rather than showing nothing", async () => {
    const files: Record<string, string> = {
      [at("state", "turns.1.jsonl")]: JSON.stringify(turn({ heard: "first" })) + "\n",
      [at("state", "turns.jsonl")]: JSON.stringify(turn({ heard: "second" })) + "\n{\"at\":\"2026-11-19T08:0",
    };
    const records = await readTurns("state", async (p) => { if (!(p in files)) throw new Error("ENOENT"); return files[p]!; });
    expect(records.map((r) => r.heard)).toEqual(["first", "second"]);
    expect(await readTurns("nowhere", async () => { throw new Error("ENOENT"); })).toEqual([]);
  });

  it("forgets both files with one command", async () => {
    const removed: string[] = [];
    expect(await forgetTurns("state", async (p) => { removed.push(p); })).toBe(2);
    expect(removed).toEqual([at("state", "turns.1.jsonl"), at("state", "turns.jsonl")]);
    expect(await forgetTurns("state", async () => { throw new Error("ENOENT"); })).toBe(0);
  });
});

describe("hearth turns", () => {
  it("says there is nothing when there is nothing", () => {
    expect(summarizeTurns([])).toBe("No turns recorded on this box yet.\n");
  });

  it("counts the turns and their outcomes, and gives a median and a p95 for each stage that was measured", () => {
    const records = [
      turn({ ms: { recognise: 4000, answer: 1000, firstSound: 300, turn: 13000 } }),
      turn({ ms: { recognise: 6000, answer: 900, firstSound: 400, turn: 15000 } }),
      turn({ from: "typed", outcomes: { failed: 1 }, ms: { answer: 700, turn: 8000 } }),
      turn({ at: "2026-11-20T09:00:00.000Z", asked: true, outcomes: { denied: 1 }, speechFallback: "403", ms: { recognise: 5000, answer: 800, firstSound: 250, turn: 7000 } }),
    ];
    const text = summarizeTurns(records);
    expect(text).toMatch(/^4 turns recorded, 2026-11-19 to 2026-11-20: 3 spoken, 1 typed\./);
    expect(text).toMatch(/Steps: 2 verified, 1 failed, 1 denied\./);
    expect(text).toMatch(/1 ended on a question; 1 spoken by the fallback voice\./);
    expect(text).toMatch(/end of speech → transcript\s+3\s+5000\s+6000/);
    expect(text).toMatch(/whole turn\s+4\s+8000\s+15000/);
  });

  it("percentile is the nearest rank", () => {
    expect(percentile([], 0.5)).toBeUndefined();
    expect(percentile([5], 0.95)).toBe(5);
    expect(percentile([1, 2, 3, 4, 5, 6, 7, 8, 9, 10], 0.5)).toBe(5);
    expect(percentile([1, 2, 3, 4, 5, 6, 7, 8, 9, 10], 0.95)).toBe(10);
  });

  it("reads the outcome off each record line", () => {
    expect(outcomesOf([
      "tv.audio.set_volume(level=45) — verified · wanted tv.volume = 45 ±8 · read 45",
      "tv.display.set_layout(layout=panel) — unverified (nothing here can read it back)",
      "tv.input.switch(source=hdmi3) — denied (Declined.)",
    ])).toEqual({ verified: 1, unverified: 1, denied: 1 });
  });
});

import { describe, expect, it } from "vitest";
import { createArecordInput } from "./arecord-input.js";
import type { SpawnedProcess, Spawner } from "./process.js";

const FORMAT = { sampleRate: 16_000, channels: 1 };

function scripted(chunks: number[][], o: { exit?: number | null; stderr?: string } = {}): { spawn: Spawner; calls: string[][]; killed: () => boolean } {
  const calls: string[][] = [];
  let killed = false;
  const spawn: Spawner = (cmd, args) => {
    calls.push([cmd, ...args]);
    const p: SpawnedProcess = {
      stdout: (async function* () { for (const c of chunks) yield Uint8Array.from(c); })(),
      stderr: () => o.stderr ?? "",
      kill: () => { killed = true; },
      exit: Promise.resolve(o.exit === undefined ? 0 : o.exit),
    };
    return p;
  };
  return { spawn, calls, killed: () => killed };
}

async function collect(it: AsyncIterable<Uint8Array>): Promise<number[][]> {
  const out: number[][] = [];
  for await (const c of it) out.push(Array.from(c));
  return out;
}

describe("arecord microphone input", () => {
  it("asks arecord for raw 16-bit mono at the model's rate, on the chosen device", async () => {
    const s = scripted([[1, 0]]);
    const input = createArecordInput({ device: "hw:2,0", format: FORMAT, spawn: s.spawn });
    const stream = input.open();
    await input.close();                    // closing first: a clean end, not a device fault
    await collect(stream);
    expect(s.calls[0]).toEqual(["arecord", "-D", "hw:2,0", "-f", "S16_LE", "-r", "16000", "-c", "1", "-t", "raw", "-q"]);
  });

  it("keeps every sample whole when a read ends on an odd byte", async () => {
    const s = scripted([[1, 0, 2], [0, 3, 0]]);
    const input = createArecordInput({ device: "default", format: FORMAT, spawn: s.spawn });
    const stream = input.open();
    const got: number[][] = [];
    const it = stream[Symbol.asyncIterator]();
    got.push(Array.from((await it.next()).value as Uint8Array));
    got.push(Array.from((await it.next()).value as Uint8Array));
    await input.close();
    expect(got).toEqual([[1, 0], [2, 0, 3, 0]]);
    expect(got.every((c) => c.length % 2 === 0)).toBe(true);
  });

  it("throws, with arecord's own words, when the device goes away", async () => {
    const s = scripted([[1, 0]], { exit: 1, stderr: "arecord: main:831: audio open error: Device or resource busy" });
    const input = createArecordInput({ device: "default", format: FORMAT, spawn: s.spawn });
    await expect(collect(input.open())).rejects.toThrow(/stopped capturing from "default": arecord: main:831: audio open error/);
  });

  it("says so when arecord cannot be started at all", async () => {
    const s = scripted([], { exit: null });
    const input = createArecordInput({ device: "default", format: FORMAT, spawn: s.spawn });
    await expect(collect(input.open())).rejects.toThrow(/could not be started/);
  });

  // 2026-11-13, live: the pipeline waited 12.8 s for a recogniser, nothing read the pipe, and arecord died of an overrun.
  it("drains arecord while the consumer is busy, keeps only the newest audio, and carries on when it comes back", async () => {
    let produced = 0;
    let release: () => void = () => {};
    const more = new Promise<void>((r) => { release = r; });
    const spawn: Spawner = () => ({
      stdout: (async function* () {
        for (let i = 0; i < 50; i++) { produced++; yield Uint8Array.from([i, 0, i, 0]); }      // 50 chunks of two samples
        await more;
        yield Uint8Array.from([99, 0]);
      })(),
      stderr: () => "",
      kill: () => {},
      exit: Promise.resolve(0),
    });
    // Room for 8 bytes: two chunks. 16 kHz mono is 32 bytes a millisecond, so a quarter of a millisecond.
    const input = createArecordInput({ device: "default", format: FORMAT, spawn, maxBufferedMs: 0.25 });
    const it = input.open()[Symbol.asyncIterator]();
    expect(Array.from((await it.next()).value as Uint8Array)).toEqual([0, 0, 0, 0]);
    await new Promise((r) => setTimeout(r, 20));                // the consumer is away; the process keeps writing
    expect(produced).toBe(50);                                   // and every write was taken: no back-pressure, no overrun
    expect(Array.from((await it.next()).value as Uint8Array)).toEqual([48, 0, 48, 0]);   // the newest two are what is left
    expect(Array.from((await it.next()).value as Uint8Array)).toEqual([49, 0, 49, 0]);
    release();
    expect(Array.from((await it.next()).value as Uint8Array)).toEqual([99, 0]);
    await input.close();
    expect((await it.next()).done).toBe(true);
  });

  // 2026-12-02, live: the same microphone at the same settings in a silent room read 0.005 on one open and 0.29 on the next.
  describe("a capture that comes up as noise", () => {
    /** 100 ms of 16 kHz mono at a steady level (a square wave: its rms is its amplitude). */
    const tenth = (level: number): Uint8Array => {
      const out = new Uint8Array(1600 * 2); const view = new DataView(out.buffer);
      for (let i = 0; i < 1600; i++) view.setInt16(i * 2, Math.round((i % 2 ? -1 : 1) * level * 32767), true);
      return out;
    };
    /** One scripted capture per open; each runs through its levels, then stays open until killed. */
    const microphone = (opensLevels: number[][]) => {
      let opened = 0; const killed: number[] = [];
      const spawn: Spawner = () => {
        const mine = opened++;
        const levels = opensLevels[Math.min(mine, opensLevels.length - 1)]!;
        let die: () => void = () => {};
        const dead = new Promise<void>((r) => { die = r; });
        return {
          stdout: (async function* () { for (const l of levels) yield tenth(l); await dead; })(),
          stderr: () => "", kill: () => { killed.push(mine); die(); }, exit: dead.then(() => null),
        };
      };
      return { spawn, opened: () => opened, killed };
    };
    const quiet = Array<number>(20).fill(0.008);
    const white = Array<number>(20).fill(0.29);
    const take = async (it: AsyncIterator<Uint8Array>, n: number): Promise<number> => { let got = 0; for (let i = 0; i < n; i++) { const r = await it.next(); if (r.done) break; got++; } return got; };

    it("is opened again until one comes up quiet, and each open is reported", async () => {
      const mic = microphone([white, white, quiet]);
      const reports: string[] = [];
      const input = createArecordInput({ device: "default", format: FORMAT, spawn: mic.spawn, settle: { pauseMs: 0, sleep: async () => {}, onReport: (r) => reports.push(`${r.open} ${r.floor.toFixed(2)} ${r.verdict}`) } });
      const it = input.open()[Symbol.asyncIterator]();
      await take(it, 15 + 15 + 18);
      expect(reports).toEqual(["1 0.29 reopening", "2 0.29 reopening", "3 0.01 settled"]);
      expect(mic.opened()).toBe(3);
      expect(mic.killed).toEqual([0, 1]);                 // the noisy ones were closed; the quiet one is the capture
      await input.close();
    });

    it("a quiet first open is the capture: nothing is reopened and no audio is held back while it is watched", async () => {
      const mic = microphone([quiet]);
      const reports: string[] = [];
      const input = createArecordInput({ device: "default", format: FORMAT, spawn: mic.spawn, settle: { onReport: (r) => reports.push(r.verdict) } });
      const it = input.open()[Symbol.asyncIterator]();
      expect(Array.from((await it.next()).value as Uint8Array)).toEqual(Array.from(tenth(0.008)));   // the first 100 ms arrives before any verdict
      expect(reports).toEqual([]);
      await take(it, 16);
      expect(reports).toEqual(["settled"]);
      expect(mic.opened()).toBe(1);
      await input.close();
    });

    it("a loud room is not noise: one quiet tenth of a second in the window and the capture is kept", async () => {
      const television = [0.2, 0.3, 0.25, 0.3, 0.2, 0.02, 0.3, 0.28, 0.3, 0.2, 0.3, 0.3, 0.25, 0.3, 0.2, 0.3, 0.3, 0.3];
      const mic = microphone([television]);
      const reports: string[] = [];
      const input = createArecordInput({ device: "default", format: FORMAT, spawn: mic.spawn, settle: { onReport: (r) => reports.push(`${r.floor.toFixed(2)} ${r.verdict}`) } });
      await take(input.open()[Symbol.asyncIterator](), 16);
      expect(reports).toEqual(["0.02 settled"]);
      expect(mic.opened()).toBe(1);
      await input.close();
    });

    it("gives up after the opens it was allowed, keeps the last one, and says that it is still noise", async () => {
      const mic = microphone([white]);
      const reports: string[] = [];
      const input = createArecordInput({ device: "default", format: FORMAT, spawn: mic.spawn, settle: { opens: 3, pauseMs: 0, sleep: async () => {}, onReport: (r) => reports.push(`${r.open} ${r.verdict}`) } });
      const it = input.open()[Symbol.asyncIterator]();
      expect(await take(it, 15 + 15 + 20)).toBe(50);       // and the last open goes on being heard
      expect(reports).toEqual(["1 reopening", "2 reopening", "3 gave-up"]);
      expect(mic.opened()).toBe(3);
      expect(mic.killed).toEqual([0, 1]);
      await input.close();
    });

    it("closed while waiting to open again, it does not open again", async () => {
      const mic = microphone([white]);
      let closeNow: () => Promise<void> = async () => {};
      const input = createArecordInput({ device: "default", format: FORMAT, spawn: mic.spawn, settle: { sleep: async () => { await closeNow(); } } });
      closeNow = () => input.close();
      const it = input.open()[Symbol.asyncIterator]();
      await take(it, 15);
      expect((await it.next()).done).toBe(true);
      expect(mic.opened()).toBe(1);
    });

    it("without the option the first open is the capture, whatever it sounds like", async () => {
      const mic = microphone([white]);
      const input = createArecordInput({ device: "default", format: FORMAT, spawn: mic.spawn });
      await take(input.open()[Symbol.asyncIterator](), 20);
      expect(mic.opened()).toBe(1);
      await input.close();
    });
  });

  it("kills the process on close", async () => {
    const s = scripted([]);
    const input = createArecordInput({ device: "default", format: FORMAT, spawn: s.spawn });
    void input.open()[Symbol.asyncIterator]().next().catch(() => {});
    await new Promise((r) => setTimeout(r, 0));
    await input.close();
    expect(s.killed()).toBe(true);
  });
});

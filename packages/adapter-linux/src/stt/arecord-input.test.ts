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

  it("kills the process on close", async () => {
    const s = scripted([]);
    const input = createArecordInput({ device: "default", format: FORMAT, spawn: s.spawn });
    void input.open()[Symbol.asyncIterator]().next().catch(() => {});
    await new Promise((r) => setTimeout(r, 0));
    await input.close();
    expect(s.killed()).toBe(true);
  });
});

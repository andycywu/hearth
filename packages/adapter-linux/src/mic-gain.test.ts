import { describe, it, expect } from "vitest";
import { applyCaptureGain } from "./mic-gain.js";
import type { Runner } from "./run.js";

// Recorded on the Pi 3B with the ReSpeaker 4-Mic, 2026-11-10.
const LISTING = "**** List of CAPTURE Hardware Devices ****\ncard 1: seeed4micvoicec [seeed-4mic-voicecard], device 0: bcm2835-i2s-ac10x-codec0 ac10x-codec0-0 []\n  Subdevices: 1/1\n  Subdevice #0: subdevice #0\n";
const sget = (control: string, level: number) =>
  `Simple mixer control '${control}',0\n  Capabilities: volume\n  Playback channels: Mono\n  Capture channels: Mono\n  Limits: 0 - 31\n  Mono: ${level} [${Math.round(level / 31 * 100)}%] [${level}.00dB]\n`;

function rig(levels: Record<string, number>, listing = LISTING) {
  const calls: string[] = [];
  const run: Runner = async (cmd, args) => {
    calls.push([cmd, ...args].join(" "));
    if (cmd === "arecord") return { code: 0, stdout: listing, stderr: "" };
    if (cmd === "amixer" && args[2] === "sset") { levels[args[3]!] = Number(args[4]); return { code: 0, stdout: sget(args[3]!, levels[args[3]!]!), stderr: "" }; }
    if (cmd === "amixer" && args[2] === "sget") return { code: 0, stdout: sget(args[3]!, levels[args[3]!] ?? 0), stderr: "" };
    return { code: 127, stdout: "", stderr: "not found" };
  };
  return { run, calls };
}

describe("applyCaptureGain", () => {
  it("sets all four ADC gains on the ReSpeaker card and reports what it read back", async () => {
    const { run, calls } = rig({});
    expect(await applyCaptureGain(run, 12)).toEqual({ status: "verified", detail: "ADC PGA 12 dB on card 1 (seeed4micvoicec), read back 12 12 12 12" });
    expect(calls.filter((c) => c.includes("sset"))).toEqual([1, 2, 3, 4].map((n) => `amixer -c 1 sset ADC${n} PGA gain 12`));
    expect(calls.filter((c) => c.includes("sget"))).toHaveLength(4);
  });

  it("is unsupported, not a guess, on a box without that HAT", async () => {
    const { run, calls } = rig({}, "**** List of CAPTURE Hardware Devices ****\ncard 0: Headset [USB Headset], device 0: USB Audio [USB Audio]\n");
    expect((await applyCaptureGain(run, 12)).status).toBe("unsupported");
    expect(calls.some((c) => c.startsWith("amixer"))).toBe(false);
  });

  it("is failed when the chip reads back something else", async () => {
    const levels: Record<string, number> = {};
    const { run } = rig(levels);
    // A stuck channel: the set is accepted, the read-back does not move.
    const stuck: Runner = async (cmd, args) => {
      const r = await run(cmd, args);
      if (cmd === "amixer" && args[3] === "ADC3 PGA gain") return { ...r, stdout: sget("ADC3 PGA gain", 0) };
      return r;
    };
    const result = await applyCaptureGain(stuck, 12);
    expect(result.status).toBe("failed");
    expect(result.detail).toContain("read back 12 12 0 12");
  });

  it("refuses a gain outside the chip's range before touching anything", async () => {
    const { run, calls } = rig({});
    expect((await applyCaptureGain(run, 40)).status).toBe("failed");
    expect(calls).toEqual([]);
  });
});

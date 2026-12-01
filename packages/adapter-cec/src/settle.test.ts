import { describe, it, expect } from "vitest";
import { cecHandlers } from "./capabilities.js";
import type { CecDevice, CecPowerStatus, CecTransport } from "./types.js";

/**
 * A television that takes its time.
 *
 * Told to stand by, the first real set this ran against still answered `on` when the read-back arrived, and was in
 * standby six seconds later: a command that worked, reported `failed` (2026-12-01). The power commands can now wait
 * for the device to say it has got there. These tests are that wait, on a bus whose answers are scripted.
 */
const TV: CecDevice = { logical: 0, physical: "0.0.0.0", osdName: "TV" };

function slowBus(answers: Array<CecPowerStatus | Error>) {
  const asked: string[] = [];
  const slept: number[] = [];
  const bus = {
    available: async () => true,
    scan: async () => [TV],
    powerStatus: async () => {
      asked.push("status");
      const next = answers.length > 1 ? answers.shift()! : answers[0]!;
      if (next instanceof Error) throw next;
      return next;
    },
    wake: async () => { asked.push("wake"); },
    standby: async () => { asked.push("standby"); },
    imageViewOn: async () => { asked.push("image_view_on"); },
  } as unknown as CecTransport;
  const sleep = async (ms: number): Promise<void> => { slept.push(ms); };
  return { bus, asked, slept, sleep };
}

describe("a CEC power command that waits for the device to get there", () => {
  it("asks until the set says standby, then returns — so the read-back that follows reads standby", async () => {
    const { bus, asked, slept, sleep } = slowBus(["on", "on", "to_standby", "standby"]);
    await cecHandlers(bus, [{ deviceId: "tv", device: TV }], { settleMs: 8_000, sleep })["tv.power.off"]!({});
    expect(asked).toEqual(["standby", "status", "status", "status", "status"]);
    expect(slept).toEqual([1_000, 1_000, 1_000]);
  });

  it("gives up at the limit when the set never gets there, and leaves the verdict to the read-back", async () => {
    const { bus, asked, slept, sleep } = slowBus(["on"]);
    await cecHandlers(bus, [{ deviceId: "tv", device: TV }], { settleMs: 3_000, sleep })["tv.power.off"]!({});
    expect(slept).toEqual([1_000, 1_000, 1_000]);
    expect(asked.filter((a) => a === "standby")).toHaveLength(1);   // the command itself is sent once
  });

  it("does not wait on a device that does not report its power: that is unverified, not slow", async () => {
    const { bus, slept, sleep } = slowBus(["unknown"]);
    await cecHandlers(bus, [{ deviceId: "tv", device: TV }], { settleMs: 8_000, sleep })["tv.power.off"]!({});
    expect(slept).toEqual([]);
  });

  it("stops waiting when the bus cannot be asked", async () => {
    const { bus, slept, sleep } = slowBus([new Error("cec-ctl: no such device")]);
    await cecHandlers(bus, [{ deviceId: "tv", device: TV }], { settleMs: 8_000, sleep })["tv.power.off"]!({});
    expect(slept).toEqual([]);
  });

  it("waits the same way for a set that is waking", async () => {
    const { bus, asked, slept, sleep } = slowBus(["standby", "to_on", "on"]);
    await cecHandlers(bus, [{ deviceId: "tv", device: TV }], { settleMs: 8_000, sleep })["tv.power.on"]!({});
    expect(asked).toEqual(["image_view_on", "status", "status", "status"]);
    expect(slept).toEqual([1_000, 1_000]);
  });

  it("without a settle time, returns as soon as the bus took the message — as it always did", async () => {
    const { bus, asked, slept, sleep } = slowBus(["on"]);
    await cecHandlers(bus, [{ deviceId: "tv", device: TV }], { sleep })["tv.power.off"]!({});
    expect(asked).toEqual(["standby"]);
    expect(slept).toEqual([]);
  });
});

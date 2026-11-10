import type { Runner } from "./run.js";

/**
 * The microphone's analogue gain, set at start and read back.
 *
 * The ReSpeaker 4-Mic's codec (ac108) has one programmable-gain amplifier per ADC, 0–31 dB, and it comes up at 0 dB
 * every boot: `amixer` settings do not survive a reboot unless someone runs `alsactl store` as root. On 2026-11-10 the
 * owner's voice at one metre reached the keyword spotter only after the signal was eight times louder than the HAT
 * delivered at 0 dB, and the gain that fixed it was gone at the next boot. So the agent sets it itself, from the
 * config, and says what it read back — the number on the chip, not the number it asked for.
 */
export interface CaptureGainResult {
  status: "verified" | "failed" | "unsupported";
  detail: string;
}

/** The only HAT this is known for. Another card is `unsupported`, not guessed at. */
const RESPEAKER_4MIC = {
  match: /seeed4micvoicec|seeed-4mic-voicecard/i,
  controls: ["ADC1 PGA gain", "ADC2 PGA gain", "ADC3 PGA gain", "ADC4 PGA gain"],
  min: 0,
  max: 31,
};

export async function applyCaptureGain(run: Runner, gainDb: number): Promise<CaptureGainResult> {
  if (!Number.isInteger(gainDb) || gainDb < RESPEAKER_4MIC.min || gainDb > RESPEAKER_4MIC.max) {
    return { status: "failed", detail: `the gain must be a whole number of dB from ${RESPEAKER_4MIC.min} to ${RESPEAKER_4MIC.max} (got ${String(gainDb)})` };
  }
  const list = await run("arecord", ["-l"]);
  const card = list.code === 0
    ? list.stdout.split("\n").map((l) => /^card (\d+): (\S+)/.exec(l)).find((m) => m && RESPEAKER_4MIC.match.test(m[2]!))
    : undefined;
  if (!card) {
    return { status: "unsupported", detail: "no ReSpeaker 4-Mic card in `arecord -l`; the gain controls are only known for that HAT" };
  }
  const cardArg = card[1]!;
  for (const control of RESPEAKER_4MIC.controls) {
    const set = await run("amixer", ["-c", cardArg, "sset", control, String(gainDb)]);
    if (set.code !== 0) {
      return { status: "failed", detail: `amixer could not set "${control}" on card ${cardArg}: ${set.stderr.trim() || `exit ${set.code}`}` };
    }
  }
  const read: number[] = [];
  for (const control of RESPEAKER_4MIC.controls) {
    const got = await run("amixer", ["-c", cardArg, "sget", control]);
    const m = /Mono: (\d+)/.exec(got.stdout);
    if (got.code !== 0 || !m) {
      return { status: "failed", detail: `set, but "${control}" could not be read back: ${got.stderr.trim() || "no level in the answer"}` };
    }
    read.push(Number(m[1]));
  }
  const detail = `ADC PGA ${gainDb} dB on card ${cardArg} (${card[2]}), read back ${read.join(" ")}`;
  return read.every((r) => r === gainDb)
    ? { status: "verified", detail }
    : { status: "failed", detail: `${detail} — not what was asked for` };
}

import { describe, it, expect } from "vitest";
import { mkdtemp, readFile } from "node:fs/promises";
import { dirname } from "node:path";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Runner, RunResult } from "@hearthkit/adapter-linux";
import { parseArgs } from "./args.js";
import { runSetup, systemdUnit } from "./setup.js";
import { configAsEnv, loadConfig } from "./config.js";

/**
 * Two boxes, as `hearth setup` would see them through the injected runner:
 * the Pi 3B from the first real report (PipeWire, cec-ctl, arecord, espeak-ng,
 * Node under ~/.local) and a bare machine with none of it.
 */
const ok = (stdout = ""): RunResult => ({ code: 0, stdout, stderr: "" });
const missing: RunResult = { code: 127, stdout: "", stderr: "command not found" };
/** The microphone probe's frame — one second of silence, so no test reads /tmp. */
const probeOk = { readCapture: async () => new Uint8Array(44 + 16_000 * 2) };

const PI_FILES: Record<string, string> = {
  "/proc/device-tree/model": "Raspberry Pi 3 Model B Rev 1.2\0",
  "/proc/device-tree/compatible": "raspberrypi,3-model-b\0brcm,bcm2837\0",
  "/etc/os-release": 'PRETTY_NAME="Debian GNU/Linux 13 (trixie)"\n',
};

const piRunner: Runner = async (cmd, args) => {
  switch (cmd) {
    case "wpctl": return ok("Volume: 0.20 [MUTED]\n");
    case "cec-ctl":
      if (args.includes("--version")) return ok("cec-ctl 1.30.1\n");
      // `-S` / topology: a TV at 0.0.0.0 and nothing else, as on 2026-10-05.
      return ok("Driver Info:\n\tPhysical Address : 3.0.0.0\n\n\tTopology:\n\n\t    0.0.0.0: TV\n");
    case "id": return ok("andycywu adm video audio\n");
    case "arecord":
      return args[0] === "-l"
        ? ok("**** List of CAPTURE Hardware Devices ****\ncard 1: seeed4micvoicec [seeed-4mic-voicecard], device 0\n")
        : { code: 0, stdout: "", stderr: "Recording WAVE '/tmp/hearth-probe.wav' : Signed 16 bit Little Endian, Rate 16000 Hz, Mono\n" };
    case "espeak-ng": return ok("eSpeak NG text-to-speech: 1.52\n");
    default: return missing;
  }
};
const bareRunner: Runner = async () => missing;
/** The Pi of 2026-11-10 before the HAT was reseated: the card listed, the codec dead, every capture an I/O error. */
const deadMicRunner: Runner = async (cmd, args) =>
  cmd === "arecord" && args[0] !== "-l"
    ? { code: 1, stdout: "", stderr: "arecord: pcm_read:2221: read error: Input/output error\n" }
    : piRunner(cmd, args);

async function io() {
  const out: string[] = []; const err: string[] = [];
  return { out, err, sink: { out: (t: string) => { out.push(t); }, err: (t: string) => { err.push(t); } } };
}
async function paths() {
  const dir = await mkdtemp(join(tmpdir(), "hearth-setup-"));
  return { configPath: join(dir, "config.json"), unitPath: join(dir, "hearth.service") };
}

describe("hearth setup", () => {
  it("refuses the mock, because there is nothing to set up", async () => {
    const { err, sink } = await io();
    expect(await runSetup(parseArgs(["setup"]), sink)).toBe(2);
    expect(err.join("")).toMatch(/--platform linux/);
  });

  it("describes the Pi the way the first report found it, and writes a config that makes flags unnecessary", async () => {
    const { out, sink } = await io();
    const p = await paths();
    const opts = parseArgs(["--platform", "linux", "setup", "--asr", "modelpilot", "--modelpilot", "official"]);
    const code = await runSetup(opts, sink, {
      ...p, ...probeOk, run: piRunner, env: { MODELPILOT_OFFICIAL_API_KEY: "mp-test" }, readFile: async (f) => PI_FILES[f] ?? "",
      exists: async (f) => f === "/dev/cec0" || f === "/dev/spidev0.1",
      nodeVersion: "v26.8.2", nodePath: "/home/andycywu/.local/node/bin/node", cliPath: "/home/andycywu/hearth/apps/cli/dist/main.js",
    });
    expect(code).toBe(0);
    const page = out.join("");
    expect(page).toContain("This box: Raspberry Pi 3 Model B Rev 1.2 · Debian GNU/Linux 13 (trixie)");
    expect(page).toMatch(/✓ Volume & mute\s+through wireplumber/);
    expect(page).toMatch(/✓ HDMI-CEC\s+\/dev\/cec0 answers/);
    expect(page).toMatch(/✓ Voice\s+microphone \(arecord\) and speech \(espeak-ng\); recognition through ModelPilot official/);
    expect(page).toMatch(/✓ Status ring/);
    expect(page).toContain("listen on the microphone");

    const config = await loadConfig(p.configPath);
    expect(config).toMatchObject({
      platform: "linux", cec: "/dev/cec0", voice: true, leds: true, asrBaseUrl: "modelpilot", modelpilot: "official",
    });
    // The whole point: the config, read back as environment, makes the next
    // plain `hearth "mute"` drive this box with voice and the ring on.
    const next = parseArgs(["mute"], configAsEnv(config));
    expect(next).toMatchObject({ platform: "linux", voice: true, leds: true, cec: "/dev/cec0", asrBaseUrl: "modelpilot", modelpilot: "official" });
    expect(next.warnings).toEqual([]);

    const unit = await readFile(p.unitPath, "utf8");
    expect(unit).toContain("ExecStart=/home/andycywu/.local/node/bin/node /home/andycywu/hearth/apps/cli/dist/main.js --platform linux --yes --voice --leds --serve");
  });

  it("--modelpilot is remembered, comes back as the target next time, and no key goes into config.json", async () => {
    const { out, sink } = await io();
    const p = await paths();
    const deps = {
      ...p, ...probeOk, run: piRunner, readFile: async (f: string) => PI_FILES[f] ?? "",
      exists: async (f: string) => f === "/dev/cec0",
      nodeVersion: "v26.8.2", nodePath: "/n/node", cliPath: "/h/main.js",
    };
    expect(await runSetup(parseArgs(["--platform", "linux", "--modelpilot", "official", "setup"]), sink, deps)).toBe(0);
    expect(out.join("")).toContain("ModelPilot: official");
    const config = await loadConfig(p.configPath);
    expect(config.modelpilot).toBe("official");
    expect(JSON.stringify(config)).not.toMatch(/api[_-]?key/i);

    // A later setup that does not mention it leaves the choice alone, and the config stands in for the flag.
    expect(await runSetup(parseArgs(["--platform", "linux", "setup"]), (await io()).sink, deps)).toBe(0);
    expect((await loadConfig(p.configPath)).modelpilot).toBe("official");
    expect(parseArgs(["hi"], configAsEnv(config)).modelpilot).toBe("official");
    expect(parseArgs(["--modelpilot", "local", "hi"], configAsEnv(config)).modelpilot).toBe("local");   // flag > config

    // The env file the service reads names both keys and writes neither.
    const envFile = await readFile(join(dirname(p.configPath), "env"), "utf8");
    expect(envFile).toContain("MODELPILOT_OFFICIAL_API_KEY=…");
    expect(envFile).toContain("MODELPILOT_LOCAL_API_KEY=…");
  });

  it("a MODELPILOT_TARGET that is not a name is ignored with a warning, not obeyed", () => {
    const o = parseArgs(["hi"], { MODELPILOT_TARGET: "oficial" });
    expect(o.modelpilot).toBeUndefined();
    expect(o.warnings.join()).toContain("MODELPILOT_TARGET");
  });

  it("--asr local: recognition on the box, the model settings go into the service, and no key is needed", async () => {
    const { out, sink } = await io();
    const p = await paths();
    const opts = parseArgs(["--platform", "linux", "setup", "--asr", "local"], {});
    const code = await runSetup(opts, sink, {
      ...p, ...probeOk, run: piRunner, readFile: async (f) => PI_FILES[f] ?? "",
      exists: async (f) => f === "/dev/cec0" || f === "/dev/spidev0.1",
      nodeVersion: "v26.8.2", nodePath: "/home/pi/.local/node/bin/node", cliPath: "/home/pi/hearth/apps/cli/dist/main.js",
      env: { HEARTH_STT_MODEL_PATH: "/home/pi/stt/model", HEARTH_STT_RUNTIME_PATH: "/home/pi/stt/release", MODELPILOT_OFFICIAL_API_KEY: "mp-must-not-be-copied" },
    });
    expect(code).toBe(0);
    expect(out.join("")).toMatch(/✓ Voice\s+microphone \(arecord\) and speech \(espeak-ng\); recognition on this box/);
    expect(await loadConfig(p.configPath)).toMatchObject({ voice: true, asrBaseUrl: "local" });

    const unit = await readFile(p.unitPath, "utf8");
    expect(unit).toContain("--voice --leds --serve");
    expect(unit).toContain('Environment=HEARTH_STT_MODEL_PATH="/home/pi/stt/model"');
    expect(unit).toContain('Environment=HEARTH_STT_RUNTIME_PATH="/home/pi/stt/release"');
    // Paths may sit in a unit file; the key may not.
    expect(unit).not.toContain("sk-must-not-be-copied");
  });

  it("--asr local with no model configured says so, and does not start a service that cannot listen", async () => {
    const { out, sink } = await io();
    const p = await paths();
    const opts = parseArgs(["--platform", "linux", "setup", "--asr", "local"], {});
    await runSetup(opts, sink, {
      ...p, ...probeOk, run: piRunner, readFile: async (f) => PI_FILES[f] ?? "", exists: async () => false,
      nodeVersion: "v26.8.2", env: {},
    });
    expect(out.join("")).toMatch(/no speech model is configured/);
    expect(out.join("")).toMatch(/HEARTH_STT_MODEL_PATH and HEARTH_STT_RUNTIME_PATH/);
    expect(await loadConfig(p.configPath)).toMatchObject({ voice: false });
    await expect(readFile(p.unitPath, "utf8")).rejects.toThrow();
  });

  it("says plainly what a box without voice can and cannot do, and writes no service for it", async () => {
    const { out, sink } = await io();
    const p = await paths();
    const code = await runSetup(parseArgs(["--platform", "linux", "setup"]), sink, {
      ...p, ...probeOk, run: piRunner, readFile: async (f) => PI_FILES[f] ?? "", exists: async (f) => f === "/dev/cec0",
      nodeVersion: "v26.8.2",
    });
    expect(code).toBe(0);
    const page = out.join("");
    // Microphone and espeak-ng are there; what is missing is something that
    // turns speech into text, and the page says which flag fixes it.
    expect(page).toMatch(/~ Voice .*nothing turns speech into text/);
    expect(page).toMatch(/--asr modelpilot/);
    expect(page).toContain("No boot service yet");
    expect((await loadConfig(p.configPath)).voice).toBe(false);
    await expect(readFile(p.unitPath, "utf8")).rejects.toThrow();
  });

  it("names the apt packages a bare box is missing, and still exits 0 — it is usable, just deaf and mute", async () => {
    const { out, sink } = await io();
    const p = await paths();
    const code = await runSetup(parseArgs(["--platform", "linux", "setup"]), sink, {
      ...p, ...probeOk, run: bareRunner, readFile: async () => "", exists: async () => false, nodeVersion: "v26.0.0",
    });
    expect(code).toBe(0);
    const page = out.join("");
    expect(page).toContain("sudo apt install v4l-utils");
    expect(page).toContain("cannot change anything about the room yet");
  });

  it("distinguishes 'no cec-ctl', 'no /dev/cec0' and 'not in the video group', because the fixes differ", async () => {
    const p = await paths();
    const run = (overrides: Partial<Record<string, RunResult>>): Runner => async (cmd, args) =>
      overrides[cmd] ? Promise.resolve(overrides[cmd]) : piRunner(cmd, args);

    let { out, sink } = await io();
    await runSetup(parseArgs(["--platform", "linux", "setup", "--no-save"]), sink,
      { ...p, ...probeOk, run: run({}), readFile: async () => "", exists: async () => false, nodeVersion: "v26.0.0" });
    expect(out.join("")).toMatch(/\/dev\/cec0 does not exist[\s\S]*dtoverlay=vc4-kms-v3d/);

    ({ out, sink } = await io());
    await runSetup(parseArgs(["--platform", "linux", "setup", "--no-save"]), sink, {
      ...p, ...probeOk, run: run({ id: ok("andycywu adm audio\n"), "cec-ctl": missing }), readFile: async () => "",
      exists: async (f) => f === "/dev/cec0", nodeVersion: "v26.0.0",
    });
    expect(out.join("")).toContain("cec-ctl is not installed");

    ({ out, sink } = await io());
    const noVideo: Runner = async (cmd, args) => {
      if (cmd === "id") return ok("andycywu adm audio\n");
      if (cmd === "cec-ctl" && !args.includes("--version")) return { code: 1, stdout: "", stderr: "Permission denied" };
      return piRunner(cmd, args);
    };
    await runSetup(parseArgs(["--platform", "linux", "setup", "--no-save"]), sink,
      { ...p, ...probeOk, run: noVideo, readFile: async () => "", exists: async (f) => f === "/dev/cec0", nodeVersion: "v26.0.0" });
    expect(out.join("")).toMatch(/not in the video group[\s\S]*usermod -aG video/);
  });

  it("fails loudly on old Node, which is the one thing it cannot work around", async () => {
    const { out, sink } = await io();
    const p = await paths();
    const code = await runSetup(parseArgs(["--platform", "linux", "setup", "--no-save"]), sink,
      { ...p, ...probeOk, run: bareRunner, readFile: async () => "", exists: async () => false, nodeVersion: "v22.22.0" });
    expect(code).toBe(1);
    expect(out.join("")).toMatch(/✗ Node .*v22\.22\.0[\s\S]*Node 26 or newer/);
  });

  it("--no-save shows the config and writes nothing", async () => {
    const { out, sink } = await io();
    const p = await paths();
    await runSetup(parseArgs(["--platform", "linux", "setup", "--no-save"]), sink,
      { ...p, ...probeOk, run: bareRunner, readFile: async () => "", exists: async () => false, nodeVersion: "v26.0.0" });
    expect(out.join("")).toContain("nothing written: --no-save");
    expect(await loadConfig(p.configPath)).toEqual({});
  });
});

describe("where television comes from, in setup", () => {
  const deps = (p: { configPath: string; unitPath: string }) => ({
    ...p, ...probeOk, run: piRunner, readFile: async (f: string) => PI_FILES[f] ?? Promise.reject(new Error("ENOENT")),
    exists: async (f: string) => f === "/dev/cec0", nodeVersion: "v26.8.2", nodePath: "/n", cliPath: "/c", env: {},
  });

  it("says nobody has told it, and how to — by showing the set, or by naming the port", async () => {
    const p = await paths(); const { out, sink } = await io();
    await runSetup(parseArgs(["--platform", "linux", "setup"]), sink, deps(p));
    const page = out.join("");
    expect(page).toMatch(/~ Television\s+nobody has said which input television comes in on/);
    expect(page).toContain("remember this is where we watch TV");
    expect(page).toContain("--watch-source hdmi1");
    expect((await loadConfig(p.configPath)).watchSource).toBeUndefined();
  });

  it("--watch-source is remembered, reaches the next run as a setting, and survives a re-run that does not mention it", async () => {
    const p = await paths(); const { out, sink } = await io();
    await runSetup(parseArgs(["--platform", "linux", "setup", "--watch-source", "HDMI 2"]), sink, deps(p));
    expect(out.join("")).toMatch(/✓ Television\s+comes in on HDMI 2/);
    expect((await loadConfig(p.configPath)).watchSource).toBe("hdmi2");
    expect(configAsEnv(await loadConfig(p.configPath)).HEARTH_WATCH_SOURCE).toBe("hdmi2");
    expect(parseArgs([], { HEARTH_WATCH_SOURCE: "hdmi2" }).watchSource).toBe("hdmi2");

    await runSetup(parseArgs(["--platform", "linux", "setup"]), (await io()).sink, deps(p));
    expect((await loadConfig(p.configPath)).watchSource).toBe("hdmi2");
  });

  it("something that is not an input is a warning and no setting", () => {
    const opts = parseArgs(["--watch-source", "the living room"]);
    expect(opts.watchSource).toBeUndefined();
    expect(opts.warnings.join(" ")).toContain("not an input");
  });

  it("the family page is off until someone asks for it, and setup says what turning it on would do", async () => {
    const p = await paths(); const { out, sink } = await io();
    await runSetup(parseArgs(["--platform", "linux", "setup"]), sink, deps(p));
    expect(out.join("")).toMatch(/~ Family page\s+off — nobody outside the room can see how the television is/);
    expect(out.join("")).toContain("--family-page");
    expect((await loadConfig(p.configPath)).familyPage).toBe(false);
    expect(configAsEnv(await loadConfig(p.configPath)).HEARTH_FAMILY_PAGE).toBeUndefined();
    expect(parseArgs([]).familyPage).toBeUndefined();
  });

  it("--family-page is remembered with its port, reaches the next run, survives a re-run, and --no-family-page closes it", async () => {
    const p = await paths(); const { out, sink } = await io();
    await runSetup(parseArgs(["--platform", "linux", "setup", "--family-page", "--family-port", "9000", "--watch-source", "hdmi1"]), sink, deps(p));
    expect(out.join("")).toMatch(/✓ Family page\s+served on this home network, port 9000 — say "pair a phone"/);
    const env = configAsEnv(await loadConfig(p.configPath));
    expect(env).toMatchObject({ HEARTH_FAMILY_PAGE: "1", HEARTH_FAMILY_PORT: "9000" });
    expect(parseArgs([], env)).toMatchObject({ familyPage: true, familyPort: 9000 });

    await runSetup(parseArgs(["--platform", "linux", "setup"]), (await io()).sink, deps(p));
    expect(await loadConfig(p.configPath)).toMatchObject({ familyPage: true, familyPort: 9000 });

    await runSetup(parseArgs(["--platform", "linux", "setup", "--no-family-page"]), (await io()).sink, deps(p));
    expect((await loadConfig(p.configPath)).familyPage).toBe(false);
  });

  it("a family page with nowhere to put the set back to is said to be half of one; a port that is not one is refused", async () => {
    const p = await paths(); const { out, sink } = await io();
    await runSetup(parseArgs(["--platform", "linux", "setup", "--family-page"]), sink, deps(p));
    expect(out.join("")).toMatch(/~ Family page\s+served on this home network, port 8421 .*its button has nothing to do until the box knows where television comes from/);
    expect(parseArgs(["--family-port", "0"]).errors.join(" ")).toContain("--family-port must be 1–65535");
    expect(parseArgs([], { HEARTH_FAMILY_PORT: "phone" }).warnings.join(" ")).toContain("HEARTH_FAMILY_PORT must be 1–65535");
  });
});

describe("the systemd unit", () => {
  it("pins Node's absolute path, because a service has no .profile", () => {
    const unit = systemdUnit({ node: "/home/pi/.local/node/bin/node", cli: "/home/pi/hearth/apps/cli/dist/main.js", voice: true, leds: false });
    expect(unit).toContain("ExecStart=/home/pi/.local/node/bin/node /home/pi/hearth/apps/cli/dist/main.js --platform linux --yes --voice");
    expect(unit).not.toContain("--leds");
    expect(unit).toContain("WantedBy=default.target");
  });

  // 2026-10-19, the first start at boot: the unit came up before WirePlumber, the probe found no audio control to talk to,
  // and volume and mute were withdrawn for the whole run ("Read volume: unsupported on this device").
  it("waits for the audio stack to answer, not merely to be ordered, and still starts if it never does", () => {
    const unit = systemdUnit({ node: "/n", cli: "/c", voice: true, leds: false });
    expect(unit).toMatch(/^After=.*\bwireplumber\.service\b/m);
    const pre = unit.split("\n").find((l) => l.startsWith("ExecStartPre="))!;
    expect(pre).toMatch(/^ExecStartPre=-/);                                    // '-': a failure to wait never stops the service
    expect(pre).toContain("command -v wpctl");                                 // a box without PipeWire does not wait at all
    expect(pre).toContain("timeout 40");                                       // and no box waits forever
    expect(pre).toContain("wpctl get-volume @DEFAULT_AUDIO_SINK@");            // the probe's own read, not "wpctl status"
    expect(pre).toContain("grep -q Volume");                                   // wpctl exits 0 with an error message when WirePlumber is down
    // systemd expands $VAR and %specifier in these lines; the wait must contain neither.
    expect(pre).not.toMatch(/[$%]/);
  });
});

describe("a hosted transcriber", () => {
  const PI = { "/proc/device-tree/model": "Raspberry Pi 3 Model B Rev 1.2\0" };
  const piRun: Runner = async (cmd, args) => {
    switch (cmd) {
      case "wpctl": return ok("Volume: 0.20\n");
      case "cec-ctl": return args.includes("--version") ? ok("cec-ctl 1.30.1\n") : ok("Topology:\n    0.0.0.0: TV\n");
      case "id": return ok("pi video\n");
      case "arecord": return ok("card 1: seeed4micvoicec\n");
      case "espeak-ng": return ok("eSpeak NG 1.52\n");
      default: return missing;
    }
  };

  it("--asr modelpilot insists on the ModelPilot key, never writes a key into config.json or the env file, and names a stale provider key", async () => {
    const p = await paths();
    let { out, sink } = await io();
    await runSetup(parseArgs(["--platform", "linux", "setup", "--asr", "modelpilot"]), sink,
      { ...p, ...probeOk, run: piRun, readFile: async (f) => PI[f as keyof typeof PI] ?? "", exists: async (f) => f === "/dev/cec0", nodeVersion: "v26.8.2" });
    expect(out.join("")).toMatch(/~ Voice .*recognition through ModelPilot official, but no key[\s\S]*MODELPILOT_OFFICIAL_API_KEY/);
    // No key → it will not listen → no service, and the env file is a template that names only ModelPilot's keys.
    expect((await loadConfig(p.configPath)).voice).toBe(false);
    const template = await readFile(join(dirname(p.configPath), "env"), "utf8");
    expect(template).toMatch(/^# .*\n# The only credentials this box holds: ModelPilot's/);
    expect(template).toContain("# MODELPILOT_OFFICIAL_API_KEY=");
    expect(template).not.toContain("TV_AGENT_API_KEY");

    const p2 = await paths();
    ({ out, sink } = await io());
    await runSetup(parseArgs(["--platform", "linux", "setup", "--asr", "modelpilot", "--tts", "modelpilot"]), sink,
      { ...p2, ...probeOk, run: piRun, env: { MODELPILOT_OFFICIAL_API_KEY: "mp-test" }, readFile: async (f) => PI[f as keyof typeof PI] ?? "", exists: async (f) => f === "/dev/cec0", nodeVersion: "v26.8.2", nodePath: "/n", cliPath: "/c" });
    const page = out.join("");
    expect(page).toMatch(/✓ Voice .*recognition through ModelPilot official \(hosted — only what follows the wake word is sent\)/);
    const config = await loadConfig(p2.configPath);
    expect(config).toMatchObject({ voice: true, wakeWord: "hearth", asrBaseUrl: "modelpilot", tts: "modelpilot" });
    expect(JSON.stringify(config)).not.toContain("mp-test");
    // The key is never copied anywhere by setup: it goes in the env file by the owner's hand, and the unit only points at that file.
    expect(await readFile(join(dirname(p2.configPath), "env"), "utf8")).not.toContain("mp-test");
    const unit = await readFile(p2.unitPath, "utf8");
    expect(unit).toContain("EnvironmentFile=-%h/.config/hearth/env");
    expect(unit).not.toContain("mp-test");

    // A box set up before 2026-11-10 still holds a provider's key in its env file: setup says so and says what to do.
    const p3 = await paths();
    ({ out, sink } = await io());
    const envFile = join(dirname(p3.configPath), "env");
    await runSetup(parseArgs(["--platform", "linux", "setup", "--asr", "modelpilot"]), sink,
      { ...p3, ...probeOk, run: piRun, readFile: async (f) => f === envFile ? "TV_AGENT_API_KEY=sk-old\nMODELPILOT_OFFICIAL_API_KEY=mp-ok\n" : PI[f as keyof typeof PI] ?? "", exists: async (f) => f === "/dev/cec0" || f === envFile, nodeVersion: "v26.8.2", nodePath: "/n", cliPath: "/c" });
    expect(out.join("")).toMatch(/~ Keys .*still holds TV_AGENT_API_KEY[\s\S]*revoke/);
    expect(out.join("")).not.toContain("sk-old");
    expect((await loadConfig(p3.configPath)).voice).toBe(true);
  });

  // Re-running setup to change something else (`--modelpilot official`) from a shell that never sourced the env file
  // turned a working box's `voice: true` into `false`: the key was in the file the service reads, not in that shell.
  it("a key already in the env file counts, so a re-run from a plain shell does not switch listening off", async () => {
    const p = await paths();
    const { sink } = await io();
    const files: Record<string, string> = { ...PI };
    await runSetup(parseArgs(["--platform", "linux", "setup", "--asr", "modelpilot"]), (await io()).sink,
      { ...p, ...probeOk, run: piRun, env: { MODELPILOT_OFFICIAL_API_KEY: "mp-test" }, readFile: async (f) => files[f] ?? "", exists: async (f) => f === "/dev/cec0", nodeVersion: "v26.8.2", nodePath: "/n", cliPath: "/c" });
    expect((await loadConfig(p.configPath)).voice).toBe(true);

    // Plain shell now: no key in the environment, but the file beside the config has it.
    const envFile = join(dirname(p.configPath), "env");
    const readWithFile = async (f: string) => f === envFile ? "MODELPILOT_OFFICIAL_API_KEY=mp-test\n" : files[f] ?? "";
    const again = parseArgs(["--platform", "linux", "setup", "--modelpilot", "official"], configAsEnv(await loadConfig(p.configPath)));
    await runSetup(again, sink, { ...p, ...probeOk, run: piRun, env: {}, readFile: readWithFile, exists: async (f) => f === "/dev/cec0", nodeVersion: "v26.8.2", nodePath: "/n", cliPath: "/c" });
    expect(await loadConfig(p.configPath)).toMatchObject({ voice: true, modelpilot: "official", asrBaseUrl: "modelpilot" });
  });
});

describe("the wake-word detector in setup", () => {
  const PI = { "/proc/device-tree/model": "Raspberry Pi 3 Model B Rev 1.2\0" };
  const piRun: Runner = async (cmd, args) => {
    switch (cmd) {
      case "wpctl": return ok("Volume: 0.20\n");
      case "cec-ctl": return args.includes("--version") ? ok("cec-ctl 1.30.1\n") : ok("Topology:\n    0.0.0.0: TV\n");
      case "id": return ok("pi video\n");
      case "arecord": return ok("card 1: seeed4micvoicec\n");
      case "espeak-ng": return ok("eSpeak NG 1.52\n");
      default: return missing;
    }
  };
  const MODEL = "/home/pi/kws/sherpa-onnx-kws-zipformer-zh-en-3M-2025-12-20";
  const deps = (p: { configPath: string; unitPath: string }, over: Record<string, unknown> = {}) => ({
    ...p, ...probeOk, run: piRun, readFile: async (f: string) => PI[f as keyof typeof PI] ?? "",
    exists: async (f: string) => f === "/dev/cec0" || f === MODEL || f.endsWith("hearth_kws.py"),
    nodeVersion: "v26.8.2", nodePath: "/n", cliPath: "/c", ...over,
  });

  it("remembers the detector and where its model is, so the service finds it and a re-run from another shell does not lose it", async () => {
    const p = await paths();
    const first = await io();
    await runSetup(
      parseArgs(["--platform", "linux", "setup", "--asr", "modelpilot", "--wake-detector", "kws"]),
      first.sink, deps(p, { env: { MODELPILOT_OFFICIAL_API_KEY: "mp-test", HEARTH_KWS_MODEL_PATH: MODEL, HEARTH_KWS_PYTHON: "/home/pi/kws/venv/bin/python", HEARTH_KWS_THRESHOLD: "0.3" } }),
    );
    expect(first.out.join("")).toMatch(/✓ Wake word\s+a keyword spotter on this box \(sherpa-onnx-kws-zipformer-zh-en-3M-2025-12-20\) listens for "hearth"; nothing is recognised until it hears it/);
    const config = await loadConfig(p.configPath);
    expect(config).toMatchObject({ voice: true, wakeWord: "hearth", wakeDetector: "kws", kws: { modelPath: MODEL, python: "/home/pi/kws/venv/bin/python", threshold: 0.3 } });
    expect(JSON.stringify(config)).not.toContain("mp-test");

    // Later, from a plain shell with no HEARTH_KWS_* and nothing on the command line: what was remembered stands.
    const again = parseArgs(["--platform", "linux", "setup", "--modelpilot", "official"], configAsEnv(config));
    const envFile = join(dirname(p.configPath), "env");     // the key is in the file the service reads, not in this shell
    await runSetup(again, (await io()).sink, deps(p, { env: {}, readFile: async (f: string) => f === envFile ? "MODELPILOT_OFFICIAL_API_KEY=mp-test\n" : PI[f as keyof typeof PI] ?? "" }));
    expect(await loadConfig(p.configPath)).toMatchObject({ wakeDetector: "kws", kws: { modelPath: MODEL }, modelpilot: "official", voice: true });
    // And the config, read back as environment, is what main hands the resolver.
    expect(configAsEnv(config)).toMatchObject({ HEARTH_WAKE_DETECTOR: "kws", HEARTH_KWS_MODEL_PATH: MODEL });
  });

  it("is switched on without being asked for when its model is on the box, and a box without one is told nothing new", async () => {
    const p = await paths();
    const a = await io();
    await runSetup(
      parseArgs(["--platform", "linux", "setup", "--asr", "modelpilot"]),
      a.sink, deps(p, { env: { MODELPILOT_OFFICIAL_API_KEY: "mp-test", HEARTH_KWS_MODEL_PATH: MODEL } }),
    );
    expect(a.out.join("")).toMatch(/✓ Wake word\s+a keyword spotter on this box/);
    expect(await loadConfig(p.configPath)).toMatchObject({ wakeDetector: "kws", kws: { modelPath: MODEL } });

    const q = await paths();
    const b = await io();
    await runSetup(parseArgs(["--platform", "linux", "setup", "--asr", "modelpilot"]), b.sink, deps(q, { env: { MODELPILOT_OFFICIAL_API_KEY: "mp-test" } }));
    expect(b.out.join("")).not.toMatch(/Wake word\s+HEARTH_KWS_MODEL_PATH/);
    expect((await loadConfig(q.configPath)).wakeDetector).toBeUndefined();

    // And saying "transcript" is respected even with the model there.
    const r = await paths();
    await runSetup(
      parseArgs(["--platform", "linux", "setup", "--asr", "modelpilot", "--wake-detector", "transcript"]),
      (await io()).sink, deps(r, { env: { MODELPILOT_OFFICIAL_API_KEY: "mp-test", HEARTH_KWS_MODEL_PATH: MODEL } }),
    );
    expect((await loadConfig(r.configPath)).wakeDetector).toBe("transcript");
  });

  it("when it cannot be started, says what is missing and does not switch the detector on — nor quietly switch it off if it was on", async () => {
    const p = await paths();
    const a = await io();
    await runSetup(
      parseArgs(["--platform", "linux", "setup", "--asr", "modelpilot", "--wake-detector", "kws"]),
      a.sink, deps(p, { env: { MODELPILOT_OFFICIAL_API_KEY: "mp-test" } }),
    );
    const page = a.out.join("");
    expect(page).toMatch(/~ Wake word\s+HEARTH_KWS_MODEL_PATH is not set/);
    expect(page).toContain("sends everything with sound in it to the recogniser");
    expect((await loadConfig(p.configPath)).wakeDetector).toBeUndefined();
    expect((await loadConfig(p.configPath)).voice).toBe(true);           // it still listens, the old way; it is not made deaf
  });

  it("a wake word the helper cannot say to the model is refused with the way out, and Chinese and English can be had together", async () => {
    const p = await paths();
    const a = await io();
    await runSetup(
      parseArgs(["--platform", "linux", "setup", "--asr", "modelpilot", "--wake-detector", "kws", "--wake", "こんにちは"]),
      a.sink, deps(p, { env: { MODELPILOT_OFFICIAL_API_KEY: "mp-test", HEARTH_KWS_MODEL_PATH: MODEL } }),
    );
    expect(a.out.join("")).toMatch(/English words or Chinese characters.*--wake-detector transcript/);
    expect((await loadConfig(p.configPath)).wakeDetector).toBeUndefined();

    // Both names at once, as one setting; each is a keyword for the spotter and either is the wake word in the loop.
    const b = await io();
    const q = await paths();
    await runSetup(
      parseArgs(["--platform", "linux", "setup", "--asr", "modelpilot", "--wake-detector", "kws", "--wake", "hearth,爐火精靈"]),
      b.sink, deps(q, { env: { MODELPILOT_OFFICIAL_API_KEY: "mp-test", HEARTH_KWS_MODEL_PATH: MODEL } }),
    );
    expect(await loadConfig(q.configPath)).toMatchObject({ wakeWord: "hearth,爐火精靈", wakeDetector: "kws" });
    expect(b.out.join("")).toContain("hearth,爐火精靈");
  });
});

describe("hearth setup and a microphone that is listed but dead", () => {
  it("records a frame to count the microphone, and names the kernel's reason when it cannot", async () => {
    // Found 2026-11-10: the ReSpeaker's codec died at boot, `arecord -l` still listed it, and setup said ✓ Voice.
    const { out, sink } = await io();
    const p = await paths();
    const code = await runSetup(parseArgs(["--platform", "linux", "setup", "--no-save"]), sink, {
      ...p, ...probeOk, run: deadMicRunner, readFile: async (f) => PI_FILES[f] ?? "", exists: async (f) => f === "/dev/cec0", nodeVersion: "v26.8.2",
    });
    expect(code).toBe(0);
    const page = out.join("");
    expect(page).toMatch(/✗ Voice\s+can speak \(espeak-ng\); a card is listed, but a 1 s capture from "default" failed: arecord: pcm_read:2221: read error: Input\/output error/);
    expect(page).toContain("reseat the HAT");
  });
});

describe("hearth setup and the env file's mode", () => {
  it("refuses to write anything while ~/.config/hearth/env is readable by other users", async () => {
    const { out, sink } = await io();
    const p = await paths();
    const envFile = join(dirname(p.configPath), "env");
    const code = await runSetup(parseArgs(["--platform", "linux", "setup", "--asr", "modelpilot"]), sink, {
      ...p, ...probeOk, run: piRunner, readFile: async (f) => f === envFile ? "MODELPILOT_OFFICIAL_API_KEY=mp-ok\n" : PI_FILES[f] ?? "",
      exists: async (f) => f === "/dev/cec0" || f === envFile, fileMode: async (f) => (f === envFile ? 0o644 : undefined),
      nodeVersion: "v26.8.2", nodePath: "/n", cliPath: "/c",
    });
    expect(code).toBe(1);
    const page = out.join("");
    expect(page).toMatch(/✗ Keys\s+.*env is mode 0644 — other users on this box can read the key/);
    expect(page).toContain("Nothing written");
    await expect(readFile(p.configPath, "utf8")).rejects.toThrow();
  });

  it("is content with 0600", async () => {
    const { out, sink } = await io();
    const p = await paths();
    const envFile = join(dirname(p.configPath), "env");
    const code = await runSetup(parseArgs(["--platform", "linux", "setup", "--asr", "modelpilot", "--no-save"]), sink, {
      ...p, ...probeOk, run: piRunner, readFile: async (f) => f === envFile ? "MODELPILOT_OFFICIAL_API_KEY=mp-ok\n" : PI_FILES[f] ?? "",
      exists: async (f) => f === "/dev/cec0" || f === envFile, fileMode: async () => 0o600, nodeVersion: "v26.8.2",
    });
    expect(code).toBe(0);
    expect(out.join("")).not.toMatch(/✗ Keys/);
  });
});

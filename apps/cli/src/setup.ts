/**
 * `hearth setup` — look at this box once, so nobody has to type flags again.
 *
 * The first Pi report took four attempts to run, and none of the failures were
 * about Hearth: Node was on the PATH only through `.profile`, the Pi's repo had
 * a stash in the way, a script had been swallowed by that stash. Setup exists so
 * the *second* person's first run is one word. It looks at what is here, writes
 * what it found to `~/.config/hearth/config.json`, and says in plain terms what
 * this box can do and what one `apt install` would add.
 *
 * It never installs anything itself. A tool that runs `apt` on someone's
 * machine has to be trusted more than a tool that reports — and the report is
 * the thing people can check.
 */
import { FAMILY_PORT } from "./family.js";
import { access, readFile, stat, writeFile } from "node:fs/promises";
import { execPath, version as nodeVersion } from "node:process";
import { dirname, join } from "node:path";
import { createLinuxCecTransport, describeHost, detectAudioBackend, detectVoice, systemRunner, type Runner } from "@hearthkit/adapter-linux";
import type { CliOptions } from "./args.js";
import { configPath, loadConfig, saveConfig, type HearthConfig } from "./config.js";
import { kwsConfigAsEnv, kwsConfigFromEnv, kwsEnv, resolveKws } from "./kws-config.js";

export interface SetupIo {
  out: (text: string) => void;
  err: (text: string) => void;
}

export interface SetupDeps {
  run?: Runner;
  /** `true` if the path exists. Substituted in tests. */
  exists?: (path: string) => Promise<boolean>;
  configPath?: string;
  /** Where the systemd unit template goes. Default beside the config. */
  unitPath?: string;
  nodeVersion?: string;
  nodePath?: string;
  /** Where the built CLI lives, for the unit's ExecStart. */
  cliPath?: string;
  /** Name of the user running setup, for the unit's `User=` hint. */
  user?: string;
  readFile?: (path: string) => Promise<string>;
  /** Where `HEARTH_STT_*` are read from for `--asr local`. Default `process.env`. */
  env?: Record<string, string | undefined>;
  /** Reads the microphone probe's frame; substituted in tests so no file is touched. */
  readCapture?: (path: string) => Promise<Uint8Array>;
  /** The permission bits of a file (`0o600`), or undefined when it does not exist. Substituted in tests. */
  fileMode?: (path: string) => Promise<number | undefined>;
}

/** On Windows the bits mean nothing (every file reads 0666), so there is nothing to refuse. */
async function defaultFileMode(path: string): Promise<number | undefined> {
  if (process.platform === "win32") return undefined;
  return stat(path).then((s) => s.mode & 0o777, () => undefined);
}

interface Finding {
  what: string;
  ok: boolean | "partial";
  detail: string;
  /** What would change the answer, when something would. */
  fix?: string;
}

export async function runSetup(opts: CliOptions, io: SetupIo, deps: SetupDeps = {}): Promise<number> {
  if (opts.platform !== "linux") {
    io.err("hearth: setup looks at a Linux box; the mock TV has nothing to set up.\n" +
      "        Run `hearth --platform linux setup`, or set TV_PLATFORM=linux.\n");
    return 2;
  }

  const run = deps.run ?? systemRunner();
  const exists = deps.exists ?? fileExists;
  const path = deps.configPath ?? configPath();
  const node = deps.nodeVersion ?? nodeVersion;
  const findings: Finding[] = [];

  // --- the box ---------------------------------------------------------------
  const host = await describeHost(deps.readFile);
  const major = Number(node.replace(/^v/, "").split(".")[0]);
  findings.push({
    what: "Node",
    ok: major >= 26,
    detail: `${node} at ${deps.nodePath ?? execPath}`,
    ...(major >= 26 ? {} : { fix: "Hearth needs Node 26 or newer (.nvmrc)." }),
  });

  // --- audio -----------------------------------------------------------------
  const audio = await detectAudioBackend(run);
  findings.push(audio
    ? { what: "Volume & mute", ok: true, detail: `through ${audio.name}` }
    : { what: "Volume & mute", ok: false, detail: "no wpctl, pactl or amixer answered",
        fix: "On a Pi: `sudo apt install pipewire wireplumber` (or `alsa-utils` for amixer)." });

  // --- HDMI-CEC ----------------------------------------------------------------
  const cecDevice = opts.cec === false ? null : opts.cec;
  let cec: Finding;
  if (!cecDevice) {
    cec = { what: "HDMI-CEC", ok: "partial", detail: "left alone (--no-cec)" };
  } else {
    const hasCtl = (await run("cec-ctl", ["--version"])).code === 0;
    const hasDev = await exists(cecDevice);
    const inVideo = /(^|\s)video(\s|$)/.test((await run("id", ["-nG"])).stdout);
    const bus = hasCtl && hasDev ? createLinuxCecTransport({ device: cecDevice, run }) : undefined;
    const available = bus ? await bus.available().catch(() => false) : false;
    if (available) {
      cec = { what: "HDMI-CEC", ok: true, detail: `${cecDevice} answers; the TV and anything on the bus can be discovered` };
    } else if (!hasCtl) {
      cec = { what: "HDMI-CEC", ok: false, detail: "cec-ctl is not installed", fix: "`sudo apt install v4l-utils`" };
    } else if (!hasDev) {
      cec = { what: "HDMI-CEC", ok: false, detail: `${cecDevice} does not exist`,
        fix: "On a Pi: `dtoverlay=vc4-kms-v3d` in /boot/firmware/config.txt, HDMI cable on the port CEC is enabled for, then reboot." };
    } else if (!inVideo) {
      cec = { what: "HDMI-CEC", ok: false, detail: `${cecDevice} exists but this user is not in the video group`,
        fix: `\`sudo usermod -aG video ${deps.user ?? "$USER"}\`, then log out and in.` };
    } else {
      cec = { what: "HDMI-CEC", ok: false, detail: `${cecDevice} exists but cec-ctl could not use it`,
        fix: "Check `cec-ctl -d " + cecDevice + " -S` by hand; is the TV on and the cable in?" };
    }
  }
  findings.push(cec);

  // What an earlier setup wrote, so a re-run keeps what it is not asked to change.
  const previous = await loadConfig(path);

  // --- voice -------------------------------------------------------------------
  // With a frame recorded, not a card listed: see `detectVoice`. `readCapture` is the test seam.
  const heard = await detectVoice(run, { probeDevice: "default", ...(deps.readCapture ? { readCapture: deps.readCapture } : {}) });
  const asr = opts.asrBaseUrl;
  const local = asr === "local";
  const sttEnv = local ? localSttEnv(deps.env ?? process.env) : {};
  const localReady = Boolean(sttEnv.HEARTH_STT_SERVER_URL || (sttEnv.HEARTH_STT_MODEL_PATH && sttEnv.HEARTH_STT_RUNTIME_PATH));
  // `modelpilot` is the only hosted recogniser: the box holds a ModelPilot key and ModelPilot holds the providers'.
  const hosted = asr === "modelpilot";
  const mpTarget = opts.modelpilot ?? previous.modelpilot ?? "official";
  const mpKeyVariable = mpTarget === "local" ? "MODELPILOT_LOCAL_API_KEY" : "MODELPILOT_OFFICIAL_API_KEY";
  // The key counts if it is in the environment *or* already in the 0600 file the service reads. Setup is run from a
  // plain shell as often as from one that sourced that file, and judging only the shell turned a working box's
  // `voice: true` into `false` the first time someone re-ran it to change something else (2026-10-16).
  const keyFile = join(dirname(path), "env");
  const keyFileText = await (deps.readFile ?? ((p: string) => readFile(p, "utf8")))(keyFile).catch(() => "");
  const keyInFile = new RegExp(`^${mpKeyVariable}=\\S+`, "m").test(keyFileText);
  // The one credential on the box is only as private as this file's mode. Group- or world-readable is refused — not
  // warned about — because `hearth setup` is the step that tells the service to read it, and writing a unit that
  // reads a key anyone on the box can read would be setup doing the leaking.
  const keyFileMode = await (deps.fileMode ?? defaultFileMode)(keyFile).catch(() => undefined);
  const keyFileExposed = keyFileMode !== undefined && (keyFileMode & 0o077) !== 0;
  if (keyFileExposed) {
    findings.push({ what: "Keys", ok: false, detail: `${keyFile} is mode 0${keyFileMode.toString(8)} — other users on this box can read the key`,
      fix: `chmod 600 ${keyFile}; setup writes nothing until it is.` });
  }
  const keyInEnv = Boolean((deps.env ?? process.env)[mpKeyVariable]);
  const keyMissing = hosted && mpTarget !== "off" && !keyInEnv && !keyInFile;
  // A provider's key left over from before 2026-11-10 is a credential this box no longer uses and should not hold.
  if (/^TV_AGENT_API_KEY=\S+/m.test(keyFileText)) {
    findings.push({ what: "Keys", ok: "partial", detail: `${keyFile} still holds TV_AGENT_API_KEY, which Hearth no longer reads`,
      fix: "Delete that line and revoke the key at the provider; the only credential this box needs is a ModelPilot key." });
  }
  if (heard.capture && heard.tts) {
    findings.push(local
      ? localReady
        ? { what: "Voice", ok: true, detail: "microphone (arecord) and speech (espeak-ng); recognition on this box (sherpa-onnx), nothing sent anywhere" }
        : { what: "Voice", ok: "partial", detail: "microphone and speech are here and `--asr local` is set, but no speech model is configured",
            fix: "Set HEARTH_STT_MODEL_PATH and HEARTH_STT_RUNTIME_PATH (see docs/edge-voice.md) in the environment you run setup in; setup copies them into the service." }
      : asr
      ? mpTarget === "off"
        ? { what: "Voice", ok: "partial", detail: "microphone (arecord) and speech (espeak-ng); `--asr modelpilot` is set, but ModelPilot is switched off",
            fix: "Re-run with `--modelpilot official` (or `local`), or `--asr local` to recognise on this box." }
        : keyMissing
        ? { what: "Voice", ok: "partial", detail: `microphone (arecord) and speech (espeak-ng); recognition through ModelPilot ${mpTarget}, but no key`,
            fix: `Put the key in ~/.config/hearth/env (see below) as ${mpKeyVariable}=… — never on the command line. The service reads that file.` }
        : { what: "Voice", ok: true, detail: `microphone (arecord) and speech (espeak-ng); recognition through ModelPilot ${mpTarget} (hosted — only what follows the wake word is sent)` }
      : { what: "Voice", ok: "partial", detail: "microphone (arecord) and speech (espeak-ng) are here, but nothing turns speech into text",
          fix: "Re-run with `--asr modelpilot` (recognition through ModelPilot; needs its key in ~/.config/hearth/env) or `--asr local` (on this box; see docs/edge-voice.md)." });
  } else if (heard.tts) {
    findings.push(heard.captureDetail.startsWith("no capture")
      ? { what: "Voice", ok: "partial", detail: "can speak (espeak-ng) but has no capture device",
          fix: "Plug in a microphone or a ReSpeaker HAT; `arecord -l` should list a card." }
      // Listed and dead: the shape of defect that passed as `advertised` on 2026-11-10.
      : { what: "Voice", ok: false, detail: `can speak (espeak-ng); ${heard.captureDetail}`,
          fix: "The card is there and returns no audio: check `dmesg` for the codec, reseat the HAT, reboot, then `arecord -d 1 /tmp/t.wav` by hand." });
  } else if (heard.capture) {
    findings.push({ what: "Voice", ok: "partial", detail: "has a microphone but nothing to speak with",
      fix: "`sudo apt install espeak-ng`" });
  } else {
    findings.push({ what: "Voice", ok: false, detail: "no microphone and no speech engine",
      fix: "`sudo apt install alsa-utils espeak-ng` and a microphone, if you want to talk to it." });
  }

  // --- status ring -------------------------------------------------------------
  const hasSpi = await exists("/dev/spidev0.1");
  findings.push(hasSpi
    ? { what: "Status ring", ok: true, detail: "/dev/spidev0.1 exists (a ReSpeaker array's APA102 ring)" }
    : { what: "Status ring", ok: "partial", detail: "no /dev/spidev0.1 — fine unless this box has a ReSpeaker array" });

  // --- where television comes from -------------------------------------------
  // The one fact about the household this box cannot find by looking at itself. Without it "I want to watch TV"
  // has nowhere to put the set back to.
  const watchSource = opts.watchSource ?? previous.watchSource;
  findings.push(watchSource
    ? { what: "Television", ok: true, detail: `comes in on ${watchSource.replace(/^hdmi(\d)$/, "HDMI $1")} — "I want to watch TV" and "the TV isn't working" put the set back there` }
    : { what: "Television", ok: "partial", detail: "nobody has said which input television comes in on",
        fix: "Put the set on the picture you normally watch and tell Hearth \"remember this is where we watch TV\" (「記住這是看電視的地方」) — or re-run setup with `--watch-source hdmi1`, the port the set-top box is plugged into." });

  // --- the family page ----------------------------------------------------------
  // Off unless someone asked: a port open on the home network is a thing to choose, not to find out about.
  const familyPage = opts.familyPage ?? previous.familyPage ?? false;
  const familyPort = opts.familyPort ?? previous.familyPort;
  findings.push(familyPage
    ? { what: "Family page", ok: watchSource ? true : "partial",
        detail: `served on this home network, port ${familyPort ?? FAMILY_PORT} — say "pair a phone" (「配對手機」) to let one in${watchSource ? "" : "; its button has nothing to do until the box knows where television comes from"}` }
    : { what: "Family page", ok: "partial", detail: "off — nobody outside the room can see how the television is",
        fix: "Re-run setup with `--family-page` to serve it on the home network. A phone is let in by a number the box says aloud; it can see whether television is on and audible, and put it back — nothing else." });

  // --- what the next `hearth` will do -----------------------------------------

  // The wake-word detector. Remembered with its model path in config.json — like the voice, and for the same reason: a re-run
  // from a shell that does not have HEARTH_KWS_MODEL_PATH must not quietly drop what a working box was doing.
  // Nobody chose: the spotter is the default where it can start (kws-config.ts). It is tried quietly — a box with no
  // model installed is told nothing new and keeps the old way.
  const chosen = opts.wakeDetector ?? previous.wakeDetector;
  const wantKws = chosen === "kws" || chosen === undefined;
  let kwsConfig: HearthConfig["kws"] | undefined;
  if (wantKws) {
    const merged = { ...kwsConfigAsEnv(previous.kws), ...kwsEnv(deps.env ?? process.env) };   // the environment wins
    const word = opts.wakeWord ?? previous.wakeWord ?? "hearth";
    const found = await resolveKws(merged, word, exists);
    if (found.ok) {
      kwsConfig = kwsConfigFromEnv(merged);
      findings.push({ what: "Wake word", ok: true, detail: `a keyword spotter on this box (${found.settings.modelDir.split("/").pop()}) listens for "${word}"; nothing is recognised until it hears it` });
    } else if (chosen === "kws") {
      findings.push({
        what: "Wake word", ok: "partial", detail: found.why,
        fix: "Install the detector (see docs/edge-voice.md, \"A wake word that runs on the box\"), then run setup again with HEARTH_KWS_MODEL_PATH set. Until then the word is looked for in the transcript, which sends everything with sound in it to the recogniser.",
      });
    }
  }
  const config: HearthConfig = {
    ...previous,
    platform: "linux",
    cec: cecDevice === null ? false : cec.ok === true ? cecDevice : previous.cec ?? cecDevice,
    // Listening needs a microphone, a transcriber, and — for a hosted one — a
    // key. Without all three the box would record and then have nowhere to
    // send it, so it does not start listening at all.
    voice: Boolean(heard.capture && asr && !keyMissing && (!local || localReady)),
    ...(asr ? { asrBaseUrl: asr } : {}),
    ...(opts.asrModel ? { asrModel: opts.asrModel } : {}),
    leds: hasSpi,
    // Default to an attention word whenever this box will listen: a room
    // microphone that acts on everything it hears is a thing to opt into, not
    // to discover.
    ...(heard.capture && asr && !keyMissing && (!local || localReady) ? { wakeWord: opts.wakeWord ?? previous.wakeWord ?? "hearth" } : {}),
    ...(opts.modelpilot ? { modelpilot: opts.modelpilot } : {}),
    ...(watchSource ? { watchSource } : {}),
    familyPage,
    ...(familyPort !== undefined ? { familyPort } : {}),
    ...(opts.ttsService ? { tts: opts.ttsService } : {}),
    // Measured numbers for this room and this HAT: set once from a session like 2026-11-10's, applied at every start.
    ...(opts.micGain !== undefined ? { micGain: opts.micGain } : {}),
    ...(opts.ttsSpeed !== undefined ? { ttsSpeed: opts.ttsSpeed } : {}),
    ...(opts.vadThreshold !== undefined ? { vadThreshold: opts.vadThreshold } : {}),
    ...(opts.languages?.length ? { languages: opts.languages } : {}),
    // `kws` only when it can actually start; a request that cannot be honoured leaves what was there alone and says so above.
    ...(wantKws && kwsConfig ? { wakeDetector: "kws" as const, kws: kwsConfig } : opts.wakeDetector === "transcript" ? { wakeDetector: "transcript" as const } : {}),
    writtenBy: `hearth setup, Node ${node}`,
    writtenAt: new Date().toISOString(),
  };

  // --- the page ------------------------------------------------------------------
  const lines: string[] = [];
  lines.push(`This box: ${host.model} · ${host.osVersion}${host.soc !== "unknown" ? ` · ${host.soc}` : ""}`);
  lines.push("");
  for (const f of findings) {
    const mark = f.ok === true ? "✓" : f.ok === "partial" ? "~" : "✗";
    lines.push(`  ${mark} ${f.what.padEnd(14)} ${f.detail}`);
    if (f.fix) lines.push(`    ${"".padEnd(14)} → ${f.fix}`);
  }
  lines.push("");
  const can = [
    audio && "set and read volume and mute",
    cec.ok === true && "discover the TV and anything on the HDMI-CEC bus, and wake or stand by what answers",
    heard.tts && "speak its replies",
    heard.capture && asr && "listen on the microphone",
  ].filter(Boolean);
  lines.push(can.length
    ? `So \`hearth\` on this box can ${can.join("; ")}.`
    : "So `hearth` on this box can run the agent, but cannot change anything about the room yet.");
  lines.push("It cannot switch inputs or press keys on a television from here — only a device on the bus can be asked to.");
  lines.push("");

  if (opts.json) {
    io.out(JSON.stringify({ host, findings, config }, null, 2) + "\n");
  } else {
    io.out(lines.join("\n") + "\n");
  }

  // --- write --------------------------------------------------------------------
  const unitPath = deps.unitPath ?? join(dirname(path), "hearth.service");
  const envPath = join(dirname(path), "env");
  if (opts.save && keyFileExposed) {
    if (!opts.json) io.out(`Nothing written: ${envPath} is readable by others. chmod 600 it and run setup again.\n`);
    return 1;
  }
  if (opts.save) {
    await saveConfig(config, path);
    // The key goes in a 0600 file beside the config — never in config.json,
    // which is written as JSON for people to read and copy around, and never
    // in a unit file, which `systemctl cat` prints to anyone who asks.
    if (!(await exists(envPath))) {
      await writeFile(envPath,
        "# Read by the hearth user service (EnvironmentFile). Keep this file 0600.\n# The only credentials this box holds: ModelPilot's. It plans, converses, recognises and speaks for Hearth and keeps the\n# model providers' keys itself. Two named services, each with its own key; choose with `hearth setup --modelpilot official|local`,\n# `hearth modelpilot status` checks them:\n# MODELPILOT_OFFICIAL_API_KEY=…\n# MODELPILOT_LOCAL_API_KEY=…\n# MODELPILOT_MODE=shadow   # off | shadow | enforce\n", { encoding: "utf8", mode: 0o600 });
      if (!opts.json) io.out(`Wrote ${envPath} (0600) — put the ModelPilot key there (${mpKeyVariable}) for the service.\n`);
    }
    if (!opts.json) {
      if (config.modelpilot) io.out(`ModelPilot: ${config.modelpilot}${config.modelpilot === "off" ? "" : ` — keys live in ${envPath}; \`hearth modelpilot status\` says whether it answers.`}\n`);
      io.out(`Wrote ${path}\n`);
      io.out("Next `hearth \"turn it down\"` needs no flags.\n");
      if (config.wakeWord) {
        io.out(`It will listen, and act only on what follows "${config.wakeWord}" — e.g. "${config.wakeWord}, turn it down".\n`);
        io.out("(--wake <word> changes it, --no-wake makes it act on everything it hears.)\n");
      }
    }
    // A boot service only makes sense for a box that can listen: without a
    // microphone and a transcriber the agent reads stdin, finds none, and exits.
    if (config.voice) {
      await writeFile(unitPath, systemdUnit({
        node: deps.nodePath ?? execPath,
        cli: deps.cliPath ?? defaultCliPath(),
        voice: true,
        leds: config.leds ?? false,
        ...(config.wakeWord ? { wakeWord: config.wakeWord } : {}),
        ...(local ? { env: sttEnv } : {}),
      }), "utf8");
      if (!opts.json) {
        io.out(`\nA user service template is at ${unitPath} — to run Hearth at boot:\n`);
        io.out(`  mkdir -p ~/.config/systemd/user && cp ${unitPath} ~/.config/systemd/user/\n`);
        io.out("  systemctl --user enable --now hearth && loginctl enable-linger $USER\n");
        io.out("Node's path is pinned in it, because a service starts with no .profile.\n");
      }
    } else if (!opts.json) {
      io.out("\nNo boot service yet: it would have nothing to listen with. Re-run setup with --asr once it can.\n");
    }
  } else if (!opts.json) {
    io.out(`Would write ${path}:\n${JSON.stringify(config, null, 2)}\n(nothing written: --no-save)\n`);
  }

  // Exit status is about the box being usable at all, not about every row.
  return major >= 26 ? 0 : 1;
}

/**
 * The unit, with Node's absolute path in ExecStart.
 *
 * Learned on the first Pi: Node lived in `~/.local/node/bin`, on PATH only via
 * `.profile`, and a non-interactive ssh — the same environment a service gets —
 * could not find it. A unit that said `node` would fail at boot with a message
 * nobody would connect to their shell profile.
 */
export function systemdUnit(o: {
  node: string; cli: string; voice: boolean; leds: boolean; wakeWord?: string;
  /** Plain settings (paths, never secrets) the service needs; written as Environment= lines. */
  env?: Record<string, string>;
}): string {
  const flags = [
    "--platform linux", "--yes", o.voice ? "--voice" : "", o.leds ? "--leds" : "",
    // A service's stdin is /dev/null, which ends the command loop at once; --serve is what keeps it listening.
    o.voice ? "--serve" : "",
    o.wakeWord ? `--wake ${JSON.stringify(o.wakeWord)}` : "",
  ].filter(Boolean).join(" ");
  return [
    "[Unit]",
    "Description=Hearth — the living-room agent, on this box",
    // The audio stack is a *user* service too, and "sound.target" says nothing about it: on 2026-10-19 the unit started at boot
    // before WirePlumber was up, the boot probe found no `wpctl` it could talk to, and withdrew volume and mute for the whole run.
    "After=network-online.target sound.target pipewire.service wireplumber.service pipewire-pulse.service",
    "Wants=network-online.target wireplumber.service",
    "",
    "[Service]",
    "# Ordering is not readiness. Wait (at most 40 s, and not at all without wpctl) until a default sink reports a volume, which is",
    "# the very read the boot probe makes: wpctl exits 0 and prints an error while WirePlumber is not up yet. The leading '-' means",
    "# a box that never gets there still starts, and says so in its own probe rather than not starting.",
    "ExecStartPre=-/bin/sh -c 'command -v wpctl >/dev/null && timeout 40 sh -c \"until wpctl get-volume @DEFAULT_AUDIO_SINK@ 2>/dev/null | grep -q Volume; do sleep 1; done\"'",
    "# Secrets live here, 0600, not in this file: `systemctl cat` shows this file to anyone.",
    "EnvironmentFile=-%h/.config/hearth/env",
    ...Object.entries(o.env ?? {}).map(([k, v]) => `Environment=${k}=${JSON.stringify(v)}`),
    `ExecStart=${o.node} ${o.cli} ${flags}`,
    "Restart=on-failure",
    "RestartSec=5",
    "# Hearth reads ~/.config/hearth/config.json; flags above beat it.",
    "# --yes: nobody is at a terminal to approve a gated step. Remove it to make",
    "# the service decline them instead.",
    "",
    "[Install]",
    "WantedBy=default.target",
    "",
  ].join("\n");
}

/**
 * The speech-model settings `--asr local` needs, for a service that starts with
 * no shell profile. Paths and URLs only: nothing here is a secret, which is why
 * these may sit in a unit file when the API key may not.
 */
export function localSttEnv(env: Record<string, string | undefined>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const k of ["HEARTH_STT_MODEL_PATH", "HEARTH_STT_RUNTIME_PATH", "HEARTH_STT_SERVER_URL", "HEARTH_AUDIO_DEVICE", "HEARTH_LOG_LEVEL"]) {
    const v = env[k]?.trim();
    if (v) out[k] = v;
  }
  return out;
}

function defaultCliPath(): string {
  // dist/main.js, resolved from this module rather than from cwd.
  return new URL("./main.js", import.meta.url).pathname;
}

async function fileExists(path: string): Promise<boolean> {
  try { await access(path); return true; } catch { return false; }
}

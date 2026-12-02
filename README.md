# Hearth

[![CI](https://github.com/andycywu/hearth/actions/workflows/ci.yml/badge.svg)](https://github.com/andycywu/hearth/actions/workflows/ci.yml)
[![License: Apache-2.0](https://img.shields.io/badge/License-Apache_2.0-blue.svg)](LICENSE)
[![Node](https://img.shields.io/badge/node-%E2%89%A526-informational)](.nvmrc)

**An AI agent runtime for smart TVs and living-room devices.** Write the agent
once; run it on Android TV / AOSP, Tizen and webOS, on MediaTek or Novatek
silicon, against a cloud model or one running on the TV itself.

It plans against a model of the room rather than mapping commands, and it
**never claims to have done something it didn't** — every step comes back
`verified`, `unverified`, `unsupported` or `failed`, and the difference is the
point.

### ▶ [Try it in your browser](https://andycywu.github.io/hearth/) — no install, no API key, no TV

The demo is the real runtime driving a mock TV. Type *"set volume to 30"*,
*"open Netflix"*, *"音量調到 30"*.

> **What this is:** an experimental, open runtime and a testbed for agents that
> control real living rooms — plus [**the Hearth Report**](docs/platform/capability-matrix.md),
> a record of what a television can *actually* do, one verified device at a time.
>
> **What this is not:** a TV OS, a launcher, a content-search product, or
> anything with support hours. Content discovery is already done well by the
> platforms; we do not compete with it.
>
> **Not affiliated with any TV manufacturer or platform vendor.**

---

## The problem this solves

Adding an assistant to a TV normally means writing it three times. Samsung is a
Tizen web app talking to `webapis.*`, Android TV is Kotlin plus a WebView bridge,
LG is Luna services — and each one gates the interesting capabilities behind a
different signing tier. Most of that work is plumbing, not product.

Then there is the part nobody writes down: **a TV will accept a command and do
nothing**. Android takes an input-switch Intent from a third-party app, returns
without complaint, and stays exactly where it was. An agent built on
`execute → assume success` reports that as done — and from then on its idea of
the room is wrong, and so is everything it plans next.

This runtime puts the plumbing behind one interface, and refuses to guess about
the rest:

```ts
const agent = new Agent({ platform, llm });   // platform = your TV, whichever it is
await agent.run("make it louder and open YouTube");
```

`platform` is a **HAL** implemented by an adapter per OS. Everything above it —
the agent loop, the tools, the UI, your skills — is identical everywhere, and is
verified by [one acceptance script that must produce the same tool sequence on
every target](packages/acceptance).

### Every action ends in one of four honest answers

| | |
|---|---|
| `verified` | it was done, and a read-back agrees |
| `unverified` | it was asked for, and nothing on this device can confirm it |
| `unsupported` | this device cannot do it at all — the capability is withdrawn, not retried |
| `failed` | it was attempted and the device did not end up in the expected state |

Collapsing any of these into "done" is the failure this project exists to avoid.
The same plan — *「我要打 PS5」* — produces three different honest answers across
six targets, and
[the test pins each one by name](packages/acceptance/src/plan-acceptance.test.ts)
so that a regression to "verified" fails rather than reading as an improvement.

## What you get

- **A model of the room, not a command map.** A [World Model](docs/world-model.md)
  of facts with source, confidence and decay; a
  [Capability Graph](docs/capability-graph.md) of what this device can do, with
  preconditions, risk and how each thing is verified; a
  [Device Graph](docs/device-graph.md) of what is in the room and on which port.
  *「我要打 PS5」* resolves HDMI2 by lookup — move the console and the plan
  follows, with no code change.
- **A planner with a verification loop.** Goal → plan → policy → execute →
  verify → world. Two planners share it: a deterministic one that costs **zero
  tokens** for anything it can measure, and [an LLM planner](docs/agent-planner.md)
  for the long tail whose every proposal is validated against the graph before it
  runs.
- **A policy engine** with risk levels, most-restrictive-wins rules, parental and
  enterprise hooks, and an audit event for every decision.
- **A privacy boundary built before the sensor.**
  [Perception](docs/policy-and-safety.md) needs a grant, strips raw frames,
  transcripts and face data from every event, and revokes faster than a source
  can ignore `stop()`.
- **Agent loop** with tool calling, streaming, rolling memory, per-turn timeout,
  and a confirmation gate for high-impact actions
- **Platform HAL + 7 adapters** — AOSP, Tizen, webOS, Linux, browser/mock, plus
  Titan OS and Xumo stubs — all held to one shared contract test
- **One model service: ModelPilot** — it chooses the provider and keeps the providers' keys; the box or the
  television holds a ModelPilot credential and nothing else (since 2026-11-10 there is no `--llm`)
- **Three renderers** over one tested view-model: DOM overlay, 2D canvas, and
  Lightning 3 / Blits WebGL for low-end GPUs (`examples/blits-demo`)
- **Works with no model at all** — an offline scripted brain runs the whole stack
  in CI and in the demo above. It is a keyword matcher, not a model, so a
  television only gets it if you ask for it (`--with offline`)
- **Bring-up kit**: an on-device capability probe (`?diag`), a device tree
  (`?devices`), goal mode (`?plan`), one-command packaging for all three OSes,
  and an automated on-device acceptance run — all in the `--full` build, so a
  shipped television does not carry them

## Quick start

```bash
npm install -g pnpm@9.12.0   # Node 26 dropped corepack, which used to do this
pnpm install
pnpm dev            # http://localhost:5173 — the demo above, locally
```

Anything not working? `pnpm doctor` checks the whole toolchain — Node, pnpm,
lockfile freshness, the Android SDK and TV image, emulator acceleration, the
Tizen signing profile, the webOS CLI — and prints the one command that fixes each
gap. Platform tooling you don't need is reported as "not set up", not as an error.

Useful flags: `?render=canvas`, `?diag` (capability report), `?devices` (the
room), `?cec=mock` (a mock HDMI-CEC bus — a console, an AVR and a box behind it,
discovered rather than declared; then ask 「我要打 PS5」), `?skills=weather`
(example skill), `?modelpilot=enforce` with `window.__MODELPILOT_API_KEY__` set (ModelPilot; otherwise the offline brain).

```bash
pnpm test           # 1624 tests
pnpm bench          # agent-loop latency (p50/p95 per turn)
```

## Install on a Pi (or any Linux box)

`hearth` is a command-line agent that runs on the box itself — a Raspberry Pi on the television's HDMI, a
set-top box — and controls what it can read back: volume, HDMI-CEC power and discovery, and anything on the CEC
bus. This is the whole path from a fresh login, in order. It needs **Node 26 or newer**, `git`, and no `sudo`.

**1. Node 26.** Check with `node --version`. If it is older or missing, unpack the `linux-arm64` (Pi) or
`linux-x64` tarball from <https://nodejs.org/dist/> under `~/.local/node` — the installer looks there too.

**2. Get the code and install the command.**

```sh
git clone https://github.com/andycywu/hearth.git ~/hearth
cd ~/hearth
sh tools/install.sh
```

This builds the checkout (**about three minutes on a Pi 3B**, measured on a clean clone) and writes one launcher, `~/.local/bin/hearth`, and (if needed) one line in
`~/.profile` to put that directory on `PATH`. **Log out and ssh in again** — or run `. ~/.profile` — and
`hearth` works from any directory. The launcher puts Node first on `PATH` and reads `~/.config/hearth/env`
if it exists, which is where keys live (step 4). `sh tools/install.sh --uninstall` removes it.

> `hearth: command not found` right after installing means the shell started before `~/.profile` was
> changed. A non-interactive `ssh host hearth …` does not read `~/.profile` at all; use the full path
> `~/.local/bin/hearth …` there, or `ssh host 'bash -lc "hearth …"'`.

**3. Look at the box, once.**

```sh
hearth --platform linux setup
```

It reports what this box can actually do (volume, CEC, microphone, speaker, the status ring) and writes
`~/.config/hearth/config.json`, so every later `hearth` needs no flags. Add `--modelpilot official` (or
`local`) to choose a ModelPilot, `--asr modelpilot --tts modelpilot` to recognise and speak through it, or
`--asr local` for on-box recognition when there is no network ([`docs/edge-voice.md`](docs/edge-voice.md)).
ModelPilot is the only model service Hearth talks to — conversation, planning, recognition and speech —
and it holds the providers' keys. Re-running setup is safe; it keeps what it already knows.

**4. Keys go in one file, never on a command line.** `setup` creates `~/.config/hearth/env` (mode 0600).
Add keys with `read -rs` so they appear neither on screen nor in shell history:

```sh
read -rs K; echo "MODELPILOT_OFFICIAL_API_KEY=$K" >> ~/.config/hearth/env; unset K   # the only key the box holds
chmod 600 ~/.config/hearth/env
```

**5. Check, then use it.**

```sh
hearth "turn it down"           # a command; prints what it did and whether it read it back
hearth "what is the volume"     # a question about the room
hearth modelpilot status        # reachable? key accepted? how long? (official and local)
hearth "what is the capital of France"   # not a device goal: answered through ModelPilot (needs its key)
hearth --voice                  # listen on the microphone: say "hearth, turn it down" (needs a transcriber: step 3)
```

The first three need no keys and no network: the built-in offline brain handles volume, mute and the television's power.
The first command after a start takes several seconds longer than the rest (about eight on a Pi 3B) because `hearth`
discovers the HDMI-CEC bus before it answers; `--no-cec` skips that if there is nothing on the bus.

Every action ends `verified`, `unverified`, `unsupported` or `failed`, and the agent says which. A
change it could not read back is reported as `unverified`, never as done.

### Commands

| Command | What it does |
| --- | --- |
| `hearth "<sentence>"` | run one command and exit; with no argument it reads lines from the terminal |
| `hearth --voice` | also listen on the microphone (needs `setup` to have found one and a transcriber) |
| `hearth --voice --stream-speech` | speak a reply sentence by sentence as it arrives (the first word comes about 1.5 s sooner; each sentence costs about half a second of gap; needs a model that streams, otherwise it speaks the whole reply as before) |
| `hearth --voice --wake-detector kws` | hear the wake word on the box, before anything is recognised, so a hosted recogniser is only sent what was said *after* it (install: [`docs/edge-voice.md`](docs/edge-voice.md#a-wake-word-that-runs-on-the-box)) |
| `hearth --platform linux setup` | inspect this box, write the config, offer a boot service |
| `hearth modelpilot status` | probe the two named ModelPilot services |
| `hearth modelpilot check [--runs N]` | a real conversation with the service through Hearth's own client: completion, streaming, tool call → result → answer |
| `hearth --modelpilot official\|local\|off` | choose the ModelPilot for this run; `--compare` asks the other one too, in shadow |
| `hearth --platform linux report` | probe everything and print a Hearth Report (markdown) |
| `hearth cec list \| diagnose \| tv-power-status` | talk to the HDMI-CEC bus directly |
| `hearth lab` | a window on the Pi's desktop to send CEC commands and test the mic and speaker |
| `hearth ring demo` | every status-light state in turn |
| `hearth stt` / `hearth stt bench <manifest>` | the speech recogniser on its own, and its benchmark |
| `hearth --help` | every option |

### Update

```sh
cd ~/hearth && git pull && sh tools/install.sh
```

### Without the launcher

The launcher is a convenience; nothing needs it. From the checkout,
`set -a; . ~/.config/hearth/env; set +a; node apps/cli/dist/main.js "turn it down"` is the same program.

## Add a skill

```bash
npm create hearth-skill sleep-timer          # or --http for the fetch variant
```

You get a package that already passes its own tests — edit the description, the
parameters and the body. Run it inside this repo and it lands in `packages/` and
wires itself up; run it anywhere else and it's standalone.

A skill is one or more tools. Pure-logic skills — weather, sports, smart home —
need no device privilege, so the same code runs on every TV:

```ts
import { Agent, defineTool } from "@hearthkit/core";

const sleepTimer = defineTool(
  { name: "set_sleep_timer",
    description: "Turn the TV off after a number of minutes.",
    parameters: { minutes: { type: "number", description: "1-240", required: true } },
    confirm: true },
  async ({ minutes }) => ({ ok: true, minutes }),
);

const agent = new Agent({ platform, llm, tools: [sleepTimer] });
```

Arguments are schema-validated before your code runs, thrown errors are fed back
to the model so it can recover, and `confirm: true` routes through the host's
confirmation UI.

When a skill is only "call this URL, keep these fields", skip the code and ship
JSON instead — a **manifest** the runtime interprets, never code it loads. It can
be added to a TV that already shipped, and reviewed by someone who doesn't read
TypeScript:

```json
{
  "name": "get_current_weather",
  "description": "Current temperature at a latitude/longitude.",
  "parameters": { "latitude":  { "type": "number", "description": "Decimal degrees", "required": true },
                  "longitude": { "type": "number", "description": "Decimal degrees", "required": true } },
  "request":  { "url": "https://api.open-meteo.com/v1/forecast?latitude={latitude}&longitude={longitude}&current=temperature_2m" },
  "response": { "temperatureC": "current.temperature_2m" }
}
```

The host keeps the allowlist of origins any manifest may reach, a manifest can't
send headers or pick its own host, and anything but a GET is forced to ask first
— the reasoning is in [ADR-0002](docs/adr/0002-declarative-skill-manifests.md).
Try it: `pnpm dev` then `?skills=manifest`.

Full guide: [**docs/skills.md**](docs/skills.md) · runnable examples:
[`packages/skills-example`](packages/skills-example) (code) and
[`packages/skill-manifest`](packages/skill-manifest) (data).

## Put it on a TV

### How big is it

A television is not a laptop. The bundle is parsed by a WebView the set shipped
with, on a launcher's memory budget, every single launch — so the default build
contains what a working TV needs and **nothing else**. Everything optional is
removed at build time, not skipped at runtime.

| Build | Runtime | What it has |
|---|---|---|
| `--without modelpilot --without avatar` | **74 KB** | Agent loop, world model, capability graph, device graph, planner, policy, one adapter |
| *default* | **95 KB** | The above, plus the ModelPilot planner and the animated face |
| `--full` | **121 KB** | Adds `?diag`, the offline brain, the on-screen keyboard and `?demo`. **Use this for bring-up** |

Installable packages, measured: **`.wgt` 92.6 KB**, **`.ipk` 41.9 KB**.
Zero runtime dependencies — nothing is fetched at install or at boot.

```bash
node tools/bundle.mjs aosp                 # default
node tools/bundle.mjs aosp --with diag     # add one feature
node tools/bundle.mjs aosp --full          # everything (bring-up / demos)
```

### Build and install

```bash
# Android TV — bundle, then build the .apk
pnpm bundle:bringup && cd apps/aosp-app && ./gradlew :app:assembleDebug

# Tizen and webOS bundle themselves; pass the profile through
node tools/package-tizen.mjs --full     # → signed .wgt
node tools/package-webos.mjs --full     # → .ipk
```

Drop `--full` (or use `pnpm package:tizen` / `pnpm package:webos`) for a normal,
smaller build once bring-up is done.

### Then watch it work

`?demo` runs an eight-command script — volume, an app query, then the same
intents in Chinese and Japanese — against the offline brain, so no model is
needed. Both `?demo` and `?diag` live in the `--full` build:

```bash
adb shell am start -n tv.aiagent.harness/.MainActivity -e start 'index.html?demo\&confirm=auto'
```

Check what the device actually grants you — the probe prints a capability table
you paste straight into
[`docs/platform/capability-matrix.md`](docs/platform/capability-matrix.md):

```bash
adb shell am start -n tv.aiagent.harness/.MainActivity -e start 'index.html?diag\&writes'
node tools/device-acceptance.mjs         # runs the CI acceptance script on the device
node tools/device-acceptance-tizen.mjs   # the same run, on a Tizen TV or board
```

Verified on an Android TV emulator: 12 capabilities OK, 0 errors, and the
acceptance script reproduces the CI tool sequence exactly. Navigation works with
**no signing** via a user-enabled AccessibilityService. Start at
[`docs/EMULATOR_SETUP.md`](docs/EMULATOR_SETUP.md).

## Architecture

```
   your skills  ─┐
                 ├─▶  @hearthkit/core  ──▶  @hearthkit/platform-api (HAL)
   built-in tools┘     world model, capability          │
                       graph, device graph,             │ implemented by
                       planner, policy, agent loop      ▼
                              ▲              adapter-aosp · adapter-tizen · adapter-webos
                              │              adapter-web · adapter-linux
                              │              adapter-titan (stub) · adapter-xumo (stub)
                       @hearthkit/host                  │
                       one boot sequence                │
                              │                         │
                              ▼                         ▼
                          apps/aosp-app (.apk) · tizen-app (.wgt) · webos-app (.ipk)
                          ~15 lines each: which adapter, and what differs
```

The core never touches `tizen.*`, an Android bridge or `webOS.*` — that boundary
is what makes one codebase work everywhere. Adding a capability means extending
the HAL, implementing it in *every* adapter, and adding it to the contract test.
See [ADR-0001](docs/adr/0001-web-based-cross-platform.md) for why web-based, and
[`docs/extending.md`](docs/extending.md) for how to extend it.

### Tech stack

Deliberately small. Everything below is a build-time tool; **the runtime itself
has no third-party dependencies at all.**

| | What | Why |
|---|---|---|
| Language | **TypeScript 6** (strict), targeting **ES2020** | ES2020 is the conservative baseline that TV WebViews actually support |
| Runtime | **Node.js ≥ 20** for tooling; the agent itself runs in the TV's WebView | |
| Package manager | **pnpm 9** workspaces + TypeScript project references | One repo, ~20 packages, real build ordering |
| Bundler | **esbuild** — one ESM file per target, minified, with feature flags folded out | Fast, and its `define` is what removes optional code |
| Tests | **Vitest** — 1624 tests, including one that builds the bundle and weighs it | |
| Lint | **ESLint 10** flat config with `typescript-eslint` | |
| UI | Hand-written DOM / Canvas 2D. No framework, no CSS library | A framework would be larger than the agent |
| Models | **ModelPilot**, and only ModelPilot — it routes to the provider and holds the providers' keys; the offline scripted brain answers when no key is provisioned | One credential per device, no provider key on a television or a Pi; see [ModelPilot integration](docs/modelpilot-integration.md) |
| Android host | **Kotlin** + WebView bridge, Gradle. Keys in the Android Keystore (AES-GCM) | |
| Tizen host | Tizen web app (`.wgt`), packaged with **tizen-core (`tz`)** | |
| webOS host | webOS web app (`.ipk`), packaged with **`ares-package`** | |

No React, no Vue, no state library, no HTTP client, no polyfills, no analytics
SDK. That is not minimalism for its own sake — it is why the whole runtime fits
in 95 KB and installs on a set with a four-year-old browser engine.

## Status

Honest version: **the runtime works and is verified on emulators; it has not run
on retail TV hardware yet.**

| | |
|---|---|
| Core, HAL, 7 adapters, world model, planner, policy, perception | ✅ done, 1624 tests |
| Packaging for all three OSes | ✅ verified (.apk / signed .wgt / .ipk) |
| Android TV emulator bring-up + acceptance run | ✅ passes |
| Goal mode on the Android TV emulator | ✅ device graph → plan → verify, through logcat |
| Real local model driving a TV | ✅ on the Android **and** Tizen emulators; needs >1.5B for reliable tool chaining |
| Tizen audio (volume, mute) | ⛔ **unexercised** — that emulator has no audio API at all |
| webOS | ⚠️ runs on the TV 26 simulator; audio and app management are stubs there, so unverified |
| Retail MTK / NVT hardware | ⛔ not yet |
| Privileged controls (input switch, standby) | ⛔ by design — needs vendor signing |
| HDMI-CEC — reaching past the TV to a console | 🟡 transport, discovery, verified power and a `cec-ctl` implementation for Linux; **discovery verified on a real bus** (Pi 3B → HKC set, 2026-09-16). `verified` for a power change still needs a second device on the bus — `hearth --platform linux report` on a Pi is how that changes |
| Anything else with a second device in it (IR, AVR, camera) | ⛔ needs a room, not just a TV |

### The finding that shaped this project

On every OS whose image we do not own, the flagship scenario is **refused**.
Switching an input needs a platform signature on Android, a partner certificate
on Tizen and on webOS. A third-party app gets volume, mute and app launching —
and those are already well covered by the platforms' own assistants.

That is not a bug to fix. It is the shape of the market, and it is why this is
positioned as an open testbed rather than a product: the interesting capabilities
belong to whoever holds the signing key, and the useful thing an outsider can
build is **the map of what is actually possible where** — which is what the
Hearth Report is.

[`docs/HARDWARE_VERIFICATION.md`](docs/HARDWARE_VERIFICATION.md) is the per-OS
list of what a real TV is still needed for, and why an emulator cannot answer it.
[`docs/STATUS.md`](docs/STATUS.md) has the rest of the detail, including
[the device-only bugs](CHANGELOG.md) that only appeared once it ran on real
hardware.

## Documentation

- [Writing a cross-vendor skill](docs/skills.md) · [Extending (tools, persistence, new OS)](docs/extending.md) · [API reference](docs/api.md)
- [On-device inference](docs/on-device-inference.md) · [Architecture](docs/architecture.md) · [Project status](docs/STATUS.md) · [What still needs a real TV](docs/HARDWARE_VERIFICATION.md)
- Bring-up: [POC plan (no vendor signing)](docs/POC.md) · [emulator setup](docs/EMULATOR_SETUP.md) · [checklist](docs/BRINGUP_CHECKLIST.md)
- [ModelPilot integration](docs/modelpilot-integration.md) · [counting installs without watching living rooms](docs/service-metrics.md) — planning through a remote model router, device control and verification staying local
- Living-room agent design: [HDMI-CEC](docs/cec.md) · [world model](docs/world-model.md) · [capability graph](docs/capability-graph.md) · [device graph](docs/device-graph.md) · [planner & verification](docs/agent-planner.md) · [tools & adapters](docs/tool-adapter-design.md) · [policy & safety](docs/policy-and-safety.md)
- [Security review](docs/SECURITY_REVIEW.md) · [Releasing](docs/RELEASING.md) · [Roadmap](docs/roadmap.md) · [Backlog](docs/BACKLOG.md) · [Product plan](docs/PRODUCT_PLAN.md) · [platform bring-up plan](docs/DEVELOPMENT_PLAN.md)
- Contributing: [**the Hearth Report**](docs/platform/capability-matrix.md) (what TVs can actually do) · [ten ways in](docs/good-first-issues.md) · [naming & namespaces](docs/adr/0003-name-and-namespace.md)

## Contributing

The most valuable contribution needs no code: **run `?diag` on a television
nobody here owns and tell us what it said.** No company can buy twenty TVs across
five firmware generations; a few dozen people already own them. That is how the
[Hearth Report](docs/platform/capability-matrix.md) gets filled in, and it is the
part of this project that cannot be recreated by writing more software.

Other ways in, roughly by effort:

| | Needs a TV? |
|---|---|
| A device report — build with `--full`, then `node tools/device-report.mjs` and paste | yes, any TV |
| A skill, as [code](docs/skills.md) or as a [JSON manifest](packages/skill-manifest) | no |
| A scenario — a goal worth planning that we have not written | no |
| A renderer, a language, a docs fix | no |
| An adapter for an OS we do not cover | yes |

Start at [`CONTRIBUTING.md`](CONTRIBUTING.md) — it has the support tiers, what a
device report should contain, and the short list of what this project will *not*
accept. [`docs/good-first-issues.md`](docs/good-first-issues.md) has ten concrete
places to start, five of which need no hardware. Internal working notes live in
[`docs/internal/`](docs/internal/).

## Licence, trademarks and third-party software

**This project** is licensed under [**Apache-2.0**](LICENSE) — permissive, with
an explicit patent grant, chosen so chipset makers and OEMs can adopt it safely.
Copyright remains with the contributors; see [`NOTICE`](NOTICE). Contributions
are accepted under the same licence, by the act of opening a pull request. There
is no CLA.

**What ships to a device.** Nothing but our own code. The runtime has **no
third-party runtime dependencies** — no framework, no HTTP client, no polyfills —
so an installed bundle contains no code owned by anyone else, and there is
nothing to audit or attribute at install time.

**Build-time tools** are the only third-party software involved, all under
permissive licences, all replaceable:

| Tool | Licence | Owner |
|---|---|---|
| TypeScript | Apache-2.0 | Microsoft |
| esbuild | MIT | Evan Wallace |
| Vitest | MIT | VoidZero / Vitest contributors |
| ESLint · typescript-eslint | MIT | OpenJS Foundation · typescript-eslint |
| pnpm | MIT | pnpm contributors |
| Node.js | MIT | OpenJS Foundation |
| Lightning 3 / Blits *(`examples/` only)* | Apache-2.0 | Metrological / Comcast |

`pnpm license:check` fails the build on any GPL / AGPL / SSPL / non-commercial
dependency, and `pnpm sbom` writes a CycloneDX SBOM of everything installed.
Both run in CI.

**Vendor SDKs are not redistributed here.** Building for a television needs
software we do not and cannot ship:

- **LG webOSTV.js** — required at runtime on webOS. Download it from LG and place
  it yourself; the app says so plainly if it is missing. We call LG's
  `WebOSServiceBridge` directly where we can, precisely to avoid bundling it.
- **Tizen Studio / tizen-core, and a Samsung certificate** — needed to sign a
  `.wgt`. A retail Samsung TV rejects a generic Tizen certificate.
- **Android SDK / Gradle**, and **LG's webOS CLI** — build tools, installed by you.

**Trademarks.** Android and Google TV are trademarks of Google LLC. Tizen is a
trademark of the Linux Foundation; Samsung is a trademark of Samsung Electronics.
webOS and LG are trademarks of LG Electronics. Netflix, YouTube, PlayStation and
any other product names are trademarks of their respective owners. They are used
here only to say what this software interoperates with.

**This project is not affiliated with, endorsed by, or sponsored by any TV
manufacturer, chipset vendor or platform owner.** "Hearth" and `@hearthkit` are
the project's own names — see
[ADR-0003](docs/adr/0003-name-and-namespace.md) — and are deliberately tied to no
vendor.

**No warranty.** Apache-2.0 section 7 applies: this software controls real
appliances, has not yet run on retail hardware, and is provided as-is. Read
[Status](#status) before putting it in front of anyone.

# Device Bring-up Checklist (Phase 2)

Step-by-step procedure to verify the agent on real hardware. Run it per target in
the matrix **{MTK, NVT} × {AOSP, Tizen}** (webOS optional). Every capability
result goes into [`platform/capability-matrix.md`](platform/capability-matrix.md).

The bar to hit is the same script the automated cross-target test already proves
in CI (`packages/acceptance`): the on-device run must match it.

> **Doing a POC?** You can avoid vendor signatures entirely — start on emulators,
> scope to public capabilities, and only self-sign on your own eng board later.
> See [`POC.md`](POC.md); skip the privileged/signing steps below.

> Menu paths / SDK flags vary by firmware year — treat the linked official docs
> as authoritative if a command differs.

---

## 0. Prerequisites (one-time)

- [ ] Repo builds on your workstation: `pnpm install && pnpm build && pnpm test`
      (should be green — 1353 tests). Needs **Node 26+**; see `.nvmrc`.
- [ ] A ModelPilot key, or none: the bring-up bundle carries the offline scripted
      brain, so every check below runs with no model at all. ModelPilot is the
      only model service (2026-11-10); provision its key with `-e mpKey` on Android.
- [ ] Per platform:
  - **Tizen:** the **Tizen VS Code extension** (Tizen Studio is EOL), which ships
    the `tz` CLI; a local `tz cert` author certificate to build, **plus a Samsung
    certificate** (Certificate Manager, free Samsung account) to install on a TV
    or its emulator. Samsung TV in Developer Mode.
    Docs: https://docs.tizen.org/
  - **AOSP/Android TV:** Android SDK (adb) + JDK 17; device with ADB debugging.
  - **webOS:** `@webos-tools/cli` (`ares-*`); TV Developer Mode + session.
    Docs: https://webostv.developer.lge.com/

---

## 1. Build the runtime bundle

```bash
pnpm install
pnpm build
pnpm bundle:tizen     # → apps/tizen-app/main.js
pnpm bundle:aosp      # → apps/aosp-app/app/src/main/assets/main.js
pnpm bundle:webos     # → apps/webos-app/main.js
```
- [ ] The three `main.js` files exist.

No model endpoint to set: the bundle carries the offline brain, and ModelPilot
(the only model service since 2026-11-10) is switched on by provisioning its key —
`-e mpKey <key>` on Android, or in the app HTML before `main.js` loads:
```html
<script>window.__MODELPILOT_API_KEY__="<key>";</script>
```
`?modelpilot=enforce|shadow|off` picks the mode per launch; the key is never read from the URL.

---

## 2. Tizen (MTK, then NVT)

**Enable Developer Mode** (Samsung TV): Apps → type `12345` → turn Developer Mode
ON → enter your host PC IP → reboot.

```bash
pnpm package:tizen               # bundle + tz build + tz pack (signed .wgt)
sdb connect <TV_IP>
sdb devices                      # confirm the TV is listed
tz install -p apps/tizen-app/Debug/tizen-app.wgt   # -p = package path
tz run -p tvaiagent                                # -p = package id (config.xml)
```
One-time certificate setup is in [`EMULATOR_SETUP.md`](EMULATOR_SETUP.md) §A2.
Building needs only a local `tz cert`; **installing on a Samsung TV or emulator
needs a Samsung certificate** (free Samsung account).
- [ ] App installs and launches; on-screen status shows `model` + `soc`.
- [ ] Note the reported **soc** = mediatek / novatek (from `productinfo`).

**Capability probe:** one command, over the Web Inspector — the Tizen twin of
`tools/device-report.mjs`:

```bash
node tools/package-tizen.mjs --profile <profile> --with diag --with offline \
     --flags plan --flags confirm=auto --flags room=demo
tz install -p apps/tizen-app/Debug/tizen-app.wgt
node tools/device-report-tizen.mjs        # → docs/platform/reports/<target>.md
```

Build flags go on the **packager**: it re-bundles, so a separate
`node tools/bundle.mjs tizen --with diag` beforehand is silently overwritten.
`--with offline` because the host refuses to boot with no model configured, and
a capability report does not need a real one.

It launches the app with the inspector, waits for the boot, and writes a
finished report section — plus the three things only this platform needs stated:
which audio API the build has, which launch flags the installed package was
really built with, and an independent volume reading from `vconftool` where it
exists.

By hand instead: repackage with `--flags diag` (`--flags writes` to exercise
volume set/restore). Not `index.html?diag` — Tizen drops the query string from
`config.xml` and the app then ignores the flag without a word.
- [ ] Screenshot / copy the Markdown table it renders.
- [ ] Record which privileges installed vs. were rejected (trim `config.xml`
      until it installs; note partner/platform-level ones you couldn't self-sign).

Repeat on the **NVT** Tizen board.

---

## 3. AOSP / Android TV (MTK, then NVT)

**Enable ADB:** Settings → About → click "Build" 7× → enable Developer options →
turn on ADB/Network debugging.

```bash
adb connect <TV_IP>:5555
cd apps/aosp-app
./gradlew :app:assembleDebug
adb install -r app/build/outputs/apk/debug/app-debug.apk
adb shell monkey -p tv.aiagent.harness 1     # or launch from the launcher
```
- [ ] App launches; WebView loads; `TvNativeBridge` present.
- [ ] Volume + list/launch app work (public APIs, no signing needed).

**Enable navigation (no signing):** Settings → Accessibility → **TV AI Agent** →
ON (the app can deep-link here via `openAccessibilitySettings()`).
- [ ] After enabling, `press_key`/navigation works.

**Capability probe:** open the WebView with `?diag` (append to the asset URL) and
copy the report.

**Gated controls (input switch / raw key inject / standby):** these need a
**system/platform-signed** build. On an image you own, sign the APK with the
platform key (or install as a privileged app) and re-test:
- [ ] `set_input_source`, `power_standby`, raw key injection.

Repeat on the **NVT** AOSP board.

---

## 4. webOS (optional)

```bash
npm i -g @webos-tools/cli         # one-time; no account needed to build
pnpm package:webos                # → apps/webos-app/dist-ipk/*.ipk (verified, 34 KB)
ares-setup-device                 # register the TV (one-time)
ares-install apps/webos-app/dist-ipk/tv.aiagent.harness_0.2.0_all.ipk -d <device>
ares-launch tv.aiagent.harness -d <device>
```
- [ ] Launch with `?diag`; copy the report. (`ares-inspect` opens devtools.)

---

## 5. Acceptance run (per device)

Speak or type this script and confirm identical behaviour to the CI baseline:

| # | Command | Expected |
|---|---------|----------|
| 1 | "set volume to 30" | volume → 30 |
| 2 | "make it louder" | reads then sets volume → 40 |
| 3 | "mute" | muted = true |
| 4 | "open Netflix" | searches, then launches Netflix |
| 5 | "what's the volume?" | replies "40" |

- [ ] Tool sequence matches: `set_volume, get_volume, set_volume, set_mute,
      search_app_by_name, launch_app, get_volume`.
- [ ] End state: volume 40, muted. (Same as `packages/acceptance`.)
- [ ] Try the Chinese variants ("音量調到 30", "現在音量多少?") — replies in Chinese.

---

## 6. On-device inference (M5)

An on-device model sits behind a ModelPilot (`--modelpilot local` on a Pi; a local
service on the LAN for a television), never behind a flag of its own — see
[`on-device-inference.md`](on-device-inference.md).
- [ ] Agent completes the §5 script driven by the **local** model.
- [ ] Record model size, RAM headroom, and per-command latency on the weakest SoC.

---

## 7. Record results & sign off

- [ ] Fill [`platform/capability-matrix.md`](platform/capability-matrix.md) for all
      four cells (paste the `?diag` tables).
- [ ] File issues (use the "Platform bring-up report" template) for any ⚠️/❌.

**Milestone sign-off:**
- **M3 First device** — §5 passes (volume + launch) on one MTK **or** NVT board.
- **M4 Full matrix** — §5 + capability contract pass on all four cells.
- **M5 On-device LLM** — §6 passes with a local model.

---

## Troubleshooting

- **`sdb`/`adb` can't see the TV:** same subnet? firewall? re-toggle Developer/ADB
  mode; re-enter host IP (Tizen).
- **White screen / no content:** the bundle didn't copy — re-run the `bundle:*`
  step; check the WebView/engine console (`ares-inspect`, Android `chrome://inspect`,
  Tizen Web Inspector).
- **CSP blocks the model call:** widen `connect-src` in the app `index.html` to
  include your endpoint origin (see `docs/SECURITY_REVIEW.md`).
- **A capability throws "not supported":** expected on unprivileged builds — it's
  recorded as ⚠️ in the matrix; unlock via partner/platform/system signing.

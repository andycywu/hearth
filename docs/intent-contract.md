# The intent and action contract

_What a spoken sentence may make a device do, and nothing else. Written
2026-11-10 for backlog item HEA-P0-04; a test
(`packages/core/src/capabilities/intent-contract.test.ts`) pins the tables below
to the capability catalogue, so a capability added to the code without a row
here fails `pnpm test`._

## The rule, restated for voice

A sentence from a microphone reaches the room through one door: the capability
catalogue in `packages/core/src/capabilities/tv-capabilities.ts`, projected into
the tools the model is offered (`toolsFromCapabilities`). There is no second list.
What is not in the tables below cannot be reached by voice — not `hearth lab`,
not `hearth cec send`, not a shell, not a key sequence somebody dictates. The
words themselves never become an argument: every argument is validated against
the schema in its row before an adapter is called (`validateArgs`), and a value
outside an allowlist is rejected before anything runs.

Two more bars stand between the words and the room, both in
`apps/cli/src/spoken-guess.ts`:

- **The spoken-text gate.** A step that changes state runs only if something
  vouches for the words: a local skill pattern matched them (the triggers in the
  last table), or the recogniser reported a confidence of at least **0.8**
  (`MIN_SPOKEN_CONFIDENCE`). Otherwise the step is refused with the words that
  were heard, and the answer asks for them again. Reads are never refused.
- **Policy.** Every step passes `PolicyEngine.check` with the capability's risk
  level. `medium` asks the person first; with nobody to ask, it is declined.
  A spoken sentence is asked aloud: the turn ends on the question ("Switch to
  HDMI 3? Say yes or no."), nothing has been changed, and the next utterance
  within 30 seconds answers it (`apps/cli/src/spoken-confirm.ts`). A yes approves
  that one tool with those arguments and nothing else; the sentence that asked
  is run again and still has to pass the spoken-text gate. Only an utterance
  that is wholly a yes or a no is an answer — yes, yeah, ok, sure, go ahead,
  好, 好的, 是的, 對, 可以 / no, cancel, never mind, 不要, 不用, 取消, 算了, and
  the few like them in the file. A sentence a skill knows replaces the question;
  anything else is asked about once more ("Sorry — yes or no?") before the
  question is dropped.

And every action ends in one of four words — `verified`, `unverified`,
`unsupported`, `failed` — from a read-back where one exists, never from the
request having been sent. The "verified by" column says which read.

## Device actions a sentence may cause

Who performs each one — the Pi's own audio stack, HDMI-CEC, or a private device
module — is decided per room at start and reported by `hearth report`; this page
is the list of what may be asked for at all. Arguments are exact: `level` is a
number, `mute` a boolean, `source` / `key` / `layout` one of the enumerated
values and nothing else.

### Audio

| Capability | Tool | What it does | Arguments and allowlist | Risk | Verified by |
|---|---|---|---|---|---|
| `tv.audio.get_volume` | `get_volume` | Reads the volume (0–100) and whether the set is muted | none | low | a read; nothing to verify |
| `tv.audio.get_mute` | `get_mute` | Reads whether the set is muted | none | low | a read; nothing to verify |
| `tv.audio.set_volume` | `set_volume` | Sets the volume to an absolute level | `level`: number, **0–100** | low | read-back of `tv.audio.get_volume`; `tv.volume = level ±8` (quantised controls) |
| `tv.audio.set_mute` | `set_mute` | Mutes or unmutes | `mute`: boolean | low | read-back of `tv.audio.get_mute`; `tv.muted = mute` |

### Input

| Capability | Tool | What it does | Arguments and allowlist | Risk | Verified by |
|---|---|---|---|---|---|
| `tv.input.get_source` | `get_input_source` | Reads the active input | none | low | a read; nothing to verify |
| `tv.input.switch` | `set_input_source` | Switches the active input; **asks first** | `source`: one of `hdmi1 hdmi2 hdmi3 hdmi4 tv av component usb app` | medium | read-back of `tv.input.get_source`; `tv.input = source`. Status `unverified` in the catalogue until a set proves it; over CEC from the Pi it is unproven on a real set (HEA-P0-05) |
| `tv.nav.press_key` | `press_key` | Injects one remote key | `key`: one of `up down left right ok back home playpause stop rewind fastforward channelup channeldown menu` | low | nothing; a key's effect is context-dependent, so the step is always `unverified` |

### Applications

Launching an application on the television from the Pi needs a provider that
can reach the set's application layer; CEC cannot. Where no provider offers it
the capability is absent from the room and a sentence asking for it is answered
`unsupported` — the agent says the television cannot do it from here, and does
not press keys to approximate it.

| Capability | Tool | What it does | Arguments and allowlist | Risk | Verified by |
|---|---|---|---|---|---|
| `tv.app.list` | `list_apps` | Lists the launchable applications | none | low | a read; nothing to verify |
| `tv.app.search` | `search_app_by_name` | Resolves a spoken name to an application id | `query`: string, matched case-insensitively against the installed list only | low | a read; nothing to verify |
| `tv.app.launch` | `launch_app` | Launches one application; **asks first** | `appId`: string; must come from `tv.app.search` / `tv.app.list` — an id that is not installed is a `failed` launch, not a guess | medium | on the television hosts, nothing: always `unverified`. From the CLI (2026-12-01), read back through `tv.app.get_foreground` / `get_foreground_app`: `verified` when the set says that application is in front, `failed` with the one that is, `unverified` when the set cannot say |

### Display (only where the host has a `display` slot — a television build, not the Pi)

| Capability | Tool | What it does | Arguments and allowlist | Risk | Verified by |
|---|---|---|---|---|---|
| `tv.display.get_layout` | `get_screen_layout` | Reads where the picture is relative to Hearth's own screen | none | low | a read; nothing to verify |
| `tv.display.set_layout` | `set_screen_layout` | Moves the picture | `layout`: one of `fullscreen panel hearth` | low | read-back of `tv.display.get_layout`; `tv.layout = layout` |

### Media (only where the platform advertises `media`)

| Capability | Tool | What it does | Arguments and allowlist | Risk | Verified by |
|---|---|---|---|---|---|
| `content.play` | `media_play` | Starts playback of a URI | `uri`: string — only ever one the person asked for by name | low | nothing (no playback-state read); `unverified` |
| `content.pause` | `media_pause` | Pauses | none | low | nothing; `unverified` |
| `content.resume` | `media_resume` | Resumes | none | low | nothing; `unverified` |
| `content.seek` | `media_seek` | Seeks to a position | `positionMs`: number | low | nothing; `unverified` |

### Power of a device in the room (one pair per device and per transport)

`{device}` is a device id from the room — `tv`, `ps5`, `xbox` — never a string
from the sentence: "turn on the PlayStation" is matched by a skill to the
`gaming_session` goal, and the goal names the device the Device Graph knows.
Registered by `createDevicePowerCapabilities(device, provider)`.

| Capability | Tool | What it does | Arguments and allowlist | Risk | Verified by |
|---|---|---|---|---|---|
| `{device}.power.on` | `{provider}_power_on` | Wakes the device over the transport (CEC today) | none | low | state read of `{device}.power = on` within 8 s; a CEC acknowledgement that reports nothing leaves it `unverified` |
| `{device}.power.off` | `{provider}_power_off` | Puts the device into standby; **asks first** | none | medium | state read of `{device}.power = standby` within 8 s |

The CEC transport (`packages/adapter-cec`) registers that pair per device it
finds on the bus, renames the tools per device so two consoles do not collide
(`cec_power_on_ps5`, `cec_power_off_ps5`), and adds the one read that lets them
be verified at all — `<Give Device Power Status>`. The writes are then verified
by a read-back of it rather than by their own optimistic write.

| Capability | Tool | What it does | Arguments and allowlist | Risk | Verified by |
|---|---|---|---|---|---|
| `{device}.power.status` | `cec_power_status_{device}` | Asks the device over CEC whether it is on or in standby | none | low | a read; nothing to verify. A device that does not answer produces no fact, so the write it was checking stays `unverified` |

## Tools about the box, not the room (Pi only)

Read-only questions the model may answer with, and one control of Hearth's own
light. None of them is a capability: there is no device state to plan towards,
and none of them changes the television — except the two rows that say so: the foreground
read used to verify a launch, and the module's standby, which the CLI adds beside the capabilities above.

| Tool | What it does | Arguments | Risk |
|---|---|---|---|
| `get_host_status` | Reads the Pi's temperature, memory, load, uptime, under-voltage flags | none | read-only |
| `get_foreground_app` | Reads which application is in front on the television, for the read-back of a launch (`tv.app.get_foreground`, CLI only); a set that cannot say answers nothing | none | read-only |
| `tv_module_power_off` | The television module's standby as `tv.power.off`, offered only where CEC does not already offer it; **asks first**; nothing reads a set's power through a module, so `unverified` | none | medium |
| `get_led_brightness` | Reads the status ring's brightness | none | read-only |
| `set_led_brightness` | Sets the status ring's brightness | `percent`: number, 0–100 | changes a light on the Pi, nothing on the set |

## Sentences the local skills recognise

These patterns are the first thing that vouches for a spoken sentence. Each one
compiles to a **goal** — a desired state — not to a tool call; the planner picks
the capability from the tables above. The list is `SKILLS` in
`packages/core/src/skills/scenarios.ts`; the matcher is a substring match on the
lower-cased words, after the sentence is brought to the script the triggers are
written in (a hosted recogniser returns Simplified or Traditional characters
for the same audio, and `笑聲一點` for `小聲一點`; both were measured, and both
are in the list rather than left to a confidence score that does not tell a
right sentence from a wrong one).

| Skill | Triggers | Goal |
|---|---|---|
| `switch_input` | hdmi, switch input, 切到, 切換輸入 — with an HDMI number, or the model asks which | `tv.input = hdmiN` |
| `gaming_session` | ps5, playstation, xbox, 打電動, 打 ps5, gaming | console on, input at the console's port |
| `tv_power_off` | turn off the tv, turn the tv off, switch off the tv, switch the tv off, turn off tv, 關電視, 關閉電視, 關掉電視, 把電視關掉, 電視關掉 | `tv.power = standby` |
| `tv_power_on` | turn on the tv, turn the tv on, switch on the tv, switch the tv on, turn on tv, 開電視, 打開電視, 開啟電視, 把電視打開, 電視打開 | `tv.power = on` |
| `movie_night` | movie night, 看電影, 我要看電影, watch a film | picture mode and playback for a film |
| `night_mode` | night mode, 晚上模式, 夜間模式 | `tv.volume ≤ 20` |
| `unmute` | unmute, 取消靜音, 解除靜音, 關閉靜音, turn the sound on, sound on | `tv.muted = false` |
| `mute` | mute, 靜音, turn the sound off, sound off | `tv.muted = true` |
| `set_volume` | volume to, volume up to, volume down to, set the volume, 音量調到, 音量掉到, 音量設為, 音量設定為, 音量調成, 音量開到 — with a number, in digits or as said (二十); without one the model asks | `tv.volume = N` (0–100) |
| `picture_panel` | 畫面縮小, 縮小畫面, shrink the picture, make the picture smaller, picture in the corner | `tv.layout = panel` |
| `picture_fullscreen` | 全螢幕, 畫面放大, 放大畫面, full screen, fullscreen | `tv.layout = fullscreen` |
| `quieter` | quieter, 小聲, 小聲一點, 笑聲一點, 笑聲疑點, turn it down, 轉小聲, volume down, turn the volume down, turn down the volume, lower the volume, 音量小一點, 音量調小, 音量調低, 聲音小一點 — optionally "by N" | `tv.volume = current − step` |
| `louder` | louder, 大聲, 大聲一點, turn it up, 轉大聲, volume up, turn the volume up, turn up the volume, raise the volume, 音量大一點, 音量調大, 音量調高, 聲音大一點 — optionally "by N" | `tv.volume = current + step` |

Anything else goes to ModelPilot as a question, with the tables above as the
only tools it may call — and the spoken-text gate still applies to whatever it
proposes.

## Out of scope, on purpose

- Free-form shell, `hearth lab`, `hearth cec send`, `hearth stt` and every other
  CLI verb: reachable from the keyboard of the person at the box, never from a
  sentence. `apps/cli/src/voice-reach.test.ts` pins that no file defining a tool
  spawns a process.
- Key sequences dictated by voice ("press down three times then OK"): one
  `press_key` per step is the most the catalogue offers, and the step is
  `unverified` every time.
- New capabilities. This page describes the catalogue; it does not extend it.

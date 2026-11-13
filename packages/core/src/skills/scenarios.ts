import { W } from "../world/state.js";
import type { DeviceGraph } from "../devices/graph.js";
import type { WorldModel } from "../world/model.js";
import type { Goal } from "../planner/types.js";

/**
 * Scenarios, as declared goals rather than scripts.
 *
 * "我要打 PS5" is a *situation the user wants to be in*, not a sequence of
 * commands, and writing it as a sequence is what makes an agent brittle: the
 * script that switches to HDMI2 is wrong the moment the console moves to HDMI3,
 * wrong on a TV whose input list differs, and wrong again when the console is
 * already on. A goal survives all three, because the planner re-derives the
 * steps from the world it finds.
 *
 * The hard rule: **no skill contains platform-specific code.** If one ever needs
 * to, the Capability Graph is missing an entry — that is the diagnosis, and
 * adding the entry is the fix.
 *
 * See docs/agent-planner.md.
 */

export interface SkillContext {
  world: WorldModel;
  devices: DeviceGraph;
  /**
   * Look something up before planning — the *perception* step of the loop.
   *
   * "A bit quieter" cannot be turned into a goal without knowing the current
   * volume, and the honest way to get it is to look, once, rather than to guess
   * a number or to make the planner carry relative arithmetic it has no business
   * knowing about.
   */
  observe(capabilityId: string): Promise<void>;
}

export interface Skill {
  id: string;
  description: string;
  /** Utterance fragments a host matcher can key on; not a parser. */
  triggers?: string[];
  /**
   * Turn raw parameters into the ones the goal needs, looking at the world and
   * the device graph. Returning `undefined` means "I cannot express this as a
   * goal here" — the agent then says why instead of planning something wrong.
   */
  resolve?: (params: Record<string, unknown>, ctx: SkillContext) => Promise<Record<string, unknown> | undefined>;
  goal: (params: Record<string, unknown>) => Goal;
  /** Shown when `resolve` declines. */
  blocked?: string;
}

export const SKILLS: Skill[] = [
  {
    id: "switch_input",
    description: "Show what is on another input",
    triggers: ["hdmi", "switch input", "切到", "切換輸入"],
    goal: (params) => ({
      id: "input_switched",
      params,
      desiredState: [{ path: W.tvInput, equals: "{source}" }],
    }),
  },
  {
    id: "gaming_session",
    description: "Get the room ready to play a console",
    triggers: ["ps5", "playstation", "xbox", "打電動", "打 ps5", "gaming"],
    blocked: "I don't know where that console is plugged in.",
    // The port is a property of where the console happens to be plugged in
    // today, so it is looked up now rather than written into the goal — which is
    // why moving the console to another HDMI port changes the plan and changes
    // no code.
    resolve: async (params, ctx) => {
      const query = String(params.device ?? "ps5");
      const found = ctx.devices.find(query)[0];
      if (!found) return undefined;
      const port = ctx.devices.inputPortFor(found.id);
      if (!port) return undefined;
      return { ...params, device: found.id, port };
    },
    goal: (params) => ({
      id: "gaming_session_active",
      params,
      desiredState: [
        { path: W.device(String(params.device ?? "console"), "power"), equals: "on" },
        { path: W.tvInput, equals: "{port}" },
      ],
      optional: [
        { path: W.tvPictureMode, equals: "game" },
        { path: W.audioProfile, equals: "game" },
      ],
      preferredOrder: [
        "content.pause",
        `${String(params.device ?? "console")}.power.on`,
        "tv.input.switch",
        "tv.display.set_picture_mode",
        "tv.audio.set_profile",
      ],
    }),
  },
  {
    id: "tv_power_off",
    description: "Put the television in standby",
    triggers: [
      "turn off the tv", "turn the tv off", "switch off the tv", "switch the tv off", "turn off tv",
      "關電視", "關閉電視", "關掉電視", "把電視關掉", "電視關掉",
    ],
    blocked: "I can't tell whether the television is on.",
    // Ask first, as `quieter` asks for the volume: if the TV already says it is in standby the goal is
    // met and nothing is sent, and if it says it is on the read-back later has something to compare with.
    // On a host with no way to reach the TV's power this read does nothing and the plan is unsupported.
    resolve: async (params, ctx) => { await ctx.observe("tv.power.status"); return params; },
    goal: (params) => ({
      id: "tv_standby",
      params,
      desiredState: [{ path: W.device("tv", "power"), equals: "standby" }],
    }),
  },
  {
    id: "tv_power_on",
    description: "Wake the television",
    triggers: [
      "turn on the tv", "turn the tv on", "switch on the tv", "switch the tv on", "turn on tv",
      "開電視", "打開電視", "開啟電視", "把電視打開", "電視打開",
    ],
    resolve: async (params, ctx) => { await ctx.observe("tv.power.status"); return params; },
    goal: (params) => ({
      id: "tv_awake",
      params,
      desiredState: [{ path: W.device("tv", "power"), equals: "on" }],
    }),
  },
  {
    id: "movie_night",
    description: "Set the room up for a film",
    triggers: ["movie night", "看電影", "我要看電影", "watch a film"],
    goal: (params) => ({
      id: "movie_night_active",
      params,
      desiredState: [{ path: W.contentState, equals: "playing" }],
      optional: [
        { path: W.tvPictureMode, equals: "movie" },
        { path: W.audioProfile, equals: "cinema" },
        { path: "room.lights", equals: "dim" },
      ],
    }),
  },
  {
    id: "night_mode",
    description: "Quieter and dimmer, for late viewing",
    triggers: ["night mode", "晚上模式", "夜間模式"],
    goal: (params) => ({
      id: "night_mode_active",
      params,
      desiredState: [{ path: W.tvVolume, lte: Number(params.maxVolume ?? 20) }],
      optional: [
        { path: W.tvPictureMode, equals: "eco" },
        { path: W.audioProfile, equals: "night" },
      ],
    }),
  },
  // The next five were added 2026-11-12 from a replay of ten spoken commands through a hosted recogniser: each was
  // heard correctly and then refused, because nothing vouched for the words — the recogniser's confidence sat at
  // 0.6–0.85 for right and wrong sentences alike, so a matched pattern is the only voucher that tells them apart.
  // Order matters: `unmute` before `mute` (one contains the other), and all of them before the relative volume pair.
  {
    id: "unmute",
    description: "Turn the sound back on",
    triggers: ["unmute", "取消靜音", "解除靜音", "關閉靜音", "turn the sound on", "sound on"],
    goal: (params) => ({ id: "tv_unmuted", params, desiredState: [{ path: W.tvMuted, equals: false }] }),
  },
  {
    id: "mute",
    description: "Silence the television without changing its volume",
    triggers: ["mute", "靜音", "turn the sound off", "sound off"],
    goal: (params) => ({ id: "tv_muted", params, desiredState: [{ path: W.tvMuted, equals: true }] }),
  },
  {
    id: "set_volume",
    description: "Set the volume to a level someone names",
    // `音量掉到` is what the recogniser wrote for `音量調到` on two days running; it is a spelling of the same sound.
    // "volume up to" / "volume down to" name a level, so they are here, ahead of `louder` and `quieter`, which would
    // otherwise take "turn the volume down to 20" for a step of ten.
    triggers: ["volume to", "volume up to", "volume down to", "set the volume", "音量調到", "音量掉到", "音量設為", "音量設定為", "音量調成", "音量開到"],
    goal: (params) => ({
      id: "volume_set",
      params,
      // Exact, unlike `quieter`: the person named the number. On a set that quantises volume the step still verifies
      // within its tolerance and this goal may read "not where you asked" by a step — which is true.
      desiredState: [{ path: W.tvVolume, equals: Number(params.level) }],
    }),
  },
  {
    id: "picture_panel",
    description: "Shrink the picture so the assistant has room beside it",
    triggers: ["畫面縮小", "縮小畫面", "shrink the picture", "make the picture smaller", "picture in the corner"],
    goal: (params) => ({ id: "layout_panel", params, desiredState: [{ path: W.tvLayout, equals: "panel" }] }),
  },
  {
    id: "picture_fullscreen",
    description: "Give the picture the whole screen back",
    triggers: ["全螢幕", "畫面放大", "放大畫面", "full screen", "fullscreen"],
    goal: (params) => ({ id: "layout_fullscreen", params, desiredState: [{ path: W.tvLayout, equals: "fullscreen" }] }),
  },
  {
    id: "quieter",
    description: "Turn the volume down relative to where it is now",
    // `笑聲一點` is `小聲一點` as the recogniser wrote it on 2026-11-10 and again on 11-12 (xiào for xiǎo).
    // "volume down" and its kin were added on 2026-11-13: the owner said "hearth, volume up" twice at the Pi, no
    // trigger knew the phrase, the sentence went to the model, and the spoken-text gate refused what it proposed —
    // twice, 28 s a turn. The most ordinary way to ask was the one that did not work.
    triggers: [
      "quieter", "小聲", "小聲一點", "笑聲一點", "笑聲疑點", "turn it down", "轉小聲",
      "volume down", "turn the volume down", "turn down the volume", "lower the volume",
      "音量小一點", "音量調小", "音量調低", "聲音小一點",
    ],
    blocked: "I can't tell how loud it is right now.",
    resolve: async (params, ctx) => {
      // Look only if we do not already know — the whole point of the World Model
      // is that the second "a bit quieter" in a row costs nothing.
      if (!ctx.world.known(W.tvVolume)) await ctx.observe("tv.audio.get_volume");
      const current = ctx.world.value<number>(W.tvVolume);
      if (typeof current !== "number") return undefined;
      const step = Number(params.step ?? 10);
      return { ...params, level: Math.max(0, Math.min(100, Math.round(current - step))) };
    },
    goal: (params) => ({
      id: "volume_reduced",
      params,
      // `lte`, not `equals`: "quieter" is satisfied by landing at or below the
      // level we computed, and on a real TV that distinction is the difference
      // between success and a lie. Android maps 0-100 onto 15 volume steps, so
      // asking for 23 sets step 3 and reads back 20 — with `equals` the step
      // verified and the *goal* still reported "still not where you asked" about a
      // volume it had just successfully changed. A tolerance on the goal was the
      // wrong fix: it made a small change a no-op, because the goal was already
      // within tolerance before anything happened.
      desiredState: [{ path: W.tvVolume, lte: Number(params.level) }],
    }),
  },
  {
    id: "louder",
    description: "Turn the volume up relative to where it is now",
    triggers: [
      "louder", "大聲", "大聲一點", "turn it up", "轉大聲",
      "volume up", "turn the volume up", "turn up the volume", "raise the volume",
      "音量大一點", "音量調大", "音量調高", "聲音大一點",
    ],
    blocked: "I can't tell how loud it is right now.",
    resolve: async (params, ctx) => {
      if (!ctx.world.known(W.tvVolume)) await ctx.observe("tv.audio.get_volume");
      const current = ctx.world.value<number>(W.tvVolume);
      if (typeof current !== "number") return undefined;
      const step = Number(params.step ?? 10);
      return { ...params, level: Math.max(0, Math.min(100, Math.round(current + step))) };
    },
    goal: (params) => ({
      id: "volume_raised",
      params,
      // Mirror of `quieter`: at or above the level asked for.
      desiredState: [{ path: W.tvVolume, gte: Number(params.level) }],
    }),
  },
];

export function findSkill(id: string): Skill | undefined {
  return SKILLS.find((s) => s.id === id);
}

/**
 * Fill in a device's current HDMI port from the Device Graph.
 *
 * Kept exported because it is the clearest demonstration of the rule: the string
 * `hdmi2` appears nowhere in the planner or in any goal, it is looked up, and
 * AVR parents are followed on the way.
 */
export function resolveDeviceParams(
  devices: DeviceGraph,
  query: string,
): { device: string; port?: string } | undefined {
  const found = devices.find(query)[0];
  if (!found) return undefined;
  const port = devices.inputPortFor(found.id);
  return { device: found.id, ...(port ? { port } : {}) };
}

import { SKILLS, type Skill } from "./scenarios.js";

/**
 * Which scenario, if any, an utterance is asking for.
 *
 * **A stopgap, and labelled as one.** Real intent understanding is the LLM
 * planner's job (roadmap task 9); this exists so the P0 scenarios can be driven
 * from a host with no model at all, which is what makes them demonstrable
 * offline and testable in CI. It matches fragments and pulls out the one or two
 * parameters those scenarios need, and it deliberately does not try to be
 * general: an utterance it does not recognise falls through to the normal chat
 * path, which is the right outcome for everything it cannot handle.
 */

export interface SkillMatch {
  skill: Skill;
  params: Record<string, unknown>;
}

const HDMI = /\bhdmi\s*-?\s*([1-4])\b/i;
const STEP = /\b(\d{1,3})\b/;

/**
 * Simplified characters a hosted recogniser writes for the Traditional ones the triggers are spelled in.
 *
 * Measured 2026-11-12 on ten clips through ModelPilot: the same sentence came back as `小聲一點`, `小声一点` or
 * `笑声一点` depending on the prompt and the day. The triggers stay in one script; the sentence is brought to it.
 * Only the characters the triggers use — this is not a converter.
 */
const SIMPLIFIED = "声静调关开电视换输转间画缩设为闭启萤点";
const TRADITIONAL = "聲靜調關開電視換輸轉間畫縮設為閉啟螢點";

/** The sentence as the triggers are written: lower case, Traditional, one space where there were several. */
export function normalizeUtterance(text: string): string {
  return [...text.trim().toLowerCase()].map((ch) => TRADITIONAL[SIMPLIFIED.indexOf(ch)] ?? ch).join("").replace(/\s+/g, " ");
}

const CN_DIGIT: Record<string, number> = { 零: 0, 〇: 0, 一: 1, 二: 2, 兩: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 };

/**
 * A number from 0 to 100 as someone says it: `20`, `二十`, `三十五`, `一百`, `十`.
 * Returns the first one in the sentence, or undefined — never a guess.
 */
export function spokenNumber(input: string): number | undefined {
  const digits = /(\d{1,3})/.exec(input);
  const cn = /([零〇一二兩两三四五六七八九十百]+)/.exec(input);
  if (digits && (!cn || digits.index < cn.index)) return Number(digits[1]);
  if (!cn) return undefined;
  const s = cn[1]!;
  if (s === "一百" || s === "百") return 100;
  if (s.includes("百")) return undefined;
  if (s.includes("十")) {
    const [tens, ones] = s.split("十") as [string, string];
    const t = tens === "" ? 1 : CN_DIGIT[tens];
    const o = ones === "" ? 0 : CN_DIGIT[ones];
    return t === undefined || o === undefined ? undefined : t * 10 + o;
  }
  // "二零" said digit by digit.
  let n = 0;
  for (const ch of s) { const d = CN_DIGIT[ch]; if (d === undefined) return undefined; n = n * 10 + d; }
  return n;
}

export function matchSkill(text: string): SkillMatch | undefined {
  const input = normalizeUtterance(text);
  if (!input) return undefined;

  for (const skill of SKILLS) {
    if (!skill.triggers?.some((t) => input.includes(t.toLowerCase()))) continue;
    return { skill, params: paramsFor(skill.id, input) };
  }
  return undefined;
}

function paramsFor(skillId: string, input: string): Record<string, unknown> {
  switch (skillId) {
    case "switch_input": {
      const port = HDMI.exec(input);
      return port ? { source: `hdmi${port[1]}` } : {};
    }
    case "gaming_session":
      return { device: /xbox/.test(input) ? "xbox" : "ps5" };
    case "set_volume": {
      const level = spokenNumber(input);
      return level !== undefined && level >= 0 && level <= 100 ? { level } : {};
    }
    case "quieter":
    case "louder": {
      // "turn it down by 5". A bare number in "night mode 20" would be a
      // different parameter, which is why this only applies to these two.
      const step = STEP.exec(input);
      return step ? { step: Number(step[1]) } : {};
    }
    default:
      return {};
  }
}

/**
 * Does this utterance name a scenario we can plan, with everything it needs?
 *
 * `switch_input` without a port is the case worth having: "switch the input" is
 * a recognisable intent and an unplannable goal, and falling through to chat
 * lets the model ask which one rather than the agent guessing HDMI1.
 */
export function isPlannable(match: SkillMatch): boolean {
  if (match.skill.id === "switch_input") return typeof match.params.source === "string";
  // "Set the volume" with no number is the same case: an intent, and nothing to plan towards.
  if (match.skill.id === "set_volume") return typeof match.params.level === "number";
  return true;
}

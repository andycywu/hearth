/**
 * What happened, said the way a person would say it.
 *
 * `summarizeOutcome` in core answers `Done: tv.audio.set_volume(level=45).` — a record, exact and mechanical, and
 * until 2026-11-13 that record was also what the box said out loud. The owner, after the first session in which
 * things worked: when the work is finished the agent should say it is finished, not read out a function call.
 *
 * So the reply and the record part ways. The reply is a sentence in the language the person spoke — "The volume is
 * now 45." / 「音量已調到 45。」 — and the record (`outcomeLines`) goes to the terminal with the four words on it.
 * What the sentence may claim is unchanged: only a `verified` step is said as done, and where a number was read
 * back it is the number that was read, not the one that was asked for. `unverified` is said as sent and not
 * confirmed, a denial keeps its reason, and a failure still ends by asking whether to try again.
 *
 * A capability this file has no words for falls back to the record's own wording rather than to a vaguer sentence:
 * "Done: x.y(z=1)." is ugly and true.
 */
import { offersRetry, summarizeOutcome, type PlanOutcome, type StepOutcome } from "@hearthkit/core";
import { appName } from "./app-launch.js";

export type ReplyLanguage = "en" | "zh";

/** The language a sentence was said in, as far as its characters tell: Chinese if it has any, English otherwise. */
export function replyLanguage(text: string): ReplyLanguage {
  return /[一-鿿]/.test(text) ? "zh" : "en";
}

interface Phrase {
  /** A finished statement: "The volume is now 45." */
  done: string;
  /** The same thing as something to do, for "I couldn't …" and "This TV can't …": "set the volume to 45". */
  action: string;
  /** It was already so: "The volume is already 45." Absent: a general sentence is used. */
  already?: string;
}

const LAYOUT: Record<string, { en: string; zh: string }> = {
  fullscreen: { en: "full screen", zh: "全螢幕" },
  panel: { en: "a smaller panel", zh: "縮小畫面" },
  hearth: { en: "side by side with Hearth", zh: "與 Hearth 並排" },
};

function phrase(o: StepOutcome, zh: boolean): Phrase | undefined {
  const id = o.step.action.capabilityId;
  const args = o.step.action.args;
  const power = /^([a-z0-9_-]+)\.power\.(on|off)$/i.exec(id);
  if (power) {
    const device = power[1] === "tv" ? (zh ? "電視" : "the TV") : zh ? ` ${power[1]} ` : `the ${power[1]}`;
    const on = power[2] === "on";
    return zh
      ? { done: `${device.trimStart()}已${on ? "開啟" : "關閉"}。`, action: `${on ? "開啟" : "關閉"}${device}`.trim(), already: `${device.trimStart()}已經是${on ? "開" : "關"}著的。` }
      : { done: `${cap(device)} is ${on ? "on" : "off"}.`, action: `turn ${on ? "on" : "off"} ${device}`, already: `${cap(device)} is already ${on ? "on" : "off"}.` };
  }
  switch (id) {
    case "tv.audio.set_volume": {
      // Said from the read-back when there is one: a quantised control lands near what was asked, and "now 45" must be true.
      const level = /^\d+(\.\d+)?$/.test(o.actual ?? "") && o.status === "verified" ? o.actual! : String(args.level);
      return zh
        ? { done: `音量已調到 ${level}。`, action: `把音量調到 ${String(args.level)}`, already: `音量已經是 ${level} 了。` }
        : { done: `The volume is now ${level}.`, action: `set the volume to ${String(args.level)}`, already: `The volume is already ${level}.` };
    }
    case "tv.audio.set_mute":
      return args.mute
        ? (zh ? { done: "已靜音。", action: "把電視靜音", already: "已經是靜音了。" } : { done: "Muted.", action: "mute the TV", already: "It's already muted." })
        : (zh ? { done: "已取消靜音。", action: "取消靜音", already: "本來就沒有靜音。" } : { done: "Unmuted.", action: "unmute the TV", already: "It isn't muted." });
    case "tv.input.switch": {
      const source = String(args.source).replace(/^hdmi(\d)$/i, "HDMI $1");
      return zh
        ? { done: `已切換到 ${source}。`, action: `切換到 ${source}`, already: `已經在 ${source} 了。` }
        : { done: `Switched to ${source}.`, action: `switch to ${source}`, already: `It's already on ${source}.` };
    }
    case "tv.display.set_layout": {
      const layout = LAYOUT[String(args.layout)];
      if (!layout) return undefined;
      return zh
        ? { done: `畫面已切換為${layout.zh}。`, action: `把畫面切換為${layout.zh}`, already: `畫面已經是${layout.zh}了。` }
        : { done: `The picture is now ${layout.en}.`, action: `change the picture to ${layout.en}`, already: `The picture is already ${layout.en}.` };
    }
    case "tv.app.launch": {
      // By the name the set gave it, when this run has heard one: an id is not something a person asked for.
      const app = appName(String(args.appId));
      return zh
        ? { done: `已打開 ${app}。`, action: `打開 ${app}`, already: `${app} 已經開著了。` }
        : { done: `Opened ${app}.`, action: `open ${app}`, already: `${app} is already open.` };
    }
    case "tv.nav.press_key":
      return zh
        ? { done: `已按下 ${String(args.key)}。`, action: `按下 ${String(args.key)}` }
        : { done: `Pressed ${String(args.key)}.`, action: `press ${String(args.key)}` };
    case "content.pause":
      return zh ? { done: "已暫停。", action: "暫停播放" } : { done: "Paused.", action: "pause playback" };
    case "content.resume":
      return zh ? { done: "已繼續播放。", action: "繼續播放" } : { done: "Resumed.", action: "resume playback" };
    default:
      return undefined;
  }
}

function cap(s: string): string {
  return s.charAt(0).toUpperCase() + s.slice(1);
}

/** The record's own name for a step, for a capability with no sentence of its own. */
function named(o: StepOutcome): string {
  const entries = Object.entries(o.step.action.args);
  return `${o.step.action.capabilityId}${entries.length ? `(${entries.map(([k, v]) => `${k}=${String(v)}`).join(", ")})` : ""}`;
}

export function sayOutcome(outcome: PlanOutcome, language: ReplyLanguage = "en"): string {
  const zh = language === "zh";
  if (outcome.blocked) return outcome.blocked;
  // Nothing to run. "This TV cannot" keeps the record's wording, which names what could not be reached.
  if (!outcome.plan.steps.length) {
    if (outcome.plan.unreachable?.length) return summarizeOutcome(outcome);
    return zh ? "已經是您要的狀態了。" : "It's already how you wanted it.";
  }

  const lines: string[] = [];
  const reason = (o: StepOutcome): string => (o.detail ? o.detail.replace(/[.。]\s*$/, "") : zh ? "沒有說明原因" : "no reason given");
  for (const o of outcome.outcomes) {
    const p = phrase(o, zh);
    const action = p?.action ?? named(o);
    switch (o.status) {
      case "verified":
        lines.push(p?.done ?? `Done: ${named(o)}.`);
        break;
      case "satisfied":
        lines.push(p?.already ?? (zh ? "不需要變更，本來就是這樣。" : "Nothing to change — it was already so."));
        break;
      case "unverified":
        lines.push(zh ? `已送出指令：${action}，但這裡無法確認是否完成。` : `I sent the command to ${action}, but nothing here can confirm it.`);
        break;
      case "denied":
        lines.push(zh ? `沒有${action}：${reason(o)}。` : `I didn't ${action}: ${reason(o)}.`);
        break;
      case "unsupported":
        lines.push(zh ? `這裡無法${action}：${reason(o)}。` : `I can't ${action} here: ${reason(o)}.`);
        break;
      case "failed":
        lines.push(zh ? `無法${action}：${reason(o)}。` : `I couldn't ${action}: ${reason(o)}.`);
        break;
      case "skipped":
        lines.push(zh ? `無法${action}，已略過。` : `I couldn't ${action}, so I left it.`);
        break;
    }
  }
  // A state change that was tried and did not take is never retried silently; the person decides.
  if (offersRetry(outcome)) lines.push(zh ? "要再試一次嗎？" : "Shall I try again?");
  const told = outcome.outcomes.some((o) => o.status === "failed" || o.status === "denied" || o.status === "unsupported");
  if (outcome.unmet.length && !told) lines.push(zh ? "還沒有完全達到您要的狀態。" : "It still isn't quite where you asked.");
  return lines.join(zh ? "" : " ");
}

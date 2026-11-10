import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, it, expect } from "vitest";
import {
  createDevicePowerCapabilities, createDisplayCapabilities, createMediaCapabilities, createTvCapabilities,
} from "./tv-capabilities.js";
import { SKILLS } from "../skills/scenarios.js";

/**
 * `docs/intent-contract.md` is the allowlist a reviewer reads; this file is the catalogue the runtime offers. They
 * are kept the same by failing here when they differ — a capability added to the code without a row on the page,
 * or a row for something the code no longer offers, is a review that did not happen.
 */
const page = readFileSync(fileURLToPath(new URL("../../../../docs/intent-contract.md", import.meta.url)), "utf8");

/** `| \`id\` | \`tool\` | …` rows of the action tables, by id. */
const rows = new Map<string, { tool: string; line: string }>();
for (const m of page.matchAll(/^\| `([a-z{][\w.{}]*)` \| `([\w{}]+)` \|(.*)$/gm)) {
  rows.set(m[1]!, { tool: m[2]!, line: m[0] });
}

const catalogue = [
  ...createTvCapabilities("x"),
  ...createDisplayCapabilities("x"),
  ...createMediaCapabilities("x"),
  // The page writes the pair once, with placeholders, which is also what the factory is given here.
  ...createDevicePowerCapabilities("{device}", "{provider}"),
];

/** Rows a transport adds to the room rather than core: `adapter-cec`'s power read. `apps/cli/src/voice-reach.test.ts` checks those against a real room. */
const TRANSPORT_ADDED = new Set(["{device}.power.status"]);

describe("the intent contract page", () => {
  it("lists every capability a sentence can reach, and nothing the catalogue does not offer", () => {
    expect([...rows.keys()].filter((id) => !TRANSPORT_ADDED.has(id)).sort()).toEqual(catalogue.map((c) => c.id).sort());
  });

  it("names each capability's tool as the code binds it", () => {
    for (const c of catalogue) expect(rows.get(c.id)?.tool, c.id).toBe(c.tool);
  });

  it("spells out every allowlist: each enumerated value is on the row", () => {
    for (const c of catalogue) {
      for (const [name, p] of Object.entries(c.parameters ?? {})) {
        if (!p.enum) continue;
        for (const v of p.enum) expect(rows.get(c.id)!.line, `${c.id}.${name} = ${String(v)}`).toContain(String(v));
      }
    }
  });

  it("carries the risk level the policy engine will act on", () => {
    for (const c of catalogue) expect(rows.get(c.id)!.line, c.id).toMatch(new RegExp(`\\| ${c.riskLevel} \\|`));
  });

  it("lists every local skill and every one of its triggers", () => {
    for (const skill of SKILLS) {
      expect(page, skill.id).toMatch(new RegExp(`^\\| \`${skill.id}\` \\|`, "m"));
      for (const t of skill.triggers ?? []) expect(page, `${skill.id}: ${t}`).toContain(t);
    }
  });
});

import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, it, expect } from "vitest";
import { createWebAdapter } from "@hearthkit/adapter-web";
import { createCecTransport, createMockCecBus, MOCK_LIVING_ROOM } from "@hearthkit/adapter-cec";
import { parseArgs } from "./args.js";
import { assembleRoom, hostStatusTool } from "./room.js";

/**
 * What a spoken sentence can reach on the Pi, and what it cannot (backlog HEA-P0-07, item 2).
 *
 * The CLI has verbs that run programs with arguments — `hearth lab`, `hearth cec send`, `hearth stt`. They are for
 * the person at the keyboard. None of them may be a tool, because a tool is what a sentence — or a model given a
 * sentence — can call. This pins that boundary in the source: the files that define tools, and that none of them
 * spawns anything.
 */
const src = dirname(fileURLToPath(import.meta.url));
const sources = readdirSync(src).filter((f) => f.endsWith(".ts") && !f.endsWith(".test.ts"));
const read = (f: string) => readFileSync(join(src, f), "utf8");
const page = readFileSync(join(src, "../../../docs/intent-contract.md"), "utf8");

describe("what a sentence can reach", () => {
  it("is defined in exactly these files, and none of them starts a process", () => {
    const definers = sources.filter((f) => /defineTool(<[^>]*>)?\(|spec: \{\s*name:/.test(read(f))).sort();
    // Adding a file here is a review: every tool it defines is reachable by voice.
    expect(definers).toEqual(["ring-brightness.ts", "room.ts"]);
    for (const f of definers) expect(read(f), f).not.toMatch(/node:child_process|execFile|spawn\(/);
  });

  it("does not include the shell verbs", () => {
    for (const f of ["lab.ts", "lab-run.ts"]) {
      expect(read(f), f).not.toMatch(/defineTool|spec: \{\s*name:/);
    }
  });

  it("offers, in a room with a CEC bus, only tools the contract page lists", async () => {
    const platform = createWebAdapter();
    await platform.init();
    const room = await assembleRoom(parseArgs(["--room", "demo"]), platform, {
      persist: false,
      transports: async () => [createCecTransport(createMockCecBus(MOCK_LIVING_ROOM))],
      hostStatus: [await hostStatusTool(async () => ({}))],
    });
    const listed = new Set([...page.matchAll(/`([\w.{}]+)`/g)].map((m) => m[1]!));
    const names = room.tools.map((t) => t.spec.name);
    expect(names.length).toBeGreaterThan(1);
    for (const name of names) {
      // The page writes the CEC pair once, as `{provider}_power_on`, and the status read as `cec_power_status_{device}`.
      const generic = name
        .replace(/^cec_power_(on|off)_[a-z0-9_]+$/, "{provider}_power_$1")
        .replace(/^cec_power_status_[a-z0-9_]+$/, "cec_power_status_{device}");
      expect(listed.has(name) || listed.has(generic), name).toBe(true);
    }
    for (const c of room.capabilities) {
      expect(listed.has(c.id) || listed.has(c.id.replace(/^[a-z0-9-]+\./, "{device}.")), c.id).toBe(true);
    }
    expect(page).toContain("`get_host_status`");
    expect(page).toContain("`get_led_brightness`");
    expect(page).toContain("`set_led_brightness`");
  });
});

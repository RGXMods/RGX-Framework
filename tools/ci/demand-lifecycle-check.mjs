#!/usr/bin/env node
// Additive Phase 2 acceptance probes. Fresh Lua 5.1 VM per scenario; real
// registry, dispatcher, timers, initialization and game modules. Not client
// evidence for native filtering, protected calls, taint or restricted data.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { Lua } from "wasmoon-lua5.1";

const root = join(dirname(fileURLToPath(import.meta.url)), "../..");
const modules = [
  "combat", "auras", "profession", "quest", "reputation", "honor", "levelup",
  "achievement", "loot", "collectibles", "petbattles", "delves", "housing",
  "tradingpost", "prey", "inventory",
];
const files = [
  "core/core.lua", "core/systems/events.lua", "core/systems/runtime.lua",
  ...modules.map((name) => `modules/${name}/${name}.lua`),
  "libraries/triggers/triggers.lua",
  "core/initialization.lua",
];
const fixture = readFileSync(join(root, "tools/ci/demand-lifecycle-test.lua"), "utf8");
const scenarios = [
  "idle startup",
  "post-login toggle lifecycle",
  "encounter isolation",
  "combat state isolation",
  "health isolation",
  "interrupt isolation",
  "profession skill lifecycle",
  "profession recipe lifecycle",
  "quest completion isolation",
  "quest progress lifecycle",
  "honor gain isolation",
  "honor level lifecycle",
  "honor pending cleanup",
  "honor and level idle login",
  "duplicate callback disposal",
  "level up lifecycle",
  "reputation lifecycle",
  "loot currency isolation",
  "collection lifecycle",
  "inventory callback lifecycle",
  "aura callback lifecycle",
  "explicit aura ownership",
  "native unit union",
  "cold combat query",
  "cold reputation query",
  "cold pet battle query",
  "cold pet level query",
  "cold aura query",
  "cold inventory query",
];

let failed = 0;
for (const scenario of scenarios) {
  const lua = await Lua.create();
  try {
    lua.ctx.__scenario = scenario;
    lua.ctx.__fixture = fixture;
    for (let index = 0; index < files.length; index++) {
      lua.ctx[`__source${index + 1}`] = readFileSync(join(root, files[index]), "utf8");
    }
    lua.ctx.__sourceCount = files.length;
    lua.doStringSync(`assert(loadstring(__fixture, "@tools/ci/demand-lifecycle-test.lua"))()`);
    console.log(`PASS ${scenario}`);
  } catch (error) {
    failed++;
    console.error(`FAIL ${scenario}: ${error.message}`);
  } finally {
    lua.global.close();
  }
}
console.log(`DEMAND LIFECYCLE ${scenarios.length - failed}/${scenarios.length} passed`);
if (failed) process.exitCode = 1;

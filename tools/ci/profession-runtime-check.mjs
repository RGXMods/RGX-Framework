#!/usr/bin/env node
// Real modules/profession runtime harness: silent snapshots, skill deltas,
// recipe identity/deduplication, unsubscribe and clean reinitialization.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { Lua } from "wasmoon-lua5.1";

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, "..", "..");
const lua = await Lua.create();
try {
  lua.ctx.__professionSource = readFileSync(join(ROOT, "modules", "profession", "profession.lua"), "utf8");
  lua.doStringSync(`
    local events = {}
    local registeredName, registeredModule
    RGX = {
      RegisterModule = function(_, name, module)
        registeredName, registeredModule = name, module
      end,
      RegisterEvent = function(_, event, handler, id)
        events[event] = handler
        return id or event
      end,
      UnregisterEvent = function(_, event) events[event] = nil end,
      Debug = function() end,
    }
    _G.RGXFramework = RGX

    local indices = { 171, 185 }
    local professions = {
      [171] = { "Alchemy", "icon", 25, 150 },
      [185] = { "Cooking", "icon", 10, 150 },
    }
    GetProfessions = function() return unpack(indices) end
    GetProfessionInfo = function(index)
      local row = professions[index]
      if row then return row[1], row[2], row[3], row[4] end
    end

    C_TradeSkillUI = {
      GetTradeSkillLineForRecipe = function(recipeID)
        if recipeID == 12345 or recipeID == 22222 then return 171, professions[171][1] end
      end,
    }

    local chunk = assert(loadstring(__professionSource, "@modules/profession/profession.lua"))
    chunk("RGX-Framework", RGX)
    assert(registeredName == "profession" and type(registeredModule) == "table", "profession module must register")
    assert(rawget(_G, "RGXProfession") == nil, "profession must remain registry-only")
    local Profession = registeredModule
    Profession:Init()
    assert(events.SKILL_LINES_CHANGED and events.LEARNED_SPELL_IN_SKILL_LINE, "profession events must register")
    assert(events.NEW_RECIPE_LEARNED, "the client's dedicated recipe-learned event must register")

    local checks = 0
    local function check(condition, message)
      if not condition then error("CHECK FAILED: " .. message, 2) end
      checks = checks + 1
    end

    local gains, recipes = {}, {}
    Profession:OnSkillUp(function(name, newSkill, oldSkill, maxSkill, delta)
      gains[#gains + 1] = { name, newSkill, oldSkill, maxSkill, delta }
    end)
    Profession:OnRecipeLearned(function(spellID, skillLineIndex, professionName, recipeLevel, baseRecipeID)
      recipes[#recipes + 1] = { spellID, skillLineIndex, professionName, recipeLevel, baseRecipeID }
    end)

    -- Initial and unchanged snapshots never emit historical gains.
    events.SKILL_LINES_CHANGED()
    check(#gains == 0, "unchanged professions must stay silent")

    -- A multi-point gain is one callback with the total delta.
    professions[171][3] = 28
    events.SKILL_LINES_CHANGED()
    check(#gains == 1 and gains[1][1] == "Alchemy", "skill-up must identify the profession")
    check(gains[1][2] == 28 and gains[1][3] == 25 and gains[1][4] == 150 and gains[1][5] == 3,
      "multi-point skill-up must preserve new/old/max/delta values")

    professions[171][3] = 29
    events.SKILL_LINES_CHANGED()
    check(#gains == 2 and gains[2][5] == 1, "a later one-point gain must fire independently")

    professions[171][3] = 1
    events.SKILL_LINES_CHANGED()
    check(#gains == 2, "a skill reduction must not emit a skill-up")

    -- First sighting and profession replacement seed silently.
    indices[3] = 186
    professions[186] = { "First Aid", "icon", 1, 150 }
    events.SKILL_LINES_CHANGED()
    check(#gains == 2, "a newly discovered profession must not emit a historical gain")
    professions[171] = { "Blacksmithing", "icon", 1, 150 }
    events.SKILL_LINES_CHANGED()
    check(#gains == 2, "replacing a profession slot must not look like a skill-up")

    -- Recipe events carry stable identity, filter guild perks and deduplicate.
    events.LEARNED_SPELL_IN_SKILL_LINE(nil, 12345, 171, false)
    check(#recipes == 1 and recipes[1][1] == 12345 and recipes[1][2] == 171
      and recipes[1][3] == "Blacksmithing", "recipe callback must carry spell/index/profession identity")
    events.LEARNED_SPELL_IN_SKILL_LINE(nil, 12345, 171, false)
    check(#recipes == 1, "the same recipe must not replay in one session")
    events.LEARNED_SPELL_IN_SKILL_LINE(nil, 99999, 171, true)
    events.LEARNED_SPELL_IN_SKILL_LINE(nil, "bad", 171, false)
    events.LEARNED_SPELL_IN_SKILL_LINE(nil, 44444, 999, false)
    check(#recipes == 1, "guild perks and invalid recipe data must not fire")

    -- Callback failure isolation and unsubscribe behavior.
    Profession:OnRecipeLearned(function() error("expected fixture failure") end)
    events.LEARNED_SPELL_IN_SKILL_LINE(nil, 55555, 171, false)
    check(#recipes == 2, "a failing subscriber must not block the surviving subscriber")
    check(recipes[2][1] == 55555, "the surviving recipe callback receives the new spell")
    local extraGain = 0
    local stopGain = Profession:OnSkillUp(function() extraGain = extraGain + 1 end)
    stopGain()
    professions[171][3] = 2
    events.SKILL_LINES_CHANGED()
    check(extraGain == 0, "an unsubscribed skill callback must stay removed")
    check(#gains == 3, "the remaining skill subscriber must still receive the gain")
    check(gains[3][2] == 2 and gains[3][3] == 1 and gains[3][5] == 1,
      "the remaining skill callback receives the correct payload")

    -- The dedicated trade-skill event is the live Forever recipe path. It uses
    -- the same identity cache as the compatibility event and preserves rank IDs.
    events.NEW_RECIPE_LEARNED(nil, 22222, 2, 22220)
    check(#recipes == 3 and recipes[3][1] == 22222 and recipes[3][2] == 171
      and recipes[3][3] == "Blacksmithing" and recipes[3][4] == 2 and recipes[3][5] == 22220,
      "NEW_RECIPE_LEARNED carries recipe, profession and rank identity")
    events.NEW_RECIPE_LEARNED(nil, 22222, 2, 22220)
    events.LEARNED_SPELL_IN_SKILL_LINE(nil, 22222, 171, false)
    events.NEW_RECIPE_LEARNED(nil, 99999)
    check(#recipes == 3, "duplicate cross-event recipes and unknown recipes stay silent")

    Profession:Cleanup()
    check(events.SKILL_LINES_CHANGED == nil and events.LEARNED_SPELL_IN_SKILL_LINE == nil
      and events.NEW_RECIPE_LEARNED == nil, "cleanup must unregister profession events")
    check(Profession._eventsInit == false, "cleanup resets initialization state")
    Profession:Init()
    check(Profession._eventsInit == true, "profession can initialize after cleanup")
    professions[171][3] = 2
    events.SKILL_LINES_CHANGED()
    check(#gains == 3, "reinitialization must seed current skill without replaying history")

    _G.__professionCheckCount = checks
    _G.__professionTestResult = string.format(
      "PROFESSION RUNTIME OK  skill deltas, recipe identity/dedup, clean reinit (%d checks, Lua %s)",
      checks, tostring(_VERSION))
  `);
  const count = lua.ctx.__professionCheckCount ?? 0;
  if (count < 21) throw new Error(`profession harness ran too few checks: ${count}`);
  console.log(lua.ctx.__professionTestResult);
} finally {
  lua.global.close();
}

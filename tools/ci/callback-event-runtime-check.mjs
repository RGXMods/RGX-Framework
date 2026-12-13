#!/usr/bin/env node
// Callback-only events must never be passed to the frame-event registrar.
// Forever 1.60.1.71139@d9c22e32cb240afb82bb2ecefbb78ef935333f59:
// CombatLogDocumentation.lua:130-135; EventUtilsDocumentation.lua:11-23.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { Lua } from "wasmoon-lua5.1";

const root = join(dirname(fileURLToPath(import.meta.url)), "../..");
const scenarios = ["callback-only", "frame-event", "legacy", "predicate-error"];
let failures = 0;
for (const mode of scenarios) {
  const lua = await Lua.create();
  try {
    for (const [key, file] of Object.entries({
      __core: "core/core.lua",
      __compat: "core/compat.lua",
      __events: "core/systems/events.lua",
      __combat: "modules/combat/combat.lua",
    })) lua.ctx[key] = readFileSync(join(root, file), "utf8");
    lua.ctx.__mode = mode;
    lua.doStringSync(`
      local nativeAttempts = {}
      function CreateFrame()
        local frame = { scripts = {}, registered = {} }
        function frame:SetScript(name, fn) self.scripts[name] = fn end
        function frame:Show() end
        function frame:Hide() end
        function frame:RegisterEvent(event)
          nativeAttempts[event] = (nativeAttempts[event] or 0) + 1
          if event == "COMBAT_LOG_EVENT_UNFILTERED" and __mode ~= "legacy" and __mode ~= "frame-event" then
            error("the client protection layer would raise ADDON_ACTION_FORBIDDEN")
          end
          self.registered[event] = true
        end
        function frame:UnregisterEvent(event) self.registered[event] = nil end
        function frame:IsEventRegistered(event) return self.registered[event] == true end
        return frame
      end
      WOW_PROJECT_CAMELOT, WOW_PROJECT_ID = 18, 18
      GetBuildInfo = function() return "1.60.1", "71139", "", 16001 end
      GetTime = function() return 100 end
      UnitGUID = function() return nil end
      UnitPower = function() return 50 end
      UnitPowerMax = function() return 100 end
      UnitPowerType = function() return 0, "MANA" end
      UnitAffectingCombat = function() return false end
      InCombatLockdown = function() return false end
      canaccessvalue = function() return true end
      canaccesstable = function(value) return type(value) == "table" end
      C_EventUtils = { IsEventValid = function() return true end }
      if __mode ~= "legacy" then
        C_EventUtils.IsCallbackEvent = function(event)
          if event ~= "COMBAT_LOG_EVENT_UNFILTERED" then return false end
          if __mode == "predicate-error" then error("predicate unavailable") end
          return __mode == "callback-only"
        end
      end
      SlashCmdList = {}
      local RGX = {}
      assert(loadstring(__core, "@core/core.lua"))("RGX-Framework", RGX)
      assert(loadstring(__compat, "@core/compat.lua"))("RGX-Framework", RGX)
      assert(loadstring(__events, "@core/systems/events.lua"))("RGX-Framework", RGX)
      local frameCapable = __mode == "legacy" or __mode == "frame-event"
      assert(RGX:HasCapability("combatLogEvent") == frameCapable,
        "CLEU capability must reflect the live dispatch type, not only Interface 16001")
      if frameCapable then
        local seen = 0
        local id = RGX:RegisterEvent("COMBAT_LOG_EVENT_UNFILTERED", function() seen = seen + 1 end, "probe")
        assert(type(id) == "string" and nativeAttempts.COMBAT_LOG_EVENT_UNFILTERED == 1,
          "legacy frame-event clients must retain CLEU registration")
        RGX:FireEvent("COMBAT_LOG_EVENT_UNFILTERED")
        assert(seen == 1, "legacy dispatch remains live")
        RGX:UnregisterEvent("COMBAT_LOG_EVENT_UNFILTERED", id)
        assert(not RGX.eventFrame:IsEventRegistered("COMBAT_LOG_EVENT_UNFILTERED"),
          "legacy cleanup must still release native registration")
      else
        assert(RGX:RegisterEvent("COMBAT_LOG_EVENT_UNFILTERED", function() end, "probe") == false,
          "frame-event API must explicitly refuse callback-only or unverifiable events")
        assert(RGX:RegisterUnitEvent("COMBAT_LOG_EVENT_UNFILTERED", "player", function() end, "unit-probe") == false,
          "unit frame-event API must refuse the same unsupported dispatch type")
        assert(not RGX.events.COMBAT_LOG_EVENT_UNFILTERED and not RGX.unitEvents.COMBAT_LOG_EVENT_UNFILTERED,
          "refusal must not retain handlers")
        RGX:FlushPendingFrameEvents()
        assert(not RGX.pendingFrameEvents.COMBAT_LOG_EVENT_UNFILTERED,
          "unsupported dispatch must never enter the retry queue")
        assert(nativeAttempts.COMBAT_LOG_EVENT_UNFILTERED == nil,
          "no forbidden native registration may be attempted")
        assert(loadstring(__combat, "@modules/combat/combat.lua"))("RGX-Framework", RGX)
        RGX:GetCombat():Init()
        RGX:FlushPendingFrameEvents()
        assert(nativeAttempts.COMBAT_LOG_EVENT_UNFILTERED == nil,
          "real Combat initialization must respect the callback-only boundary")
      end
      local ordinary = 0
      local id = RGX:RegisterEvent("PLAYER_LEVEL_UP", function() ordinary = ordinary + 1 end, "ordinary")
      assert(type(id) == "string", "ordinary frame events must still register")
      RGX:FireEvent("PLAYER_LEVEL_UP", 35)
      assert(ordinary == 1 and nativeAttempts.PLAYER_LEVEL_UP == 1,
        "the fix must not disable unrelated frame-event delivery")
    `);
    console.log(`PASS callback-event boundary: ${mode}`);
  } catch (error) {
    failures++;
    console.error(`FAIL callback-event boundary: ${mode}: ${error.message}`);
  } finally {
    lua.global.close();
  }
}
if (failures) process.exitCode = 1;

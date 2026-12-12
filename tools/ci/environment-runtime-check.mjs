#!/usr/bin/env node
// RGXEnvironment runtime harness: loads the real modules/environment module into
// a Lua 5.1 VM (wasmoon) with only the seams it touches (RGX module registry,
// RGX timers, C_DateAndTime, GetGameTime, IsSwimming/IsSubmerged). Not a WoW
// emulator; every stubbed global is a real client API.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { Lua } from "wasmoon-lua5.1";

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, "..", "..");

const lua = await Lua.create();
try {
  lua.ctx.moduleSource = readFileSync(join(ROOT, "modules", "environment", "environment.lua"), "utf8");
  lua.ctx.testSource = readFileSync(join(HERE, "environment-runtime-test.lua"), "utf8");

  lua.doStringSync(`
    local RGX = {
      modules = {},
      RegisterModule = function(_, name, module) RGX.modules[name] = module end,
      GetModule = function(self, name) return self.modules[name] end,
      Every = function(_, duration, callback, label)
        local timer = { duration = duration, callback = callback, label = label, active = true }
        _G.__timers = _G.__timers or {}
        _G.__timers[#_G.__timers + 1] = timer
        return timer
      end,
      CancelTimer = function(_, timer)
        if type(timer) == "table" then timer.active = false end
        return true
      end,
      Debug = function() end,
    }
    _G.RGX = RGX
    _G.__timers = {}
    _G.tickTimers = function()
      for _, timer in ipairs(_G.__timers) do
        if timer.active then timer.callback() end
      end
    end

    _G.C_DateAndTime = { IsDayTime = function() return _G.__isDay == true end }
    _G.IsSwimming = function() return _G.__swimming == true end
    _G.IsSubmerged = function() return _G.__submerged == true end
    _G.GetGameTime = function() return _G.__hour or 12, 0 end

    function _G.loadSource(source, path)
      local chunk, err = loadstring(source, "@" .. path)
      assert(chunk, err)
      return chunk
    end
  `);

  lua.doStringSync(`
    loadSource(moduleSource, "modules/environment/environment.lua")("RGX-Framework", RGX)
    loadSource(testSource, "tools/ci/environment-runtime-test.lua")()
  `);
} finally {
  lua.global.close();
}

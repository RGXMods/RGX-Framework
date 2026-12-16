#!/usr/bin/env node
// Focused framework behavior checks in a real Lua 5.1 VM. This is not a WoW
// emulator; the fixture supplies only the Blizzard globals the tested path uses.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { Lua } from "wasmoon-lua5.1";

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, "..", "..");
const files = {
  core: join(ROOT, "core", "core.lua"),
  events: join(ROOT, "core", "systems", "events.lua"),
  runtime: join(ROOT, "core", "systems", "runtime.lua"),
  utils: join(ROOT, "core", "systems", "utils.lua"),
  test: join(HERE, "declarative-every-runtime-test.lua"),
  columnsTest: join(HERE, "declarative-columns-runtime-test.lua"),
  compatTest: join(HERE, "declarative-compat-runtime-test.lua"),
  layoutTest: join(HERE, "declarative-layout-runtime-test.lua"),
  onTest: join(HERE, "declarative-on-runtime-test.lua"),
  dbTest: join(HERE, "declarative-db-runtime-test.lua"),
  minimap: join(ROOT, "libraries", "minimap", "minimap.lua"),
  minimapTest: join(HERE, "secure-minimap-runtime-test.lua"),
};

const lua = await Lua.create();
try {
  lua.ctx.__rgxCoreSource = readFileSync(files.core, "utf8");
  lua.ctx.__rgxEventsSource = readFileSync(files.events, "utf8");
  lua.ctx.__rgxRuntimeSource = readFileSync(files.runtime, "utf8");
  lua.ctx.__rgxUtilsSource = readFileSync(files.utils, "utf8");
  lua.ctx.__rgxTestSource = readFileSync(files.test, "utf8");
  lua.ctx.__rgxColumnsTestSource = readFileSync(files.columnsTest, "utf8");
  lua.ctx.__rgxCompatTestSource = readFileSync(files.compatTest, "utf8");
  lua.ctx.__rgxOnTestSource = readFileSync(files.onTest, "utf8");
  lua.ctx.__rgxDbTestSource = readFileSync(files.dbTest, "utf8");
  lua.ctx.__rgxLayoutTestSource = readFileSync(files.layoutTest, "utf8");
  lua.ctx.__rgxMinimapSource = readFileSync(files.minimap, "utf8");
  lua.ctx.__rgxMinimapTestSource = readFileSync(files.minimapTest, "utf8");
  const panelSource = readFileSync(join(ROOT, "libraries/ui/options.lua"), "utf8");
  const refreshStart = panelSource.indexOf("    function panel:InvalidateAllTabs()");
  const refreshEnd = panelSource.indexOf("    local function ExtractCategoryID", refreshStart);
  if (refreshStart < 0 || refreshEnd < 0) throw new Error("Real panel refresh methods not found");
  lua.ctx.__rgxPanelRefreshSource = panelSource.slice(refreshStart, refreshEnd);
  const compositorStart = panelSource.indexOf("local function BuildAddonOptionTabs(");
  const compositorEnd = panelSource.indexOf("-- ── CreateOptionsPanel", compositorStart);
  if (compositorStart < 0 || compositorEnd < 0) throw new Error("Real declarative options compositor not found");
  lua.ctx.__rgxOptionCompositorSource = panelSource.slice(compositorStart, compositorEnd);

  lua.doStringSync(`
    local RGX = {}
    SlashCmdList = {}
    function CreateFrame()
        local frame = { scripts = {}, registered = {} }
        function frame:SetScript(script, handler)
            self.scripts[script] = handler
        end
        function frame:Show() self._shown = true end
        function frame:Hide() self._shown = false end
        function frame:RegisterEvent(event)
            self.registered[event] = true
        end
        function frame:RegisterAllEvents()
            self.allEvents = true
        end
        function frame:UnregisterEvent(event)
            self.registered[event] = nil
        end
        return frame
    end

    local function loadSource(source, path)
        local chunk, err = loadstring(source, "@" .. path)
        assert(chunk, err)
        return chunk
    end

    loadSource(__rgxCoreSource, "core/core.lua")("RGX-Framework", RGX)
    loadSource(__rgxEventsSource, "core/systems/events.lua")("RGX-Framework", RGX)
    loadSource(__rgxRuntimeSource, "core/systems/runtime.lua")("RGX-Framework", RGX)
    loadSource(__rgxUtilsSource, "core/systems/utils.lua")("RGX-Framework", RGX)
    __rgxBuildAddonOptionTabs = loadSource("return function(RGX)\\n" .. __rgxOptionCompositorSource
        .. "\\nreturn BuildAddonOptionTabs end", "libraries/ui/options.lua")()(RGX)
    loadSource(__rgxTestSource, "tools/ci/declarative-every-runtime-test.lua")()
    loadSource(__rgxColumnsTestSource, "tools/ci/declarative-columns-runtime-test.lua")()
    loadSource(__rgxCompatTestSource, "tools/ci/declarative-compat-runtime-test.lua")()
    loadSource(__rgxOnTestSource, "tools/ci/declarative-on-runtime-test.lua")()
    loadSource(__rgxDbTestSource, "tools/ci/declarative-db-runtime-test.lua")()
    loadSource(__rgxLayoutTestSource, "tools/ci/declarative-layout-runtime-test.lua")()
    loadSource(__rgxMinimapTestSource, "tools/ci/secure-minimap-runtime-test.lua")()
  `);

  console.log(lua.ctx.__rgxRuntimeTestResult);
  console.log(lua.ctx.__rgxRuntimeColumnsTestResult);
  console.log(lua.ctx.__rgxRuntimeCompatTestResult);
  console.log(lua.ctx.__rgxRuntimeOnTestResult);
  console.log(lua.ctx.__rgxRuntimeDbTestResult);
  console.log(lua.ctx.__rgxRuntimeLayoutTestResult);
} finally {
  lua.global.close();
}

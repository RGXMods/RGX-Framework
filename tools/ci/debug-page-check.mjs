#!/usr/bin/env node
// The shared family debug page: UI:CreateDebugPage / UI:CreateDebugDialog. Every RGX addon's diagnostics page is this
// page, so its geometry is a contract: BLU's 44px band with the master switch, then a two-column scopes card whose
// columns centre as one block. Runs the real libraries/ui/controls.lua and layout.lua over a recording widget stub.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { Lua } from "wasmoon-lua5.1";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const src = (p) => readFileSync(join(ROOT, p), "utf8");
const lua = await Lua.create();
lua.ctx.design = src("libraries/design/design.lua");
lua.ctx.controls = src("libraries/ui/controls.lua");
lua.ctx.layout = src("libraries/ui/layout.lua");
try {
  lua.doStringSync(String.raw`

    local function noop() end
    local widget
    local mt = {}
    mt.__index = function(t, k)
      if k == "GetWidth" then return function(self) return rawget(self, "w") or 400 end end
      if k == "GetHeight" then return function(self) return rawget(self, "h") or 20 end end
      if k == "SetWidth" then return function(self, v) rawset(self, "w", v) end end
      if k == "SetHeight" then return function(self, v) rawset(self, "h", v) end end
      if k == "SetSize" then return function(self, w, h) rawset(self, "w", w) rawset(self, "h", h) end end
      if k == "SetPoint" then return function(self, ...) local p = rawget(self, "points") or {} rawset(self, "points", p) p[#p + 1] = { ... } end end
      if k == "ClearAllPoints" then return function(self) rawset(self, "points", {}) end end
      if k == "SetBackdrop" then return function(self, bd) rawset(self, "backdrop", bd) end end
      if k == "SetBackdropColor" then return function(self, ...) rawset(self, "backdropColor", { ... }) end end
      if k == "SetBackdropBorderColor" then return function(self, ...) rawset(self, "backdropBorderColor", { ... }) end end
      if k == "SetScript" then return function(self, n, f) local sc = rawget(self, "scripts") or {} rawset(self, "scripts", sc) sc[n] = f end end
      if k == "HookScript" then return function(self, n, f) local sc = rawget(self, "scripts") or {} rawset(self, "scripts", sc) local p = sc[n] sc[n] = function(...) if p then p(...) end f(...) end end end
      if k == "GetScript" then return function(self, n) local sc = rawget(self, "scripts") return sc and sc[n] end end
      if k == "Hide" then return function(self) rawset(self, "hidden", true) end end
      if k == "Show" then return function(self) rawset(self, "hidden", false) end end
      if k == "IsShown" or k == "IsVisible" then return function(self) return rawget(self, "hidden") ~= true end end
      if k == "SetFrameStrata" then return function(self, v) rawset(self, "strata", v) end end
      if k == "SetFrameLevel" then return function(self, v) rawset(self, "level", v) end end
      if k == "GetFrameStrata" then return function(self) return rawget(self, "strata") or "MEDIUM" end end
      if k == "GetFrameLevel" then return function(self) return rawget(self, "level") or 1 end end
      if k == "GetName" then return function(self) return rawget(self, "name") end end
      if k == "GetFont" then return function() return "f", 12, "" end end
      if k == "GetStringWidth" then return function() return 80 end end
      if k == "GetStringHeight" then return function() return 12 end end
      if k == "CreateTexture" or k == "CreateFontString" or k == "CreateAnimationGroup" or k == "CreateLine" or k == "CreateMaskTexture" then
        return function(self, ...) local w = widget(self) w.region = k return w end
      end
      if k == "GetParent" then return function(self) return rawget(self, "parent") end end
      if k == "GetText" then return function(self) return rawget(self, "text") or "" end end
      if k == "SetText" then return function(self, v) rawset(self, "text", v) end end
      if k == "SetTextColor" then return function(self, ...) rawset(self, "textColor", { ... }) end end
      if k == "SetTexture" then return function(self, v) rawset(self, "texture", v) end end
      if k == "SetVertexColor" then return function(self, ...) rawset(self, "vertexColor", { ... }) end end
      if k == "SetColorTexture" then return function(self, ...) rawset(self, "colorTexture", { ... }) end end
      if k == "GetChecked" then return function(self) return rawget(self, "checked") end end
      if k == "SetChecked" then return function(self, v) rawset(self, "checked", v and true or false) end end
      if k == "EnableMouse" then return function(self, v) rawset(self, "mouse", v) end end
      if k == "SetAllPoints" then return function(self) return end end
      if k == "GetChildren" or k == "GetRegions" then return function() return end end
      if k == "GetNumPoints" then return function(self) local p = rawget(self, "points") return p and #p or 0 end end
      if k == "GetLeft" or k == "GetTop" or k == "GetRight" or k == "GetBottom" then return function() return 0 end end
      if type(k) == "string" and k:match("^%u") then return noop end
      return nil
    end
    widget = function(parent) return setmetatable({ parent = parent, points = {} }, mt) end
    function CreateFrame(kind, name, parent, template)
      local w = widget(parent)
      rawset(w, "template", template)
      rawset(w, "kind", kind)
      if type(name) == "string" then rawset(w, "name", name) end
      if template == "BackdropTemplate" or kind == "CheckButton" then rawset(w, "points", {}) end
      return w
    end
    UIParent = widget()
    rawset(UIParent, "name", nil)
    UISpecialFrames = {}
    GameTooltip = widget()
    Settings = nil
    function InCombatLockdown() return false end
    function hooksecurefunc() end
    function strtrim(s) return (tostring(s or ""):gsub("^%s+", ""):gsub("%s+$", "")) end
    function wipe(t) for k in pairs(t) do t[k] = nil end return t end
    tinsert = table.insert; tremove = table.remove; format = string.format; strfind = string.find; strsub = string.sub; strlen = string.len; strlower = string.lower; strupper = string.upper; strmatch = string.match; gsub = string.gsub; max = math.max; min = math.min; floor = math.floor; ceil = math.ceil; abs = math.abs
    function strsplit(d, s) local out = {} for p in (s .. d):gmatch('(.-)' .. d:gsub('%p','%%%0')) do out[#out+1] = p end return unpack(out) end
    function GetTime() return 0 end
    function CopyTable(t) local c = {} for k, v in pairs(t) do c[k] = v end return c end
    function Mixin(o, ...) for _, m in ipairs({...}) do for k, v in pairs(m) do o[k] = v end end return o end
    function issecurevalue() return false end
    function GetCursorPosition() return 0, 0 end
    function IsShiftKeyDown() return false end
    function GetLocale() return "enUS" end
    C_Timer = { After = function(_, f) f() end }
    local modules = {}
    RGXFramework = { version = "test" }
    function RGXFramework:RegisterModule(name, m) modules[name] = m end
    function RGXFramework:GetModule(name) return modules[name] end
    function RGXFramework:GetDesign() return modules.design end
    function RGXFramework:GetUI() return modules.ui end
    function RGXFramework:Error(...) end
    function RGXFramework:Debug() end
    function RGXFramework:RegisterEvent() end
    function RGXFramework:UnregisterEvent() end
    function RGXFramework:After(_, f) f() end
    function RGXFramework:DismissColorPicker() end
    function RGXFramework:GetDropdowns() return nil end
    function RGXFramework:Print(...) end
    local RGX = RGXFramework
    assert(loadstring(design))('RGX-Framework', RGX)
    assert(loadstring(controls))('RGX-Framework', RGX)
    assert(loadstring(layout))('RGX-Framework', _G.RGXUI)

    local UI = _G.RGXUI
    local D = RGX:GetDesign()
    local failures = {}
    local function check(ok, msg) if not ok then failures[#failures + 1] = msg end end

    local scopes = {}
    local names = { "Core", "Options", "Tabs", "Registry", "Loader", "Database", "Profiles", "Modules", "Events", "Sounds", "Features" }
    for index, name in ipairs(names) do
      scopes[index] = { key = string.lower(name), label = name, description = name .. " messages." }
    end
    local state = { enabled = false }
    local storage = {}
    local masterEvents, scopeEvents = {}, {}
    local page = UI:CreateDebugPage(UIParent, {
      scopes = scopes,
      state = state,
      scopeStorage = storage,
      onMasterChange = function(value) masterEvents[value and "on" or "off"] = true end,
      onScopeChange = function(key, value) scopeEvents[key] = value end,
    })

    -- Page band geometry, matching BLU's debug page.
    local band = page.header
    check(band.h ~= nil and math.abs(band.h - 44) < 0.5, "page band is 44px tall (" .. tostring(band and band.h) .. ")")
    local icon = nil
    for _, region in ipairs({}) do end
    check(page.title ~= nil, "page has a band title")
    check(page.title.text == "Debug Options", "band title defaults to Debug Options (" .. tostring(page.title and page.title.text) .. ")")
    check(page.description.text == "Choose diagnostic messages printed to chat",
      "band description is the family sentence (" .. tostring(page.description and page.description.text) .. ")")
    check(page.title.points[1] and page.title.points[1][4] == 8,
      "title sits 8px right of the band icon (" .. tostring(page.title.points[1] and page.title.points[1][4]) .. ")")
    check(page.status.points[1] and page.status.points[1][2] == band and page.status.points[1][4] == -60,
      "status text is 60px from the band's right edge")
    check(page.status.text == "|cffff0000OFF|r", "status starts OFF in red (" .. tostring(page.status.text) .. ")")
    local switch = page.masterSwitch
    check(math.abs(switch.w - 44) < 0.5 and math.abs(switch.h - 20) < 0.5, "master switch is BLU's 44x20 track")
    check(switch.points[1] and switch.points[1][4] == -10, "master switch is 10px from the band's right edge")

    -- Master switch: session-local state, ON/OFF text, one change callback.
    switch.button.scripts.OnClick(switch.button)
    check(state.enabled == true, "the master switch writes the page state")
    check(page.status.text == "|cff00ff00ON|r", "status turns ON in green (" .. tostring(page.status.text) .. ")")
    check(masterEvents.on == true, "onMasterChange runs once with the new value")
    page.SetMaster(false)
    check(state.enabled == false and page.status.text == "|cffff0000OFF|r", "SetMaster repaints the switch and the status")

    -- Scopes card: BLU's centred two-column block.
    local card = page.scopes
    check(card ~= nil, "page has a scopes card")
    check(card.columns ~= nil and #card.columns == 2, "scopes card has two columns")
    check(math.abs(card.columns[1].w - 226) < 0.5, "each scope column is 226px wide (" .. tostring(card.columns[1].w) .. ")")
    local leftPoint = card.columns[1].points[1]
    local rightPoint = card.columns[2].points[1]
    check(leftPoint and leftPoint[4] == -125, "left column centres 125px left of the card (" .. tostring(leftPoint and leftPoint[4]) .. ")")
    check(rightPoint and rightPoint[4] == 125, "right column centres 125px right of the card (" .. tostring(rightPoint and rightPoint[4]) .. ")")
    check(math.abs(card.h - (42 + 4 + 6 * 40 + 12)) < 0.5, "card height fits six scope rows (" .. tostring(card.h) .. ")")
    check(#page.scopeRows == 11, "one row per declared scope (" .. tostring(#page.scopeRows) .. ")")
    local firstRow = page.scopeRows[1]
    check(firstRow.checkbox.points[1][5] == -4, "the first scope row starts 4px below the card content top (" .. tostring(firstRow.checkbox.points[1][5]) .. ")")
    check(math.abs(firstRow.checkbox.w - 226) < 0.5, "scope rows are 226px wide")
    check(math.abs(firstRow.detail.w - 200) < 0.5, "scope descriptions are 200px wide")
    check(firstRow.detail.points[1][4] == 26 and firstRow.detail.points[1][5] == -1,
      "descriptions sit 26px in and 1px under the tick box")
    check(page.scopeRows[2].checkbox.parent == card.columns[2], "the second scope uses the right column")
    check(page.scopeRows[3].checkbox.points[1][5] == -44, "the third scope starts the second row at 40px steps")

    -- Scopes bind to storage, not to a private table, so a caller can own them.
    firstRow.checkbox.checkbox.scripts.OnClick(firstRow.checkbox.checkbox)
    check(storage[string.lower("Core")] == true, "clicking a scope writes the scope storage")
    check(scopeEvents[string.lower("Core")] == true, "onScopeChange runs with the scope key and value")

    -- Themed band while the global override is on, the neutral family band when it is off.
    RGXFrameworkDB = { themeOverride = false }
    local family = UI:CreateDebugPage(UIParent, { scopes = scopes, state = { enabled = true } })
    check(family.header.backdropColor[1] == 0.06 and family.header.backdropColor[3] == 0.16,
      "with the override off the band keeps the family fill")
    check(family.header.backdropBorderColor[1] == 0.14, "with the override off the band keeps the family edge")
    check(family.status.text == "|cff00ff00ON|r", "a page built with an ON state reports ON")
    RGXFrameworkDB = nil

    -- The page is hosted inside an addon's options panel, like Terrain Indicator: it never registers
    -- itself as a popout dialog, and building it twice must not create Escape entries.
    check(#UISpecialFrames == 0, "the shared debug page is a panel page, never a popout dialog")
    local second = UI:CreateDebugPage(UIParent, { scopes = scopes, state = { enabled = false } })
    check(second.header ~= nil and #second.scopeRows == 11, "a second consumer can build the same page")
    check(#UISpecialFrames == 0, "building the page again still creates no popout")

    __failures = table.concat(failures, "\\n - ")
  `);
  if (lua.ctx.__failures) {
    console.error("debug-page-check FAILED:\n - " + lua.ctx.__failures);
    process.exit(1);
  }
  console.log("DEBUG PAGE OK  shared page keeps BLU's band, 44x20 master switch and centred two-column scopes");
} finally {
  lua.global.close();
}

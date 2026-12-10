#!/usr/bin/env node
// The global theme override's colours: the operator picks a primary and a secondary colour (or a preset fills both),
// and every RGX addon that follows the framework theme builds with that pair while the override is on.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { Lua } from "wasmoon-lua5.1";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const lua = await Lua.create();
lua.ctx.design = readFileSync(join(ROOT, "libraries/design/design.lua"), "utf8");
try {
  lua.doStringSync(String.raw`
    local function noop() end
    local mt = { __index = function(t, k) if type(k) == "string" and k:match("^%u") then return noop end end }
    function CreateFrame() return setmetatable({}, mt) end
    UIParent = CreateFrame()
    local modules = {}
    RGXFramework = {}
    function RGXFramework:RegisterModule(name, m) modules[name] = m end
    function RGXFramework:GetModule(name) return modules[name] end
    function RGXFramework:GetDesign() return modules.design end
    function RGXFramework:Error() end
    function RGXFramework:Debug() end
    assert(loadstring(design))('RGX-Framework', RGXFramework)
    local D = _G.RGXDesign
    local failures = {}
    local function check(ok, msg) if not ok then failures[#failures + 1] = msg end end
    local function same(a, b) return a and b and math.abs(a[1] - b[1]) < 1e-6 and math.abs(a[2] - b[2]) < 1e-6 and math.abs(a[3] - b[3]) < 1e-6 end
    local gold = D.THEME_PRESETS.gold
    local BRAND = { primary = { 0.5, 0.1, 0.2 }, accent = { 0.4, 0.4, 0.4 } }

    -- A preset alone gives its own pair.
    local pair = D:GetOverrideTheme({ themePreset = "gold" })
    check(same(pair.primary, gold.primary) and same(pair.accent, gold.accent), "a preset gives its pair")
    check(same(D:GetOverrideTheme({}).primary, D.THEME_PRESETS.cyan.primary), "no choice falls back to cyan")

    -- Custom picks replace either colour of the preset.
    local db = { themePreset = "gold", themePrimary = { r = 0.1, g = 0.2, b = 0.3 } }
    pair = D:GetOverrideTheme(db)
    check(same(pair.primary, { 0.1, 0.2, 0.3 }) and same(pair.accent, gold.accent), "a primary pick keeps the preset secondary")
    db.themeSecondary = { r = 0.7, g = 0.6, b = 0.5 }
    check(same(D:GetOverrideTheme(db).accent, { 0.7, 0.6, 0.5 }), "a secondary pick replaces the preset secondary")
    check(same(D:GetOverrideTheme({ themePrimary = { r = "x" } }).primary, D.THEME_PRESETS.cyan.primary), "a malformed pick is ignored")

    -- Addons see the pair only while the override is on.
    _G.RGXFrameworkDB = { themeOverride = false, themePreset = "gold", themePrimary = { r = 0.1, g = 0.2, b = 0.3 } }
    local t = D:ResolveAddonTheme(BRAND, "framework")
    check(same(t.primary, BRAND.primary), "override off: the addon keeps its own primary")
    _G.RGXFrameworkDB.themeOverride = true
    t = D:ResolveAddonTheme(BRAND, "framework")
    check(same(t.primary, { 0.1, 0.2, 0.3 }) and same(t.accent, gold.accent), "override on: the picked primary and the preset secondary")

    -- Fresh/unset settings use the shared pair AND shared style, even before
    -- ADDON_LOADED; explicit opt-out still resolves the consumer's own pair.
    for _, fresh in ipairs({ {}, { themeOverride = true } }) do
      _G.RGXFrameworkDB = fresh
      local chosen, style = D:ResolveAddonTheme(BRAND, "materialround")
      check(D:IsThemeOverride() and style == "framework", "fresh/true defaults to shared framework style")
      check(same(chosen.primary, D.THEME_PRESETS.cyan.primary), "fresh/true uses the shared cyan pair")
    end
    _G.RGXFrameworkDB = nil
    local chosen, style = D:ResolveAddonTheme(BRAND, "materialround")
    check(style == "framework" and same(chosen.primary, D.THEME_PRESETS.cyan.primary),
      "pre-initialization without a database agrees with fresh login")
    _G.RGXFrameworkDB = { themeOverride = false }
    chosen, style = D:ResolveAddonTheme(BRAND, "materialround")
    check(style == "materialround" and same(chosen.primary, BRAND.primary), "explicit false retains consumer branding")
    _G.RGXFrameworkDB = { themeOverride = true, style = "materialround",
      themePreset = "gold", themePrimary = { r = 0.1, g = 0.2, b = 0.3 } }

    -- Applying sets the live theme.
    D:ApplyOverrideTheme(_G.RGXFrameworkDB)
    check(same(D.Theme.primary, { 0.1, 0.2, 0.3 }), "apply sets the live primary")
    check(D:GetThemePreset() == nil, "a custom pair is not reported as a preset")
    D:ApplyOverrideTheme({ themePreset = "green" })
    check(same(D.Theme.primary, D.THEME_PRESETS.green.primary) and D:GetThemePreset() == "green", "a plain preset applies and reports itself")

    -- Square backdrops use 1 / effective scale so the edge is one physical pixel.
    do
      local scale = 768 / 1080
      local applied
      local frame = {
        GetEffectiveScale = function() return scale end,
        SetBackdrop = function(_, value) applied = value end,
        SetBackdropColor = noop, SetBackdropBorderColor = noop,
      }
      D:ApplyBackdrop(frame)
      check(math.abs(applied.edgeSize * scale - 1) < 1e-6, "1080p default UI scale gives a one-pixel edge")
      scale = 2
      D:ApplyBackdrop(frame)
      check(math.abs(applied.edgeSize * scale - 1) < 1e-6, "zoomed frames retain one physical pixel")
    end
    do
      local x, y, width, height = 13.5, 26.5, 98, 60
      local callbacks, tick, cancels = {}, nil, 0
      PixelUtil = { GetPixelToUIUnitFactor = function() return 768 / 1080 end }
      function RGXFramework:Every(_, fn) tick = fn; return fn end
      function RGXFramework:CancelTimer() cancels = cancels + 1 end
      local frame = {
        GetEffectiveScale = function() return 768 / 1080 end,
        GetRect = function() return x, y, width, height end,
        IsVisible = function() return true end,
        HookScript = function(_, script, fn) callbacks[script] = fn end,
        SetBackdrop = function(self, spec) self.spec = spec end,
      }
      for _, name in ipairs({ "TopLeftCorner", "TopRightCorner", "BottomLeftCorner", "BottomRightCorner",
          "TopEdge", "BottomEdge", "LeftEdge", "RightEdge" }) do
        frame[name] = {
          ClearAllPoints = function(self) self.points = {} end,
          SetSize = function(self, w, h) self.size = {w, h} end,
          SetPoint = function(self, ...) self.points[#self.points + 1] = {...} end,
          SetRoundLayoutToNearestPixel = function(self, value) self.rounding = value end,
        }
      end
      local bd = { edgeFile = "Interface\\Buttons\\WHITE8x8", edgeSize = 1 }
      D:SetPixelBackdrop(frame, bd)
      local points = frame.RightEdge.points
      check(frame.spec.edgeSize == 1 and bd.edgeSize == 1, "Forever 1080p scale uses one local unit")
      check(points[1][4] == -0.5 and points[2][4] == 0.5 and not frame.RightEdge.rounding,
        "the disappearing half-pixel right edge is snapped to the enclosing one-pixel interval")
      check(frame.TopEdge.points[1][5] == 0.5 and frame.TopEdge.points[2][5] == -0.5,
        "the top edge has the same pixel thickness independently of X")
      check(frame.TopRightCorner.size[1] == 1 and frame.TopRightCorner.points[1][4] == 0.5,
        "corners connect to the corrected edges")
      tick()
      check(frame.RightEdge.points == points, "unchanged bounds leave the existing anchors alone")
      x = 13.25
      tick()
      check(frame.RightEdge.points[2][4] == -0.25, "moving a parent without resizing refreshes pixel anchors")
      callbacks.OnHide(frame)
      check(cancels == 1, "the shared ticker stops when the last backdrop is hidden")
      PixelUtil = nil
    end
    -- Square action buttons use the same physical-pixel border owner as cards.
    do
      local routed, routedSpec = 0, nil
      local original = D.SetPixelBackdrop
      local realCreateFrame = CreateFrame
      CreateFrame = function(...)
        local frame = realCreateFrame(...)
        frame.CreateTexture = function() return realCreateFrame() end
        frame.CreateFontString = function() return realCreateFrame() end
        return frame
      end
      D.SetPixelBackdrop = function(_, frame, spec)
        routed = routed + 1
        routedSpec = spec
        frame.pixelBackdropRouted = spec
      end
      local button = D:WithStyle("framework", function()
        return D:CreateButton(UIParent, "Add", 84, 24)
      end)
      D.SetPixelBackdrop = original
      CreateFrame = realCreateFrame
      check(routed == 1, "a square action button routes its border through SetPixelBackdrop exactly once")
      check(button.border.pixelBackdropRouted == routedSpec, "the button border owns the routed pixel backdrop")
      check(routedSpec and routedSpec.edgeFile == "Interface\\Buttons\\WHITE8x8" and routedSpec.edgeSize == 1,
        "the square button retains its existing one-unit WHITE8x8 backdrop")
    end
    if #failures > 0 then error(table.concat(failures, "\n")) end
    result = "THEME COLORS OK"
  `);
  console.log(lua.ctx.result);
} catch (error) {
  console.error(`THEME COLORS FAIL\n${error.message}`);
  process.exitCode = 1;
} finally {
  lua.global.close();
}

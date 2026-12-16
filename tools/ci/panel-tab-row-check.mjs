#!/usr/bin/env node
// Panel tab row: runs the real libraries/ui/options.lua against a recording frame mock. A one-tab panel hides its
// tab button by default (issue #156) and collapses the tab area (1px, never 0); hideTabRow = false keeps the row;
// a normal multi-tab panel always keeps its tab row; the page content still builds in every case.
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
lua.ctx.options = src("libraries/ui/options.lua");
try {
  lua.doStringSync(String.raw`

    local errors = {}
    local function noop() end
    local widget
    local mt = {}
    mt.__index = function(t, k)
      if k == "GetWidth" then return function(self) return rawget(self, "w") or 400 end end
      if k == "GetHeight" then return function(self) return rawget(self, "h") or 20 end end
      if k == "SetWidth" then return function(self, v) rawset(self, "w", v) end end
      if k == "SetHeight" then return function(self, v) rawset(self, "h", v) end end
      if k == "SetPoint" then return function(self, ...)
        local points = rawget(self, "points") or {}
        rawset(self, "points", points)
        points[#points + 1] = { ... }
      end end
      if k == "ClearAllPoints" then return function(self) rawset(self, "points", {}) end end
      if k == "SetSize" then return function(self, w, h) rawset(self, "w", w) rawset(self, "h", h) end end
      if k == "SetScript" then return function(self, n, f) local sc = rawget(self, "scripts") or {} rawset(self, "scripts", sc) sc[n] = f end end
      if k == "HookScript" then return function(self, n, f) local sc = rawget(self, "scripts") or {} rawset(self, "scripts", sc) local p = sc[n] sc[n] = function(...) if p then p(...) end f(...) end end end
      if k == "GetScript" then return function(self, n) local sc = rawget(self, "scripts") return sc and sc[n] end end
      if k == "Hide" then return function(self) rawset(self, "hidden", true) end end
      if k == "Show" then return function(self) rawset(self, "hidden", false) end end
      if k == "IsShown" or k == "IsVisible" then return function(self) return rawget(self, "hidden") ~= true end end
      if k == "GetFont" then return function() return "f", 12, "" end end
      if k == "GetStringWidth" then return function() return 80 end end
      if k == "GetStringHeight" then return function() return 12 end end
      if k == "CreateTexture" or k == "CreateFontString" or k == "CreateAnimationGroup" or k == "CreateLine" or k == "CreateMaskTexture" then return function(self) return widget() end end
      if k == "GetParent" then return function(self) return rawget(self, "parent") end end
      if k == "GetText" then return function(self) return rawget(self, "text") or "" end end
      if k == "SetText" then return function(self, v) rawset(self, "text", v) end end
      if k == "SetTexture" then return function(self, v) rawset(self, "texture", v) end end
      if k == "SetTexCoord" then return function(self, ...) rawset(self, "texCoords", {...}) end end
      if k == "SetDesaturated" then return function(self, v) rawset(self, "desaturated", v) end end
      if k == "GetChildren" or k == "GetRegions" then return function() end end
      if k == "GetNumPoints" then return function() return 0 end end
      if k == "GetLeft" or k == "GetTop" or k == "GetRight" or k == "GetBottom" then return function() return 0 end end
      if type(k) == "string" and k:match("^%u") then return noop end
      return nil
    end
    widget = function(parent, kind, name) return setmetatable({ parent = parent, kind = kind, name = name }, mt) end
    local createdFrames = {}
    function CreateFrame(kind, name, parent)
      local frame = widget(parent, kind, name)
      createdFrames[#createdFrames + 1] = frame
      return frame
    end
    UIParent = widget(); GameTooltip = widget(); Settings = nil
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
    RGXFramework = { errors = 0 }
    function RGXFramework:RegisterModule(name, m) modules[name] = m end
    function RGXFramework:GetModule(name) return modules[name] end
    function RGXFramework:GetDesign() return modules.design end
    function RGXFramework:GetUI() return modules.ui end
    function RGXFramework:Error(...) errors[#errors + 1] = table.concat({ tostring((...)) }, " ") end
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
    assert(loadstring(options))('RGX-Framework', RGX)
    assert(_G.RGXUI.CreateStandardCard, "options.lua did not inject CreateStandardCard")

    local UI = _G.RGXUI
    local D = modules.design
    local failures = {}
    local function check(ok, msg) if not ok then failures[#failures + 1] = msg end end
    local function build(opts)
      local built = 0
      opts.addonName = opts.addonName or "T"
      for _, tab in ipairs(opts.tabs) do
        local inner = tab.content
        tab.content = function(frame) built = built + 1 return inner and inner(frame) end
      end
      local panel = UI:CreateOptionsPanel(opts)
      panel:SelectTab(1)
      return panel, built
    end
    local function tabAreaHeight(panel)
      -- the tab button's parent is the tab area
      return panel.tabs[1]:GetParent():GetHeight()
    end

    local hidden, builtHidden = build({ hideTabRow = true, tabs = { { text = "Settings", content = function() end } } })
    check(hidden.tabs[1].hidden == true, "hideTabRow hides the lone tab button")
    check(tabAreaHeight(hidden) == 1, "hideTabRow collapses the tab area to 1px, not 0 (" .. tostring(tabAreaHeight(hidden)) .. ")")
    check(builtHidden == 1, "the page still builds with the tab row hidden")

    local normal, builtNormal = build({ tabs = { { text = "A", content = function() end }, { text = "B", content = function() end } } })
    check(normal.tabs[1].hidden ~= true and tabAreaHeight(normal) > 1, "a normal panel keeps its tab row")
    check(builtNormal == 1, "a normal panel builds its first tab")

    local two = build({ hideTabRow = true, tabs = { { text = "A", content = function() end }, { text = "B", content = function() end } } })
    check(two.tabs[1].hidden == true, "an explicit hideTabRow = true hides the row on a multi-tab panel")
    check(tabAreaHeight(two) == 1, "an explicit hideTabRow = true collapses the multi-tab area to 1px, not 0 (" .. tostring(tabAreaHeight(two)) .. ")")
    local twoShown = build({ hideTabRow = false, tabs = { { text = "A", content = function() end }, { text = "B", content = function() end } } })
    check(twoShown.tabs[1].hidden ~= true and tabAreaHeight(twoShown) > 1, "an explicit hideTabRow = false keeps a multi-tab row")

    -- Contract change (issue #156): a single tab is no choice, so it hides by
    -- default instead of drawing a redundant "General" button. hideTabRow =
    -- false explicitly keeps the old affordance; multi-tab panels are unchanged.
    local lone = build({ tabs = { { text = "Only", content = function() end } } })
    check(lone.tabs[1].hidden == true, "a one-tab panel hides its tab button by default")
    check(tabAreaHeight(lone) == 1, "a one-tab panel collapses the tab area to 1px by default (" .. tostring(tabAreaHeight(lone)) .. ")")
    local loneForced, builtForced = build({ hideTabRow = false, tabs = { { text = "Only", content = function() end } } })
    check(loneForced.tabs[1].hidden ~= true and tabAreaHeight(loneForced) > 1, "hideTabRow = false keeps a one-tab row")
    check(builtForced == 1, "the page still builds with the one-tab row forced on")

    -- Header contact lines are real buttons. Clicking one opens the shared
    -- copy box with the underlying address, not the colour-coded label text.
    local linked = build({
      websiteUrl = "https://discord.gg/example",
      author = "Tester",
      authorEmail = "author@example.com",
      tabs = { { text = "Only", content = function() end } },
    })
    check(type(linked._websiteLink) == "table" and type(linked._websiteLink:GetScript("OnClick")) == "function",
      "the Discord header line is clickable")
    check(type(linked._authorLink) == "table" and type(linked._authorLink:GetScript("OnClick")) == "function",
      "the author header line is clickable")
    check(type(linked._brandLink) == "table" and type(linked._brandLink:GetScript("OnClick")) == "function",
      "the RGX Mods header line is clickable")
    local function copyBox()
      for _, frame in ipairs(createdFrames) do if frame.name == "RGXCopyBox" then return frame end end
    end
    linked._websiteLink:GetScript("OnClick")()
    check(copyBox() and copyBox().edit:GetText() == "https://discord.gg/example",
      "the Discord click copies its URL")
    linked._authorLink:GetScript("OnClick")()
    check(copyBox() and copyBox().edit:GetText() == "author@example.com",
      "the author click copies the email address")
    linked._brandLink:GetScript("OnClick")()
    check(copyBox() and copyBox().edit:GetText() == "https://rgxmods.com",
      "the brand click copies the RGX Mods URL")

    -- The same header geometry is a public factory for agents with their own
    -- navigation (BLU), including the version click and copyable contacts.
    local versionClicked = false
    local shared = UI:CreateAddonHeader(widget(), {
      addonName = "T", title = "Shared Header", subtitle = "sub",
      icon = "Interface\\Icons\\INV_Misc_QuestionMark", version = "1.2.3",
      author = "Tester", onVersionClick = function(value) versionClicked = value == "v1.2.3" end,
    })
    check(shared:GetHeight() == 64 and shared.logo and shared.logo.w == 42,
      "the shared header owns the 64px band and 42px logo")
    check(shared.title:GetText() == "Shared Header" and shared._versionText:GetText() == "v1.2.3",
      "the shared header renders title and normalized version")
    check(shared.versionButton and type(shared.versionButton:GetScript("OnClick")) == "function",
      "the shared header exposes the version callback")
    shared.versionButton:GetScript("OnClick")()
    check(versionClicked, "the version callback receives the displayed version")
    check(shared._websiteLink and shared._authorLink and shared._brandLink,
      "all three shared header contact lines are copy links")
    check(shared.debugButton and shared.debugButton.gear.texture:find("debug.tga", 1, true),
      "every header carries the default debug action")
    local debugSafe = pcall(function() shared.debugButton:GetScript("OnClick")(shared.debugButton) end)
    check(debugSafe, "an unwired debug action is safe to click")

    local actionClicked, versionClicked = false, false
    local actionPanel = build({
      width = 360, version = "1.2.3", openInSettings = true,
      tabs = { { text = "General" } },
      onVersionClick = function() versionClicked = true end,
      headerAction = {
        icon = "debug.tga", desaturate = false, texCoords = { 0.1, 0.9, 0, 1 },
        onClick = function() actionClicked = true end,
      },
    })
    local action = actionPanel.headerActionButton
    check(action.gear.texture == "debug.tga" and action.gear.texCoords[2] == 0.9,
      "the header uses the configured texture and crop")
    action:GetScript("OnLeave")(action)
    check(action.gear.desaturated == false, "the selected icon can retain its original colors")
    action:GetScript("OnClick")(action)
    local actionHeader = action:GetParent()
    actionHeader.versionButton:GetScript("OnClick")()
    check(actionClicked and versionClicked, "the header and version actions remain independent")
    local right = actionPanel._versionText.points[1]
    check(right[4] == -28 and #actionPanel._versionText.points == 1,
      "the version anchors by its right edge and reserves the trailing action")
    -- The action sits on the header's 8px inner edge (#187): the icon must not
    -- leave a dead band to its right on a panel without the close control.
    local actionAnchorPoint = actionPanel.headerActionSlot.points[1]
    check(actionAnchorPoint[1] == "RIGHT" and actionAnchorPoint[4] == -8,
      "the header action sits on the header's 8px inner edge")
    local actionIconPoint = action.points[1]
    check(action.w == 14 and action.h == 14 and actionIconPoint[4] == 0,
      "the 14px action icon is centred in its slot")

    -- A panel that shows the close control keeps the close corner: the action
    -- clears it at -26 and the right column at -46.
    local closePanel = build({
      width = 360, version = "1.2.3",
      tabs = { { text = "General" } },
      headerAction = { icon = "debug.tga", onClick = function() end },
    })
    local closeAction = closePanel.headerActionButton
    check(closePanel.headerActionSlot.points[1][4] == -26 and closePanel._versionText.points[1][4] == -46,
      "the action and right column clear the Blizzard close control")

    -- A header action must reserve the right column, not the header centre:
    -- the old centre anchor clipped long subtitles with an ellipsis.
    local titleRight = actionPanel._titleText.points[2]
    check(titleRight and titleRight[1] == "RIGHT" and titleRight[4] <= -60,
      "a header action reserves the right column instead of clipping at the centre")

    -- Material Round changes the skin, not the square theme's content geometry.
    -- The client's heavier Classic/Forever frame art retains its extra inset.
    local function contentPadding(style)
      local captured
      local factory = UI.CreateScrollPage
      UI.CreateScrollPage = function(self, parent, height)
        local canvas, scroll = factory(self, parent, height)
        captured = scroll
        return canvas, scroll
      end
      D:WithStyle(style, function()
        build({ tabs = { { text = "Only", content = function(frame) frame:Text("Content") end } } })
      end)
      UI.CreateScrollPage = factory
      local top, bottom
      for _, point in ipairs(captured.points) do
        if point[1] == "TOPLEFT" then top = point end
        if point[1] == "BOTTOMRIGHT" then bottom = point end
      end
      return top[4], top[5], bottom[4], bottom[5]
    end
    local x, y, right, bottom = contentPadding("framework")
    check(x == 8 and y == -8 and right == -8 and bottom == 8, "square content keeps its 8px inset")
    x, y, right, bottom = contentPadding("materialround")
    check(x == 8 and y == -8 and right == -8 and bottom == 8, "Material Round matches square content spacing")
    x, y, right, bottom = contentPadding("forever")
    check(x == 14 and y == -14 and right == -14 and bottom == 14, "game frame art retains its 14px clearance")
    check(#errors == 0, "no framework errors: " .. table.concat(errors, "; "))
    __failures = table.concat(failures, "\\n - ")
  `);
  if (lua.ctx.__failures) {
    console.error("panel-tab-row-check FAILED:\n - " + lua.ctx.__failures);
    process.exit(1);
  }
  console.log("PANEL TAB ROW OK  hideTabRow hides the lone tab by default, an explicit true hides a multi-tab row, and false keeps either row");
} finally {
  lua.global.close();
}

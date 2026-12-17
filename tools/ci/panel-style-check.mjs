#!/usr/bin/env node
// Panel style: runs the real libraries/ui/options.lua. opts.style builds a panel and its lazily built tab content in
// that interface style without changing the global choice; a panel created inside WithStyle keeps the style for its tabs.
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
    local liveWidgets = setmetatable({}, { __mode = "k" }) -- B5 allocation measurement
    local mt = {}
    mt.__index = function(t, k)
      if k == "GetWidth" then return function(self) return rawget(self, "w") or 400 end end
      if k == "GetHeight" then return function(self) return rawget(self, "h") or 20 end end
      if k == "SetWidth" then return function(self, v) rawset(self, "w", v) end end
      if k == "SetHeight" then return function(self, v) rawset(self, "h", v) end end
      if k == "SetSize" then return function(self, w, h) rawset(self, "w", w) rawset(self, "h", h) end end
      if k == "SetScript" then return function(self, n, f) local sc = rawget(self, "scripts") or {} rawset(self, "scripts", sc) sc[n] = f end end
      if k == "HookScript" then return function(self, n, f) local sc = rawget(self, "scripts") or {} rawset(self, "scripts", sc) local p = sc[n] sc[n] = function(...) if p then p(...) end f(...) end end end
      if k == "GetScript" then return function(self, n) local sc = rawget(self, "scripts") return sc and sc[n] end end
      if k == "Hide" then return function(self) rawset(self, "hidden", true) end end
      if k == "Show" then return function(self) rawset(self, "hidden", false) end end
      if k == "SetShown" then return function(self, shown) rawset(self, "hidden", not shown) end end
      if k == "IsShown" or k == "IsVisible" then return function(self) return rawget(self, "hidden") ~= true end end
      if k == "GetFont" then return function() return "f", 12, "" end end
      if k == "GetStringWidth" then return function() return 80 end end
      if k == "GetStringHeight" then return function() return 12 end end
      if k == "CreateTexture" or k == "CreateFontString" or k == "CreateAnimationGroup" or k == "CreateLine" or k == "CreateMaskTexture" then return function(self) return widget() end end
      if type(k) == "string" and k:match("^Get%u%l*Texture$") then return function(self) return widget() end end
      if k == "GetParent" then return function(self) return rawget(self, "parent") end end
      if k == "GetText" then return function(self) return rawget(self, "text") or "" end end
      if k == "SetText" then return function(self, v) rawset(self, "text", v) end end
      if k == "GetChildren" or k == "GetRegions" then return function() end end
      if k == "GetNumPoints" then return function() return 0 end end
      if k == "GetLeft" or k == "GetTop" or k == "GetRight" or k == "GetBottom" then return function() return 0 end end
      if type(k) == "string" and k:match("^%u") then return noop end
      return nil
    end
    widget = function(parent) local w = setmetatable({ parent = parent }, mt) liveWidgets[w] = true return w end
    function CreateFrame(kind, name, parent) return widget(parent) end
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
    local chat = {}
    function RGXFramework:Print(message) chat[#chat + 1] = message end
    local RGX = RGXFramework
    assert(loadstring(design))('RGX-Framework', RGX)
    assert(loadstring(controls))('RGX-Framework', RGX)
    assert(loadstring(layout))('RGX-Framework', _G.RGXUI)
    assert(loadstring(options))('RGX-Framework', RGX)
    assert(_G.RGXUI.CreateStandardCard, "options.lua did not inject CreateStandardCard")

    local UI = _G.RGXUI
    local D = _G.RGXDesign
    local failures = {}
    local function check(ok, msg) if not ok then failures[#failures + 1] = msg end end
    local function build(opts)
      local seen = {}
      opts.addonName = opts.addonName or "T"
      opts.tabs = { { text = "Page", content = function(frame) seen.content = D:GetStyleId() end } }
      local panel = opts.__make and opts.__make(opts) or UI:CreateOptionsPanel(opts)
      panel:SelectTab(1)
      return panel, seen
    end
    check(D:GetStyleId() == "framework", "the global style starts as framework (" .. tostring(D:GetStyleId()) .. ")")

    -- opts.style builds the panel and its lazily built tab in that style, then restores the global choice.
    local _, a = build({ style = "materialround" })
    check(a.content == "materialround", "opts.style: tab content is built in materialround (" .. tostring(a.content) .. ")")
    check(D:GetStyleId() == "framework", "opts.style leaves the global style alone (" .. tostring(D:GetStyleId()) .. ")")

    -- A panel created inside WithStyle keeps that style for tab content built after the scope has ended.
    local _, b = build({ __make = function(o) local p; D:WithStyle("materialround", function() p = UI:CreateOptionsPanel(o) end); return p end })
    check(b.content == "materialround", "built inside WithStyle: later tab content keeps materialround (" .. tostring(b.content) .. ")")
    check(D:GetStyleId() == "framework", "the global style is restored afterwards (" .. tostring(D:GetStyleId()) .. ")")

    -- Default: the style active at creation.
    local _, c = build({})
    check(c.content == "framework", "default: content is built in the current style (" .. tostring(c.content) .. ")")

    do
      local makeDebugPage = UI.CreateDebugPage
      local pages, states = {}, {}
      function UI:CreateDebugPage(parent, opts)
        states[#states + 1] = opts.state
        local page = makeDebugPage(self, parent, opts)
        pages[#pages + 1] = page
        return page
      end
      local panel = UI:CreateOptionsPanel({ addonName = "DebugFixture", tabs = {
        { text = "General", content = noop },
        { text = "Other", content = noop },
      } })
      local click = panel.headerActionButton:GetScript("OnClick")
      panel:SelectTab(2)
      check(#chat == 0 and #pages == 0, "default debugging is off and built lazily")
      click(panel.headerActionButton)
      local page = pages[1]
      check(page and page:GetParent():IsShown() and not panel.contents[2]:IsShown(),
        "the header bug shows the real shared page in the panel instead of a popup")
      check(#panel.tabs == 2 and panel._activeTab == nil, "debug does not add or highlight a tab button")
      page.masterSwitch.button:GetScript("OnClick")(page.masterSwitch.button)
      check(states[1].enabled, "the shared master switch enables only this panel's diagnostics")
      panel:Retheme()
      check(pages[2]:GetParent():IsShown() and states[2] == states[1] and states[2].enabled,
        "retuning the theme keeps inline Debug visible and retains its diagnostics state")
      click(panel.headerActionButton)
      check(panel._activeTab == 2 and panel.contents[2]:IsShown() and not page:GetParent():IsShown(),
        "a second click returns to the page that was open")
      click(panel.headerActionButton)
      panel:SelectTab(1)
      check(panel.contents[1]:IsShown() and not page:GetParent():IsShown(),
        "a normal tab exits Debug and displays only its own content")
      check(table.concat(chat, ";"):find("DebugFixture options: built General", 1, true)
        and chat[#chat] == "DebugFixture options: opened General", "enabled scopes report real page actions")
      local before = #chat
      local optOut = UI:CreateOptionsPanel({ addonName = "OptOut", debugAction = false })
      check(not optOut.headerActionButton, "the caller can explicitly omit the default action")
      local custom = 0
      local override = UI:CreateOptionsPanel({ addonName = "Override", onDebug = function() custom = custom + 1 end })
      override.headerActionButton:GetScript("OnClick")(override.headerActionButton)
      check(custom == 1 and #pages == 2 and #chat == before, "the existing custom callback is left alone")
      UI.CreateDebugPage = makeDebugPage
    end

    do
      local plain = UI:CreateCard(UIParent, { title = "Plain settings" })
      check(plain.header and not plain.header.icon, "a plain settings card has no decorative default icon")
      local purposeful = UI:CreateCard(UIParent, { title = "Named", icon = "Interface\\Icons\\INV_Misc_Bell_01" })
      check(purposeful.header and purposeful.header.icon ~= nil, "an explicit card icon is retained")
      local suppressed = UI:CreateCard(UIParent, { title = "Suppressed", icon = false })
      check(suppressed.header and not suppressed.header.icon, "icon = false suppresses a card icon")
    end

    local attempts = 0
    local retry = UI:CreateOptionsPanel({ addonName = "Retry", tabs = {
      { text = "Retry", content = function()
        attempts = attempts + 1
        if attempts == 2 then error("expected rebuild failure") end
      end },
    } })
    retry:SelectTab(1)
    retry:InvalidateAllTabs()
    local priorErrors = #errors
    retry:SelectTab(1)
    check(attempts == 2, "a failed rebuild must not retry synchronously")
    if #errors == priorErrors + 1 and errors[#errors]:find("expected rebuild failure", 1, true) then
      table.remove(errors)
    else
      check(false, "the failed rebuild should report its error once")
    end
    retry:SelectTab(1)
    retry:SelectTab(1)
    check(attempts == 3, "the next selection retries once and caches the successful build")

    local live = build({ addonName = "LiveStyle", hideTabRow = false })
    local original = live.tabs[1]
    D:WithStyle("materialround", function()
      live:Retheme()
      local rounded = live.tabs[1]
      check(rounded ~= original, "first style switch must replace the original button")
      live:Retheme()
      check(live.tabs[1] == rounded, "same style reuses its button")
    end)
    live:Retheme()
    check(live.tabs[1] == original, "returning to the initial style restores its button")

    -- A partial Settings API must not create a canvas: both registration
    -- functions are required, so the legacy path stays reachable.
    local legacy, registered, canvases = nil, nil, 0
    local category = { ID = 42 }
    InterfaceOptions_AddCategory = function(p) legacy = p end
    Settings = { RegisterCanvasLayoutCategory = function()
      canvases = canvases + 1
      return category
    end }
    local partial = build({ addonName = "PartialSettings" })
    check(legacy == partial and canvases == 0, "partial Settings must fall back before creating a canvas")
    Settings.RegisterAddOnCategory = function(cat) registered = cat end
    local modern = build({ addonName = "ModernSettings" })
    check(registered == category and canvases == 1 and modern._categoryID == 42 and legacy == partial,
      "both registration methods suffice without OpenToCategory")
    Settings, InterfaceOptions_AddCategory = nil, nil

    -- B5 measurement: repeated rethemes must not accumulate detached widgets.
    -- Warm both styles first so each style's tab pool already exists.
    local measured = build({ addonName = "RethemeLeak", hideTabRow = false })
    D:WithStyle("materialround", function() measured:Retheme() end)
    measured:Retheme()
    collectgarbage("collect")
    local function liveCount()
      local n = 0
      for _ in pairs(liveWidgets) do n = n + 1 end
      return n
    end
    local before = liveCount()
    for i = 1, 25 do
      D:WithStyle(i % 2 == 0 and "materialround" or "framework", function() measured:Retheme() end)
    end
    collectgarbage("collect")
    local after = liveCount()
    check(after <= before, "repeated rethemes must not accumulate live widgets (" .. before .. " -> " .. after .. ")")

    local iconPanel = build({ title = "Example", sidebarTitle = "Short label", icon = "TestIcon" })
    check(iconPanel.settingsCategoryName == "|TTestIcon:16:16:0:-6|t Short label",
      "Settings category icon uses the category label's baseline offset")
    local textPanel = build({ title = "Example", icon = "TestIcon", sidebarIcon = false })
    check(textPanel.settingsCategoryName == "Example",
      "the Settings category can omit its inline icon independently of the header")

    -- Opening in Settings: a cached category id can go stale after the client
    -- rebuilds its list, the sidebar name carries icon markup the client does
    -- not match, and the host window can be closed. Each case must still open
    -- the addon page instead of reporting failure (Classic Era 1.15).
    local host = widget()
    rawset(host, "hidden", true)
    SettingsPanel = host
    local openCalls, currentID, accept = {}, 42, {}
    Settings = {
      OpenToCategory = function(target)
        openCalls[#openCalls + 1] = target
        if accept[target] then
          if accept[target] == "show" then host:Show() end
          return accept[target] ~= "show" and true or nil
        end
        return false
      end,
      GetCategory = function(name)
        if name == "Plain label" then return { ID = currentID } end
      end,
      RegisterCanvasLayoutCategory = function() return { ID = currentID } end,
      RegisterAddOnCategory = function() end,
    }
    local function openPanel(settings)
      local panel = UI:CreateOptionsPanel({
        addonName = "OpenTest", openInSettings = true, sidebarTitle = "Plain label",
        icon = "TestIcon", tabs = { { text = "Page", content = function() end } },
      })
      panel._categoryID = settings.staleID
      return panel
    end

    -- 1: stale id -> cache cleared, plain-name lookup resolves the fresh id.
    accept = { [42] = true }
    local stale = openPanel({ staleID = 41 })
    openCalls = {}
    stale:Open()
    check(stale._categoryID == 42, "a stale Settings category id is re-resolved")
    check(openCalls[1] == 41 and openCalls[2] == 42,
      "the stale id is tried first, then the freshly resolved one (" .. tostring(openCalls[1]) .. "," .. tostring(openCalls[2]) .. ")")

    -- 2: only the plain name opens; markup names and stale ids are refused.
    accept = { ["Plain label"] = "show" }
    local markup = openPanel({})
    markup._categoryID = nil
    Settings.GetCategory = function() end
    openCalls = {}
    markup:Open()
    check(host:IsShown(), "the plain sidebar name opens when the client refuses the icon-markup name")
    check(openCalls[#openCalls] == "Plain label"
      and openCalls[#openCalls - 1] == "|TTestIcon:16:16:0:-6|t Plain label",
      "the markup name is tried once before the plain name (" .. table.concat(openCalls, " | ") .. ")")

    -- 3: nothing opens, the host is closed, the page is inside it -> show the host.
    accept = {}
    rawset(host, "hidden", true)
    local embedded = openPanel({})
    embedded._categoryID = nil
    embedded.GetParent = function() return host end
    embedded:Open()
    check(host:IsShown(), "a closed Settings host is shown rather than opening nothing")

    -- 4: a detached panel still opens on its own when Settings refuses.
    SettingsPanel = nil
    local alone = UI:CreateOptionsPanel({ addonName = "Alone", openInSettings = true,
      tabs = { { text = "Page", content = function() end } } })
    alone._categoryID = nil
    alone:Hide()
    alone:Open()
    check(not alone:IsShown(), "a registered page with no reachable host is not shown as a detached duplicate")
    Settings, SettingsPanel = nil, nil

    -- Every listed style builds a full options panel with the standard controls, so every framework addon works in all of them.
    for _, id in ipairs(D.STYLE_ORDER) do
      local made = {}
      local okAll, err = pcall(function()
        local p = UI:CreateOptionsPanel({
          addonName = "T", style = id, theme = { primary = { 0.2, 0.6, 0.9 }, accent = { 0.9, 0.7, 0.2 } },
          tabs = { { text = "Page", content = function(frame)
            local store = {}
            made.sw = UI:CreateSwitch(frame, { label = "S", storage = store, key = "a", default = true })
            made.sl = UI:CreateSlider(frame, { label = "L", storage = store, key = "b", min = 0, max = 10, default = 3 })
            made.ti = UI:CreateTextInput(frame, { label = "T", storage = store, key = "c", default = "x" })
            made.cb = UI.CreateCheckbox and UI:CreateCheckbox(frame, { label = "C", storage = store, key = "d", default = false })
            made.style = D:GetStyleId()
          end } },
        })
        p:SelectTab(1)
      end)
      check(okAll, id .. ": options panel and standard controls build (" .. tostring(err) .. ")")
      check(made.style == id and made.sw and made.sl and made.ti, id .. ": controls were built in the style")
    end
    check(D:GetStyleId() == "framework", "global style untouched after the all-styles loop")

    -- An unknown style is ignored, not an error.
    local ok = pcall(build, { style = "no-such-style" })
    check(ok, "an unknown opts.style does not raise")
    check(#errors == 0, "no framework errors: " .. table.concat(errors, "; "))
    __failures = table.concat(failures, "\\n - ")
  `);
  if (lua.ctx.__failures) {
    console.error("panel-style-check FAILED:\n - " + lua.ctx.__failures);
    process.exit(1);
  }
  console.log("PANEL STYLE OK  opts.style and WithStyle scopes carry into lazily built tabs; the global style is restored");
} finally {
  lua.global.close();
}

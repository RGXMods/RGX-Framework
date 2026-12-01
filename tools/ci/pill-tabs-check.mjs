#!/usr/bin/env node
// Pill tabs: runs the real libraries/ui/layout.lua against a recording frame mock.
// The chip row selects one category at a time, reports clicks through onSelect and repaints on a
// theme change; a pager built with `tabs` hides its Prev/Next row, drives the same SetPage path and
// keeps chip selection in sync. A pager without labels keeps the existing Prev/Next chrome.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { Lua } from "wasmoon-lua5.1";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const lua = await Lua.create();
lua.ctx.source = readFileSync(join(ROOT, "libraries/ui/layout.lua"), "utf8");
try {
  lua.doStringSync(String.raw`
    local errors = {}
    local function check(ok, message) if not ok then errors[#errors + 1] = message end end

    local themeListeners = {}
    local fills = { surface = {0.10, 0.10, 0.13}, primary = {0, 0.9, 1}, border = {0.2, 0.2, 0.26} }
    local Design = {}
    function Design:GetColor(key) return fills[key] end
    function Design:Unpack(key)
      local c = fills[key] or {0.5, 0.5, 0.5}
      return c[1], c[2], c[3]
    end
    function Design:ApplyPanel(button)
      function button:SetPanelColor(fill, ring)
        self.fillColor, self.ringColor = fill, ring
      end
    end
    function Design:OnThemeChanged(fn) themeListeners[#themeListeners + 1] = fn end

    local widget
    local methods = {}
    methods.SetPoint = function(self, ...) self.points = {...} end
    methods.SetWidth = function(self, v) self.width = v end
    methods.SetHeight = function(self, v) self.height = v end
    methods.SetSize = function(self, w, h) self.width, self.height = w, h end
    methods.SetScript = function(self, name, fn) self.scripts[name] = fn end
    methods.GetScript = function(self, name) return self.scripts[name] end
    methods.Hide = function(self) self.hidden = true end
    methods.Show = function(self) self.hidden = false end
    methods.SetShown = function(self, shown) self.hidden = not shown end
    methods.IsShown = function(self) return self.hidden ~= true end
    methods.SetText = function(self, text) self.text = text end
    methods.SetTextColor = function(self, r, g, b) self.color = {r, g, b} end
    methods.GetStringWidth = function(self) return #(self.text or "") * 6 end
    methods.GetUnboundedStringWidth = methods.GetStringWidth
    local noop = function() end
    local mt = { __index = function(_, key)
      if methods[key] then return methods[key] end
      if type(key) == "string" and key:match("^%u") then return noop end
      return nil
    end }
    widget = function(parent)
      local w = setmetatable({ parent = parent, scripts = {}, children = {}, width = 0, height = 0 }, mt)
      if parent then parent.children[#parent.children + 1] = w end
      return w
    end
    methods.CreateFontString = function(self) return widget() end
    function CreateFrame(_, _, parent) return widget(parent) end

    RGXFramework = { GetDesign = function() return Design end, DismissColorPicker = function() end }
    local UI = {}
    function UI:CreateButton(parent, text)
      local b = widget(parent)
      b.label = widget()
      b.Enable = function() b.enabled = true end
      b.Disable = function() b.enabled = false end
      return b
    end
    assert(loadstring(source))("RGX-Framework", UI)

    -- Standalone chip row.
    local host = widget()
    local picked = {}
    local bar = UI:CreatePillTabs(host, {
      items = { "Combat", "Alerts", "Music" },
      onSelect = function(index) picked[#picked + 1] = index end,
    })
    check(#bar.buttons == 3, "one chip per label")
    check(bar:GetSelected() == 1, "first chip starts selected")
    check(bar.buttons[1].label.text == "Combat", "chip keeps its label")
    check(bar.buttons[2].width > 0, "chip width follows its text")
    check(bar.buttons[1].ringColor == fills.primary, "selected chip uses the primary ring")
    check(bar.buttons[2].ringColor == fills.border, "unselected chip uses the quiet ring")
    bar.buttons[2].scripts.OnClick()
    check(bar:GetSelected() == 2, "clicking a chip selects it")
    check(#picked == 1 and picked[1] == 2, "click reports the new index")
    check(bar.buttons[2].ringColor == fills.primary, "selection repaint moves the ring")
    check(bar.buttons[1].ringColor == fills.border, "previous chip returns to the quiet ring")
    bar:SetSelected(99)
    check(bar:GetSelected() == 3, "selection clamps to the last chip")
    check(#themeListeners == 1, "chip row repaints through the theme listener")
    themeListeners[1]()
    check(bar.buttons[3].ringColor == fills.primary, "theme repaint keeps the current selection")
    bar.buttons[1].scripts.OnEnter()
    check(bar.buttons[1].ringColor == fills.primary, "hover highlights an unselected chip")
    bar.buttons[1].scripts.OnLeave()
    check(bar.buttons[1].ringColor == fills.border, "leaving restores the quiet ring")

    -- Pager with labels: chips own the navigation.
    local pagerHost = widget()
    local pageChanges = {}
    local pager = UI:CreatePager(pagerHost, {
      pages = 3,
      tabs = { "Combat", "Alerts", "Music" },
      onPageChanged = function(n) pageChanges[#pageChanges + 1] = n end,
    })
    check(pager.pillTabs ~= nil, "labelled pager exposes its chip row")
    check(pager.nav.hidden == true, "labelled pager hides the Prev/Next row")
    check(pager.pillTabs:GetSelected() == 1, "chip row starts on the first page")
    check(pager.frames[1].hidden == false and pager.frames[2].hidden == true, "only the first page shows")
    pager:SetPage(2)
    check(pager.pillTabs:GetSelected() == 2, "SetPage moves the chip selection")
    check(pager.frames[2].hidden == false and pager.frames[1].hidden == true, "SetPage swaps the visible page")
    pager.pillTabs.buttons[3].scripts.OnClick()
    check(pager:GetPage() == 3, "clicking a chip pages the pager")
    check(pageChanges[#pageChanges] == 3, "chip clicks fire the page callback")
    check(pager.pillTabs:GetSelected() == 3, "chip selection follows the click")
    pager:Prev()
    check(pager:GetPage() == 2 and pager.pillTabs:GetSelected() == 2, "Prev still works and resyncs the chips")

    -- Pager without labels keeps the existing chrome.
    local plain = UI:CreatePager(widget(), { pages = 2 })
    check(plain.pillTabs == nil, "unlabelled pager has no chip row")
    check(plain.nav.hidden ~= true, "unlabelled pager keeps Prev/Next")
    local single = UI:CreatePager(widget(), { pages = 1 })
    check(single.nav.hidden == true, "single-page pager still hides its chrome")

    if #errors > 0 then error(table.concat(errors, "\n")) end
    print("PILL TABS OK (chips select/repaint, labelled pager hides Prev/Next and stays in sync)")
  `);
} finally {
  lua.global.close();
}

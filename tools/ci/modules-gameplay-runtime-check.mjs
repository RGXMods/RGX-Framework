#!/usr/bin/env node
// Runtime behavior gate for the game modules the audit found untested:
// reputation deltas/spurious events, loot first-currency-of-session gains,
// and quest progress lost to the 0.25s cooldown. Fresh VM per module.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { Lua } from "wasmoon-lua5.1";

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, "..", "..");
const source = (path) => readFileSync(join(ROOT, path), "utf8");

const failures = [];
let count = 0;
async function scenario(name, script, files) {
  const lua = await Lua.create();
  try {
    for (const [key, path] of Object.entries(files)) lua.ctx[key] = source(path);
    lua.doStringSync(script);
    count++;
    console.log(`PASS ${name}`);
  } catch (error) {
    failures.push(name);
    console.error(`FAIL ${name}: ${error.message}`);
  } finally {
    lua.global.close();
  }
}

function rgxStub(lua) {
  // Minimal RGX stand-in: capture registrations, provide API seams per module.
  // The stub must run BEFORE the scenario script.
  const stub = `
    local events = {}
    RGX = {
      _events = events,
      RegisterModule = function(_, name, module) _G["RGX" .. name] = _G["RGX" .. name] or module end,
      Debug = function() end,
      Error = function() end,
      RegisterEvent = function(_, event, handler) events[event] = handler return true end,
      RegisterUnitEvent = function() return true end,
      HasCapability = function(_, name) return name ~= "renown" end,
      HasEvent = function() return true end,
      After = function() end,
      SendMessage = function() end,
      GetModule = function() return nil end,
      API = {},
    }
    _G.RGXFramework = RGX
    local function loadModule(text, path)
      local chunk, err = loadstring(text, "@" .. path)
      assert(chunk, err)
      return chunk("RGX-Framework", RGX)
    end
  `;
  return stub + lua;
}

await scenario("reputation reports true deltas, seeds silently, splits duplicate names", rgxStub(`
  local factions = {}
  local function faction(id, name, standing, value)
    return { factionID = id, name = name, reaction = standing, currentStanding = value,
             currentReactionThreshold = 0, nextReactionThreshold = 100 }
  end
  RGX.API.GetFactionCount = function() local n = 0 for _ in pairs(factions) do n = n + 1 end return n end
  RGX.API.GetFactionDataByIndex = function(index)
    local i = 0
    for _, f in pairs(factions) do
      i = i + 1
      if i == index then return f end
    end
    return nil
  end

  loadModule(__repSource, "modules/reputation/reputation.lua")
  local Rep = _G.RGXReputation
  assert(Rep, "reputation module did not register")

  local gains, rankUps = {}, {}
  Rep:OnGain(function(name, id, amount, total) gains[#gains + 1] = { name, id, amount, total } end)
  Rep:OnRankUp(function(name, id, oldR, newR) rankUps[#rankUps + 1] = { name, id, oldR, newR } end)

  -- Seed: A id 1001 Friendly 1000; B id 1002 Hated -30000; two factions
  -- sharing the name "Guild Rep" with different ids.
  factions.a = faction(1001, "Kirin Tor", 5, 1000)
  factions.b = faction(1002, "Bloodsail", 1, -30000)
  factions.d1 = faction(2001, "Guild Rep", 5, 10)
  factions.d2 = faction(2002, "Guild Rep", 5, 500)
  Rep:Scan()
  assert(#gains == 0 and #rankUps == 0, "Scan must seed without firing events")

  -- Same-rank tick: 1000 -> 1250 fires the delta 250.
  factions.a.currentStanding = 1250
  Rep:CheckChanges()
  assert(#gains == 1 and gains[1][3] == 250 and gains[1][4] == 1250,
    "same-rank gain must fire the 250 delta, got " .. tostring(gains[1] and gains[1][3]))

  -- Rank-up crossing: reseed at Honored 9000, then cross to Revered 9100.
  -- The old code reported the absolute standing (9100) as the gain.
  factions.a.currentStanding, factions.a.reaction = 9000, 6
  Rep:Scan()
  factions.a.currentStanding, factions.a.reaction = 9100, 7
  Rep:CheckChanges()
  assert(#gains == 2 and gains[2][3] == 100,
    "rank-up gain must be the 100 delta, got " .. tostring(gains[2] and gains[2][3]))
  assert(#rankUps == 1 and rankUps[1][4] == 7 and rankUps[1][3] == 6,
    "rank-up must fire with old and new standing")

  -- Negative-scale faction gaining out of Hated: the old rank-up branch
  -- reported the absolute (-25000) and dropped the event entirely.
  factions.b.currentStanding, factions.b.reaction = -25000, 2
  Rep:CheckChanges()
  assert(#gains == 3 and gains[3][3] == 5000,
    "negative-faction gain must fire 5000, got " .. tostring(gains[3] and gains[3][3]))

  -- A newly discovered faction (Classic header expanded, new encounter):
  -- must seed silently, no spurious rank-up from 0 and no phantom gain.
  factions.new = faction(1003, "Newly Met", 5, 400)
  Rep:CheckChanges()
  assert(#gains == 3, "first sighting must not fire a gain, fired " .. #gains)
  assert(#rankUps == 2, "first sighting must not fire a spurious rank-up beyond the real crossings, fired " .. #rankUps)

  -- Duplicate names track separately by faction id.
  factions.d1.currentStanding = 20
  factions.d2.currentStanding = 510
  Rep:CheckChanges()
  assert(#gains == 5, "both duplicate-named factions must fire their own gains, fired " .. #gains)
  assert(gains[4][3] == 10 and gains[5][3] == 10,
    "duplicate-name deltas must be 10 each, got " .. tostring(gains[4][3]) .. " and " .. tostring(gains[5][3]))
`), { __repSource: "modules/reputation/reputation.lua" });

await scenario("loot delivers the session's first currency gain", rgxStub(`
  local wallet = { [1234] = 100 }
  C_CurrencyInfo = { GetCurrencyInfo = function(id) return { quantity = wallet[id] or 0 } end }

  loadModule(__lootSource, "modules/loot/loot.lua")
  local Loot = _G.RGXLoot
  assert(Loot, "loot module did not register")
  Loot:Init()

  local gained = {}
  Loot:OnCurrencyGained(function(id, delta, total) gained[#gained + 1] = { id, delta, total } end)

  -- First event of the session carries its own delta; the old cold-cache
  -- diff gate swallowed exactly this one.
  RGX._events.CURRENCY_DISPLAY_UPDATE(nil, 1234, 100, 25)
  assert(#gained == 1 and gained[1][2] == 25 and gained[1][3] == 100,
    "first-session gain must fire from quantityChange, got " .. #gained)

  -- A flavor without quantityChange still fires via the cache diff.
  RGX._events.CURRENCY_DISPLAY_UPDATE(nil, 1234, 110, nil)
  assert(#gained == 2 and gained[2][2] == 10,
    "later gain must fire the 10 cache diff, got " .. tostring(gained[2] and gained[2][2]))

  -- Both signals present: fires exactly once (elseif guard).
  RGX._events.CURRENCY_DISPLAY_UPDATE(nil, 1234, 120, 10)
  assert(#gained == 3 and gained[3][2] == 10,
    "delta present on both paths must fire once, fired " .. #gained)

  -- Losses and no-ops stay silent.
  RGX._events.CURRENCY_DISPLAY_UPDATE(nil, 1234, 100, -20)
  assert(#gained == 3, "a loss must not fire a gain, fired " .. #gained)
`), { __lootSource: "modules/loot/loot.lua" });

await scenario("all item subscriptions share one watcher and retain acquisition history", rgxStub(`
  NUM_TOTAL_EQUIPPED_BAG_SLOTS = 0
  local itemGUID = "first"
  C_Container = {
    GetContainerNumSlots = function() return 1 end,
    GetContainerItemInfo = function() return { quality = 3, itemID = 123 } end,
  }
  C_NewItems = { IsNewItem = function() return true end }
  ItemLocation = { CreateFromBagAndSlot = function() return {} end }
  C_Item = {
    GetItemGUID = function() return itemGUID end,
    GetItemInfoInstant = function() return 123, nil, nil, nil, nil, 9 end,
  }
  RGX.API.CanAccessValue = function() return true end
  local added, removed = 0, 0
  local register = RGX.RegisterEvent
  function RGX:RegisterEvent(event, handler)
    if event == "BAG_NEW_ITEMS_UPDATED" then added = added + 1 end
    return register(self, event, handler)
  end
  function RGX:UnregisterEvent(event)
    if event == "BAG_NEW_ITEMS_UPDATED" then removed = removed + 1 end
    RGX._events[event] = nil
  end

  loadModule(__lootSource, "modules/loot/loot.lua")
  local methods = { "OnItemLooted", "OnRareLoot", "OnRecipeLooted" }
  local stopCurrency = RGXLoot:OnCurrencyGained(function() end)
  for first = 1, #methods do
    for last = 1, #methods do
      if first ~= last then
        local middle = 6 - first - last
        local stops, calls = {}, { 0, 0, 0 }
        local before = removed
        for _, index in ipairs({ last, first, middle }) do
          stops[index] = RGXLoot[methods[index]](RGXLoot, function() calls[index] = calls[index] + 1 end)
        end
        assert(added == before + 1, "each subscription group starts the watcher once")
        local watcher = assert(RGX._events.BAG_NEW_ITEMS_UPDATED)
        itemGUID = "first"
        watcher()
        assert(calls[1] == 1 and calls[2] == 1 and calls[3] == 1, "all initial subscribers receive the item")
        stops[first]()
        stops[first]()
        assert(RGX._events.BAG_NEW_ITEMS_UPDATED == watcher, "disposing one category keeps the original watcher")
        watcher()
        assert(calls[middle] == 1 and calls[last] == 1, "the existing item is not replayed")
        stops[middle]()
        itemGUID = "second"
        watcher()
        assert(calls[first] == 1 and calls[middle] == 1 and calls[last] == 2, "only the remaining category sees the next item")
        stops[last]()
        stops[last]()
        assert(removed == before + 1 and not RGX._events.BAG_NEW_ITEMS_UPDATED,
          "final disposal unregisters once and resubscription can start over")
        assert(RGX._events.CURRENCY_DISPLAY_UPDATE, "item disposal must not stop currency")
      end
    end
  end
  stopCurrency()
  assert(not RGX._events.CURRENCY_DISPLAY_UPDATE)
`), { __lootSource: "modules/loot/loot.lua" });

await scenario("loot follows item instances across slots and glow resets, including reagent bags", rgxStub(`
  NUM_BAG_SLOTS, NUM_TOTAL_EQUIPPED_BAG_SLOTS = 4, 5
  local items, looted, rares = {}, {}, {}
  C_Container = {
    GetContainerNumSlots = function(bag)
      assert(bag >= 0 and bag <= 5, "must not inspect bank containers")
      return 1
    end,
    GetContainerItemInfo = function() return { quality = 3, itemID = 123, hyperlink = "item:123" } end,
  }
  C_NewItems = { IsNewItem = function(bag) return items[bag] ~= nil end }
  ItemLocation = { CreateFromBagAndSlot = function(_, bag, slot)
    return { bag = bag, slot = slot, SetBagAndSlot = function(self, b, s) self.bag, self.slot = b, s end }
  end }
  C_Item = { GetItemGUID = function(location)
    local guid = items[location.bag]
    if guid == "unavailable" then error("slot changed") end
    return guid
  end }
  RGX.API.CanAccessValue = function(value) return value ~= "denied" end
  loadModule(__lootSource, "modules/loot/loot.lua")
  RGXLoot:Init()
  RGXLoot:OnItemLooted(function(bag) looted[#looted + 1] = bag end)
  RGXLoot:OnRareLoot(function(bag, slot, quality) rares[#rares + 1] = { bag, slot, quality } end)
  local update = RGX._events.BAG_NEW_ITEMS_UPDATED
  items[5] = "A"
  update()
  assert(looted[1] == 5 and #rares == 1 and rares[1][1] == 5 and rares[1][2] == 1 and rares[1][3] == 3,
    "the equipped reagent bag reports the original bag, slot and quality")
  items[0], items[5] = "A", nil
  update()
  items[0] = nil
  update()
  items[0] = "A"
  update()
  assert(#looted == 1 and #rares == 1, "moving or reflagging the same instance must not replay it")
  items[0] = "B"
  update()
  assert(#looted == 2 and #rares == 2, "another copy in the same glowing slot must fire")
  items[5] = "C"
  update()
  assert(#looted == 3 and #rares == 3 and rares[3][1] == 5, "a later copy must not be hidden by an old glow")
  items[0], items[5] = "unavailable", "denied"
  update()
  assert(#looted == 3 and #rares == 3, "a failed or denied GUID read must not replay a glowing slot")
  items[0], items[5] = nil, nil
  update()
  items[0] = "denied"
  update()
  items[0] = "D"
  update()
  assert(#looted == 4 and #rares == 4, "restoring GUID access must not replay a fallback notification")
  items[0] = nil
  update()
  items[5] = "D"
  update()
  assert(#looted == 4 and #rares == 4, "the recovered identity must follow subsequent moves")
`), { __lootSource: "modules/loot/loot.lua" });

await scenario("loot scans equipped counts, not the presence of a shared bag enum", rgxStub(`
  Enum = { BagIndex = { ReagentBag = 5 } }
  Constants = { InventoryConstants = { NumBagSlots = 4 } }
  local scans, rares = {}, 0
  GetContainerNumSlots = function(bag) scans[bag] = (scans[bag] or 0) + 1; return 1 end
  GetContainerItemInfo = function() return nil, nil, 4 end
  C_NewItems = { IsNewItem = function(bag) return bag == 5 end }
  loadModule(__lootSource, "modules/loot/loot.lua")
  RGXLoot:Init()
  RGXLoot:OnRareLoot(function() rares = rares + 1 end)
  RGX._events.BAG_NEW_ITEMS_UPDATED()
  assert(scans[0] == 1 and scans[4] == 1 and not scans[5] and rares == 0, "no extra bag from enum alone")
  Constants.InventoryConstants.NumReagentBagSlots = 1
  RGX._events.BAG_NEW_ITEMS_UPDATED()
  assert(scans[5] == 1 and not scans[6] and rares == 1, "count fallback includes just the equipped reagent slot")
`), { __lootSource: "modules/loot/loot.lua" });

await scenario("loot reports each newly acquired item once and still reports rares", rgxStub(`
  NUM_BAG_SLOTS = 1
  local isNew, quality, classID = {}, {}, {}
  C_Container = {
    GetContainerNumSlots = function() return 2 end,
    GetContainerItemInfo = function(bag, slot)
      local key = bag .. ":" .. slot
      return { quality = quality[key], itemID = 1000 + slot, hyperlink = "item:" .. (1000 + slot) }
    end,
  }
  C_Item = { GetItemInfoInstant = function(item)
    local slot = tonumber(tostring(item):match("(%d+)$")) - 1000
    return 1000 + slot, "Recipe", "", "", 0, classID["0:" .. slot] or 0, 0
  end }
  C_NewItems = { IsNewItem = function(bag, slot) return isNew[bag .. ":" .. slot] == true end }

  loadModule(__lootSource, "modules/loot/loot.lua")
  local Loot = _G.RGXLoot
  Loot:Init()

  local looted, rares, recipeDrops = {}, {}, {}
  Loot:OnItemLooted(function(bag, slot, q) looted[#looted + 1] = { bag, slot, q } end)
  Loot:OnRareLoot(function(bag, slot, q) rares[#rares + 1] = { bag, slot, q } end)
  Loot:OnRecipeLooted(function(bag, slot, q, itemID) recipeDrops[#recipeDrops + 1] = { bag, slot, q, itemID } end)
  local function update() RGX._events.BAG_NEW_ITEMS_UPDATED() end

  isNew["0:1"] = true; quality["0:1"] = 1
  update()
  assert(#looted == 1 and looted[1][3] == 1 and #rares == 0 and #recipeDrops == 0,
    "a new common non-recipe item fires OnItemLooted only")

  update()
  assert(#looted == 1, "an item that stays flagged new must not fire again, fired " .. #looted)

  isNew["0:2"] = true; quality["0:2"] = 4
  update()
  assert(#looted == 2 and looted[2][1] == 0 and looted[2][2] == 2 and looted[2][3] == 4, "the new epic is the item reported")
  assert(#rares == 1 and rares[1][3] == 4, "the epic also fires OnRareLoot once")

  update()
  assert(#looted == 2 and #rares == 1, "no repeats while both items stay new")

  isNew["0:1"] = nil
  update()
  isNew["0:1"] = true; quality["0:1"] = 2
  update()
  assert(#looted == 3 and looted[3][2] == 1, "a slot that stopped being new reports again when a new item lands in it")

  Loot:OnItemLooted(function() error("boom") end)
  isNew["0:2"] = nil; update(); isNew["0:2"] = true; quality["0:2"] = 1; update()
  assert(#looted == 4, "a failing callback must not block other callbacks")

  -- A recipe later in the same bag scan must not disappear behind the first
  -- generic item, and a repeated new-item flag must not replay it.
  isNew["0:1"] = nil; isNew["0:2"] = nil; update()
  isNew["0:1"] = true; quality["0:1"] = 1; classID["0:1"] = 0
  isNew["0:2"] = true; quality["0:2"] = 2; classID["0:2"] = 9
  update()
  assert(#recipeDrops == 1 and recipeDrops[1][2] == 2 and recipeDrops[1][4] == 1002,
    "a recipe in a later slot fires OnRecipeLooted with its item identity")
  assert(#looted == 5 and looted[5][2] == 1, "the generic item callback remains independent")
  update()
  assert(#recipeDrops == 1, "a recipe that stays flagged new must not replay")
`), { __lootSource: "modules/loot/loot.lua" });

await scenario("honor seeds silently and retains its baseline through unreadable samples", rgxStub(`
  local loggedIn, level, denied = false, 0, false
  IsLoggedIn = function() return loggedIn end
  UnitHonorLevel = function() return level end
  RGX.API.CanAccessValue = function() return not denied end
  RGX.After = function(_, _, callback) callback() end
  loadModule(__honorSource, "modules/honor/honor.lua")
  local honor, changes = RGXHonor, {}
  honor:Init()
  honor:OnLevelUp(function(new, old, trigger)
    changes[#changes + 1] = { new, old, trigger }
  end)
  local function update() RGX._events.HONOR_LEVEL_UPDATE("HONOR_LEVEL_UPDATE") end
  loggedIn, level = true, nil
  update()
  level = 37
  RGX._events.PLAYER_ENTERING_WORLD("PLAYER_ENTERING_WORLD")
  assert(#changes == 0, "login must not announce the existing level")
  level = nil
  update()
  level, denied = 99, true
  update()
  denied = false
  local read = UnitHonorLevel
  UnitHonorLevel = function() error("unavailable") end
  update()
  UnitHonorLevel, level = read, 38
  update()
  update()
  assert(#changes == 1 and changes[1][1] == 38 and changes[1][2] == 37
    and changes[1][3] == "HONOR_LEVEL_UPDATE", "only a genuine increase fires, from the last readable level")
  level = 0
  update()
  level = 1
  update()
  assert(#changes == 2 and changes[2][2] == 0, "a real zero is a valid baseline")
`), { __honorSource: "modules/honor/honor.lua" });

await scenario("honor reports every honor award and tolerates unreadable messages", rgxStub(`
  loadModule(__honorSource, "modules/honor/honor.lua")
  local Honor = _G.RGXHonor
  Honor:Init()
  local gains = {}
  Honor:OnHonorGain(function(amount, message) gains[#gains + 1] = { amount, message } end)

  RGX._events.CHAT_MSG_COMBAT_HONOR_GAIN(nil, "You have been awarded 15 honor points.")
  assert(#gains == 1 and gains[1][1] == 15, "award message amount, got " .. tostring(gains[1] and gains[1][1]))

  RGX._events.CHAT_MSG_COMBAT_HONOR_GAIN(nil, "Thrall dies, honorable kill Rank: Grunt (82 Honor Points)")
  assert(#gains == 2 and gains[2][1] == 82, "honorable kill amount, got " .. tostring(gains[2] and gains[2][1]))

  RGX._events.CHAT_MSG_COMBAT_HONOR_GAIN(nil, "Erhalten: 10 Ehre")
  assert(#gains == 3 and gains[3][1] == nil, "an unreadable message still fires with a nil amount")

  RGX._events.CHAT_MSG_COMBAT_HONOR_GAIN(nil, nil)
  assert(#gains == 4 and gains[4][1] == nil, "a non-string payload still fires with a nil amount")
`), { __honorSource: "modules/honor/honor.lua" });

await scenario("quest progress suppressed by cooldown is delivered, not lost", rgxStub(`
  local now = 1000
  GetTime = function() return now end

  -- One quest, id 50, one objective whose fulfilled count we control.
  local fulfilled, required = 1, 5
  RGX.API.GetNumQuestLogEntries = function() return 1 end
  RGX.API.GetQuestLogInfo = function(index)
    if index == 1 then return { questID = 50 } end
    return nil
  end
  RGX.API.GetQuestObjectives = function(questID)
    if questID ~= 50 then return nil end
    return { { text = "Slain: " .. fulfilled .. "/" .. required,
               numFulfilled = fulfilled, numRequired = required,
               finished = fulfilled >= required } }
  end

  loadModule(__questSource, "modules/quest/quest.lua")
  local Quest = _G.RGXQuest
  assert(Quest, "quest module did not register")
  Quest:Init()

  local progress = {}
  Quest:OnAccepted(function() end)
  Quest:OnProgress(function(questID, snapshot, source) progress[#progress + 1] = { questID, snapshot and snapshot[1] and snapshot[1].fulfilled, source } end)

  RGX._events.QUEST_ACCEPTED(nil, 50)
  assert(Quest._objectiveCache[50] and Quest._objectiveCache[50][1].fulfilled == 1, "accept must seed the cache")

  -- 1 -> 2 fires immediately.
  fulfilled = 2
  RGX._events.QUEST_LOG_UPDATE()
  assert(#progress == 1 and progress[1][2] == 2, "first advance must fire, fired " .. #progress)

  -- 2 -> 3 lands inside the 0.25s cooldown: suppressed, but the cache
  -- must keep the delivered 2/5 snapshot so the increment still reports.
  now = now + 0.10
  fulfilled = 3
  RGX._events.QUEST_LOG_UPDATE()
  assert(#progress == 1, "advance inside the cooldown must be suppressed, fired " .. #progress)
  assert(Quest._objectiveCache[50][1].fulfilled == 2,
    "suppressed fire must keep the delivered snapshot; cache advanced to "
    .. tostring(Quest._objectiveCache[50][1].fulfilled) .. " and the increment would be lost")

  -- After the cooldown, the next watch update delivers the full state.
  now = now + 1.0
  RGX._events.QUEST_WATCH_UPDATE(nil, 50)
  assert(#progress == 2 and progress[2][2] == 3,
    "the pending increment must be delivered after the cooldown, saw " .. tostring(progress[2] and progress[2][2]))
`), { __questSource: "modules/quest/quest.lua" });

if (failures.length) {
  console.error(`MODULES GAMEPLAY FAILED  ${failures.join(", ")}`);
  process.exit(1);
}
console.log(`MODULES GAMEPLAY OK  ${count} reputation/loot/quest scenario(s)`);

-- Real-module acceptance fixture. Globals are deterministic seams, not evidence
-- of game-client availability, registration permission or secrecy behavior.
local combat, petBattle, clock = false, false, 100
local factionValue, petLevel, auraPresent = 10, 5, false
local scans = 0
SlashCmdList = {}
GetTime = function() return clock end
InCombatLockdown = function() return combat end
UnitAffectingCombat = function() return combat end
UnitGUID = function(unit) if unit == "player" then return "Player-1" end end
UnitName = function() return "Player" end
UnitHealth = function() return 100 end
UnitHealthMax = function() return 100 end
UnitPower = function() return 50 end
UnitPowerMax = function() return 100 end
UnitPowerType = function() return 0, "MANA" end
UnitExists = function() return false end
UnitHonorLevel = function() return 1 end
GetProfessions = function() scans = scans + 1; return 171 end
GetProfessionInfo = function() return "Alchemy", "icon", 25, 150 end
C_TradeSkillUI = { GetTradeSkillLineForRecipe = function() return 171, "Alchemy" end }
C_EventUtils = { IsEventValid = function() return true end }
C_PetBattles = { IsInBattle = function() return petBattle end }
C_PetJournal = {
    GetNumPets = function() scans = scans + 1; return 1 end,
    GetPetInfoByIndex = function() return "pet-1", 1, true end,
    GetPetInfoByPetID = function() return 1, nil, petLevel end,
}
C_CurrencyInfo = { GetCurrencyInfo = function() return { quantity = 10 } end }
C_Item = { GetItemCount = function() return 7 end }
C_Container = { GetContainerNumSlots = function() scans = scans + 1; return 0 end }
C_NewItems = { IsNewItem = function() return false end }

function CreateFrame()
    local frame = { scripts = {}, registered = {}, unitFilters = {} }
    function frame:SetScript(name, fn) self.scripts[name] = fn end
    function frame:Show() self.shown = true end
    function frame:Hide() self.shown = false end
    function frame:RegisterEvent(event)
        self.registered[event] = true
        self.unitFilters[event] = nil
    end
    function frame:RegisterUnitEvent(event, ...)
        self.registered[event] = true
        self.unitFilters[event] = { ... }
    end
    function frame:UnregisterEvent(event)
        self.registered[event], self.unitFilters[event] = nil, nil
    end
    function frame:IsEventRegistered(event) return self.registered[event] == true end
    return frame
end

local RGX = {}
for index = 1, __sourceCount do
    assert(loadstring(_G["__source" .. index], "@demand-source-" .. index))("RGX-Framework", RGX)
    if index == 1 then
        RGX.ModuleSupported = function() return true end
        RGX.HasCapability = function(_, name) return name ~= "renown" end
        RGX.HasEvent = function() return true end
        RGX.API = {
            CanAccessValue = function() return true end,
            CanAccessTable = function(value) return type(value) == "table" end,
            ShouldAurasBeSecret = function() return false end,
            ShouldUnitAuraIndexBeSecret = function() return false end,
            ShouldUnitAuraInstanceBeSecret = function() return false end,
            UnitAura = function() scans = scans + 1; return nil, "missing" end,
            GetPlayerAuraBySpellID = function(id)
                if auraPresent then return { spellId = id, auraInstanceID = 1 } end
            end,
            GetFactionCount = function() scans = scans + 1; return 1 end,
            GetFactionDataByIndex = function()
                return { factionID = 1, name = "Faction", reaction = 5,
                    currentStanding = factionValue, nextReactionThreshold = 100 }
            end,
            GetNumQuestLogEntries = function() scans = scans + 1; return 0 end,
            GetItemCount = function() return 7 end,
        }
    end
end

local function tick()
    RGX:FlushPendingFrameEvents()
end
local function handlerCount()
    local count = 0
    for _, bucket in pairs(RGX.events) do
        for _ in pairs(bucket) do count = count + 1 end
    end
    for _, bucket in pairs(RGX.unitEvents) do
        for _ in pairs(bucket) do count = count + 1 end
    end
    return count
end
local function has(event)
    return RGX.events[event] ~= nil or RGX.unitEvents[event] ~= nil
end
local function noEvent(event)
    assert(not has(event), "unused watcher remains: " .. event)
end
local function filtered(event, expected)
    local filter = RGX.eventFrame.unitFilters[event]
    assert(type(filter) == "table", event .. " must use native RegisterUnitEvent")
    local actual, wanted = {}, {}
    for _, unit in ipairs(filter) do actual[unit] = true end
    for _, unit in ipairs(expected) do wanted[unit] = true end
    for unit in pairs(actual) do assert(wanted[unit], "unexpected native unit: " .. unit) end
    for unit in pairs(wanted) do assert(actual[unit], "missing native unit: " .. unit) end
end
local function lifecycle(module, method, event, check)
    local baseline = handlerCount()
    for _ = 1, 20 do
        local stop1 = module[method](module, function() end)
        local stop2 = module[method](module, function() end)
        tick()
        assert(type(stop1) == "function" and type(stop2) == "function", "unsubscribe closures required")
        assert(has(event), "first subscription must start " .. event)
        if check then check() end
        stop1()
        stop1() -- disposing twice must not remove the other subscriber
        assert(has(event), "one subscriber must retain " .. event)
        stop2()
        tick()
        assert(handlerCount() == baseline, "last unsubscribe must release all owned handlers")
        assert(not next(RGX.pendingFrameEvents), "cleanup must release pending registrations")
    end
end

local Combat, Auras = RGX:GetCombat(), RGX:GetAuras()
local scenarios = {}
scenarios["idle startup"] = function()
    RGX:FireEvent("ADDON_LOADED", "RGX-Framework")
    RGX:FireEvent("PLAYER_LOGIN")
    RGX:FireEvent("PLAYER_ENTERING_WORLD")
    tick()
    assert(RGX:IsReady(), "real initialization must finish")
    assert(scans == 0, "unused startup performed " .. scans .. " game scans")
    for _, event in ipairs({ "UNIT_HEALTH", "UNIT_POWER_UPDATE", "UNIT_AURA",
        "SKILL_LINES_CHANGED", "QUEST_LOG_UPDATE", "UPDATE_FACTION", "BAG_NEW_ITEMS_UPDATED" }) do
        noEvent(event)
    end
end
scenarios["encounter isolation"] = function()
    lifecycle(Combat, "OnEncounterStart", "ENCOUNTER_START", function()
        for _, event in ipairs({ "UNIT_HEALTH", "UNIT_POWER_UPDATE", "UNIT_AURA",
            "UNIT_SPELLCAST_SUCCEEDED", "GROUP_ROSTER_UPDATE", "COMBAT_LOG_EVENT_UNFILTERED" }) do
            noEvent(event)
        end
        assert(scans == 0, "encounters must not seed unrelated caches")
    end)
end
scenarios["post-login toggle lifecycle"] = function()
    RGX:FireEvent("ADDON_LOADED", "RGX-Framework")
    RGX:FireEvent("PLAYER_LOGIN")
    RGX:FireEvent("PLAYER_ENTERING_WORLD")
    tick()
    lifecycle(Combat, "OnEncounterStart", "ENCOUNTER_START")
    noEvent("ENCOUNTER_START")
end
scenarios["combat state isolation"] = function()
    lifecycle(Combat, "OnEnter", "PLAYER_REGEN_DISABLED", function()
        noEvent("UNIT_HEALTH"); noEvent("UNIT_AURA"); noEvent("COMBAT_LOG_EVENT_UNFILTERED")
    end)
end
scenarios["health isolation"] = function()
    lifecycle(Combat, "OnLowHealth", "UNIT_HEALTH", function()
        filtered("UNIT_HEALTH", { "player" })
        noEvent("UNIT_POWER_UPDATE"); noEvent("COMBAT_LOG_EVENT_UNFILTERED")
    end)
end
scenarios["interrupt isolation"] = function()
    lifecycle(Combat, "OnInterrupt", "UNIT_SPELLCAST_SUCCEEDED", function()
        filtered("UNIT_SPELLCAST_SUCCEEDED", { "player", "pet" })
        assert(has("UNIT_SPELLCAST_INTERRUPTED"), "interrupt targets need wide delivery")
        noEvent("UNIT_HEALTH"); noEvent("UNIT_AURA"); noEvent("COMBAT_LOG_EVENT_UNFILTERED")
    end)
end
scenarios["profession skill lifecycle"] = function()
    lifecycle(RGX:GetProfession(), "OnSkillUp", "SKILL_LINES_CHANGED", function()
        noEvent("NEW_RECIPE_LEARNED")
    end)
end
scenarios["profession recipe lifecycle"] = function()
    lifecycle(RGX:GetProfession(), "OnRecipeLearned", "NEW_RECIPE_LEARNED", function()
        noEvent("SKILL_LINES_CHANGED")
        assert(scans == 0, "recipe subscriptions must not scan skills")
    end)
end
scenarios["quest completion isolation"] = function()
    lifecycle(RGX:GetQuest(), "OnComplete", "QUEST_COMPLETE", function()
        noEvent("QUEST_LOG_UPDATE")
        assert(scans == 0, "completion must not scan objective caches")
    end)
end
scenarios["quest progress lifecycle"] = function()
    lifecycle(RGX:GetQuest(), "OnProgress", "QUEST_LOG_UPDATE")
    assert(not next(RGX:GetQuest()._objectiveCache), "objective cache retained after last unsubscribe")
    assert(not next(RGX:GetQuest()._progressCooldowns), "progress cooldowns retained after last unsubscribe")
end
scenarios["honor gain isolation"] = function()
    lifecycle(RGX:GetHonor(), "OnHonorGain", "CHAT_MSG_COMBAT_HONOR_GAIN", function()
        noEvent("HONOR_LEVEL_UPDATE")
    end)
end
scenarios["level up lifecycle"] = function()
    lifecycle(RGX:GetLevelUp(), "OnLevelUp", "PLAYER_LEVEL_UP")
end
scenarios["honor level lifecycle"] = function()
    lifecycle(RGX:GetHonor(), "OnLevelUp", "HONOR_LEVEL_UPDATE", function()
        noEvent("CHAT_MSG_COMBAT_HONOR_GAIN")
    end)
end
scenarios["honor pending cleanup"] = function()
    local Honor = RGX:GetHonor()
    local levels = 1
    UnitHonorLevel = function() return levels end
    local seen = 0
    local stop = Honor:OnLevelUp(function() seen = seen + 1 end)
    tick()
    levels = 2
    RGX:FireEvent("HONOR_LEVEL_UPDATE")
    local timer
    for _, value in ipairs(RGX.timers) do
        if value.label == "RGXHonor:Check" and value.active then timer = value end
    end
    assert(timer, "honor level event must queue its debounce timer")
    stop()
    assert(not timer.active and not Honor.pendingCheck, "last level subscriber must cancel pending checks")
    assert(Honor.currentHonorLevel == nil, "unused level baseline must be released")
    local stopNew = Honor:OnLevelUp(function() seen = seen + 1 end)
    timer.callback() -- stale dispatched work from the previous generation
    assert(seen == 0, "stale check must not report a level gain after restart")
    stopNew()
end
scenarios["honor and level idle login"] = function()
    RGX:FireEvent("ADDON_LOADED", "RGX-Framework")
    RGX:FireEvent("PLAYER_LOGIN")
    RGX:FireEvent("PLAYER_ENTERING_WORLD")
    tick()
    assert(RGX:IsReady(), "real initialization must finish")
    for _, event in ipairs({ "PLAYER_LEVEL_UP", "HONOR_LEVEL_UPDATE",
        "PLAYER_PVP_RANK_CHANGED", "HONOR_XP_UPDATE", "CHAT_MSG_COMBAT_HONOR_GAIN" }) do
        noEvent(event)
    end
    for _, timer in ipairs(RGX.timers) do
        assert(not (timer.active and timer.label == "RGXHonor:Check"), "unused login queued an honor check")
    end
end
scenarios["duplicate callback disposal"] = function()
    local LevelUp = RGX:GetLevelUp()
    local seen = 0
    local function callback() seen = seen + 1 end
    local stopA = LevelUp:OnLevelUp(callback)
    local stopB = LevelUp:OnLevelUp(callback)
    tick()
    stopA(); stopA()
    RGX:FireEvent("PLAYER_LEVEL_UP", 35)
    assert(seen == 1, "disposing one subscription twice must preserve the other identical callback")
    stopB()
    noEvent("PLAYER_LEVEL_UP")
end
scenarios["reputation lifecycle"] = function()
    lifecycle(RGX:GetReputation(), "OnGain", "UPDATE_FACTION")
    assert(not next(RGX:GetReputation()._factionsById), "faction cache retained after last unsubscribe")
end
scenarios["loot currency isolation"] = function()
    lifecycle(RGX:GetLoot(), "OnCurrencyGained", "CURRENCY_DISPLAY_UPDATE", function()
        noEvent("BAG_NEW_ITEMS_UPDATED")
    end)
end
scenarios["collection lifecycle"] = function()
    lifecycle(RGX:GetCollectibles(), "OnTransmog", "TRANSMOG_COLLECTION_UPDATED")
end
scenarios["inventory callback lifecycle"] = function()
    lifecycle(RGX:GetInventory(), "OnChanged", "BAG_UPDATE_DELAYED")
end
scenarios["aura callback lifecycle"] = function()
    lifecycle(Auras, "OnApplied", "UNIT_AURA")
    assert(not next(Auras._watched) and not next(Auras._cache), "implicit aura cache retained")
end
scenarios["explicit aura ownership"] = function()
    local baseline = handlerCount()
    assert(Auras:WatchUnit("target"), "explicit watch must acquire target")
    assert(Auras:WatchUnit("target"), "repeated explicit watch remains idempotent")
    local stop = Auras:OnApplied(function() end)
    stop()
    assert(Auras._watched.target, "callback disposal must not release an explicit watch")
    assert(Auras:UnwatchUnit("target"), "explicit owner must release target")
    tick()
    assert(handlerCount() == baseline, "last unwatch must release restricted-event guard too")
end
scenarios["native unit union"] = function()
    local baseline = handlerCount()
    RGX:RegisterUnitEvent("UNIT_HEALTH", "player", function() end, "probe-player")
    RGX:RegisterUnitEvent("UNIT_HEALTH", "target", function() end, "probe-target")
    filtered("UNIT_HEALTH", { "player", "target" })
    RGX:RegisterEvent("UNIT_HEALTH", function() end, "probe-wide")
    assert(RGX.eventFrame.unitFilters.UNIT_HEALTH == nil, "wide subscriber must widen native delivery")
    RGX:UnregisterEvent("UNIT_HEALTH", "probe-wide")
    filtered("UNIT_HEALTH", { "player", "target" })
    RGX:UnregisterUnitEvent("UNIT_HEALTH", "probe-target")
    filtered("UNIT_HEALTH", { "player" })
    RGX:UnregisterUnitEvent("UNIT_HEALTH", "probe-player")
    assert(handlerCount() == baseline, "native union test must release all handlers")
end
scenarios["cold combat query"] = function()
    local baseline = handlerCount()
    combat = true
    assert(Combat:IsInCombat() == true, "query must observe combat without a subscription")
    combat = false
    assert(Combat:IsInCombat() == false, "query must observe leaving combat without a subscription")
    assert(handlerCount() == baseline, "boolean query must not acquire watchers")
end
scenarios["cold reputation query"] = function()
    local Rep, baseline = RGX:GetReputation(), handlerCount()
    local first = Rep:Get(1)
    assert(first and first.value == 10, "cold query must read current faction data")
    factionValue = 20
    local second = Rep:Get(1)
    assert(second and second.value == 20, "unsubscribed query must not return a stale snapshot")
    local named = Rep:GetByName("faction")
    assert(named and named.value == 20, "name lookup must handle numeric tracking aliases")
    assert(handlerCount() == baseline, "state-only reputation queries must not acquire watchers")
end
scenarios["cold pet battle query"] = function()
    local Pets, baseline = RGX:GetPetBattles(), handlerCount()
    petBattle = true
    assert(Pets:IsInBattle() == true, "cold query must observe a current pet battle")
    petBattle = false
    assert(Pets:IsInBattle() == false, "cold query must observe a closed pet battle")
    assert(handlerCount() == baseline, "pet battle query must not acquire watchers")
end
scenarios["cold pet level query"] = function()
    local Pets, baseline = RGX:GetPetBattles(), handlerCount()
    assert(Pets:GetPetLevel("pet-1") == 5, "cold pet level query must read the journal")
    petLevel = 6
    assert(Pets:GetPetLevel("pet-1") == 6, "cold pet level query must not return a stale snapshot")
    assert(handlerCount() == baseline, "pet level query must not acquire watchers")
end
scenarios["cold aura query"] = function()
    local baseline = handlerCount()
    auraPresent = true
    assert(Auras:HasPlayerAura(10060), "cold player aura query must remain live")
    auraPresent = false
    assert(not Auras:HasPlayerAura(10060), "cold player aura query must observe removal")
    assert(handlerCount() == baseline and not next(Auras._watched), "aura query must not acquire watchers")
end
scenarios["cold inventory query"] = function()
    local baseline = handlerCount()
    assert(RGX:GetInventory():GetItemCount(1) == 7, "cold inventory query must remain live")
    assert(handlerCount() == baseline, "inventory query must not acquire watchers")
end
assert(scenarios[__scenario], "unknown scenario")()

#!/usr/bin/env node
// Runtime harness for modules/combat: drives combat-log dispatch, accessible
// aura transitions and roster-based deaths. Proves the heal payload maps
// overheal (not absorbed), captures each combat-log payload exactly once, and
// keeps Bloodlust, Power Infusion and group-death transitions free of duplicates.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { Lua } from "wasmoon-lua5.1";

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, "..", "..");

const lua = await Lua.create();
try {
  Object.assign(lua.ctx, {
    __combatSource: readFileSync(join(ROOT, "modules", "combat", "combat.lua"), "utf8"),
  });

  lua.doStringSync(`
    -- ── RGX stand-in: capture registrations, no real event system. The
    -- dispatcher mirrors the framework's per-id and per-unit filtering so two
    -- demand groups may share an event without overwriting each other.
    local events = {}
    local registrations = {}
    local registrationSerial = 0
    local function refreshEvent(event)
      local list = {}
      for _, entry in pairs(registrations[event] or {}) do list[#list + 1] = entry end
      if #list == 0 then events[event] = nil return end
      events[event] = function(_, unit, ...)
        for _, entry in ipairs(list) do
          if entry.units == nil or (type(unit) == "string" and entry.units[unit]) then
            entry.handler(_, unit, ...)
          end
        end
      end
    end
    local function addRegistration(event, handler, units, id)
      registrationSerial = registrationSerial + 1
      if type(id) ~= "string" then id = "handler:" .. registrationSerial end
      registrations[event] = registrations[event] or {}
      registrations[event][id] = { handler = handler, units = units }
      refreshEvent(event)
      return id
    end
    local function removeRegistration(event, id)
      if registrations[event] and type(id) == "string" then
        registrations[event][id] = nil
        refreshEvent(event)
      end
    end
    local auraState = {}
    local auraCallbacks = {}
    local Auras = {
      HasPlayerAura = function(_, spellID) return auraState[spellID] == true end,
      WatchUnit = function() return true end,
      OnApplied = function(_, fn) auraCallbacks.applied = fn end,
      OnUpdated = function(_, fn) auraCallbacks.updated = fn end,
      OnRemoved = function(_, fn) auraCallbacks.removed = fn end,
    }
    local function installAuraEvent()
      events.UNIT_AURA = function()
        for _, callback in pairs(auraCallbacks) do callback("player") end
      end
    end
    RGX = {
      _events = events,
      RegisterModule = function() end,
      Debug = function() end,
      Error = function() end,
      HasCapability = function(_, name) return name == "combatLogEvent" end,
      GetAuras = function() return Auras end,
      API = { CanAccessValue = function(value)
        if value == "secret" then return false end
        if type(value) == "table" and value.mockSecret then return false end
        return true
      end },
      RegisterEvent = function(_, event, handler, id)
        return addRegistration(event, handler, nil, id)
      end,
      RegisterUnitEvent = function(_, event, unit, handler, id)
        local units
        if type(unit) == "table" then
          units = {}
          for _, token in ipairs(unit) do units[token] = true end
        else
          units = { [unit] = true }
        end
        return addRegistration(event, handler, units, id)
      end,
      UnregisterEvent = function(_, event, id)
        removeRegistration(event, id)
        return true
      end,
      UnregisterUnitEvent = function(_, event, id)
        removeRegistration(event, id)
        return true
      end,
      After = function() end,
    }
    _G.RGXFramework = RGX

    local unitGUIDs = {
      player = "Player-1234",
      party1 = "Player-party",
      party2 = "secret",
      raid1 = "Player-raid",
      raid2 = "Player-1234",
      pet = "Player-pet",
    }
    local unitNames = { party1 = "PartyMate", party2 = "Restricted", raid1 = "RaidMate", raid2 = "Me" }
    UnitGUID = function(unit) return unitGUIDs[unit] end
    UnitName = function(unit) return unitNames[unit] end
    InCombatLockdown = function() return false end
    UnitAffectingCombat = function() return false end
    local healthValue = { player = 50, target = 50 }
    local healthMax = { player = 100, target = 100 }
    UnitHealth = function(unit) return healthValue[unit] or 0 end
    UnitHealthMax = function(unit) return healthMax[unit] or 0 end
    local powerValue, powerMax, powerToken = 50, 100, "MANA"
    UnitPower = function(unit) return unit == "player" and powerValue or 0 end
    UnitPowerMax = function(unit) return unit == "player" and powerMax or 0 end
    UnitPowerType = function(unit) return 0, unit == "player" and powerToken or nil end
    local now = 1000
    GetTime = function() return now end
    COMBATLOG_OBJECT_TYPE_PLAYER = 0x00000400

    -- Lua 5.1 has no bit library.
    bit = bit or {}
    function bit.band(a, b)
      local result, place = 0, 1
      while a > 0 and b > 0 do
        if a % 2 == 1 and b % 2 == 1 then result = result + place end
        a = math.floor(a / 2)
        b = math.floor(b / 2)
        place = place * 2
      end
      return result
    end

    -- ── Mock combat log payload.
    local payload = {}
    local callCount = 0
    function CombatLogGetCurrentEventInfo()
      callCount = callCount + 1
      return unpack(payload)
    end

    local function loadCombat()
      local chunk, err = loadstring(__combatSource, "@modules/combat/combat.lua")
      assert(chunk, err)
      chunk("RGX-Framework", RGX)
    end
    loadCombat()
    local Combat = _G.RGXCombat
    assert(Combat, "combat module did not register its global")
    Combat:Init()
    installAuraEvent()
    assert(not events.COMBAT_LOG_EVENT_UNFILTERED,
      "idle Init must not register the combat-log event")
    local demandProbe = Combat:OnKill(function() end)
    assert(events.COMBAT_LOG_EVENT_UNFILTERED,
      "first combat-log subscription must register the combat-log event")
    demandProbe()
    assert(not events.COMBAT_LOG_EVENT_UNFILTERED,
      "last combat-log unsubscribe must release the combat-log event")

    local checks = 0
    local function check(cond, msg)
      if not cond then error("CHECK FAILED: " .. msg, 2) end
      checks = checks + 1
    end

    local function setPayload(...)
      payload = { ... }
      callCount = 0
    end

    -- Base payload: 1 ts, 2 subEvent, 3 hideCaster, 4 sourceGUID,
    -- 5 sourceName, 6 sourceFlags, 7 sourceRaidFlags, 8 destGUID,
    -- 9 destName, 10 destFlags, 11 destRaidFlags, then subevent fields.
    -- The tail varargs sit in the final argument position so they expand.
    local function base(subEvent, sourceGUID, destGUID, ...)
      setPayload(0, subEvent, false, sourceGUID, "Source", 0x0400, 0,
                 destGUID, "Dest", 0x0400, 0, ...)
    end

    -- ── 1: heal payload — overheal reaches OnPlayerHealed, absorbed does not.
    local healed = {}
    Combat:OnPlayerHealed(function(amount, spellName, overheal)
      healed[#healed + 1] = { amount, spellName, overheal }
    end)

    Combat._inCombat = true
    base("SPELL_HEAL", "Healer-1", "Player-1234",
      1234, "Healing Wave", 1, 1000, 400, 50, false)
    events.COMBAT_LOG_EVENT_UNFILTERED()
    check(#healed == 1, "SPELL_HEAL to player must fire OnPlayerHealed once, got " .. #healed)
    check(healed[1][1] == 1000, "heal amount must be 1000, got " .. tostring(healed[1][1]))
    check(healed[1][2] == "Healing Wave", "heal spell name must pass through")
    check(healed[1][3] == 400,
      "overheal must be the overheal field (400), got " .. tostring(healed[1][3])
      .. " (the old code passed the absorbed amount here)")
    check(callCount == 1,
      "payload must be captured exactly once per event, got " .. callCount .. " calls")

    -- ── 2: spell damage to the player.
    local damaged = {}
    Combat:OnPlayerDamaged(function(amount, spellName)
      damaged[#damaged + 1] = { amount, spellName }
    end)
    base("SPELL_DAMAGE", "Boss-9", "Player-1234",
      555, "Fireball", 4, 250, 0, 2, 0, 10, false)
    events.COMBAT_LOG_EVENT_UNFILTERED()
    check(#damaged == 1 and damaged[1][1] == 250 and damaged[1][2] == "Fireball",
      "SPELL_DAMAGE must fire OnPlayerDamaged(250, Fireball)")
    check(callCount == 1, "damage dispatch must also capture the payload once, got " .. callCount)

    -- ── 3: swing damage to the player reads index 12 and reports Melee.
    base("SWING_DAMAGE", "Boss-9", "Player-1234",
      80, 0, 1, 0, 0, 5, false)
    events.COMBAT_LOG_EVENT_UNFILTERED()
    check(#damaged == 2 and damaged[2][1] == 80 and damaged[2][2] == "Melee",
      "SWING_DAMAGE must fire OnPlayerDamaged(80, Melee)")

    -- ── 4: damage to another unit never reaches player callbacks.
    base("SPELL_DAMAGE", "Boss-9", "Victim-7",
      555, "Fireball", 4, 999, 0, 2, 0, 10, false)
    events.COMBAT_LOG_EVENT_UNFILTERED()
    check(#damaged == 2, "damage to a non-player must not fire OnPlayerDamaged")

    -- ── 5: player crits fire OnCrit; player crit heals fire OnCritHeal.
    local crits, critHeals, critHealsReceived = {}, {}, {}
    Combat:OnCrit(function(amount, spellName, isSwing) crits[#crits + 1] = { amount, spellName, isSwing } end)
    Combat:OnCritHeal(function(amount, spellName) critHeals[#critHeals + 1] = { amount, spellName } end)
    Combat:OnCritHealReceived(function(amount, spellName, sourceName)
      critHealsReceived[#critHealsReceived + 1] = { amount, spellName, sourceName }
    end)
    base("SPELL_DAMAGE", "Player-1234", "Boss-9",
      555, "Pyroblast", 4, 3000, 0, 2, 0, 0, 10, true)
    events.COMBAT_LOG_EVENT_UNFILTERED()
    check(#crits == 1 and crits[1][1] == 3000 and crits[1][2] == "Pyroblast" and crits[1][3] == false,
      "player spell crit must fire OnCrit(3000, Pyroblast, false)")
    base("SWING_DAMAGE", "Player-1234", "Boss-9",
      900, 0, 1, 0, 0, 5, true)
    events.COMBAT_LOG_EVENT_UNFILTERED()
    check(#crits == 2 and crits[2][2] == "Melee" and crits[2][3] == true,
      "player swing crit must fire OnCrit(_, Melee, true)")
    base("SPELL_HEAL", "Player-1234", "Player-1234",
      1234, "Regrowth", 8, 2000, 0, 0, true)
    events.COMBAT_LOG_EVENT_UNFILTERED()
    check(#critHeals == 1 and critHeals[1][1] == 2000 and critHeals[1][2] == "Regrowth",
      "player critical heal must fire OnCritHeal(2000, Regrowth)")
    check(#critHealsReceived == 1 and critHealsReceived[1][1] == 2000
      and critHealsReceived[1][2] == "Regrowth" and critHealsReceived[1][3] == "Source",
      "a critical heal on the player must also fire OnCritHealReceived with amount, spell and source")

    -- ── 5b: received crit heals are destination-based and crit-only.
    base("SPELL_HEAL", "Healer-1", "Player-1234",
      1234, "Healing Wave", 1, 1000, 0, 0, false)
    events.COMBAT_LOG_EVENT_UNFILTERED()
    check(#critHealsReceived == 1, "a non-critical heal on the player must not fire OnCritHealReceived")
    base("SPELL_HEAL", "Healer-1", "Player-1234",
      1234, "Healing Wave", 1, 1500, 0, 0, true)
    events.COMBAT_LOG_EVENT_UNFILTERED()
    check(#critHealsReceived == 2 and critHealsReceived[2][1] == 1500
      and critHealsReceived[2][2] == "Healing Wave" and critHealsReceived[2][3] == "Source",
      "another healer's crit on the player must fire OnCritHealReceived")
    check(#critHeals == 1, "another healer's crit must not fire the outgoing OnCritHeal")
    base("SPELL_HEAL", "Healer-1", "Victim-7",
      1234, "Healing Wave", 1, 1500, 0, 0, true)
    events.COMBAT_LOG_EVENT_UNFILTERED()
    check(#critHealsReceived == 2, "a crit heal on another unit must not fire OnCritHealReceived")

    -- ── 5c: periodic crits and out-of-combat self-heals use the same callbacks.
    local critsBeforePeriodic = #crits
    base("SPELL_PERIODIC_DAMAGE", "Player-1234", "Boss-9",
      666, "Shadow Word: Pain", 32, 450, 0, 32, 0, 0, 10, true)
    events.COMBAT_LOG_EVENT_UNFILTERED()
    check(#crits == critsBeforePeriodic + 1 and crits[#crits][1] == 450
      and crits[#crits][2] == "Shadow Word: Pain" and crits[#crits][3] == false,
      "a player damage-over-time crit must fire OnCrit once")

    Combat._inCombat = false
    local outgoingBeforeDirect = #critHeals
    local receivedBeforeDirect = #critHealsReceived
    base("SPELL_HEAL", "Player-1234", "Player-1234",
      1234, "Flash Heal", 8, 1200, 0, 0, true)
    events.COMBAT_LOG_EVENT_UNFILTERED()
    check(#critHeals == outgoingBeforeDirect + 1 and #critHealsReceived == receivedBeforeDirect + 1,
      "a direct self-heal crit outside combat must fire outgoing and received callbacks")

    base("SPELL_PERIODIC_HEAL", "Player-1234", "Player-1234",
      1234, "Renew", 8, 600, 0, 0, true)
    events.COMBAT_LOG_EVENT_UNFILTERED()
    check(#critHeals == outgoingBeforeDirect + 2 and #critHealsReceived == receivedBeforeDirect + 2,
      "a heal-over-time self-crit outside combat must fire outgoing and received callbacks")
    Combat._inCombat = true

    -- ── 5d: encounter start carries the encounter payload.
    local encounterStarts = {}
    Combat:OnEncounterStart(function(encounterID, encounterName, difficultyID, groupSize)
      encounterStarts[#encounterStarts + 1] = { encounterID, encounterName, difficultyID, groupSize }
    end)
    check(type(events.ENCOUNTER_START) == "function", "Init must register ENCOUNTER_START")
    events.ENCOUNTER_START(nil, 1234, "Test Boss", 1, 5)
    check(#encounterStarts == 1 and encounterStarts[1][1] == 1234
      and encounterStarts[1][2] == "Test Boss" and encounterStarts[1][3] == 1
      and encounterStarts[1][4] == 5,
      "ENCOUNTER_START must fire OnEncounterStart with id, name, difficulty and group size")

    -- ── 5e: primary-resource crossings fire once across both power events.
    local capped, low = {}, {}
    Combat:OnResourceCapped(function() capped[#capped + 1] = true end)
    Combat:OnResourceLow(function(pct) low[#low + 1] = pct end)
    check(type(events.UNIT_POWER_UPDATE) == "function" and type(events.UNIT_POWER_FREQUENT) == "function",
      "Init must register both power-delivery events")

    events.UNIT_POWER_UPDATE(nil, "player", "MANA")
    check(#capped == 0 and #low == 0, "the initial mana snapshot must not emit a crossing")
    powerValue = 100
    events.UNIT_POWER_FREQUENT(nil, "player", "MANA")
    check(#capped == 1, "reaching full mana must fire ResourceCapped once")
    events.UNIT_POWER_FREQUENT(nil, "player", "MANA")
    events.UNIT_POWER_UPDATE(nil, "player", "MANA")
    check(#capped == 1, "duplicate full-mana events must not retrigger ResourceCapped")
    powerValue = 80
    events.UNIT_POWER_UPDATE(nil, "player", "MANA")
    powerValue = 100
    events.UNIT_POWER_UPDATE(nil, "player", "MANA")
    check(#capped == 2, "leaving and regaining full mana must re-arm ResourceCapped")
    powerValue = 10
    events.UNIT_POWER_FREQUENT(nil, "player", "MANA")
    check(#low == 1 and low[1] == 0.1, "dropping below 20% mana must fire ResourceLow with its fraction")
    events.UNIT_POWER_FREQUENT(nil, "player", "MANA")
    events.UNIT_POWER_UPDATE(nil, "player", "MANA")
    check(#low == 1, "duplicate low-mana events must not retrigger ResourceLow")
    powerValue = 50
    events.UNIT_POWER_UPDATE(nil, "player", "MANA")
    powerValue = 10
    events.UNIT_POWER_UPDATE(nil, "player", "MANA")
    check(#low == 2, "recovering and dropping again must re-arm ResourceLow")

    for _, token in ipairs({ "RAGE", "ENERGY" }) do
      local cappedBefore, lowBefore = #capped, #low
      powerToken, powerValue = token, 100
      events.UNIT_POWER_UPDATE(nil, "player", token)
      check(#capped == cappedBefore and #low == lowBefore,
        token .. " becoming primary must seed silently instead of inheriting mana state")
      powerValue = 50
      events.UNIT_POWER_FREQUENT(nil, "player", token)
      powerValue = 10
      events.UNIT_POWER_FREQUENT(nil, "player", token)
      check(#low == lowBefore + 1, token .. " must fire ResourceLow below 20%")
      powerValue = 50
      events.UNIT_POWER_UPDATE(nil, "player", token)
      powerValue = 100
      events.UNIT_POWER_UPDATE(nil, "player", token)
      check(#capped == cappedBefore + 1, token .. " must fire ResourceCapped at 100%")
    end
    powerValue = 100
    local cappedBeforeOtherUnit, lowBeforeOtherUnit = #capped, #low
    events.UNIT_POWER_UPDATE(nil, "party1", "MANA")
    check(#capped == cappedBeforeOtherUnit and #low == lowBeforeOtherUnit,
      "another unit's power event must not trigger player callbacks")

    -- ── 5f: restricted health/power never reaches comparison or arithmetic.
    local lowHealth, execute = {}, {}
    Combat:OnLowHealth(function() lowHealth[#lowHealth + 1] = true end)
    Combat:OnExecuteWindow(function() execute[#execute + 1] = true end)
    healthValue.player = 30
    events.UNIT_HEALTH(nil, "player")
    healthValue.target = 10
    events.UNIT_HEALTH(nil, "target")
    check(#lowHealth == 1 and #execute == 1,
      "readable health values must retain low-health and execute callbacks")

    local restrictedOperations = 0
    local function RestrictedOperation()
      restrictedOperations = restrictedOperations + 1
      error("restricted numeric operation")
    end
    local restrictedNumber = setmetatable({ mockSecret = true }, {
      __div = RestrictedOperation,
      __le = RestrictedOperation,
      __lt = RestrictedOperation,
    })

    healthValue.player = restrictedNumber
    events.UNIT_HEALTH(nil, "player")
    healthValue.player = 30
    healthMax.player = restrictedNumber
    events.UNIT_HEALTH(nil, "player")
    healthValue.target = restrictedNumber
    healthMax.target = 100
    events.UNIT_HEALTH(nil, "target")
    healthValue.target = 10
    healthMax.target = restrictedNumber
    events.UNIT_HEALTH(nil, "target")
    check(#lowHealth == 1 and #execute == 1 and restrictedOperations == 0,
      "secret current/max health must exit before comparison or division without callbacks")

    healthValue.player = 50
    healthMax.player = 100
    events.UNIT_HEALTH(nil, "player")
    healthValue.player = 30
    events.UNIT_HEALTH(nil, "player")
    healthValue.target = 50
    healthMax.target = 100
    events.UNIT_HEALTH(nil, "target")
    healthValue.target = 10
    events.UNIT_HEALTH(nil, "target")
    check(#lowHealth == 2 and #execute == 2 and restrictedOperations == 0,
      "health callbacks must resume after readable values return")

    local cappedBeforeRestricted, lowBeforeRestricted = #capped, #low
    powerValue = restrictedNumber
    events.UNIT_POWER_UPDATE(nil, "player", "ENERGY")
    powerValue = 100
    powerMax = restrictedNumber
    events.UNIT_POWER_FREQUENT(nil, "player", "ENERGY")
    check(#capped == cappedBeforeRestricted and #low == lowBeforeRestricted and restrictedOperations == 0,
      "secret current/max power must exit before comparison or division without callbacks")

    powerMax = 100
    powerValue = 50
    events.UNIT_POWER_UPDATE(nil, "player", "ENERGY")
    powerValue = 10
    events.UNIT_POWER_UPDATE(nil, "player", "ENERGY")
    check(#capped == cappedBeforeRestricted and #low == lowBeforeRestricted + 1 and restrictedOperations == 0,
      "power callbacks must resume after readable values return")

    -- ── 5b: incoming crit heal and encounter start (#147).
    local incoming = {}
    Combat:OnCritHealReceived(function(amount, spellName, sourceName)
      incoming[#incoming + 1] = { amount, spellName, sourceName }
    end)
    base("SPELL_HEAL", "Healer-1", "Player-1234",
      1234, "Regrowth", 8, 2000, 0, 0, true)
    events.COMBAT_LOG_EVENT_UNFILTERED()
    check(#incoming == 1, "incoming critical heal must fire OnCritHealReceived once, got " .. #incoming)
    check(incoming[1] and incoming[1][1] == 2000 and incoming[1][2] == "Regrowth",
      "incoming critical heal must report amount and spell name")
    check(incoming[1] and incoming[1][3] == "Source",
      "incoming critical heal must report the source name")

    local starts = {}
    Combat:OnEncounterStart(function(id, name, diff, size)
      starts[#starts + 1] = { id, name, diff, size }
    end)
    events.ENCOUNTER_START(nil, 2902, "Vexie", 16, 20)
    check(#starts == 1 and starts[1][1] == 2902 and starts[1][2] == "Vexie"
      and starts[1][3] == 16 and starts[1][4] == 20,
      "ENCOUNTER_START must fire OnEncounterStart with the full payload")

    -- ── 6: killing blow by the player fires OnKill with the victim info.
    local kills = {}
    Combat:OnKill(function(name, guid, isPlayer) kills[#kills + 1] = { name, guid, isPlayer } end)
    base("UNIT_DIED", "Player-1234", "Victim-7")
    events.COMBAT_LOG_EVENT_UNFILTERED()
    check(#kills == 1 and kills[1][2] == "Victim-7" and kills[1][3] == true,
      "player UNIT_DIED must fire OnKill with the victim guid and player flag; got "
      .. tostring(kills[1] and kills[1][2]) .. "/" .. tostring(kills[1] and kills[1][3]))

    -- ── 7: direct UNIT_DIED uses the accessible roster cache and never duplicates self death.
    local groupDeaths = {}
    Combat:OnGroupMemberDied(function(name, guid, groupType)
      groupDeaths[#groupDeaths + 1] = { name, guid, groupType }
    end)
    events.GROUP_ROSTER_UPDATE()
    events.UNIT_DIED(nil, "Player-party")
    events.UNIT_DIED(nil, "Player-raid")
    check(#groupDeaths == 2, "party and raid deaths must each fire once, got " .. #groupDeaths)
    check(groupDeaths[1][1] == "PartyMate" and groupDeaths[1][3] == "party",
      "party death must preserve name and party classification")
    check(groupDeaths[2][1] == "RaidMate" and groupDeaths[2][3] == "raid",
      "raid death must preserve name and raid classification")
    events.UNIT_DIED(nil, "Player-1234")
    events.UNIT_DIED(nil, "Player-unknown")
    events.UNIT_DIED(nil, "secret")
    check(#groupDeaths == 2, "self, unknown and restricted GUIDs must not fire group death")
    local extraDeath = 0
    local unsubscribeDeath = Combat:OnGroupMemberDied(function() extraDeath = extraDeath + 1 end)
    unsubscribeDeath()
    events.UNIT_DIED(nil, "Player-party")
    check(extraDeath == 0, "unsubscribed group-death callbacks must stay removed")
    check(#groupDeaths == 3, "the remaining group-death subscriber must still fire")

    -- ── 8: recognized player/pet casts correlate with exactly one target interruption.
    local interrupts = {}
    Combat:OnInterrupt(function(spellID, unit) interrupts[#interrupts + 1] = { spellID, unit } end)
    events.UNIT_SPELLCAST_SUCCEEDED(nil, "player", "cast-1", 2139)
    events.UNIT_SPELLCAST_INTERRUPTED(nil, "target", "Fireball", 777, "Player-1234")
    check(#interrupts == 1 and interrupts[1][1] == 2139 and interrupts[1][2] == "target",
      "a recognized player interrupt must fire once with spell and target")
    events.UNIT_SPELLCAST_INTERRUPTED(nil, "target", "Fireball", 777, "Player-1234")
    check(#interrupts == 1, "the same interruption must not fire twice")
    events.UNIT_SPELLCAST_SUCCEEDED(nil, "player", "cast-2", 2139)
    events.UNIT_SPELLCAST_INTERRUPTED(nil, "target", "Fireball", 777, "Enemy-source")
    check(#interrupts == 1, "a mismatched interruptedBy GUID must reject the event")
    events.UNIT_SPELLCAST_SUCCEEDED(nil, "pet", "cast-3", 19647)
    events.UNIT_SPELLCAST_CHANNEL_STOP(nil, "focus", "Channel", 778, "Player-pet")
    check(#interrupts == 2 and interrupts[2][1] == 19647 and interrupts[2][2] == "focus",
      "a pet interrupt must stop a matching channel")
    events.UNIT_SPELLCAST_SUCCEEDED(nil, "player", "cast-4", 1953)
    events.UNIT_SPELLCAST_INTERRUPTED(nil, "target", "Fireball", 777, "Player-1234")
    check(#interrupts == 2, "an unrelated spell cast must not count as an interrupt")
    now = now + 1
    events.UNIT_SPELLCAST_SUCCEEDED(nil, "player", "cast-5", 2139)
    now = now + 1
    events.UNIT_SPELLCAST_INTERRUPTED(nil, "target", "Fireball", 777, "Player-1234")
    check(#interrupts == 2, "an interruption outside the correlation window must not fire")
    events.UNIT_SPELLCAST_SUCCEEDED(nil, "player", "cast-6", 2139)
    events.UNIT_SPELLCAST_INTERRUPTED(nil, "target", "Fireball", 777, "secret")
    check(#interrupts == 3, "an inaccessible interruptedBy value must not be compared or block the valid recent cast")

    -- ── 9: Bloodlust and Power Infusion are false-to-true aura transitions only.
    local lusts, infusions = {}, 0
    Combat:OnBloodlust(function(spellID) lusts[#lusts + 1] = spellID end)
    Combat:OnPowerInfusion(function() infusions = infusions + 1 end)
    auraState[2825] = true
    events.UNIT_AURA()
    events.UNIT_AURA()
    check(#lusts == 1 and lusts[1] == 2825, "Bloodlust must fire once with its spell ID")
    auraState[2825] = nil
    events.UNIT_AURA()
    auraState[57724] = true
    events.UNIT_AURA()
    check(#lusts == 2 and lusts[2] == 57724, "the Sated fallback must re-arm after the aura clears")
    auraState[2825] = true
    events.UNIT_AURA()
    check(#lusts == 2, "switching between matching auras must not duplicate one continuous Bloodlust state")
    auraState[57724] = nil
    auraState[2825] = nil
    events.UNIT_AURA()
    auraState[10060] = true
    events.UNIT_AURA()
    events.UNIT_AURA()
    check(infusions == 1, "Power Infusion must fire once per application")
    auraState[10060] = nil
    events.UNIT_AURA()
    auraState[10060] = true
    events.UNIT_AURA()
    check(infusions == 2, "Power Infusion must re-arm after it clears")

    -- ── 10: an aura already active at initialization seeds silently.
    events = {}
    registrations = {}
    auraState = { [10060] = true }
    loadCombat()
    Combat = _G.RGXCombat
    Combat:Init()
    installAuraEvent()
    local historicalInfusions = 0
    Combat:OnPowerInfusion(function() historicalInfusions = historicalInfusions + 1 end)
    events.UNIT_AURA()
    check(historicalInfusions == 0, "an aura present during initialization must not emit a historical gain")

    _G.__rgxCombatCheckCount = checks
    _G.__rgxCombatTestResult = string.format(
      "COMBAT RUNTIME OK  combat log, aura transitions, group deaths, single capture (%d checks, Lua %s)",
      checks, tostring(_VERSION))
  `);

  const count = lua.ctx.__rgxCombatCheckCount ?? 0;
  if (count < 12) throw new Error(`combat harness ran too few checks: ${count}`);
  console.log(lua.ctx.__rgxCombatTestResult);
} finally {
  lua.global.close();
}

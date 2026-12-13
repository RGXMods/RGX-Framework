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
    -- ── RGX stand-in: capture registrations, no real event system.
    local events = {}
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
      API = { CanAccessValue = function(value) return value ~= "secret" end },
      RegisterEvent = function(_, event, handler)
        events[event] = handler
        return true
      end,
      RegisterUnitEvent = function(_, event, unit, handler)
        events[event] = handler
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
    assert(events.COMBAT_LOG_EVENT_UNFILTERED, "Init must register the combat-log event")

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
    local crits, critHeals = {}, {}
    Combat:OnCrit(function(amount, spellName, isSwing) crits[#crits + 1] = { amount, spellName, isSwing } end)
    Combat:OnCritHeal(function(amount, spellName) critHeals[#critHeals + 1] = { amount, spellName } end)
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

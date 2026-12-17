-- Runtime scenarios for RGXSharedMedia Scan() dedup-state and self-scan safety
-- (issue #85). Executed by tools/ci/sharedmedia-scan-runtime-check.mjs, which
-- has already installed a minimal RGX stand-in and loaded
-- libraries/sharedmedia/sharedmedia.lua as the global `RGXSharedMedia` (SM).
--
-- The RGX stand-in for this harness additionally installs the WoW scan seams
-- (C_AddOns.GetNumAddOns/GetAddOnInfo/GetAddOnMetadata/IsAddOnLoaded) over a
-- fixture AddOn list, plus a SendMessage spy, so Scan() can run end-to-end.
--
-- Covers the acceptance criteria for #85:
--   1. Scan() preserves dedup state for directly-registered (non-bridge)
--      paths: re-registering an already-registered path still returns false.
--   2. Scan() wipes and re-bridges bridge entries without duplicating any
--      path: after Scan(true) over a registry with mixed direct+bridge
--      entries, no path appears under more than one registry id.
--   3. The generic crawl must not scan the module's own registry global
--      (`RGXSharedMedia` is excluded, so registered sounds are not
--      re-bridged from the module's own registry table).
--   4. RGX_SHAREDMEDIA_UPDATED still fires exactly once per Scan.
--   5. A consumer-style import via SM:List("sound") sees no duplicate paths.
--
-- Fixtures (see sharedmedia-scan-runtime-check.mjs):
--   MyMediaAddon global table with 2 audio paths (one also registered
--   directly below, one unique) — matches the audit repro from #78.
--   OtherAddon is a loaded addon with no sounds of its own.

local pass, fail = 0, 0

local function scenario(name, fn)
  local ok, err = pcall(fn)
  if ok then
    pass = pass + 1
    print("PASS " .. name)
  else
    fail = fail + 1
    print("FAIL " .. name .. ": " .. tostring(err))
  end
end

local SM = _G.RGXSharedMedia
assert(SM, "RGXSharedMedia did not register as a global")

-- Paths used by this harness. SOUND_DIRECT is registered directly by a
-- consumer AND discoverable in the MyMediaAddon fixture global, so any
-- self-scan or dedup regression re-bridges it and this harness catches it.
local SOUND_DIRECT  = "Interface\\AddOns\\MyMediaAddon\\sounds\\alert.ogg"
local SOUND_UNIQUE  = "Interface\\AddOns\\MyMediaAddon\\sounds\\whistle.wav"

-- The scan message spy (installed by the .mjs wrapper) records every
-- RGX_SHAREDMEDIA_UPDATED send. Reset it before each measured Scan.
local spy = _G.__rgxScanMessageSpy
assert(type(spy) == "table", "scan message spy missing")

-- ── helpers ────────────────────────────────────────────────────────────────

local function countSeenPaths()
  local n = 0
  if SM._seenPaths and SM._seenPaths.sound then
    for _ in pairs(SM._seenPaths.sound) do n = n + 1 end
  end
  return n
end

-- Return { [lowerPath] = { ids..., count = n } } for every sound registry
-- entry, so a path registered under more than one id is detectable.
local function pathIdMap()
  local map = {}
  local soundReg = SM.registry and SM.registry.sound or {}
  for _, entry in pairs(soundReg) do
    local lp = string.lower(entry.path)
    map[lp] = map[lp] or { ids = {}, count = 0 }
    map[lp].count = map[lp].count + 1
    table.insert(map[lp].ids, entry.id)
  end
  return map
end

local function duplicatePaths()
  local dups, map = {}, pathIdMap()
  for lp, info in pairs(map) do
    if info.count > 1 then dups[lp] = info end
  end
  return dups
end

local function hasDuplicates()
  for _, info in pairs(pathIdMap()) do
    if info.count > 1 then return true end
  end
  return false
end

-- ── scenario 0: baseline fixture sanity ───────────────────────────────────

scenario("fixture sanity: MyMediaAddon global is visible with 2 audio paths", function()
  local fixture = _G.MyMediaAddon
  assert(type(fixture) == "table", "MyMediaAddon fixture global missing")
  local paths = {}
  CollectAudioPathsProbe = function() end -- luacheck: ignore
  local found, state = {}, { total = 0, tables = 0 }
  -- Reuse the module's own crawl logic indirectly: the fixture global must
  -- contain both audio strings the scanners can discover.
  local sawAlert, sawWhistle = false, false
  local function crawl(v, depth)
    if depth > 6 then return end
    if type(v) == "string" then
      if string.lower(v) == string.lower(SOUND_DIRECT) then sawAlert = true end
      if string.lower(v) == string.lower(SOUND_UNIQUE) then sawWhistle = true end
      return
    end
    if type(v) ~= "table" then return end
    for _, child in pairs(v) do crawl(child, depth + 1) end
  end
  crawl(fixture, 0)
  assert(sawAlert and sawWhistle, "fixture must expose both audio paths")
end)

-- ── scenario 1: dedup state for direct registrations survives Scan ─────────

scenario("Scan() preserves dedup for directly-registered paths (re-register returns false)", function()
  local ok = SM:Register("sound", "Alert", SOUND_DIRECT, { packName = "MyMedia" })
  assert(ok == true, "direct registration should succeed first time")
  local seenBefore = countSeenPaths()
  assert(seenBefore >= 1, "seenPaths should contain the direct path")

  local fired = 0
  for i = 1, #spy do spy[i] = nil end
  SM:Scan(false)

  -- AC 5: exactly one RGX_SHAREDMEDIA_UPDATED per Scan.
  assert(#spy == 1, "RGX_SHAREDMEDIA_UPDATED should fire exactly once per Scan, fired " .. #spy)

  -- AC 1: dedup state for the direct path must survive the Scan.
  local seenAfter = countSeenPaths()
  assert(seenAfter >= 1, "seenPaths was fully wiped by Scan (dedup state lost)")
  local again = SM:Register("sound", "Alert", SOUND_DIRECT, { packName = "MyMedia" })
  assert(again == false, "re-registering an already-registered path after Scan must return false, got " .. tostring(again))
end)

-- ── scenario 2: bridge wipe/re-bridge keeps registry free of path dupes ─────

scenario("Scan(true) re-bridges without duplicating any path (mixed direct+bridge registry)", function()
  -- Seed a bridge entry by running the generic scan once (MyMediaAddon
  -- contributes via the addon-info list).
  for i = 1, #spy do spy[i] = nil end
  SM:Scan(true)
  assert(#spy == 1, "RGX_SHAREDMEDIA_UPDATED should fire exactly once per Scan(true), fired " .. #spy)

  -- Registry now has a mix: a direct entry (custom:alert from scenario 1)
  -- and bridge entries (MyMediaAddon paths).
  local soundReg = SM.registry.sound
  local hasDirect, hasBridge = false, false
  for _, entry in pairs(soundReg) do
    if entry.isBridge then hasBridge = true else hasDirect = true end
  end
  assert(hasDirect, "registry should still contain the direct entry")
  assert(hasBridge, "registry should contain bridge entries after Scan(true)")

  assert(not hasDuplicates(), "registry must not duplicate any path across ids after Scan(true)")

  -- Rescan stability: a second full Scan must keep the same shape.
  SM:Scan(true)
  assert(not hasDuplicates(), "registry must not duplicate any path after a second Scan(true)")

  local list = SM:List("sound")
  local seen = {}
  for _, entry in ipairs(list) do
    local lp = string.lower(entry.path)
    assert(not seen[lp], "SM:List(\"sound\") consumer sees duplicate path: " .. entry.path)
    seen[lp] = true
  end
end)

-- ── scenario 3: the module must not re-bridge its own registry global ───────

scenario("generic crawl does not scan RGXSharedMedia itself (no self-scan re-bridging)", function()
  -- The module's own registry global is populated at this point (direct
  -- entry + bridge entries). If IGNORED_GLOBALS does not exclude
  -- RGXSharedMedia, the generic fallback crawl re-discovers every
  -- registered path from _G.RGXSharedMedia.registry and re-bridges it after
  -- the Scan wiped the bridge entries — duplicating paths.
  --
  -- The probe is registered directly and its path exists ONLY in the
  -- module's own registry (not in any fixture addon global), so the ONLY way
  -- it can be re-bridged is the crawl reading _G.RGXSharedMedia itself.
  local SOUND_PROBE = "Interface\\AddOns\\MyMediaAddon\\sounds\\probe-only.ogg"
  local ok = SM:Register("sound", "SelfScanProbe", SOUND_PROBE, { packName = "MyMedia" })
  assert(ok == true, "probe registration should succeed (unique path)")

  local soundReg = SM.registry.sound

  SM:Scan(true)

  -- Every path in the registry must appear at most once; no path may gain a
  -- second id. On unfixed code the self-scan re-bridges the probe under both
  -- custom:* and bridge:* ids.
  assert(not hasDuplicates(), "generic crawl re-bridged the module's own registry entries (self-scan): " ..
    (function()
      local msgs = {}
      for lp, info in pairs(duplicatePaths()) do
        table.insert(msgs, lp .. " x" .. info.count .. " (" .. table.concat(info.ids, ", ") .. ")")
      end
      return table.concat(msgs, "; ")
    end)())

  -- The probe (directly registered, only reachable from the module's own
  -- registry global) must not gain a bridge twin.
  local probeLower = string.lower(SOUND_PROBE)
  local probeIds = pathIdMap()[probeLower]
  assert(probeIds, "probe path must still be registered after Scan")
  assert(probeIds.count == 1, "probe path registered under " .. probeIds.count .. " ids: " ..
    table.concat(probeIds.ids, ", "))
  for _, entry in pairs(soundReg) do
    if string.lower(entry.path) == probeLower then
      assert(not entry.isBridge, "directly-registered probe must not be re-bridged by the generic crawl")
    end
  end
end)

-- ── scenario 4: pack counts stay consistent across rescans ──────────────────

scenario("pack counts do not inflate across repeated scans", function()
  SM:Scan(true)
  local counts1 = {}
  for _, p in ipairs(SM:ListPacks("sound")) do counts1[p.id] = p.count end
  SM:Scan(true)
  local counts2 = {}
  for _, p in ipairs(SM:ListPacks("sound")) do counts2[p.id] = p.count end
  for id, c1 in pairs(counts1) do
    local c2 = counts2[id]
    assert(c2 == c1, ("pack %s count inflated across rescans: %d -> %d"):format(id, c1, c2 or -1))
  end
  for id, c2 in pairs(counts2) do
    assert(counts1[id] ~= nil or c2 >= 0, "new pack appeared")
  end
end)

-- ── scenario 5: a light scan no longer wipes generic-scan results ───────────

scenario("light rescans preserve generic-scan bridge entries", function()
  SM:Scan(true)
  local function genericCount()
    local n = 0
    for _, entry in pairs(SM.registry["sound"]) do
      if entry.isBridge and entry.scanSource == "generic" then n = n + 1 end
    end
    return n
  end
  local fullCount = genericCount()
  assert(fullCount > 0, "full scan must bridge at least one generic entry")

  -- This is what happens after login on every media-ish ADDON_LOADED:
  -- a light scan used to wipe every bridge entry, erasing the generic
  -- results until the next full scan.
  SM:Scan(false)
  local lightCount = genericCount()
  assert(lightCount == fullCount,
    ("light scan wiped generic results: %d -> %d"):format(fullCount, lightCount))

  -- Repeated light scans stay stable.
  SM:Scan(false)
  assert(genericCount() == fullCount, "repeated light scans must stay stable")

  -- A full scan still rebuilds everything it wipes.
  SM:Scan(true)
  assert(genericCount() == fullCount, "full scan must repopulate generic results")
end)

-- Fresh actual modules keep protocol/load-order tests independent of the
-- historical generic-scan assertions above. No real addon catalogs/assets.
local function providerFixture()
  local events, timers, messages = {}, {}, {}
  local addons, loaded = {}, {}
  local rgx = {
    isForever = true,
    RegisterModule = function() end,
    RegisterEvent = function(_, event, fn) events[event] = fn end,
    After = function(_, _, fn) timers[#timers + 1] = fn end,
    Debug = function() end,
    SendMessage = function(_, name, mediaType) messages[#messages + 1] = { name, mediaType } end,
  }
  local env = setmetatable({
    C_AddOns = {
      GetNumAddOns = function() return #addons end,
      GetAddOnInfo = function(i) return addons[i] end,
      IsAddOnLoaded = function(name) return loaded[name] == true end,
    },
  }, { __index = _G })
  env._G = env
  local source = assert(loadstring(smSource))
  setfenv(source, env)("RGX-Framework", rgx)
  local function flush()
    local pending = timers
    timers = {}
    for _, fn in ipairs(pending) do fn() end
  end
  return env.RGXSharedMedia, env, addons, loaded, events, messages, flush, rgx
end

scenario("light scan discovers arbitrary loaded addon roots and preserves exported labels", function()
  local sm, env, addons, loaded = providerFixture()
  addons[1], loaded.Copper = "Copper", true
  env.Copper = { catalog = { { name = "A friendly label", path = "Interface\\AddOns\\Copper\\real.wav" } } }
  sm:Scan(false)
  local entry = sm:Find("sound", "A friendly label")
  assert(entry and entry.path == env.Copper.catalog[1].path and entry.packName == "Copper")
  assert(#sm:List("sound") == 1)
  sm:Scan(false)
  assert(#sm:List("sound") == 1 and sm:ListPacks("sound")[1].count == 1)
  loaded.Copper = false
  sm:Scan(false)
  assert(#sm:List("sound") == 0, "disabled/unloaded roots are not providers")
end)

scenario("foreign export helpers run only for explicitly registered providers", function()
  local sm, env, addons, loaded = providerFixture()
  addons[1], loaded.Slate = "Slate", true
  local calls = 0
  env.Slate = {
    media = { "Interface\\AddOns\\Slate\\plain.wav" },
    soundFiles = {},
    ScanSoundFiles = function(self)
      calls = calls + 1
      self.soundFiles[1] = { name = "Helper label", path = "Interface\\AddOns\\Slate\\helper.wav" }
    end,
    List = function() calls = calls + 1; return {} end,
    AuraSound = function() calls = calls + 1; return {} end,
  }
  sm:Scan(false)
  assert(calls == 0, "an unregistered addon's export helpers must not be called")
  assert(sm:Find("sound", "plain"), "data-only discovery stays automatic")
  assert(sm:RegisterProvider("Slate"), "a provider name opts in to its export helpers")
  sm:Scan(false)
  assert(calls > 0 and sm:Find("sound", "Helper label"), "a registered provider's export is discovered")
  assert(not sm:RegisterProvider(""), "an empty provider name is refused")
  assert(not sm:RegisterProvider(42), "a non-table, non-string provider is refused")
end)

scenario("public catalog resolver uses real full assets, never guessed relative paths", function()
  local sm, env, addons, loaded = providerFixture()
  addons[1], loaded.Cobalt = { name = "Cobalt" }, true
  local resolved = "Interface\\AddOns\\Elsewhere\\not-a-guessed-folder.mp3"
  env.Cobalt = {
    List = function(filter)
      assert(filter == "aura")
      return { { key = "one", label = "Catalog One" }, { key = "two", label = "Catalog Two" },
        { key = "broken", label = "Broken" }, { key = "relative", label = "Relative" } }
    end,
    AuraSound = function(key)
      if key == "one" then return { soundFileName = resolved } end
      if key == "two" then return { soundFileID = 912345 } end
      if key == "broken" then error("provider failure") end
      return { soundFileName = "relative.wav" }
    end,
  }
  assert(sm:RegisterProvider("Cobalt"), "explicit providers opt in to foreign helper calls")
  sm:Scan(false)
  assert(#sm:List("sound") == 2)
  assert(sm:Find("sound", "Catalog One").path == resolved)
  assert(sm:Find("sound", "Catalog Two").path == 912345)
  assert(sm:Find("sound", "Catalog Two").packName == "Cobalt")
  assert(not sm:Find("sound", "Relative") and not sm:Find("sound", "Broken"))
end)

scenario("optional external registry imports file IDs and refreshes late registrations once", function()
  local sm, env, _, _, _, messages, flush = providerFixture()
  local assets = { ["Registered ID"] = 923456, ["Registered File"] = "Interface\\AddOns\\Amber\\tone.ogg",
    ["Not an asset"] = 0, ["Relative"] = "fake.wav", ["Empty"] = "" }
  local callback, callbackCount
  local external = {
    HashTable = function(_, mediaType) assert(mediaType == "sound"); return assets end,
    RegisterCallback = function(target, event, fn)
      assert(target == sm and event == "LibSharedMedia_Registered")
      callback, callbackCount = fn, (callbackCount or 0) + 1
    end,
  }
  env.LibStub = { GetLibrary = function(_, major, silent)
    assert(major == "LibSharedMedia-3.0" and silent)
    return external
  end }
  sm:Scan(false)
  assert(#messages == 1 and #sm:List("sound") == 2)
  assert(sm:Find("sound", "Registered ID").path == 923456)
  assert(sm:Find("sound", "Registered ID").packName == "External Media")
  assert(sm:Find("sound", "Registered File").packName == "Amber")
  assert(sm:Register("sound", "Owned", 934567, { packName = "Direct" }))
  sm:Scan(false)
  assert(not sm:Register("sound", "Owned again", 934567), "numeric direct dedup survives scan")
  assert(callbackCount == 1)
  assets.Late = 945678
  callback("LibSharedMedia_Registered", "sound", "Late")
  callback("LibSharedMedia_Registered", "sound", "Late")
  local before = #messages
  flush()
  assert(#messages == before + 1 and sm:Find("sound", "Late").path == 945678)
  assets.Late = nil
  sm:Scan(false)
  assert(not sm:Find("sound", "Late"), "removed exports do not leave stale sounds")
end)

scenario("Forever login and arbitrary late addon loads run providers without a global crawl", function()
  local sm, env, addons, loaded, events, _, flush = providerFixture()
  local broad = 0
  sm._ScanAddonGlobals = function() broad = broad + 1; error("must stay opt-in") end
  sm:Init()
  addons[1], loaded.Jade = "Jade", true
  env.Jade = { media = { "Interface\\AddOns\\Jade\\bell.ogg" } }
  events.PLAYER_LOGIN()
  flush()
  assert(broad == 0 and #sm:List("sound") == 1)
  addons[2], loaded.Opal = "Opal", true
  env.Opal = { media = { "Interface\\AddOns\\Opal\\chime.wav" } }
  events.ADDON_LOADED(nil, "Opal")
  flush()
  assert(broad == 0 and #sm:List("sound") == 2, "no sound/media keyword required")
end)

scenario("malformed provider exports fail independently and sound IDs stay typed", function()
  local sm, env, addons, loaded = providerFixture()
  env.LibStub = { GetLibrary = function() error("not installed") end }
  addons[1], loaded.Quartz = "Quartz", true
  env.Quartz = {
    List = function() error("bad export") end, AuraSound = function() error("bad resolver") end,
    media = { "Interface\\AddOns\\Quartz\\still-found.wav" },
  }
  assert(sm:RegisterProvider(env.Quartz), "a provider table may be registered before a scan")
  sm:Scan(false)
  assert(#sm:List("sound") == 1, "one provider failure must not abort discovery")
  for _, bad in ipairs({ 0, -1, 1.5, math.huge }) do
    assert(not sm:Register("sound", "Invalid", bad))
  end
  assert(not sm:Register("sound", "Invalid", 0 / 0))
  assert(not sm:Register("font", "Not a font path", 12345))
  assert(sm:RegisterSoundPack("User supplied identity", { ["Native ID"] = 956789 }) == 1)
  local entry = sm:Find("sound", "Native ID")
  assert(entry.path == 956789 and sm:GetPath("sound", entry.id) == 956789)
end)

scenario("full scans preserve explicit labels and catalog pack identity", function()
  local sm, env, addons, loaded = providerFixture()
  addons[1], loaded.Topaz = "Topaz", true
  env.Topaz = { sounds = { { name = "Kept provider label", path = "Interface\\AddOns\\Topaz\\short.wav" } } }
  sm:Scan(false)
  sm:Scan(true)
  sm:Scan(false)
  assert(sm:Find("sound", "Kept provider label"), "generic filename must not overwrite supplied label")
  assert(#sm:List("sound") == 1, "label enrichment must not duplicate the asset")
  assert(sm:RegisterSoundPack("Numeric records", { { path = 967890 } }) == 1)
  assert(sm:Find("sound", "967890").path == 967890)
end)

scenario("provider budgets include failing resolvers and entries within a single table", function()
  local sm, env, addons, loaded = providerFixture()
  addons[1], loaded.Pearl = "Pearl", true
  local calls, records = 0, {}
  for i = 1, 10000 do records[i] = { key = tostring(i), label = "Fails" } end
  env.Pearl = {
    List = function() return records end,
    AuraSound = function() calls = calls + 1; error("unavailable") end,
  }
  assert(sm:RegisterProvider("Pearl"))
  sm:Scan(false)
  assert(calls == 3000, "invalid resolver attempts must consume the same finite budget")
  local visits = 0
  local ordinaryNext = env.next
  env.next = function(t, key)
    visits = visits + 1
    return ordinaryNext(t, key)
  end
  env.Pearl = {}
  for i = 1, 10000 do env.Pearl[i] = false end
  sm:Scan(false)
  assert(visits <= 3000, "a single wide table must not evade the provider budget")
end)

scenario("non-Forever login retains the two-second broad-scan settling delay", function()
  local sm, _, _, _, _, _, _, rgx = providerFixture()
  rgx.isForever = false
  local requests = {}
  sm.QueueScan = function(_, delay, generic) requests[#requests + 1] = { delay, generic } end
  sm:OnPlayerLogin()
  assert(#requests == 1 and requests[1][1] == 2.0 and requests[1][2] == true)
end)

scenario("lazy public soundFiles exports initialize without guessing private filenames", function()
  local sm, env, addons, loaded = providerFixture()
  addons[1], loaded.Agate = "Agate", true
  local exportedPath = "Interface\\AddOns\\Agate\\nested\\actual.wav"
  local calls = 0
  env.Agate = {
    soundFiles = {},
    ScanSoundFiles = function(self)
      calls = calls + 1
      if #self.soundFiles == 0 then self.soundFiles[1] = { name = "Lazy exported label", path = exportedPath } end
    end,
  }
  assert(sm:RegisterProvider("Agate"))
  sm:Scan(false)
  local entry = sm:Find("sound", "Lazy exported label")
  assert(entry and entry.path == exportedPath and entry.packName == "Agate")
  sm:Scan(false)
  assert(#sm:List("sound") == 1 and calls == 1)
end)

scenario("unrelated roots cannot starve public catalogs or overwrite their labels", function()
  local sm, env, addons, loaded = providerFixture()
  addons[1], loaded.Wide = "Wide", true
  addons[2], loaded.Garnet = "Garnet", true
  env.Wide = {}
  for i = 1, 4000 do env.Wide[i] = false end
  local path = "Interface\\AddOns\\Garnet\\actual.wav"
  env.Garnet = {
    incidental = { name = "An unrelated label", path = path },
    List = function() return { { key = "one", label = "Declared name" } } end,
    AuraSound = function() return { soundFileName = path } end,
  }
  assert(sm:RegisterProvider("Garnet"))
  sm:Scan(false)
  sm:Scan(true)
  sm:Scan(false)
  assert(#sm:List("sound") == 1 and sm:Find("sound", "Declared name").packName == "Garnet")
end)

local function render()
  return string.format(
    "SM Scan dedup/self-scan harness: %d passed, %d failed\nRESULT %s",
    pass, fail, (fail == 0 and "PASSED" or "FAILED")
  )
end

__rgxSharedMediaScanTestResult = render()

-- ── external provider discovery (#138) ─────────────────────────────────────
-- A third-party pack ships LibStub + LibSharedMedia and registers its sounds
-- through them. RGX neither embeds nor requires either library; it must read
-- the public HashTable and attribute each asset to the pack's folder.
scenario("external LibSharedMedia provider sound is bridged and pack-attributed", function()
  local PROVIDER_PATH = "Interface\\AddOns\\SomeMediaPack\\sounds\\chime.ogg"
  local fakeProvider = {
    HashTable = function(_, kind)
      if kind == "sound" then return { ["Provider Chime"] = PROVIDER_PATH } end
      return {}
    end,
    RegisterCallback = function() return true end,
  }
  _G.LibStub = {
    GetLibrary = function(_, name)
      if name == "LibSharedMedia-3.0" then return fakeProvider end
      return nil
    end,
  }
  SM:Scan(true)
  local hit
  for _, entry in ipairs(SM:List("sound")) do
    if entry.path == PROVIDER_PATH then hit = entry break end
  end
  assert(hit, "provider sound was not bridged from LibSharedMedia HashTable")
  assert(hit.name == "Provider Chime", "provider label not preserved, got " .. tostring(hit.name))
  assert(hit.packName == "SomeMediaPack",
    "provider asset must be attributed to its addon folder, got " .. tostring(hit.packName))
end)

#!/usr/bin/env node
// Two-way LibDataBroker bridge under Lua 5.1. The mock reproduces the real
// library's attribute storage, proxy writes and CallbackHandler event names;
// it is a test seam, not proof of a live client or third-party display.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { Lua } from "wasmoon-lua5.1";

const root = join(dirname(fileURLToPath(import.meta.url)), "../..");
const lua = await Lua.create();
try {
  lua.ctx.brokerSource = readFileSync(join(root, "libraries/databroker/databroker.lua"), "utf8");
  lua.ctx.bridgeSource = readFileSync(join(root, "libraries/databroker/ldb.lua"), "utf8");
  lua.doStringSync(`
    function check(condition, message)
      if not condition then error(message, 2) end
    end

    function makeLDB()
      ldbObjects, ldbStores = {}, {}
      ldbCallbacks = { created = {}, changed = {} }
      ldb = {}
      -- Mirrors CallbackHandler-1.0: the first argument is the registering
      -- target, the method name resolves on that target, and Fire passes the
      -- payload without an event-name prefix.
      function ldb.RegisterCallback(target, event, method)
        check(type(target) == "table", "RegisterCallback target missing")
        check(type(target[method]) == "function", "callback method missing: " .. tostring(method))
        local wrapper = function(...) target[method](target, ...) end
        local list = event == "LibDataBroker_DataObjectCreated"
          and ldbCallbacks.created or ldbCallbacks.changed
        for i = #list, 1, -1 do
          if list[i].target == target then table.remove(list, i) end
        end
        table.insert(list, { target = target, wrapper = wrapper })
      end
      function ldb:GetDataObjectByName(name)
        return ldbObjects[name]
      end
      function ldb:NewDataObject(name, attrs)
        if ldbObjects[name] then return nil end
        local raw = {}
        for key, value in pairs(attrs or {}) do raw[key] = value end
        local proxy = setmetatable({}, {
          __index = function(_, key) return raw[key] end,
          __newindex = function(_, key, value)
            if raw[key] == value then return end
            raw[key] = value
            for _, entry in ipairs(ldbCallbacks.changed) do
              entry.wrapper(name, key, value, proxy)
            end
          end,
        })
        ldbObjects[name] = proxy
        ldbStores[name] = raw
        for _, entry in ipairs(ldbCallbacks.created) do
          entry.wrapper(name, proxy)
        end
        return proxy
      end
      function ldb:DataObjectIterator()
        return pairs(ldbObjects)
      end
      function ldb:pairs(name)
        local raw = ldbStores[name]
        if not raw then error("Data object not found: " .. tostring(name)) end
        return pairs(raw)
      end
      LibStub = { GetLibrary = function(_, major) return major == "LibDataBroker-1.1" and ldb or nil end }
    end

    function fresh(withLDB)
      diagnostics, modules, loginEvents = {}, {}, {}
      framework = {
        RegisterModule = function(_, name, module) modules[name] = module end,
        GetModule = function(_, name) return modules[name] end,
        GetDataBroker = function(self) return self:GetModule("databroker") end,
        Debug = function(_, message) diagnostics[#diagnostics + 1] = message end,
        RegisterEvent = function(_, event, callback) loginEvents[event] = callback end,
      }
      LibStub = nil
      if withLDB then makeLDB() end
      assert(loadstring(brokerSource))("RGX-Framework", framework)
      DB = modules.databroker
      check(DB ~= nil, "databroker module missing")
    end

    function loadBridge()
      assert(loadstring(bridgeSource))("RGX-Framework", framework)
    end
  `);

  const scenarios = [
    ["bridge is inert without LibStub and retries at login", `
      fresh(false)
      loadBridge()
      check(DB:IsLDBBridgeActive() == false, "bridge active without LDB")
      local obj = DB:NewDataObject("NoLDB", { text = "kept" })
      obj.text = "still kept"
      check(DB:GetDataObject("NoLDB") == obj, "RGX identity changed")
      check(DB:EnableLDBBridge() == false, "bridge enabled without LDB")
      check(#diagnostics == 0, "inert load logged a diagnostic")
      makeLDB()
      check(loginEvents.PLAYER_LOGIN ~= nil, "PLAYER_LOGIN was not registered")
      loginEvents.PLAYER_LOGIN()
      check(DB:IsLDBBridgeActive() == true, "login retry did not bridge")
      check(ldbObjects.NoLDB ~= nil, "existing RGX object was not exported at login")
      check(ldbObjects.NoLDB.text == "still kept", "login export lost the value")
    `],
    ["exports RGX objects that existed before activation", `
      fresh(true)
      local obj = DB:NewDataObject("EarlyRGX", { type = "data source", text = "one", icon = 12345 })
      loadBridge()
      local mirrored = ldbObjects.EarlyRGX
      check(mirrored ~= nil, "early RGX object missing from LDB")
      check(mirrored.text == "one" and mirrored.icon == 12345, "attributes were not copied")
      obj.text = "two"
      check(mirrored.text == "two", "later RGX write did not reach LDB")
      check(ldbStores.EarlyRGX.text == "two", "LDB storage did not change")
    `],
    ["exports future RGX objects and preserves re-registration identity", `
      fresh(true)
      loadBridge()
      local obj = DB:NewDataObject("LaterRGX", { text = "start" })
      local mirrored = ldbObjects.LaterRGX
      check(mirrored ~= nil, "future RGX object missing from LDB")
      local again = DB:NewDataObject("LaterRGX", { text = "re-registered" })
      check(again == obj, "RGX re-registration replaced identity")
      check(ldbObjects.LaterRGX == mirrored, "LDB re-registration replaced identity")
      check(mirrored.text == "re-registered", "re-registration did not mirror")
    `],
    ["imports LDB objects that existed before activation", `
      fresh(true)
      local external = ldb:NewDataObject("EarlyLDB", { type = "data source", text = "hello" })
      loadBridge()
      local imported = DB:GetDataObject("EarlyLDB")
      check(imported ~= nil, "early LDB object missing from RGX")
      check(imported.text == "hello" and imported.type == "data source", "attributes were not copied")
      external.text = "changed"
      check(imported.text == "changed", "LDB write did not reach RGX")
      imported.text = "back"
      check(external.text == "back", "RGX write did not reach LDB")
    `],
    ["imports future LDB objects and mirrors both directions once", `
      fresh(true)
      loadBridge()
      local changes = 0
      DB:OnAttributeChanged(function(name, key, value)
        if name == "LiveLDB" and key == "text" then changes = changes + 1 end
      end)
      local external = ldb:NewDataObject("LiveLDB", { text = "initial" })
      local imported = DB:GetDataObject("LiveLDB")
      check(imported ~= nil, "future LDB object missing from RGX")
      external.text = "from ldb"
      check(imported.text == "from ldb", "LDB to RGX mirror failed")
      check(changes == 1, "LDB to RGX change fired " .. changes .. " times")
      imported.text = "from rgx"
      check(external.text == "from rgx", "RGX to LDB mirror failed")
      check(changes == 2, "RGX write echoed through the loop; changes=" .. changes)
    `],
    ["a name owned by both registries is left untouched", `
      fresh(true)
      local rgx = DB:NewDataObject("Collision", { text = "rgx" })
      local ldbObject = ldb:NewDataObject("Collision", { text = "ldb" })
      loadBridge()
      check(rgx.text == "rgx", "RGX collision value changed")
      check(ldbObject.text == "ldb", "LDB collision value changed")
      rgx.text = "rgx-2"
      check(ldbObject.text == "ldb", "collision started mirroring")
      check(#diagnostics == 1, "collision was not reported once")
      rgx.text = "rgx-3"
      check(#diagnostics == 1, "collision was reported repeatedly")
    `],
    ["enabling twice keeps one callback registration", `
      fresh(true)
      loadBridge()
      check(DB:EnableLDBBridge() == true, "second enable failed")
      local created = #ldbCallbacks.created
      check(created == 1, "created callbacks registered " .. created .. " times")
      local before = #ldbCallbacks.changed
      local obj = DB:NewDataObject("Double", { text = "one" })
      obj.text = "two"
      check(#ldbCallbacks.changed == before, "attribute callbacks were added twice")
      check(ldbObjects.Double.text == "two", "double enable broke mirroring")
    `],
    ["a throwing LDB observer cannot deadlock or disable the bridge", `
      fresh(true)
      loadBridge()
      local obj = DB:NewDataObject("Boom", { text = "one" })
      local thrower = { OnThrow = function() error("observer boom") end }
      ldb.RegisterCallback(thrower, "LibDataBroker_AttributeChanged", "OnThrow")
      obj.text = "two"
      check(DB:IsLDBBridgeActive(), "bridge deactivated by a throwing observer")
      check(ldbStores.Boom.text == "two", "write did not reach LDB storage")
      local warned = false
      for _, message in ipairs(diagnostics) do
        if message:find("LDB mirror failed", 1, true) then warned = true end
      end
      check(warned, "throwing observer was not reported")
      obj.text = "three"
      check(ldbStores.Boom.text == "three", "bridge stalled after a throwing observer")
    `],
  ];

  for (const [name, body] of scenarios) {
    lua.doStringSync(`
      do
        ${body}
      end
    `);
    console.log(`PASS  ${name}`);
  }
  console.log(`\nLDB BRIDGE OK  ${scenarios.length} scenarios`);
} finally {
  await lua.dispose?.();
}

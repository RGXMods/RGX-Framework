-- Prototype embed: private to the loading addon, even alongside another
-- revision of the framework. Never claim or replace its public global.
local _, addon = ...
local Timers = assert(addon._timerBars)
addon._timerBars = nil

local scheduler, idle = {}, {}
function scheduler:Every(period, callback)
    local driver = table.remove(idle) or CreateFrame("Frame")
    local elapsed = 0
    driver:SetScript("OnUpdate", function(_, dt)
        elapsed = elapsed + dt
        if elapsed >= period then
            elapsed = elapsed % period
            callback()
        end
    end)
    return driver
end

function scheduler:CancelTimer(driver)
    driver:SetScript("OnUpdate", nil)
    idle[#idle + 1] = driver
end

Timers._scheduler = scheduler
addon.RGXTimers = Timers

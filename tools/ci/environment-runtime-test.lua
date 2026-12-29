-- Environment module runtime test. Loaded by environment-runtime-check.mjs
-- (Lua 5.1 via wasmoon). Pure module logic: no WoW emulator.

local RGX = _G.RGX
local Environment = RGX:GetModule("environment")
assert(type(Environment) == "table", "environment module registered")

local function eq(a, b, message)
    if a ~= b then error(message .. " (got " .. tostring(a) .. ", want " .. tostring(b) .. ")", 2) end
end

-- 1. Day detection.
_G.__isDay = true
_G.__swimming = false
_G.__submerged = false
local state = Environment:GetState()
eq(state.day, true, "day time reports day")
eq(state.night, false, "day time does not report night")
eq(state.water, false, "dry land reports no water")
local active = Environment:GetActive()
eq(#active, 1, "one active condition on a dry day")
eq(active[1], "day", "day is the active condition")

-- 2. Water merges with time of day, in CONDITIONS order.
_G.__swimming = true
active = Environment:GetActive()
eq(#active, 2, "water adds a second condition")
eq(active[1], "day", "day stays first")
eq(active[2], "water", "water follows day")
eq(Environment:IsActive("water"), true, "IsActive water")
eq(Environment:IsActive("night"), false, "IsActive night is false during the day")

-- 3. Submerged-only water still counts.
_G.__swimming = false
_G.__submerged = true
eq(Environment:IsActive("water"), true, "submerged counts as water")

-- 4. Night detection.
_G.__isDay = false
_G.__submerged = false
active = Environment:GetActive()
eq(#active, 1, "one active condition at night")
eq(active[1], "night", "night is the active condition")

-- 5. GetGameTime fallback when the calendar API is absent.
local calendar = C_DateAndTime
_G.C_DateAndTime = nil
_G.__hour = 22
eq(Environment:IsActive("night"), true, "hour 22 falls back to night")
_G.__hour = 9
eq(Environment:IsActive("day"), true, "hour 9 falls back to day")
_G.C_DateAndTime = calendar

-- 6. OnChange fires only on real changes and unsubscribes cleanly.
local fired = 0
local last
local unsubscribe = Environment:OnChange(function(next_state)
    fired = fired + 1
    last = next_state
end)
assert(type(unsubscribe) == "function", "OnChange returns an unsubscribe function")
local timer = assert(_G.__timers[#_G.__timers])
local secondCalls = 0
local unsubscribeSecond = Environment:OnChange(function() secondCalls = secondCalls + 1 end)
eq(#_G.__timers, 1, "a second subscriber reuses the first timer")

_G.__isDay = true
eq(Environment:GetState().day, true, "GetState reads ahead of the poll")
eq(Environment:IsActive("night"), false, "IsActive reads ahead of the poll")
eq(Environment:GetActive()[1], "day", "GetActive reads ahead of the poll")
eq(fired, 0, "queries do not dispatch notifications")
tickTimers()
eq(fired, 1, "OnChange fires for a day/night flip")
eq(secondCalls, 1, "both subscribers see the transition")
eq(last and last.day, true, "callback receives the day state")

tickTimers()
eq(fired, 1, "a stable state does not re-fire")

unsubscribeSecond()
eq(timer.active, true, "the first subscriber keeps the timer active")
_G.__swimming = true
eq(Environment:IsActive("water"), true, "a fresh water read does not consume the transition")
tickTimers()
eq(fired, 2, "OnChange fires for entering water")
eq(secondCalls, 1, "the removed subscriber is not called")
eq(last and last.water, true, "callback receives the water state")

unsubscribe()
_G.__swimming = false
tickTimers()
eq(fired, 2, "unsubscribed callback no longer fires")
eq(Environment._polling, false, "the shared timer stops with the last subscriber")
eq(timer.active, false, "the final unsubscribe cancels the timer")

print("ENVIRONMENT RUNTIME OK  day/night, water, fallback and change subscription")

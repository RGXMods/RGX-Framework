--=====================================================================================
-- RGX-Framework | RGXHonor
-- Honor level-up callbacks for addon authors.
--=====================================================================================

local addonName, RGX = ...

local Honor = {
    _eventsInit = false,
    _onLevelUp = {},
    _onHonorGain = {},
    currentHonorLevel = nil,
    pendingCheck = false,
}

local CHECK_DELAY_SECONDS = 0.20

local function AddCb(list, fn)
    if type(fn) ~= "function" then return nil end
    list[#list + 1] = fn
    return function()
        for i = #list, 1, -1 do
            if list[i] == fn then
                table.remove(list, i)
                return
            end
        end
    end
end

local function Fire(list, ...)
    for _, fn in ipairs(list) do
        local ok, err = pcall(fn, ...)
        if not ok then RGX:Debug("[RGXHonor] Callback error: " .. tostring(err)) end
    end
end

local function GetCurrentHonorLevel()
    -- A pre-login placeholder is not a baseline. Zero after login is valid.
    if type(IsLoggedIn) == "function" and not IsLoggedIn() then return nil end
    if type(UnitHonorLevel) ~= "function" then return nil end
    local ok, value = pcall(UnitHonorLevel, "player")
    if not ok or type(value) ~= "number" or not RGX.API.CanAccessValue(value) then return nil end
    if value >= 0 and value < math.huge then return math.floor(value) end
end

function Honor:OnLevelUp(fn) return AddCb(self._onLevelUp, fn) end

-- Fired for every honor award (honorable kills, objectives, bonuses).
-- fn(amount, message)   amount is best-effort and nil when the message cannot be read
function Honor:OnHonorGain(fn) return AddCb(self._onHonorGain, fn) end

local function ParseHonorAmount(message)
    if type(message) ~= "string" then return nil end
    local ok, amount = pcall(function()
        return tonumber(message:match("(%d+)%s+[Hh]onor") or message:match("%((%d+)"))
    end)
    return ok and amount or nil
end

function Honor:Evaluate(triggerName)
    local newLevel = GetCurrentHonorLevel()
    if newLevel == nil then return end
    local oldLevel = self.currentHonorLevel
    self.currentHonorLevel = newLevel
    if oldLevel ~= nil and newLevel > oldLevel then
        Fire(self._onLevelUp, newLevel, oldLevel, triggerName)
    end
end

function Honor:QueueCheck(triggerName, delay)
    if self.pendingCheck then return end
    self.pendingCheck = true
    RGX:After(delay or CHECK_DELAY_SECONDS, function()
        self.pendingCheck = false
        Honor:Evaluate(triggerName)
    end, "RGXHonor:Check")
end

function Honor:Init()
    if self._eventsInit then return end
    self._eventsInit = true
    self.currentHonorLevel = GetCurrentHonorLevel()

    local function queue(event) Honor:QueueCheck(event) end
    RGX:RegisterEvent("HONOR_LEVEL_UPDATE", queue, "RGXHonor_Level")
    RGX:RegisterEvent("PLAYER_PVP_RANK_CHANGED", queue, "RGXHonor_Rank")
    RGX:RegisterEvent("HONOR_XP_UPDATE", queue, "RGXHonor_XP")
    RGX:RegisterEvent("CHAT_MSG_COMBAT_HONOR_GAIN", function(_, message)
        Fire(Honor._onHonorGain, ParseHonorAmount(message), message)
    end, "RGXHonor_Gain")
    RGX:RegisterEvent("PLAYER_ENTERING_WORLD", function(event) Honor:QueueCheck(event, 1.0) end, "RGXHonor_Login")
end

_G.RGXHonor = Honor
RGX:RegisterModule("honor", Honor, { category = "game" })

-- Exercise the real renderer: every border/fill strip must occupy positive area.
local methods = {}
local noop = function() end
local widget
function methods:SetPoint(...) self.points[#self.points + 1] = {...} end
function methods:SetSize(w, h) self.width, self.height = w, h end
function methods:ClearAllPoints() self.points = {} end
function methods:GetRect() return self.left or 0, self.bottom or 0, self.width, self.height end
function methods:GetEffectiveScale() return rawget(self, "scale") end
function methods:SetVertexColor(...) self.color = {...} end
function methods:CreateTexture() return widget(self) end
widget = function(parent)
    return setmetatable({parent = parent, points = {}}, {
        __index = function(_, name) return methods[name] or noop end,
    })
end
local framework = { RegisterModule = noop }
assert(loadfile("libraries/design/design.lua"))("RGX-Framework", framework)
local design = _G.RGXDesign
local function bounds(region)
    if rawget(region, "root") then
        return rawget(region, "left") or 0, rawget(region, "bottom") or 0, region.width, region.height
    end
    local function target(point)
        local anchor, relative, relativeAnchor, x, y = unpack(point)
        if type(relative) == "number" then
            x, y, relative, relativeAnchor = relative, relativeAnchor, region.parent, anchor
        end
        local l, b, w, h = bounds(relative)
        local ax = relativeAnchor:find("LEFT") and 0 or (relativeAnchor:find("RIGHT") and 1 or 0.5)
        local ay = relativeAnchor:find("BOTTOM") and 0 or (relativeAnchor:find("TOP") and 1 or 0.5)
        return l + ax * w + (x or 0), b + ay * h + (y or 0), anchor
    end
    local x, y, anchor = target(region.points[1])
    if rawget(region, "width") and rawget(region, "height") then
        local ax = anchor:find("LEFT") and 0 or 1
        local ay = anchor:find("BOTTOM") and 0 or 1
        return x - ax * region.width, y - ay * region.height, region.width, region.height
    end
    local right, bottom = target(region.points[2])
    return x, bottom, right - x, y - bottom
end
for _, style in ipairs({"framework", "materialround", "forever", "classic"}) do
    design:SetStyle(style)
    for _, size in ipairs({{94, 22}, {100, 22}, {600, 300}}) do
        local frame = widget()
        frame.root, frame.width, frame.height = true, size[1], size[2]
        design:ApplyPanel(frame, {radius = 8, line = false})
        for _, pieces in ipairs({frame._panelBorder, frame._panelFill}) do
            for index, texture in ipairs(pieces) do
                local _, _, w, h = bounds(texture)
                assert(w > 0 and h > 0,
                    style .. " piece " .. index .. " collapsed: " .. w .. " x " .. h)
            end
        end
        frame:SetPanelColor(nil, {0, 0.9, 1})
        for _, texture in ipairs(frame._panelBorder) do
            assert(texture.color[2] == 0.9, "highlight must reach every border piece")
        end
    end
end
design:SetStyle("forever")
for _, scale in ipairs({0.75, 1, 1.25, 1.5, 2}) do
    local frame = widget()
    frame.root, frame.left, frame.bottom = true, 10.37, 20.23
    frame.width, frame.height, frame.scale = 94.31, 22.13, scale
    design:ApplyPanel(frame, {radius = 8, line = false})
    local pixel = 1 / scale
    local l, b = bounds(frame._panelBorder[3])
    local il, ib = bounds(frame._panelFill[3])
    local function close(a, expected) return math.abs(a - expected) < 0.000001 end
    assert(close(l / pixel, math.floor(l / pixel + 0.5)), "left edge must land on a physical pixel")
    assert(close(b / pixel, math.floor(b / pixel + 0.5)), "bottom edge must land on a physical pixel")
    assert(close(il - l, pixel) and close(ib - b, pixel), "lower-left border must be one physical pixel")
    local rl, rb, rw, rh = bounds(frame._panelBorder[2])
    local irl, irb, irw, irh = bounds(frame._panelFill[2])
    assert(close((rl + rw) - (irl + irw), pixel), "right border must be one physical pixel")
    assert(close((rb + rh) - (irb + irh), pixel), "top border must be one physical pixel")
end
print("PANEL EDGE GEOMETRY OK (all nine pieces, four styles, three sizes, full highlight)")

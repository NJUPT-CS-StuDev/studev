-- This mod contains no campus coordinates. The application resolves a place ID against
-- the data publisher's authored entrance points before setting studev_arrival.
local configured = core.settings:get("studev_arrival") or ""
local destination = configured ~= "" and core.parse_json(configured) or nil
local function sane(n) return type(n) == "number" and n == n and math.abs(n) <= 30900 end
if destination and (not sane(destination[1]) or not sane(destination[2]) or not sane(destination[3])) then
    destination = nil
end
local display = core.settings:get("studev_display_name") or ""
local observe = core.settings:get_bool("studev_observe_motion", false)
local last = {}
local function emit(player, phase)
    if not observe then return end
    local pos = player:get_pos()
    if not pos then return end
    last[player:get_player_name()] = pos
    core.log("action", "[studev-position] " .. core.write_json({
        type = "position", phase = phase, position = { pos.x, pos.y, pos.z }
    }))
end
core.register_on_joinplayer(function(player)
    if display ~= "" then player:set_properties({ nametag = display }) end
    -- Run after the world's new-player initialization. Ordinary joins never reset movement.
    local name = player:get_player_name()
    core.after(0, function()
        local online = core.get_player_by_name(name)
        if not online then return end
        if destination then
            online:set_pos(vector.new(destination[1], destination[2], destination[3]))
            emit(online, "teleport")
        else
            emit(online, "join")
        end
        core.log("action", "[studev-world] player-ready")
    end)
end)
if observe then
    local elapsed = 0
    core.register_globalstep(function(dt)
        elapsed = elapsed + dt
        if elapsed < 0.2 then return end
        elapsed = 0
        for _, player in ipairs(core.get_connected_players()) do
            local previous = last[player:get_player_name()]
            if previous and vector.distance(previous, player:get_pos()) >= 0.05 then emit(player, "move") end
        end
    end)
    core.register_on_leaveplayer(function(p) last[p:get_player_name()] = nil end)
end

-- Local creative traversal only. Engine auth computes singleplayer grants from
-- the registered definitions; never rewrite an old auth entry or grant noclip/admin.
if core.is_singleplayer() and core.is_creative_enabled("") then
    for _, name in ipairs({"fly", "fast"}) do
        local def = table.copy(core.registered_privileges[name])
        def.give_to_singleplayer = true
        core.register_privilege(name, def)
    end
end

-- Place IDs and voxel registration belong to the published world. Verify the selected
-- cell against the *current save*; never solve an invalid link by moving it elsewhere.
local configured = core.settings:get("studev_arrival") or ""
local destination = configured ~= "" and core.parse_json(configured) or nil
local function voxel(n) return type(n) == "number" and math.abs(n) <= 30900 and n % 1 == 0 end
if type(destination) ~= "table" or not voxel(destination[1]) or not voxel(destination[2]) or not voxel(destination[3]) then
    destination = nil
end
local display = core.settings:get("studev_display_name") or ""
local observe = core.settings:get_bool("studev_observe_motion", false)
local last, pending = {}, {}
local function emit(player, phase)
    if not observe then return end
    local pos = player:get_pos()
    if not pos then return end
    last[player:get_player_name()] = pos
    core.log("action", "[studev-position] " .. core.write_json({
        type = "position", phase = phase, position = { pos.x, pos.y, pos.z }
    }))
end

local function supports(name)
    local d = core.registered_nodes[name]
    if not d or not d.walkable or d.liquidtype ~= "none" or (d.damage_per_second or 0) > 0 then return false end
    local collision = d.collision_box
    if d.drawtype == "normal" then return not collision or collision.type == "regular" end
    -- Only the campus's flat paving spans the cell. Cut treads and player-built slabs do not qualify.
    local b = collision and collision.type == "fixed" and collision.fixed
    return d.drawtype == "nodebox" and name:match("^campus:tread_") and type(b) == "table" and #b == 6
        and b[1] == -0.5 and b[2] == -0.5 and b[3] == -0.5 and b[4] == 0.5 and b[6] == 0.5
        and type(b[5]) == "number" and b[5] > -0.5 and b[5] <= 0.5
end

-- Arrival y = authored ground + 2. After placement gravity settles the feet on the
-- upper face. Clear the whole entry and settling column; vegetation/water are not air.
local function check(x, y, z)
    for dy = -2, 2 do
        local node = core.get_node_or_nil({x=x, y=y+dy, z=z})
        if not node or node.name == "ignore" then return "arrival-unloaded" end
        if dy == -2 then
            if not supports(node.name) then return "blocked-arrival" end
        elseif node.name ~= "air" then return "blocked-arrival" end
    end
    return nil
end
core.register_on_joinplayer(function(player)
    if display ~= "" then player:set_properties({ nametag = display }) end
    local name, ticket = player:get_player_name(), {}
    pending[name] = ticket
    local function finish(reason)
        if pending[name] ~= ticket then return end
        pending[name] = nil
        local online = core.get_player_by_name(name)
        if not online then return end
        if reason then
            core.log("action", "[studev-world] arrival-refused:" .. reason)
            emit(online, "join") -- saved or ordinary starting position; never a fallback teleport
        elseif destination then
            online:set_pos(vector.new(destination[1], destination[2], destination[3]))
            emit(online, "teleport")
        else emit(online, "join") end
        core.log("action", "[studev-world] player-ready")
    end
    core.after(0, function()
        if pending[name] ~= ticket then return end
        if not destination then return finish(configured ~= "" and "blocked-arrival" or nil) end
        local x, y, z = destination[1], destination[2], destination[3]
        local status = check(x, y, z)
        if status ~= "arrival-unloaded" then return finish(status) end
        -- Generate/load at most one column of five nodes (one or two mapblocks). Re-read every
        -- live node after completion; never trust a stale snapshot or a late/disconnected callback.
        core.after(12, function() finish("arrival-unloaded") end)
        local failed = false
        core.emerge_area({x=x,y=y-2,z=z}, {x=x,y=y+2,z=z}, function(_, action, remaining)
            if pending[name] ~= ticket then return end
            if action == core.EMERGE_CANCELLED or action == core.EMERGE_ERRORED then failed = true end
            if remaining == 0 then core.after(0, function()
                if pending[name] == ticket then finish(failed and "arrival-unloaded" or check(x,y,z)) end
            end) end
        end)
    end)
end)
core.register_on_leaveplayer(function(p)
    local name = p:get_player_name()
    pending[name], last[name] = nil, nil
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
end

if core.is_singleplayer and core.is_singleplayer() then
    dofile(core.get_modpath("studev_bridge") .. "/gate.lua")(check, emit)
end

-- Local authored spawn only, never a user-supplied coordinate or the separate gate POI.
return function(check, emit)
    local f = io.open(core.get_modpath("studev_bridge") .. "/spawn.json", "rb")
    if not f then return end
    local target = core.parse_json(f:read(256)); f:close()
    local function voxel(n) return type(n)=="number" and n%1==0 and math.abs(n)<=30900 end
    if type(target)~="table" or #target~=3 or not voxel(target[1]) or not voxel(target[2]) or not voxel(target[3]) then target=nil end
    local pending = {}
    core.register_on_leaveplayer(function(player) pending[player:get_player_name()]=nil end)
    core.register_chatcommand("studev_gate", {
        description="返回南门",func=function(name,param)
            if not core.is_singleplayer() or name~="singleplayer" or param~="" then return false,"操作不可用。" end
            if not target or not core.get_player_by_name(name) then return false,"无法验证南门出生点，未移动。" end
            if pending[name] then return false,"正在检查南门出生点。" end
            local x,y,z=target[1],target[2],target[3]
            local ticket={};pending[name]=ticket
            local function finish(reason)
                if pending[name]~=ticket then return end
                pending[name]=nil
                local player=core.get_player_by_name(name)
                if not player then return end
                if reason then core.chat_send_player(name,"南门出生点未加载或已被占用，未移动。");return end
                player:set_pos({x=x,y=y,z=z});player:set_look_horizontal(0)
                emit(player,"teleport")
            end
            local reason=check(x,y,z)
            if reason~="arrival-unloaded" then finish(reason);return reason==nil end
            core.after(12,function() finish("arrival-unloaded") end)
            local failed=false
            core.emerge_area({x=x,y=y-2,z=z},{x=x,y=y+2,z=z},function(_,action,left)
                if pending[name]~=ticket then return end
                if action==core.EMERGE_ERRORED or action==core.EMERGE_CANCELLED then failed=true end
                if left==0 then core.after(0,function()
                    if pending[name]==ticket then finish(failed and "arrival-unloaded" or check(x,y,z)) end
                end) end
            end)
            return true
        end
    })
end

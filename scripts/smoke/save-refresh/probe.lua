-- Synthetic acceptance-only worldmod. Never packaged in a distribution.
local root = core.get_worldpath()
local store = core.get_mod_storage()
local function read(p) local f=io.open(root.."/"..p,"rb"); if not f then return end local v=f:read("*a");f:close();return v end
local function snap(p,old)
    local pos=p:get_pos()
    local a={}
    for dx=-1,1 do for y=-18,-11 do
        local point={x=-139+dx,y=y,z=-861}
        local n=core.get_node_or_nil(point)
        a[#a+1]={x=point.x,y=y,z=point.z,node=n and n.name or "ignore"}
    end end
    local inv=p:get_inventory():get_stack("main",1):to_string()
    print("[save-proof] "..core.write_json({nodes=a,pos=pos,seeded=old or false,inventory=inv,
       metadata=p:get_meta():get_string("survivor"),mod=store:get_string("status"),
       setting=core.settings:get("mouse_sensitivity"),volume=core.settings:get("sound_volume"),
       edit=core.get_node({x=49,y=-10,z=-811}).name,settings=(read("world.mt") or ""):find("fixture_saved_setting = 391",1,true)~=nil}))
end
core.register_on_joinplayer(function(p)
    local old=core.settings:get_bool("probe_seed",false)
    if old or core.settings:get_bool("probe_mark_world",false) then
        local mt=assert(read("world.mt"));if not mt:find("fixture_saved_setting",1,true) then assert(core.safe_file_write(root.."/world.mt",mt.."\nfixture_saved_setting = 391\n")) end
    end
    if old then
        p:get_inventory():set_stack("main",1,"default:apple 7")
        p:get_meta():set_string("survivor","orchard-391")
        store:set_string("status","south-391")
        p:set_pos({x=48,y=-15,z=-807})
    end
    core.after(0,function()
        core.emerge_area({x=-141,y=-19,z=-861},{x=-136,y=-10,z=-861}, function(_,act,left)
            if left~=0 then return end
            core.after(0,function()
                if old then core.set_node({x=49,y=-10,z=-811},{name="default:brick"}) end
                if not p:is_player() then return end
                snap(p,old)
                if core.settings:get_bool("probe_view",false) then
                    local p0={x=-139,y=-17.5,z=-869}; local to={x=-139,y=-16,z=-861}
                    p:set_physics_override({gravity=0,speed=0,jump=0});p:set_pos(p0)
                    p:set_look_horizontal(math.atan2(-(to.x-p0.x),to.z-p0.z));p:set_look_vertical(0)
                    core.set_timeofday(.55)
                    print("[save-view] "..core.write_json(p0))
                end
            end)
        end)
    end)
end)

local ticker=0
core.register_globalstep(function(dt)
 ticker=ticker+dt
 if ticker<0.6 then return end
 ticker=0
 for _,p in ipairs(core.get_connected_players()) do print("[save-motion] "..core.write_json(p:get_pos())) end
end)

-- Run from the repository root: lua scripts/world/test-arrival.lua (or texlua).
-- The real bridge runs with deterministic Luanti calls and a small mutable saved map.
local cases = 0
local function test(name, run) run(); cases=cases+1; print("ok " .. cases .. " - " .. name) end
local function scene(link, single, creative)
    local s = {nodes={},logs={},moves={},after={},available=true}
    s.privs={fly={give_to_singleplayer=false,give_to_admin=false,description="fly"},fast={give_to_singleplayer=false,give_to_admin=false},noclip={give_to_singleplayer=false}}
    table.copy=function(v)local t={};for k,x in pairs(v) do t[k]=x end;return t end
    local ground, avatar = {walkable=true,liquidtype="none",drawtype="normal"}, {x=101,y=8,z=4}
    s.sky={type="regular",clouds=true,sky_color={dawn_sky="dawn",night_sky="night",fog_tint_type="default",fog_sun_tint="sun",fog_moon_tint="moon"},fog={fog_distance=-1}}
    local player = {
        get_sky=function(_,as_table)assert(as_table);return s.sky end,
        set_sky=function(_,v)s.sent_sky=v end,set_clouds=function(_,v)s.sent_clouds=v end,
        get_player_name=function() return "singleplayer" end, get_pos=function() return avatar end,
        set_properties=function() end, set_pos=function(_,p) avatar=p; table.insert(s.moves,p) end,
    }
    vector = {new=function(x,y,z)return {x=x,y=y,z=z} end}
    core = {
        is_singleplayer=function()return single~=false end, is_creative_enabled=function()return creative==true end,
        get_modpath=function(name) assert(name=="studev_bridge");return "scripts/world/bridge" end,
        registered_privileges=s.privs,register_privilege=function(k,v) assert(k=="fly" or k=="fast");s.privs[k]=v end,
        settings={get=function(_,name)return name=="studev_arrival" and (link or "anchor") or "" end,
            get_bool=function()return false end},
        parse_json=function(str)return str=="anchor" and {10,12,20} or false end,
        registered_nodes={stone=ground, water={walkable=false,liquidtype="source",drawtype="liquid"},
            slab={walkable=true,liquidtype="none",drawtype="normal",collision_box={type="fixed"}},
            thorn={walkable=true,liquidtype="none",drawtype="normal",damage_per_second=1}},
        register_on_joinplayer=function(cb)s.join=function()cb(player) end end,
        register_on_leaveplayer=function(cb)s.leave=function()cb(player) end end,
        after=function(t,cb) table.insert(s.after,{t,cb}) end,
        get_player_by_name=function() return s.available and player end,
        get_node_or_nil=function(p)
            assert(p.x==10 and p.z==20 and p.y>=10 and p.y<=14)
            local n=s.nodes[p.y]; if n==false then return nil end
            return {name=n or (p.y==10 and "stone" or "air")}
        end,
        EMERGE_CANCELLED=3,EMERGE_ERRORED=4,
        emerge_area=function(a,b,cb)
            assert(a.x==10 and b.x==10 and a.z==20 and b.z==20 and a.y==10 and b.y==14)
            assert(not s.loaded); s.loaded=cb
        end,
        log=function(_,msg)table.insert(s.logs,msg) end,
    }
    function s.run(t)
        local due={}; for i=#s.after,1,-1 do if s.after[i][1]==t then table.insert(due,1,table.remove(s.after,i)[2]) end end
        for _, cb in ipairs(due) do cb() end
    end
    function s.status(reason)
        assert(#s.moves==(reason and 0 or 1),"unexpected teleport count")
        local log=table.concat(s.logs,"|")
        if reason then assert(log:find("arrival%-refused:"..reason:gsub("%-","%%-")),log); assert(avatar.x==101 and avatar.y==8 and avatar.z==4)
        else assert(avatar.x==10 and avatar.y==12 and avatar.z==20); assert(not log:find("arrival%-refused")) end
        local _,n=log:gsub("player%-ready",""); assert(n==1)
    end
    dofile("scripts/world/bridge/init.lua")
    return s
end
test("ready loaded target is checked then used",function()local s=scene();s.join();s.run(0);s.status() end)
test("invalid target never teleports",function()local s=scene("bad");s.join();s.run(0);s.status("blocked-arrival") end)
test("ordinary join keeps saved location",function()local s=scene("");s.join();s.run(0);assert(#s.moves==0 and #s.logs==1) end)
for _,name in ipairs({"water","slab","thorn","unregistered","air"}) do test("reject "..name.." support",function()
    local s=scene();s.nodes[10]=name;s.join();s.run(0);s.status("blocked-arrival") end) end
for y=11,14 do test("reject saved obstruction at "..y,function()
    local s=scene();s.nodes[y]="stone";s.join();s.run(0);s.status("blocked-arrival") end) end
test("unloaded cell emerges and is checked live before teleport",function()
    local s=scene();s.nodes[12]="ignore";s.join();s.run(0);assert(#s.moves==0)
    s.loaded(nil,2,1);s.nodes[12]="air";s.loaded(nil,2,0);s.run(0);s.run(12);s.status() end)
test("saved edit while emerging cannot be bypassed",function()
    local s=scene();s.nodes[13]=false;s.join();s.run(0);s.nodes[13]="wall";s.loaded(nil,2,0);s.run(0);s.status("blocked-arrival") end)
test("mapgen returning still-unloaded blocks refuses",function()
    local s=scene();s.nodes[10]=false;s.join();s.run(0);s.loaded(nil,2,0);s.run(0);s.status("arrival-unloaded") end)
test("emerge failure/cancellation fails closed",function()
    for _,action in ipairs({3,4}) do local s=scene();s.nodes[10]=false;s.join();s.run(0);s.loaded(nil,action,1)
        s.nodes[10]="stone";s.loaded(nil,2,0);s.run(0);s.status("arrival-unloaded") end end)
test("late callback after timeout cannot move the player",function()
    local s=scene();s.nodes[10]=false;s.join();s.run(0);s.run(12);s.nodes[10]="stone";s.loaded(nil,2,0);s.run(0);s.status("arrival-unloaded") end)
test("late callback after leaving cannot move a new session",function()
    local s=scene();s.nodes[10]=false;s.join();s.run(0);s.leave();s.nodes[10]="stone";s.loaded(nil,2,0);s.run(0);s.run(12);assert(#s.moves==0 and #s.logs==0) end)
test("creative traversal affects only local fly and fast, not admin or noclip",function()
    local s=scene("",true,true)
    assert(s.privs.fly.give_to_singleplayer and s.privs.fast.give_to_singleplayer)
    assert(not s.privs.fly.give_to_admin and not s.privs.fast.give_to_admin and not s.privs.noclip.give_to_singleplayer)
    assert(s.privs.fly.description=="fly")
    assert(not scene("",false,true).privs.fly.give_to_singleplayer)
    assert(not scene("",true,false).privs.fast.give_to_singleplayer)
end)
test("regular sky keeps the sunset, night, fog range and cloud visibility",function()
    local s=scene("");s.join()
    local c=s.sent_sky.sky_color
    assert(c.day_sky=="#a8c5d6" and c.day_horizon=="#d5ddde" and c.dawn_sky=="dawn" and c.night_sky=="night")
    assert(c.fog_tint_type=="custom" and c.fog_sun_tint=="#ffc795" and c.fog_moon_tint=="#9aafc6")
    assert(s.sent_sky.fog.fog_distance==-1 and s.sent_clouds.density<0.4 and s.sent_clouds.thickness<16)
    local b=scene("");b.sky.type="skybox";b.join();assert(not b.sent_sky and not b.sent_clouds)
    local a=scene("");a.sky.clouds=false;a.join();assert(a.sent_sky and not a.sent_clouds)
end)
test("authored directional tints and fog overrides win",function()
    local s=scene("");s.sky.sky_color.fog_tint_type="custom";s.sky.fog.fog_start=0.72;s.join()
    local c=s.sent_sky.sky_color
    assert(c.fog_tint_type=="custom" and c.fog_sun_tint=="sun" and c.fog_moon_tint=="moon")
    assert(s.sent_sky.fog.fog_start==0.72)
end)
print(cases .. " bridge tests passed")

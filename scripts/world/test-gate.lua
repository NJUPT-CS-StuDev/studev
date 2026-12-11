-- Run with lua (or texlua) scripts/world/test-gate.lua from the checkout root.
local tests=0
local function it(name,fn) fn();tests=tests+1;print("ok "..tests.." - "..name) end
local function setup()
    local s={moves={},messages={},single=true,connected=true,queue={},target={-4,9,8}}
    local player={get_player_name=function()return "singleplayer" end,
        set_pos=function(_,p)s.moves[#s.moves+1]=p end,set_look_horizontal=function(_,r)assert(r==0) end}
    core={get_modpath=function()return "scripts/world" end,is_singleplayer=function()return s.single end,
        parse_json=function(str)assert(str=="[-4,9,8]");return s.target end,
        get_player_by_name=function()return s.connected and player or nil end,
        register_chatcommand=function(key,obj)assert(key=="studev_gate");s.call=obj.func end,
        register_on_leaveplayer=function(fn)s.leave=function()fn(player) end end,
        chat_send_player=function(_,msg)s.messages[#s.messages+1]=msg end,
        after=function(t,cb)s.queue[t]=cb end,EMERGE_CANCELLED=1,EMERGE_ERRORED=2,
        emerge_area=function(a,b,cb)assert(a.x==-4 and b.x==-4 and a.z==8 and b.z==8 and a.y==7 and b.y==11);s.emerge=cb end}
    local original=io.open
    io.open=function(path,mode) assert(path=="scripts/world/spawn.json" and mode=="rb")
        return {read=function(_,n)assert(n==256);return "[-4,9,8]" end,close=function()end} end
    dofile("scripts/world/bridge/gate.lua")(function(x,y,z)assert(x==-4 and y==9 and z==8);return s.reason end,
        function(p,k)assert(p==player and k=="teleport") end)
    io.open=original
    s.go=function()return s.call("singleplayer","") end
    return s
end
it("uses the authored target only",function()local s=setup();assert(s.go());assert(#s.moves==1 and s.moves[1].x==-4) end)
it("rejects remote or arbitrary targets",function()local s=setup();assert(not s.call("visitor",""));assert(not s.call("singleplayer","0,0,0"))
    s.single=false;assert(not s.go());assert(#s.moves==0) end)
it("occupied or no connected player never moves",function()local s=setup();s.reason="blocked-arrival";assert(not s.go());assert(#s.messages==1)
    s.connected=false;assert(not s.go());assert(#s.moves==0) end)
it("coalesces an unloaded check and verifies again",function()local s=setup();s.reason="arrival-unloaded";assert(s.go());assert(not s.go())
    s.reason=nil;s.emerge(nil,0,0);s.queue[0]();s.queue[12]();assert(#s.moves==1) end)
it("rechecks edits made while loading",function()local s=setup();s.reason="arrival-unloaded";s.go();s.reason="blocked-arrival"
    s.emerge(nil,0,0);s.queue[0]();assert(#s.moves==0 and #s.messages==1) end)
it("never acts on late timeout or disconnected session",function()for _,why in ipairs({"leave","timeout","failed"}) do
    local s=setup();s.reason="arrival-unloaded";s.go();s.reason=nil
    if why=="leave" then s.leave() elseif why=="timeout" then s.queue[12]() end
    s.emerge(nil,why=="failed" and core.EMERGE_ERRORED or 0,0)
    if s.queue[0] then s.queue[0]() end;assert(#s.moves==0) end end)
print(tests.." gate tests passed")

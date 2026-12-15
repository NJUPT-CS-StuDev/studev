"""Real stdio and streamable HTTP clients against an isolated synthetic operator."""
import http.client
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import threading
import json
import os
from pathlib import Path
import secrets
import socket
import subprocess
import sys
import tempfile
import time

binary = Path(sys.argv[1]).resolve(strict=True)
version = json.loads((Path(__file__).resolve().parents[2] / "product.json").read_text(encoding="utf-8"))["version"]
assert subprocess.check_output([binary, "--version"], text=True).strip() == f"studev {version}"
init = {"jsonrpc": "2.0", "id": 1, "method": "initialize",
        "params": {"protocolVersion": "2025-11-25", "capabilities": {},
                   "clientInfo": {"name": "fixture", "version": "1"}}}
ready = {"jsonrpc": "2.0", "method": "notifications/initialized"}
tools = {"jsonrpc": "2.0", "id": 2, "method": "tools/list"}
call = {"jsonrpc": "2.0", "id": 3, "method": "tools/call",
        "params": {"name": "account_show", "arguments": {}}}
denied = {"jsonrpc": "2.0", "id": 4, "method": "tools/call",
          "params": {"name": "state_restore", "arguments": {}}}

def check(result):
    assert not result.get("isError"), result
    assert json.loads(result["content"][0]["text"]) == {"user": {"role": "user"}, "mfaVerified": False}

def names(response):
    assert [x["name"] for x in response["result"]["tools"]] == ["account_show"]

class Identity(BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def do_GET(self):
        if self.path != "/api/platform/auth/session" or self.headers.get("Authorization") != "Bearer " + bearer:
            self.send_error(403)
            return
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.end_headers()
        self.wfile.write(json.dumps({"user": {"role":"user"}, "mfaVerified":False,
            "csrfToken":"not-for-tools", "refreshToken":"not-for-tools"}).encode())

bearer = secrets.token_urlsafe(32)
with tempfile.TemporaryDirectory() as data, ThreadingHTTPServer(("127.0.0.1", 0), Identity) as server:
    threading.Thread(target=server.serve_forever, daemon=True).start()
    env = {"STUDEV_PLATFORM_URL": f"http://127.0.0.1:{server.server_port}",
           "STUDEV_PLATFORM_TOKEN": bearer, "STUDEV_MCP_TOOLS": "account_show"}
    if os.name == "nt":
        # Winsock resolves its providers relative to SystemRoot.
        env["SystemRoot"] = os.environ["SystemRoot"]
    for command in [["state","snapshot"], ["mcp","stdio"]]:
        refused = subprocess.run([binary,*command], cwd=data, env={**env,"STUDEV_MCP_TOOLS":"state_snapshot"},input=b"",capture_output=True,timeout=5)
        assert refused.returncode != 0 and not refused.stdout
    with subprocess.Popen([binary, "mcp", "stdio"], cwd=data, env=env, stdin=subprocess.PIPE,
                          stdout=subprocess.PIPE, text=True, encoding='utf-8') as proc:
        for msg in (init,ready,tools,call,denied):
            proc.stdin.write(json.dumps(msg)+"\n");proc.stdin.flush()
            if "id" not in msg: continue
            response=json.loads(proc.stdout.readline())
            if msg == init:
                info = response["result"]["serverInfo"]
                assert info["name"] == "studev" and info["version"] == version
            if msg==tools: names(response)
            if msg==call: check(response["result"])
            if msg==denied: assert "error" in response
        proc.stdin.close()
        proc.wait(timeout=5)
    assert proc.returncode==0
    print("stdio: initialize, tools/list, fixture read and operations refusal passed")

    with socket.socket() as sock:
        sock.bind(("127.0.0.1",0));port=sock.getsockname()[1]
    secret=secrets.token_urlsafe(32)
    env.update(STUDEV_MCP_PORT=str(port),STUDEV_MCP_TOKEN=secret)
    proc=subprocess.Popen([binary,"mcp","http"],cwd=data,env=env)
    try:
        for _ in range(100):
            try:
                with socket.create_connection(("127.0.0.1",port),timeout=.1): break
            except OSError:
                if proc.poll() is not None:
                    raise RuntimeError(f"HTTP server exited with {proc.returncode}")
                time.sleep(.02)
        else:
            raise TimeoutError("HTTP listener did not start")
        base={"Content-Type":"application/json","Accept":"application/json, text/event-stream"}
        def post(msg,extra):
            c=http.client.HTTPConnection("127.0.0.1",port,timeout=5)
            c.request("POST","/mcp",json.dumps(msg),{**base,**extra})
            r=c.getresponse();status=r.status;sid=r.getheader("mcp-session-id");raw=r.read().decode();c.close()
            if raw.startswith("event:") or raw.startswith(":") or "\ndata:" in raw:
                raw=next(line[5:].strip() for line in raw.splitlines() if line.startswith("data:") and line[5:].strip().startswith("{"))
            return status,sid,json.loads(raw) if raw.lstrip().startswith("{") else raw
        h={"Authorization":"Bearer "+secret}
        assert post(init,{})[0]==401
        assert post(init,{**h,"Origin":"https://fixture.invalid"})[0]==403
        status,sid,r=post(init,h);assert status==200 and r["result"]["serverInfo"]["name"]=="studev",(status,r)
        if sid: h["Mcp-Session-Id"]=sid
        h["MCP-Protocol-Version"]=r["result"]["protocolVersion"]
        assert post(ready,h)[0] in (200,202,204)
        status,_,r=post(tools,h);assert status==200;names(r)
        status,_,r=post(call,h);assert status==200;check(r["result"])
        assert "error" in post(denied,h)[2]
        print("http: real negotiation, tools/list, fixture read, bearer/origin and operations refusal passed")
    finally:
        proc.terminate();proc.wait(timeout=5)
        server.shutdown()

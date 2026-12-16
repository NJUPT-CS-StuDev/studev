"""Real stdio and streamable HTTP clients against an isolated synthetic operator."""
import http.client
import base64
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
    assert json.loads(result["content"][0]["text"]) == {"user": {"id":"fixture","role": "user"}, "mfaVerified": False}

allowed = ["account_show","ai_ask","schedule_import","schedule_project","schedule_manual","schedule_update","task_list"]
saved_task = {"id": "one", "title": "复习计网"}

def names(response):
    catalogue = {x["name"]: x for x in response["result"]["tools"]}
    assert set(catalogue) == set(allowed)
    assert catalogue["task_list"]["annotations"]["readOnlyHint"]
    assert not catalogue["schedule_update"]["annotations"]["readOnlyHint"]
    assert not catalogue["ai_ask"]["annotations"]["readOnlyHint"]
    schema = catalogue["schedule_import"]["inputSchema"]["properties"]["data"]
    assert set(schema["required"]) == {"previous","term","kind"}
    assert not schema["additionalProperties"]
    assert catalogue["schedule_project"]["inputSchema"]["properties"]["data"]["required"] == ["previous"]

def schedules(request):
    question = {"name": "ai_ask", "arguments": {"question": "问" * 40000}}
    answer = request({**call, "params": question})["result"]
    assert json.loads(answer["content"][0]["text"]) == {"answer": "已回答"}
    response = request({**call, "params":{"name":"task_list","arguments":{}}})
    assert json.loads(response["result"]["content"][0]["text"]) == [saved_task]
    assert "error" in request({**call, "params":{"name":"task_add","arguments":{"data":{"title":"复习计网"}}}})

    def invoke(name, data, error=None, **options):
        message = {"jsonrpc":"2.0","id":7,"method":"tools/call","params":{"name":"schedule_"+name,"arguments":{"data":data,**options}}}
        response = request(message)
        assert "result" in response, str(response)[:400]
        result = response["result"]
        text = result["content"][0]["text"]
        if error:
            assert result.get("isError") and error in text, text[:300]
            return
        assert not result.get("isError"), text[:300]
        return json.loads(text)
    term = "2026-2027-1"
    seat = {"name":"口试","code":"","campus":"","date":"2027-01-05","start":"08:00","end":"10:00","location":""}
    original = invoke("manual", {"term":term,"previous":{},"seat":seat})
    assert len(invoke("project", {"previous":original})["exams"]) == 1
    invoke("project", {"previous":original,"unrecognized":42},"未知字段")
    invoke("project", {}, "previous")
    line = ("学年\t学期\t课程代码\t课程名称\t考试校区\t考试地点\t考试时间\n"
            "2026-2027\t1\tTEST-A\t笔试\t仙林\t示例楼\t2027-01-04(08:00-09:30)\n").encode()
    raw = base64.b64encode(line).decode()
    args = {"kind":"exams","term":term,"previous":original,"revision":1}
    invoke("import", {"kind":"exams","term":term}, "previous", input=raw)
    invoke("import", {**args,"term":"2026-2027-2"}, "学期", input=raw)
    # A valid file at the kernel limit easily exceeds the former HTTP body limit.
    maximum = line.ljust(5 * 1024 * 1024, b" ")
    draft = invoke("import", args, input=base64.b64encode(maximum).decode())
    assert draft["term"] == term and draft["revision"] == 1
    assert draft["patch"] == draft["next"] and draft["next"]["exams"]["added"] == [seat]
    assert len(invoke("project", {"previous":draft["next"]})["exams"]) == 2
    invoke("import", args, "5 MiB", input=base64.b64encode(maximum+b" ").decode())
    invoke("update", draft["patch"], "SCHEDULE_CONFLICT", term=term, revision="1")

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
        self.wfile.write(json.dumps({"user": {"id":"fixture","role":"user"}, "mfaVerified":False,
            "csrfToken":"not-for-tools", "refreshToken":"not-for-tools"}).encode())

    def do_POST(self):
        if self.path not in ("/api/platform/sync", "/api/platform/ai") or self.headers.get("Authorization") != "Bearer " + bearer:
            self.send_error(403)
            return
        data = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
        if self.path == "/api/platform/ai":
            assert data["last"] and data["toolNames"] == []
            assert data["messages"] == [{"role":"user","content":"问" * 40000}]
            self.send_response(200)
            self.send_header("Content-Type","text/event-stream")
            self.end_headers()
            turn = json.dumps({"message":{"role":"assistant","content":"已回答"}})
            self.wfile.write(("event: message\ndata: " + turn + "\n\n").encode())
            return
        assert data["account"] == "fixture" and data["client"] == "cli"
        if "schedules" in data:
            update = data["schedules"][0]
            assert set(update["changes"]) == {"exams"} and "input" not in data
            response = {"schedules":{update["term"]:{"conflicts":["exams"],"revision":2,"plan":{}}}}
        else:
            assert data == {"account":"fixture", "client":"cli", "tasks":[]}
            response = {"tasks":[saved_task, {"id":"removed","title":"已删除","deleted":True}]}
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.end_headers()
        self.wfile.write(json.dumps(response).encode())

bearer = secrets.token_urlsafe(32)
with tempfile.TemporaryDirectory() as data, ThreadingHTTPServer(("127.0.0.1", 0), Identity) as server:
    threading.Thread(target=server.serve_forever, daemon=True).start()
    env = {"STUDEV_PLATFORM_URL": f"http://127.0.0.1:{server.server_port}",
           "STUDEV_PLATFORM_TOKEN": bearer, "STUDEV_MCP_TOOLS": ",".join(allowed)}
    if os.name == "nt":
        # Winsock resolves its providers relative to SystemRoot.
        env["SystemRoot"] = os.environ["SystemRoot"]
    path = Path(data) / "sample.xlsx.xls"
    path.write_text("学年\t学期\t课程代码\t课程名称\t考试校区\t考试地点\t考试时间\n"
                    "2026-2027\t1\tTEST-A\t笔试\t仙林\t示例楼\t2027-01-04(08:00-09:30)\n", encoding="utf-8")
    output = subprocess.check_output([binary,"schedule","import","--input",path,"--data","-"],
        cwd=data, env=env, input=b'{"previous":{},"term":"2026-2027-1","kind":"exams"}',timeout=10)
    assert json.loads(output)["patch"]["exams"]["rows"][0]["name"] == "笔试"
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
        def stdio(message):
            proc.stdin.write(json.dumps(message)+"\n")
            proc.stdin.flush()
            return json.loads(proc.stdout.readline())
        schedules(stdio)
        proc.stdin.close()
        proc.wait(timeout=5)
    assert proc.returncode==0
    print("stdio: tools, projection, 5 MiB import, conflict and operations refusal passed")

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
            c=http.client.HTTPConnection("127.0.0.1",port,timeout=15)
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
        schedules(lambda msg: post(msg,h)[2])
        print("http: tools, projection, 5 MiB import, conflict, bearer/origin and operations refusal passed")
    finally:
        proc.terminate();proc.wait(timeout=5)
        server.shutdown()

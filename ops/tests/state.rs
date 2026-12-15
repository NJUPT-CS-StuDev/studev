use age::secrecy::ExposeSecret;
use base64::{Engine, engine::general_purpose::STANDARD};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::{
    fs,
    io::{BufRead, BufReader, Write},
    net::TcpListener,
    process::{Command, Output},
    sync::{Arc, Mutex},
    thread,
};
use tempfile::{TempDir, tempdir};

struct Fixture {
    root: TempDir,
    url: String,
    recipient: String,
    mode: Arc<Mutex<String>>,
}
fn item(key: &str) -> Value {
    let data = serde_json::to_vec(&json!({"name":"sensitive-fixture-only","label":key})).unwrap();
    json!({"key":format!("platform-v1/{key}"),"data":STANDARD.encode(&data),"sha256":hex::encode(Sha256::digest(&data))})
}
impl Fixture {
    fn new() -> Self {
        let root = tempdir().unwrap();
        fs::create_dir(root.path().join("objects")).unwrap();
        let key = age::x25519::Identity::generate();
        fs::write(root.path().join("key"), key.to_string().expose_secret()).unwrap();
        let recipient = key.to_public().to_string();
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let url = format!("http://{}", listener.local_addr().unwrap());
        let mode = Arc::new(Mutex::new("ok".to_owned()));
        let m = mode.clone();
        thread::spawn(move || {
            for c in listener.incoming() {
                let Ok(mut c) = c else { break };
                let mut r = BufReader::new(c.try_clone().unwrap());
                let mut header = String::new();
                loop {
                    let mut s = String::new();
                    if r.read_line(&mut s).unwrap_or(0) == 0 || s == "\r\n" {
                        break;
                    }
                    header.push_str(&s);
                }
                let h = header.to_ascii_lowercase();
                let mode = m.lock().unwrap().clone();
                let mut status = "200 OK";
                let v = {
                    assert!(h.contains("authorization: bearer export-test"));
                    assert!(h.starts_with("get /api/platform/state/export"));
                    let second = h.contains("?cursor=page-2");
                    let mut v = json!({"version":1,"records":[item(if second{"second.json"}else{"first.json"})],"nextCursor":if second{Value::Null}else{json!("page-2")}});
                    if second {
                        match mode.as_str() {
                            "failure" => {
                                status = "409 Conflict";
                                v = json!({})
                            }
                            "cycle" => v["nextCursor"] = json!("page-2"),
                            "duplicate" => v["records"][0] = item("first.json"),
                            "corrupt" => v["records"][0]["sha256"] = json!("00"),
                            "missing-cursor" => {
                                v.as_object_mut().unwrap().remove("nextCursor");
                            }
                            _ => {}
                        }
                    }
                    v
                };
                let data = v.to_string();
                let _ = write!(
                    c,
                    "HTTP/1.1 {status}\r\nContent-Type: application/json\r\nConnection: close\r\nContent-Length: {}\r\n\r\n{data}",
                    data.len()
                );
            }
        });
        Self {
            root,
            url,
            recipient,
            mode,
        }
    }
    fn cmd(&self) -> Command {
        let mut cmd = Command::new(env!("CARGO_BIN_EXE_studev-ops"));
        cmd.env_clear()
            .env("STUDEV_PLATFORM_URL", &self.url)
            .env("STUDEV_STATE_EXPORT_TOKEN", "export-test")
            .env("STUDEV_AGE_RECIPIENT", &self.recipient)
            .env("STUDEV_AGE_IDENTITY_FILE", self.root.path().join("key"))
            .env("STUDEV_DEV_BACKUP_DIR", self.root.path().join("objects"))
            .env("STUDEV_SNAPSHOT_KEEP", "2");
        // Keep the test hermetic without removing WinSock's system location
        // or sending temporary ciphertext to a protected Windows directory.
        #[cfg(windows)]
        cmd.env("SystemRoot", std::env::var_os("SystemRoot").unwrap())
            .env("TEMP", self.root.path())
            .env("TMP", self.root.path());
        cmd
    }
    fn run(&self, args: &[&str]) -> Output {
        self.cmd().args(args).output().unwrap()
    }
    fn ok(&self, args: &[&str]) -> Value {
        let o = self.run(args);
        assert!(
            o.status.success(),
            "{args:?}: {}",
            String::from_utf8_lossy(&o.stderr)
        );
        serde_json::from_slice(&o.stdout).unwrap()
    }
    fn set(&self, s: &str) {
        *self.mode.lock().unwrap() = s.into();
    }
    fn snapshot(&self) -> String {
        let v = self.ok(&["snapshot"]);
        assert_eq!(v["snapshot"]["summary"]["records"], 2);
        assert_eq!(v["snapshot"]["summary"]["pages"], 2);
        v["snapshot"]["id"].as_str().unwrap().into()
    }
}
#[test]
fn encrypted_roundtrip_and_offline_recovery() {
    let f = Fixture::new();
    let id = f.snapshot();
    let obj = f
        .root
        .path()
        .join("objects/snapshots/v1")
        .join(format!("{id}.age"));
    let data = fs::read(&obj).unwrap();
    assert!(data.starts_with(b"age-encryption.org/v1"));
    assert!(!data.windows(22).any(|v| v == b"sensitive-fixture-only"));
    f.ok(&["snapshot", "verify", "--id", &id]);
    f.ok(&["restore", "--id", &id, "--check"]);
    let p = f.root.path().join("recovered.jsonl");
    f.ok(&["restore", "--id", &id, "--into-new", p.to_str().unwrap()]);
    let recovered = fs::read_to_string(&p).unwrap();
    assert_eq!(recovered.lines().count(), 3);
    assert!(recovered.contains("sensitive-fixture-only"));
    assert!(
        !f.run(&["restore", "--id", &id, "--into-new", p.to_str().unwrap()])
            .status
            .success()
    );
    assert_eq!(fs::read_to_string(&p).unwrap(), recovered);
    // The application and all account services can be down during recovery.
    let offline = || {
        let mut cmd = f.cmd();
        cmd.env_remove("STUDEV_PLATFORM_URL")
            .env_remove("STUDEV_STATE_EXPORT_TOKEN")
            .env_remove("STUDEV_AGE_RECIPIENT")
            .env("CI", "true");
        cmd
    };
    assert!(
        offline()
            .args(["restore", "--id", &id, "--check"])
            .output()
            .unwrap()
            .status
            .success()
    );
    let new_path = f.root.path().join("offline-recovery.jsonl");
    assert!(
        offline()
            .args([
                "restore",
                "--id",
                &id,
                "--into-new",
                new_path.to_str().unwrap()
            ])
            .output()
            .unwrap()
            .status
            .success()
    );
    assert_eq!(fs::read_to_string(new_path).unwrap(), recovered);
    let mut wrong = offline();
    wrong.env_remove("STUDEV_AGE_IDENTITY_FILE").env(
        "STUDEV_PLATFORM_TOKEN",
        "an-account-is-not-a-decryption-key",
    );
    assert!(
        !wrong
            .args(["restore", "--id", &id, "--check"])
            .output()
            .unwrap()
            .status
            .success()
    );
    let mut read = offline();
    read.env_remove("STUDEV_AGE_IDENTITY_FILE");
    assert!(
        read.args(["snapshot", "verify", "--id", &id])
            .output()
            .unwrap()
            .status
            .success()
    );
    let mut bad = data;
    let n = bad.len();
    bad[n - 1] ^= 1;
    fs::write(&obj, bad).unwrap();
    assert!(!f.run(&["snapshot", "verify", "--id", &id]).status.success());
}
#[test]
fn no_publish_on_failed_traversal() {
    let f = Fixture::new();
    let id = f.snapshot();
    for mode in ["failure", "cycle", "duplicate", "corrupt", "missing-cursor"] {
        f.set(mode);
        assert!(!f.run(&["snapshot"]).status.success(), "{mode}");
        let l = f.ok(&["snapshot", "list"]);
        assert_eq!(l["snapshots"].as_array().unwrap().len(), 1);
        assert_eq!(l["snapshots"][0]["id"], id);
    }
}
#[test]
fn retention_only_after_new_manifest() {
    let f = Fixture::new();
    let first = f.snapshot();
    let a = f.snapshot();
    let b = f.snapshot();
    let l = f.ok(&["snapshot", "list"]);
    let ids = l["snapshots"]
        .as_array()
        .unwrap()
        .iter()
        .map(|s| s["id"].as_str().unwrap())
        .collect::<Vec<_>>();
    assert_eq!(ids, vec![&b, &a]);
    assert!(
        !f.run(&["snapshot", "verify", "--id", &first])
            .status
            .success()
    );
}
#[test]
fn no_session_secrets_or_path_arguments() {
    let f = Fixture::new();
    assert!(!f.run(&["account", "show"]).status.success());
    assert!(!f.run(&["mcp", "stdio"]).status.success());
    assert!(
        !f.run(&["snapshot", "verify", "--id", "../../unrelated"])
            .status
            .success()
    );
    assert!(
        !f.run(&["move", "--url", "https://elsewhere.invalid/"])
            .status
            .success()
    );
}

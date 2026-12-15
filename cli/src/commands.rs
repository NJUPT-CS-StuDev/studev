use crate::platform::Endpoint;
use anyhow::{Result, bail, ensure};
use clap::{Arg, ArgAction, ArgMatches, Command};
use serde_json::{Map, Value, json};

#[derive(Clone, Copy)]
pub struct Spec {
    pub path: &'static [&'static str],
    pub name: &'static str,
    pub help: &'static str,
    pub params: &'static [(&'static str, Kind)],
    pub local: bool,
}
#[derive(Clone, Copy, PartialEq)]
pub enum Kind {
    Text,
    Optional,
    Flag,
}
use Kind::*;
pub const TABLE: &[Spec] = &[
    Spec {
        path: &["campus", "rooms"],
        name: "campus_rooms",
        help: "Public free classrooms on YYYY-MM-DD. Give either --time HH:MM (Asia/Shanghai) or --period N. Optional exact campus/building names and minimum minutes.",
        params: &[
            ("date", Text),
            ("time", Optional),
            ("period", Optional),
            ("campus", Optional),
            ("building", Optional),
            ("minutes", Optional),
        ],
        local: false,
    },
    Spec {
        path: &["campus", "courses"],
        name: "campus_courses",
        help: "Public lessons and labs for a class on YYYY-MM-DD (Asia/Shanghai)",
        params: &[("class", Text), ("date", Text)],
        local: false,
    },
    Spec {
        path: &["campus", "exams"],
        name: "campus_exams",
        help: "Public exam references for a class, optionally on YYYY-MM-DD. Never proves personal attendance or an assigned seat.",
        params: &[("class", Text), ("date", Optional)],
        local: false,
    },
    Spec {
        path: &["account", "show"],
        name: "account_show",
        help: "Show the authenticated account without session secrets",
        params: &[],
        local: false,
    },
    Spec {
        path: &["organization", "list"],
        name: "organization_list",
        help: "List organizations visible to this account",
        params: &[],
        local: false,
    },
    Spec {
        path: &["collection", "list"],
        name: "collection_list",
        help: "Read the authorized collection catalog",
        params: &[],
        local: false,
    },
    Spec {
        path: &["collection", "mine"],
        name: "collection_mine",
        help: "Read the current member's submissions",
        params: &[],
        local: false,
    },
    Spec {
        path: &["state", "snapshot"],
        name: "state_snapshot",
        help: "Export, encrypt and publish a complete rolling snapshot",
        params: &[],
        local: false,
    },
    Spec {
        path: &["state", "snapshot", "list"],
        name: "state_snapshot_list",
        help: "List completed snapshot manifests",
        params: &[],
        local: false,
    },
    Spec {
        path: &["state", "snapshot", "verify"],
        name: "state_snapshot_verify",
        help: "Check the stored ciphertext against its manifest",
        params: &[("id", Text)],
        local: false,
    },
    Spec {
        path: &["state", "restore"],
        name: "state_restore",
        help: "Rehearse owner-only decryption and archive validation locally",
        params: &[("id", Text), ("check", Flag), ("into-new", Optional)],
        local: true,
    },
    Spec {
        path: &["state", "mirror"],
        name: "state_mirror",
        help: "Copy and verify live attachments without overwriting objects",
        params: &[],
        local: false,
    },
    Spec {
        path: &["state", "move"],
        name: "state_move",
        help: "Plan or prepare a primary object-store cutover",
        params: &[("from", Text), ("to", Text), ("confirm", Optional)],
        local: true,
    },
];
fn build(path: &[&str]) -> Command {
    let mut c = Command::new(path.last().copied().unwrap_or("studev").to_owned());
    let spec = TABLE.iter().find(|s| s.path == path);
    if let Some(s) = spec {
        c = c.about(s.help);
        for &(key, t) in s.params {
            let a = Arg::new(key).long(key);
            c = c.arg(if t == Flag {
                a.action(ArgAction::SetTrue)
            } else {
                a.required(t == Text)
            });
        }
    } else {
        c = c.subcommand_required(true).arg_required_else_help(true);
    }
    let mut subs = std::collections::BTreeSet::new();
    for s in TABLE {
        if s.path.starts_with(path) && s.path.len() > path.len() {
            subs.insert(s.path[path.len()]);
        }
    }
    for n in subs {
        let mut v = path.to_vec();
        v.push(n);
        c = c.subcommand(build(&v));
    }
    c
}
pub fn cli() -> Command {
    build(&[])
        .version(crate::PRODUCT.version.as_str())
        .about("StuDev campus and platform client")
        .subcommand(
            Command::new("mcp")
                .about("Serve a single trusted operator over MCP")
                .subcommand_required(true)
                .subcommand(Command::new("stdio"))
                .subcommand(Command::new("http")),
        )
}
pub fn schema(s: &Spec) -> Map<String, Value> {
    let mut properties = Map::new();
    let mut required = Vec::new();
    for &(n, k) in s.params {
        properties.insert(
            n.into(),
            json!({"type":if k==Flag{"boolean"}else{"string"}}),
        );
        if k == Text {
            required.push(n);
        }
    }
    json!({"type":"object","properties":properties,"required":required,"additionalProperties":false}).as_object().unwrap().clone()
}
pub fn cli_input(m: &ArgMatches) -> Result<(&'static Spec, Map<String, Value>)> {
    let mut m = m;
    let mut path = Vec::new();
    while let Some((n, c)) = m.subcommand() {
        path.push(n);
        m = c;
    }
    let s = TABLE
        .iter()
        .find(|s| s.path == path.as_slice())
        .ok_or_else(|| anyhow::anyhow!("unknown command"))?;
    let mut a = Map::new();
    for &(n, t) in s.params {
        if t == Flag {
            if m.get_flag(n) {
                a.insert(n.into(), Value::Bool(true));
            }
        } else if let Some(v) = m.get_one::<String>(n) {
            a.insert(n.into(), Value::String(v.clone()));
        }
    }
    Ok((s, a))
}
fn validate(s: &Spec, a: &Map<String, Value>) -> Result<()> {
    ensure!(
        a.keys().all(|k| s.params.iter().any(|(n, _)| n == k)),
        "unknown argument"
    );
    for &(n, t) in s.params {
        match a.get(n) {
            Some(v) => ensure!(
                if t == Flag {
                    v.is_boolean()
                } else {
                    v.as_str().is_some_and(|s| !s.is_empty() && s.len() <= 4096)
                },
                "invalid argument: {n}"
            ),
            None => ensure!(t != Text, "missing argument: {n}"),
        }
    }
    Ok(())
}
pub async fn execute(s: &Spec, a: &Map<String, Value>) -> Result<Value> {
    validate(s, a)?;
    let id = || a["id"].as_str().unwrap();
    match s.name {
        "campus_rooms" | "campus_courses" | "campus_exams" => crate::campus::query(s.name, a).await,
        "state_snapshot" => crate::snapshot::snapshot().await,
        "state_snapshot_list" => crate::snapshot::list().await,
        "state_snapshot_verify" => crate::snapshot::verify(id()).await,
        "state_restore" => {
            crate::snapshot::restore(
                id(),
                a.get("check") == Some(&Value::Bool(true)),
                a.get("into-new").and_then(Value::as_str),
            )
            .await
        }
        "state_mirror" | "state_move" => crate::transfers::dispatch(s.name, a).await,
        name => {
            let path = match name {
                "account_show" => "/api/platform/auth/session",
                "organization_list" => "/api/platform/organizations",
                "collection_list" => "/api/platform/collections",
                "collection_mine" => "/api/platform/collections/mine",
                _ => bail!("unimplemented command"),
            };
            let v = Endpoint::from_env()?
                .get(path, &[], "STUDEV_PLATFORM_TOKEN")
                .await?;
            if name == "account_show" {
                Ok(json!({"user":v.get("user"),"mfaVerified":v.get("mfaVerified")}))
            } else {
                Ok(v)
            }
        }
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn paths_and_flags() {
        cli().debug_assert();
        for s in TABLE {
            let mut v = vec![String::from("studev")];
            v.extend(s.path.iter().map(|s| s.to_string()));
            for (key, t) in s.params {
                if *t == Text {
                    v.push(format!("--{key}"));
                    v.push(String::from("sample"));
                }
            }
            let m = cli().try_get_matches_from(v).unwrap();
            assert_eq!(cli_input(&m).unwrap().0.name, s.name);
        }
    }
    #[test]
    fn validation() {
        let spec = TABLE.iter().find(|s| s.name == "account_show").unwrap();
        assert!(
            validate(
                spec,
                &json!({"origin":"https://elsewhere.invalid"})
                    .as_object()
                    .unwrap()
                    .clone()
            )
            .is_err()
        );
    }
}

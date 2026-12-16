use crate::platform::{Endpoint, summary};
use anyhow::{Context, Result, ensure};
use clap::{Arg, ArgAction, ArgMatches, Command};
use serde_json::{Map, Value, json};
use std::io::Read;

#[derive(Clone, Copy)]
pub struct Spec {
    pub path: &'static [&'static str],
    pub name: &'static str,
    pub help: &'static str,
    pub params: &'static [(&'static str, Kind)],
    pub access: Access,
    operation: Operation,
}

#[derive(Clone, Copy, PartialEq)]
pub enum Access {
    Public,
    Read,
    Write,
    Delete,
}

#[derive(Clone, Copy, PartialEq)]
pub enum Kind {
    Text,
    Optional,
    Flag,
    Data,
}

#[derive(Clone, Copy)]
enum Operation {
    Campus,
    Sync,
    Local,
    Api(&'static str, &'static str),
}
use Access::*;
use Kind::*;
use Operation::*;

// A terminal path and an MCP name are derived from one declaration.
// Permissions on accounts, organizations, records and revisions are checked by the server.
macro_rules! op {
    ($group:literal, $command:literal, $access:ident, $op:expr, $help:literal $(, $arg:literal:$kind:ident)* $(,)?) => {
        Spec{path:&[$group,$command],name:concat!($group,"_",$command),help:$help,params:&[$(($arg,$kind)),*],access:$access,operation:$op}
    };
}
pub const TABLE: &[Spec] = &[
    op!(
        "campus",
        "guide",
        Public,
        Campus,
        "查看学校入口、各学期的考表通知、课表和考表导入步骤及课程简称。"
    ),
    op!("campus","rooms",Public,Campus,"按日期和时间或节次查空教室，时间为北京时间。","date":Text,"time":Optional,"period":Optional,"campus":Optional,"building":Optional,"minutes":Optional),
    op!("campus","courses",Public,Campus,"查班级在指定日期的课程和实验。","class":Text,"date":Text),
    op!("campus","exams",Public,Campus,"查班级参考考表。默认本学期，可指定日期或学期。","class":Text,"date":Optional,"term":Optional),
    op!(
        "account",
        "show",
        Read,
        Api("GET", "auth/session"),
        "查看当前账号、角色和待完成的验证。"
    ),
    op!(
        "account",
        "devices",
        Read,
        Api("GET", "auth/devices"),
        "查看已登录设备。"
    ),
    op!("account","revoke",Delete,Api("POST","auth/devices/:id/revoke"),"退出指定设备。","id":Text),
    op!("account","update",Write,Api("POST","auth/profile"),"更新个人资料，须带上当前 revision。","data":Data),
    op!(
        "organization",
        "list",
        Public,
        Api("GET", "organizations"),
        "查看公开组织名录。"
    ),
    op!("organization","roster",Public,Api("GET","public/roster"),"查看公开成员名单，可指定学年。","year":Optional),
    op!("organization","save",Write,Api("POST","admin/organizations"),"站长新建或修改组织。","data":Data),
    op!("organization","delete",Delete,Api("DELETE","admin/organizations/:id"),"站长删除未被引用的组织。","id":Text),
    op!("member","list",Read,Api("GET","members"),"按昵称查询成员公开资料，支持 offset 和 limit。","query":Optional,"offset":Optional,"limit":Optional),
    op!("member","show",Read,Api("GET","members/:id"),"查看成员公开资料。","id":Text),
    op!("admin","users",Read,Api("GET","admin/users"),"管理账号列表，需管理员权限。","refresh":Flag),
    op!("admin","user",Read,Api("GET","admin/users/:id"),"查看管理权限内的账号资料。","id":Text),
    op!("admin","create",Write,Api("POST","admin/users"),"站长预录用户。预录管理员须本人验证。","data":Data),
    op!("admin","batch",Write,Api("POST","admin/users/batch"),"站长按组织批量预录成员。","data":Data),
    op!("admin","update",Write,Api("POST","admin/users/:id"),"修改账号或任职，须带上 revision。角色变更须本人验证。","id":Text,"data":Data),
    op!("admin","delete",Delete,Api("DELETE","admin/users/:id"),"删除权限范围内的账号。","id":Text),
    op!(
        "admin",
        "audit",
        Read,
        Api("GET", "admin/audit"),
        "站长查看平台业务审计记录。"
    ),
    op!("collection","list",Read,Api("GET","collections"),"查询可见收集。可选 orgId。","orgId":Optional),
    op!("collection","show",Read,Api("GET","collections/items/:id"),"查看收集、轮次和自己的提交。","id":Text,"round":Optional),
    op!(
        "collection",
        "mine",
        Read,
        Api("GET", "collections/mine"),
        "查看我的提交记录。"
    ),
    op!(
        "collection",
        "people",
        Read,
        Api("GET", "collections/people"),
        "查看可管理组织的收集对象。"
    ),
    op!("collection","create",Write,Api("POST","collections/items"),"创建草稿或发布收集。","data":Data),
    op!("collection","update",Write,Api("POST","collections/items/:id"),"修改收集和发布范围，须带上 revision。","id":Text,"data":Data),
    op!("collection","unpublish",Write,Api("POST","collections/items/:id/unpublish"),"撤回至草稿，保留提交记录。","id":Text,"revision":Text),
    op!("collection","delete",Delete,Api("DELETE","collections/items/:id"),"删除符合条件的草稿。","id":Text,"revision":Text),
    op!("collection","duplicate",Write,Api("POST","collections/items/:id/duplicate"),"复制为新草稿。","id":Text),
    op!("collection","round",Write,Api("POST","collections/items/:id/rounds"),"添加收集轮次。","id":Text,"data":Data),
    op!("collection","revise",Write,Api("POST","collections/items/:id/rounds/:round"),"修改收集轮次。","id":Text,"round":Text,"data":Data),
    op!("collection","progress",Read,Api("GET","collections/items/:id/rounds/:round/submissions"),"按权限查看收集进度或明细。","id":Text,"round":Text),
    op!("collection","csv",Read,Api("GET","collections/items/:id/rounds/:round/csv"),"导出指定轮次的 CSV。","id":Text,"round":Text),
    op!("collection","files",Read,Api("POST","collections/items/:id/rounds/:round/files"),"按 submissionIds 查看附件清单。","id":Text,"round":Text,"data":Data),
    op!("collection","submit",Write,Api("POST","collections/items/:id/rounds/:round/submissions"),"提交指定轮次的答卷。","id":Text,"round":Text,"data":Data),
    op!("submission","show",Read,Api("GET","collections/submissions/:id"),"查看一条提交记录。","id":Text),
    op!("submission","edit",Write,Api("POST","collections/submissions/:id/edit"),"按当前版本修改提交。","id":Text,"data":Data),
    op!("submission","review",Write,Api("POST","collections/submissions/:id/review"),"按当前版本审核提交。","id":Text,"data":Data),
    op!("submission","download",Read,Api("POST","collections/submissions/:id/files/:file/download"),"下载授权范围内的单个附件，返回 Base64 内容。","id":Text,"file":Text),
    op!("schedule","show",Read,Sync,"查看指定学期的个人日程和版本。","term":Text),
    op!("schedule","update",Write,Sync,"按版本更新日程中的 courses、exams 或 last，保留其他部分。","term":Text,"revision":Text,"data":Data),
    op!("schedule","clear",Delete,Sync,"清空该学期的个人日程，必须指定最新版本。","term":Text,"revision":Text),
    op!("sync","status",Read,Sync,"查看最近同步的设备、变更和各部分版本。","term":Optional),
    op!("settings", "show", Read, Sync, "查看已同步的日程设置。"),
    op!("settings","update",Write,Sync,"更新指定设置项，不变更其他设置。","data":Data),
    op!("task","list",Read,Sync,"列出当前待办。","all":Flag),
    op!("task","add",Write,Sync,"新建待办。data 包含 title，可指定 due、note、date、start 和 end。","data":Data),
    op!("task","update",Write,Sync,"修改一项待办。仅发送要修改的字段，null 表示移除。","id":Text,"data":Data),
    op!("task","finish",Write,Sync,"完成一项待办。","id":Text),
    op!("task","reopen",Write,Sync,"将已完成的待办重新列为待办。","id":Text),
    op!("task","delete",Delete,Sync,"删除一项待办。","id":Text),
    op!("schedule","import",Read,Local,"预览本地课表或考表，data 含 kind、term、previous，可用 --input 指定文件或传入 Base64。","data":Data,"input":Text),
    op!("schedule","project",Read,Local,"用本地日程和公开安排计算考试、核对和课程关联，无写入。","data":Data),
    op!("schedule","manual",Read,Local,"预览添加、修改或删除一场个人考试。","data":Data),
    op!("schedule","review",Read,Local,"预览采用、保留或撤销核对结果。","data":Data),
    op!("schedule","attend",Read,Local,"预览指定场次的参加状态。","data":Data),
    op!("schedule","related",Read,Local,"预览与课程关联的考试。","data":Data),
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
                a.required(matches!(t, Text | Data)).help(match t {
                    Data => "JSON 对象。传 - 从标准输入读取。",
                    _ if key == "input" => "文件路径。原文件只在本机解析。",
                    _ => key,
                })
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
    if path == ["admin", "create"] || path == ["admin", "update"] {
        c = c.arg(
            Arg::new("verify")
                .long("verify")
                .action(ArgAction::SetTrue)
                .help("在终端输入本人的动态验证码"),
        );
    }
    if path.len() == 1 {
        c = crate::credentials::add_commands(c, path[0]);
    }
    c
}
pub fn cli() -> Command {
    build(&[])
        .version(crate::PRODUCT.version.as_str())
        .about("StuDev 校园与平台客户端")
        .subcommand(
            Command::new("mcp")
                .about("为本机助手提供已授权的 StuDev 工具")
                .subcommand_required(true)
                .subcommand(Command::new("stdio"))
                .subcommand(Command::new("http")),
        )
}

pub fn schema(s: &Spec) -> Map<String, Value> {
    let mut properties = Map::new();
    let mut required = vec![];
    for &(name, kind) in s.params {
        let field = match kind {
            Flag => json!({"type":"boolean"}),
            Data => json!({"type":"object"}),
            _ if name == "input" => {
                json!({"type":"string","description":"文件内容的 Base64，不接受本地路径。"})
            }
            _ => json!({"type":"string","minLength":1,"maxLength":4096}),
        };
        properties.insert(name.into(), field);
        if matches!(kind, Text | Data) {
            required.push(name);
        }
    }
    json!({"type":"object","properties":properties,"required":required,"additionalProperties":false}).as_object().unwrap().clone()
}

pub fn read_input() -> Result<Value> {
    let mut raw = vec![];
    std::io::stdin()
        .take(64 * 1024 * 1024 + 1)
        .read_to_end(&mut raw)?;
    ensure!(raw.len() <= 64 * 1024 * 1024, "input too large");
    serde_json::from_slice(&raw).context("标准输入需要有效 JSON")
}
pub type Args = Map<String, Value>;
pub fn cli_input(m: &ArgMatches) -> Result<(&'static Spec, Args)> {
    let mut m = m;
    let mut path = Vec::new();
    while let Some((n, c)) = m.subcommand() {
        path.push(n);
        m = c;
    }
    let s = TABLE
        .iter()
        .find(|s| s.path == path.as_slice())
        .context("unknown command")?;
    let mut a = Map::new();
    for &(n, t) in s.params {
        if t == Flag {
            if m.get_flag(n) {
                a.insert(n.into(), Value::Bool(true));
            }
        } else if let Some(v) = m.get_one::<String>(n) {
            let value = match t {
                Data if v == "-" => read_input()?,
                Data => serde_json::from_str(v).context("--data 需要有效的 JSON 对象")?,
                _ if n == "input" => crate::attachments::encode_file(v)?.into(),
                _ => v.clone().into(),
            };
            a.insert(n.into(), value);
        }
    }
    Ok((s, a))
}
fn validate(s: &Spec, a: &Args) -> Result<()> {
    ensure!(
        a.keys().all(|k| s.params.iter().any(|(n, _)| n == k)),
        "unknown argument"
    );
    for &(n, t) in s.params {
        let Some(v) = a.get(n) else {
            ensure!(matches!(t, Flag | Optional), "missing argument: {n}");
            continue;
        };
        let valid = match t {
            Flag => v.is_boolean(),
            Data => v.as_object().is_some_and(|o| {
                ![
                    "totp",
                    "accessToken",
                    "refreshToken",
                    "csrfToken",
                    "password",
                    "receiptToken",
                    "currentPassword",
                    "newPassword",
                ]
                .iter()
                .any(|k| o.contains_key(*k))
            }),
            _ => v.as_str().is_some_and(|v| {
                !v.is_empty() && v.len() <= if n == "input" { 48 * 1024 * 1024 } else { 4096 }
            }),
        };
        ensure!(valid, "invalid argument: {n}");
    }
    Ok(())
}
pub fn revision(a: &Args) -> Result<u64> {
    let n = a["revision"]
        .as_str()
        .unwrap()
        .parse::<u64>()
        .context("invalid revision")?;
    ensure!(n <= 9_007_199_254_740_991, "invalid revision");
    Ok(n)
}
fn api_path<'a>(pattern: &str, a: &'a Args) -> Result<(String, Vec<(&'a str, &'a str)>)> {
    let mut path = String::new();
    for segment in pattern.split('/') {
        if !path.is_empty() {
            path.push('/')
        }
        if let Some(key) = segment.strip_prefix(':') {
            let id = a.get(key).and_then(Value::as_str).context("invalid id")?;
            ensure!(
                !id.is_empty()
                    && id.len() <= 128
                    && id.chars().all(|c| c.is_alphanumeric()
                        || matches!(c, '-' | '_')
                        || (pattern == "admin/organizations/:id" && matches!(c, '/' | ':'))),
                "invalid {key}"
            );
            path.extend(url::form_urlencoded::byte_serialize(id.as_bytes()));
        } else {
            path.push_str(segment)
        }
    }
    let mut query = vec![];
    for (key, v) in a {
        if matches!(key.as_str(), "data" | "revision")
            || pattern.split('/').any(|s| s.strip_prefix(':') == Some(key))
        {
            continue;
        }
        if let Some(s) = v.as_str() {
            query.push((key.as_str(), s));
        } else if v == true {
            query.push((key.as_str(), "1"));
        }
    }
    Ok((path, query))
}
pub async fn execute(s: &Spec, a: &Args, verify: bool) -> Result<Value> {
    validate(s, a)?;
    match s.operation {
        Campus => crate::campus::query(s.name, a).await,
        Sync => crate::sync::query(s.name, a).await,
        Local => crate::sync::local(s.name, a),
        Api(verb, pattern) => {
            let (path, query) = api_path(pattern, a)?;
            let mut payload = a.get("data").cloned().unwrap_or_else(|| json!({}));
            if a.contains_key("revision") {
                payload["revision"] = revision(a)?.into();
            }
            if verify {
                ensure!(
                    matches!(s.name, "admin_create" | "admin_update"),
                    "unexpected verification"
                );
                payload["totp"] = rpassword::prompt_password("动态验证码或恢复码 ")?.into();
            }
            let endpoint = Endpoint::new()?;
            if s.name == "collection_files" {
                ensure!(
                    payload.get("attachments").is_none() && payload["submissionIds"].is_array(),
                    "expected submissionIds"
                );
            }
            if s.name == "collection_submit" {
                return crate::attachments::submit(&endpoint, &path, payload).await;
            }
            let mode = match s.name {
                "collection_list" | "collection_show" => crate::platform::Audience::Visitor,
                _ if s.access == Public => crate::platform::Audience::Public,
                _ => crate::platform::Audience::Signed,
            };
            let v = endpoint
                .send(
                    verb,
                    &path,
                    &query,
                    (verb != "GET").then_some(&payload),
                    mode,
                )
                .await?;
            match s.name {
                "account_show" => Ok(summary(&v)),
                "submission_download" => crate::attachments::download(&v["download"]).await,
                _ => Ok(v),
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn cli_schema_and_routes_agree() {
        cli().debug_assert();
        let mut names = std::collections::HashSet::new();
        for s in TABLE {
            assert!(names.insert(s.name));
            let mut v = vec![String::from("studev")];
            v.extend(s.path.iter().map(|s| s.to_string()));
            for &(key, t) in s.params {
                if matches!(t, Text | Data) {
                    v.push(format!("--{key}"));
                    v.push(
                        match key {
                            "data" => "{}",
                            "input" => "Cargo.toml",
                            "revision" => "1",
                            _ => "sample",
                        }
                        .into(),
                    );
                }
            }
            let m = cli().try_get_matches_from(v).unwrap();
            let (resolved, args) = cli_input(&m).unwrap();
            assert_eq!(resolved.name, s.name);
            validate(s, &args).unwrap();
            if let Api(_, route) = s.operation {
                let (path, _) = api_path(route, &args).unwrap();
                assert!(!path.contains(':'));
                assert!(!path.contains("export/state"));
            }
        }
        assert!(
            cli()
                .try_get_matches_from(["studev", "state", "snapshot"])
                .is_err()
        );
    }
    #[test]
    fn ids_cannot_change_the_target_route() {
        for id in ["..", ".", "a/b", "?foo", "x%2Fz", "x#y", r"a\b", "a%00"] {
            assert!(api_path("members/:id", json!({"id":id}).as_object().unwrap()).is_err());
        }
        let spec = TABLE.iter().find(|s| s.name == "account_show").unwrap();
        assert!(
            validate(
                spec,
                json!({"origin":"https://elsewhere.invalid"})
                    .as_object()
                    .unwrap()
            )
            .is_err()
        );
    }
}

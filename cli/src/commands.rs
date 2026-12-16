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
    OptionalData,
}

#[derive(Clone, Copy)]
enum Operation {
    Ask,
    Campus,
    Sync,
    Local,
    View,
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
        "查看学校入口、各学期的考表通知、导入步骤、课程简称和校园帮助。"
    ),
    op!("campus","rooms",Public,Campus,"按日期和时间或节次查空教室，时间为北京时间。","date":Text,"time":Optional,"period":Optional,"campus":Optional,"building":Optional,"minutes":Optional),
    op!("campus","courses",Public,Campus,"查班级在指定日期的课程和实验。","class":Text,"date":Text),
    op!("campus","exams",Public,Campus,"查班级参考考表。默认本学期，可指定日期或学期。history 单列所选学期该班的官方发布记录。","class":Text,"date":Optional,"term":Optional,"history":Flag),
    op!("campus","schedule",Public,Campus,"按课程名称、课程代码、老师、班级或教室查询全校开课安排。每页 24 条，offset 从 0 开始。","of":Text,"term":Optional,"offset":Optional),
    op!("campus","curriculum",Public,Campus,"查询专业培养方案。可指定入学年份，未确定专业或年级时返回可选项。","major":Text,"grade":Optional),
    op!("campus","course",Public,Campus,"按课程名称或代码查知识点、试卷和共享资料。原文 id 可交给 campus read。","course":Text),
    op!("campus","search",Public,Campus,"搜索公开资料。in 可限定搜索范围，offset 从 0 开始。正文用 campus read 读取。","query":Text,"in":Optional,"offset":Optional),
    op!("campus","read",Public,Campus,"按搜索或课程返回的 16 位原文 id 阅读正文及附件信息。若有 next，用它继续读取。","id":Text,"offset":Optional),
    op!("campus","place",Public,Campus,"按地点名称、别名或教室号查校园地点和开放时间。","query":Text),
    op!("campus","nearby",Public,Campus,"按起点和类别找附近地点，按直线距离排列。what 可填食堂、超市便利等。","near":Text,"what":Text),
    op!("campus","route",Public,Campus,"按名称或地图 id 规划步行 walk 或骑行 bike。same-place 和 within-building 只给位置，不估算距离和用时。to-entrance 的里程只到楼入口。","from":Text,"to":Text,"mode":Optional),
    op!("ai","ask",Write,Ask,"向 StuDev AI 提问一次，消耗当前账号的免费额度。仅发送问题和默认校区，不调用工具。请勿自动重试。","question":Text),
    op!(
        "account",
        "config",
        Public,
        Api("GET", "auth/config"),
        "查看注册与邮件服务是否开放。"
    ),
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
    op!("member","avatar",Public,Api("GET","members/:id/avatar"),"按公开成员 ID 获取头像的格式、字节数和 Base64 内容。","id":Text),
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
    op!("collection","download",Read,Api("POST","collections/items/:id/rounds/:round/files"),"按附件清单中的 submissionId、id 和 revision 批量读取授权附件的 Base64 内容。每批最多 32 MiB。","id":Text,"round":Text,"data":Data),
    op!("collection","submit",Write,Api("POST","collections/items/:id/rounds/:round/submissions"),"提交指定轮次的答卷。","id":Text,"round":Text,"data":Data),
    op!("submission","show",Read,Api("GET","collections/submissions/:id"),"查看一条提交记录。","id":Text),
    op!("submission","edit",Write,Api("POST","collections/submissions/:id/edit"),"按当前版本修改提交。","id":Text,"data":Data),
    op!("submission","review",Write,Api("POST","collections/submissions/:id/review"),"按当前版本审核提交。","id":Text,"data":Data),
    op!("submission","download",Read,Api("POST","collections/submissions/:id/files/:file/download"),"下载授权范围内的单个附件，返回 Base64 内容。","id":Text,"file":Text),
    op!("schedule","show",Read,Sync,"查看指定学期的个人日程和版本。","term":Text),
    op!("schedule","update",Write,Sync,"按版本更新日程中的 courses、exams、labs 或 last，保留其他部分。","term":Text,"revision":Text,"data":Data),
    op!("schedule","clear",Delete,Sync,"清空该学期的个人日程，必须指定最新版本。","term":Text,"revision":Text),
    op!("sync","status",Read,Sync,"查看待办和设置最近同步。指定 term 或 year（如 2026-2027）同时查询对应个人日程。","term":Optional,"year":Optional),
    op!("settings", "show", Read, Sync, "查看已同步的日程设置。"),
    op!("settings","update",Write,Sync,"更新指定设置项，不变更其他设置。","data":Data),
    op!("task","list",Read,Sync,"列出本人已保存的待办和子项，含已完成项。只有 due 表示个人截止时间。指定 all 可查看已删除项。","all":Flag),
    op!("task","suggestions",Read,View,"根据参加的考试和实验提供复习、写报告的建议。eventDate 仅表示活动日期，不能据此推算截止时间。此查询不会保存待办。","term":Optional,"class":Optional,"cloud":Flag,"data":OptionalData),
    op!("task","add",Write,Sync,"直接保存用户明确要求添加的待办。data 必填 title，可指定 note、date、start 和 end。仅在用户指定截止时间时填写 due。","data":Data,"term":Optional,"suggestionKey":Optional),
    op!("task","update",Write,Sync,"修改一项待办。仅发送要修改的字段，null 表示移除。","id":Text,"data":Data),
    op!("task","finish",Write,Sync,"完成一项待办。","id":Text),
    op!("task","reopen",Write,Sync,"将已完成的待办重新列为待办。","id":Text),
    op!("task","delete",Delete,Sync,"删除一项待办。","id":Text),
    op!("schedule","export",Read,View,"导出所选学期的 iCalendar 文本。未参加的场次、待办建议和未加入日程的公开考试不导出。班级参考见 classReferences。","term":Optional,"class":Optional,"kinds":Optional,"cloud":Flag,"data":OptionalData),
    op!("schedule","view",Read,View,"按日、周或学期查日程。data 传本地计划，cloud 读取已同步日程，all 包括隐藏图层。考试 basis 区分 imported 个人导入、manual 手动添加和 class-reference 班级参考。confirmedAt 记录核对时间，有 review 仍需核对。deadlines 只含个人截止，done 表示已完成。coverage 中 outside-coverage 表示缺少数据。","scale":Text,"date":Optional,"term":Optional,"class":Optional,"cloud":Flag,"all":Flag,"data":OptionalData),
    op!("schedule","slots",Read,View,"在同一学期的 from 至 to（含首尾，最多 60 天）找可用时段。minutes 为时长，earliest 和 latest 默认 08:00 到 22:00。task 指定要移动的待办 id，会排除自身并遵守其截止时间。只读，最多 12 条。检查 coverage 和 examBasis，未知日程不能当作空闲，classReference 为班级参考，pendingReview 为仍需核对的个人考试数。","from":Text,"to":Text,"minutes":Text,"earliest":Optional,"latest":Optional,"task":Optional,"class":Optional,"cloud":Flag,"data":OptionalData),
    op!("schedule","labprompt",Read,Local,"获取实验表整理提示词。data 传 term 和可选的 class。","data":Data),
    op!("schedule","import",Read,Local,"预览课表、考表或实验表 JSON（labs，使用公开校历）。data 必填 kind、term、previous，首次用 {}。可带 revision，确认后用原版本和 patch 更新。","data":Data,"input":Text,"resolve":Flag),
    op!("schedule","project",Read,Local,"用 data.previous 的完整计划与公开安排计算考试、核对和课程关联，无写入。","data":Data),
    op!("schedule","manual",Read,Local,"预览添加、修改或删除一场个人考试。","data":Data),
    op!("schedule","review",Read,Local,"预览采用、保留或撤销核对结果。","data":Data),
    op!("schedule","attend",Read,Local,"预览指定场次的参加状态。","data":Data),
    op!("schedule","forget",Read,Local,"预览移除个人考表，保留手动添加的考试。","data":Data),
    op!("schedule","related",Read,Local,"预览与课程关联的考试。","data":Data),
];
const ALL_LAYERS: &str =
    "查询全部图层，包括已隐藏的图层。仍排除不参加的安排和已删除的待办。仅影响本次查询。";
const CALENDARS: &str = "用英文逗号分隔。lessons 包含课程、实验和停课日，exams 为考试，tasks 包含跨学期的未完成个人待办时段和截止，run 为已选早锻炼。默认全部。";
const SOURCE: &str = "保存用户明确选中的建议时，传已同步日程生成的建议 key 和 term。保存后记住该建议，不从活动日期推算截止。返回 task 和 sourceRemembered，若为 false 请勿重复创建。";
const EXAM_HISTORY: &str =
    "单列所选学期的完整发布记录，最新在前，连续未记录本班变更的版本合为一组。日期只筛选当前考表。";
fn data_schema(name: &str) -> Option<Value> {
    crate::schedule::schema(name).or_else(|| crate::attachments::schema(name))
}
fn build(path: &[&str]) -> Command {
    let mut c = Command::new(path.last().copied().unwrap_or("studev").to_owned());
    let spec = TABLE.iter().find(|s| s.path == path);
    if let Some(s) = spec {
        c = c.about(s.help);
        for &(key, t) in s.params {
            if key == "question" {
                c = c.arg(
                    Arg::new(key)
                        .index(1)
                        .default_value("-")
                        .help("问题。省略或传 - 从标准输入读取纯文本。"),
                );
                continue;
            }
            let mut a = Arg::new(key).long(key);
            if key == "cloud" {
                a = a.help("读取已同步的个人日程、设置和待办。不能同时传 --data。");
            }
            if key == "resolve" {
                a = a.help("下载该学期的公开课程，在本机匹配教学班。仅用于 courses。");
            }
            if key == "history" {
                a = a.help(EXAM_HISTORY);
            }
            if key == "all" && s.name == "schedule_view" {
                a = a.help(ALL_LAYERS);
            }
            c = c.arg(if t == Flag {
                a.action(ArgAction::SetTrue)
            } else if matches!(t, Data | OptionalData)
                && let Some(schema) = data_schema(s.name)
            {
                let keys = schema["properties"]
                    .as_object()
                    .unwrap()
                    .keys()
                    .map(|k| {
                        if schema["required"]
                            .as_array()
                            .unwrap()
                            .iter()
                            .any(|v| v == k)
                        {
                            format!("{k}（必填）")
                        } else {
                            k.to_string()
                        }
                    })
                    .collect::<Vec<_>>();
                a.required(t == Data).help(format!(
                    "JSON 对象可包含 {}。传 - 从标准输入读取。",
                    keys.join("、")
                ))
            } else {
                a.required(matches!(t, Text | Data)).help(match t {
                    Data | OptionalData => "JSON 对象。传 - 从标准输入读取。",
                    _ if key == "kinds" => CALENDARS,
                    _ if key == "suggestionKey" => SOURCE,
                    _ if key == "scale" => "day、week 或 term",
                    _ if key == "input" => "文件路径。最大 5 MiB，原文件只在本机解析。",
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
    if path == ["schedule", "export"] {
        c = c.arg(
            Arg::new("raw")
                .long("raw")
                .action(ArgAction::SetTrue)
                .help("直接将 .ics 内容写到标准输出，便于重定向到文件。"),
        );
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
            Flag if name == "cloud" => {
                json!({"type":"boolean","description":"显式读取已同步的个人日程、设置和待办。不能同时传 data。"})
            }
            Flag if name == "resolve" => {
                json!({"type":"boolean","description":"下载该学期的公开课程，在本机匹配教学班。仅用于 courses。"})
            }
            Flag if name == "all" && s.name == "schedule_view" => {
                json!({"type":"boolean","description":ALL_LAYERS})
            }
            Flag if name == "history" => json!({"type":"boolean","description":EXAM_HISTORY}),
            Flag => json!({"type":"boolean"}),
            _ if name == "kinds" => {
                json!({"type":"string","description":CALENDARS,"pattern":"^(lessons|exams|tasks|run)(,(lessons|exams|tasks|run))*$"})
            }
            Data | OptionalData => data_schema(s.name).unwrap_or_else(|| json!({"type":"object"})),
            _ if name == "question" => {
                json!({"type":"string","minLength":1,"maxLength":crate::ai::MAX_QUESTION})
            }
            _ if name == "suggestionKey" => {
                json!({"type":"string","description":SOURCE,"pattern":"^(lab|exam):.+"})
            }
            _ if name == "scale" => json!({"type":"string","enum":["day","week","term"]}),
            _ if name == "mode" && s.name == "campus_route" => {
                json!({"type":"string","enum":["walk","bike"]})
            }
            _ if name == "in" && s.name == "campus_search" => {
                json!({"type":"string","enum":crate::campus::channels()})
            }
            _ if name == "id" && s.name == "campus_read" => {
                json!({"type":"string","pattern":"^[0-9a-f]{16}$"})
            }
            _ if name == "offset" && s.path[0] == "campus" => {
                json!({"type":"string","pattern":"^[0-9]+$"})
            }
            _ if s.name == "schedule_slots" && matches!(name, "from" | "to") => {
                json!({"type":"string","format":"date","description":"北京时间，YYYY-MM-DD"})
            }
            _ if s.name == "schedule_slots" && matches!(name, "earliest" | "latest") => {
                json!({"type":"string","pattern":"^([01][0-9]|2[0-3]):[0-5][0-9]$","description":"每日时间范围，HH:mm"})
            }
            _ if s.name == "schedule_slots" && name == "minutes" => {
                json!({"type":"string","pattern":"^([1-9][0-9]?|[1-7][0-9]{2}|8[0-3][0-9]|840)$","description":"连续 1 至 840 分钟"})
            }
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
                _ if n == "question" && v == "-" => crate::ai::read_question()?.into(),
                Data | OptionalData if v == "-" => read_input()?,
                Data | OptionalData => {
                    serde_json::from_str(v).context("--data 需要有效的 JSON 对象")?
                }
                _ if n == "input" => crate::attachments::encode_file(
                    v,
                    if s.name == "schedule_import" {
                        studev_core::MAX_FILE
                    } else {
                        crate::attachments::MAX_FILE
                    },
                )?
                .into(),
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
            ensure!(
                matches!(t, Flag | Optional | OptionalData),
                "missing argument: {n}"
            );
            continue;
        };
        let valid = match t {
            Flag => v.is_boolean(),
            Data | OptionalData => v.as_object().is_some_and(|o| {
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
            _ if n == "question" => v.is_string(),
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
        Ask => crate::ai::ask(a["question"].as_str().unwrap()).await,
        Campus => crate::campus::query(s.name, a).await,
        Sync => crate::sync::query(s.name, a).await,
        Local => crate::schedule::preview(s.name, a).await,
        View => crate::campus::view(s.name, a).await,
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
            if matches!(s.name, "collection_files" | "collection_download") {
                crate::attachments::validate_selection(s.name, &payload)?;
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
                "collection_download" => crate::attachments::batch(&payload, &v).await,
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
                    if key != "question" {
                        v.push(format!("--{key}"));
                    }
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

//! Interactive identity management belongs to the terminal. No credential prompt is an MCP tool.
use crate::{commands::read_input, platform::Endpoint};
use anyhow::{Context, Result, ensure};
use clap::{Arg, ArgAction, ArgMatches, Command};
use serde_json::{Value, json};

// Sign-in asks for a second factor only after the server requests it.
const ACCOUNT: &[Prompt] = &[
    (
        "login",
        "登录并在系统凭据库保存本设备会话",
        &[("studentId", "学号"), ("password", "密码")],
    ),
    ("logout", "退出本设备", &[]),
    (
        "register",
        "注册账号",
        &[
            ("studentId", "学号"),
            ("realName", "姓名"),
            ("qq", "QQ 号"),
            ("password", "密码"),
        ],
    ),
    ("forgot", "请求密码重设邮件", &[("studentId", "学号")]),
    (
        "reset",
        "用邮件中的重设凭证重设密码",
        &[("token", "邮件中的重设凭证"), ("password", "新密码")],
    ),
    (
        "password",
        "修改密码",
        &[
            ("currentPassword", "当前密码"),
            ("newPassword", "新密码"),
            ("totp", "已开启验证时填写动态验证码或恢复码"),
        ],
    ),
    (
        "totp-setup",
        "开始绑定认证器，仅在终端显示配对信息",
        &[("password", "密码")],
    ),
    (
        "totp-confirm",
        "确认绑定并在终端查看恢复码",
        &[("code", "动态验证码")],
    ),
    (
        "totp-disable",
        "解除认证器绑定",
        &[("password", "密码"), ("code", "动态验证码或恢复码")],
    ),
    (
        "request-deletion",
        "请求注销确认邮件",
        &[("password", "密码")],
    ),
    (
        "confirm-deletion",
        "用邮件中的确认凭证注销账号",
        &[("token", "确认凭证")],
    ),
];
const ADMIN: &[Prompt] = &[
    (
        "reset-password",
        "为成员重设临时密码",
        &[
            ("id", "成员 ID"),
            ("password", "临时密码"),
            ("totp", "本人动态验证码或恢复码"),
        ],
    ),
    (
        "reset-totp",
        "重置成员的认证器",
        &[("id", "成员 ID"), ("totp", "本人动态验证码或恢复码")],
    ),
];

type Prompt = (
    &'static str,
    &'static str,
    &'static [(&'static str, &'static str)],
);
fn flow(group: &str) -> &'static [Prompt] {
    match group {
        "account" => ACCOUNT,
        "admin" => ADMIN,
        _ => &[],
    }
}
pub fn add_commands(mut cmd: Command, group: &str) -> Command {
    for &(name, help, fields) in flow(group) {
        let mut sub = Command::new(name).about(help);
        if !fields.is_empty() {
            sub = sub.arg(
                Arg::new("stdin")
                    .long("stdin")
                    .help("从标准输入读取 JSON，不在命令行传递密码或验证码")
                    .action(ArgAction::SetTrue),
            );
        }
        cmd = cmd.subcommand(sub);
    }
    cmd
}
fn input(fields: &[(&str, &str)], pipe: bool) -> Result<Value> {
    if pipe {
        let v = read_input()?;
        ensure!(v.is_object(), "expected JSON object");
        return Ok(v);
    }
    let mut obj = json!({});
    for &(field, label) in fields {
        obj[field] = rpassword::prompt_password(format!("{label} "))
            .context("需要交互终端或 --stdin")?
            .into();
    }
    Ok(obj)
}

pub async fn run(m: &ArgMatches) -> Result<Option<Value>> {
    let Some((group, sub)) = m.subcommand() else {
        return Ok(None);
    };
    let Some((name, args)) = sub.subcommand() else {
        return Ok(None);
    };
    let Some((_, _, fields)) = flow(group).iter().find(|p| p.0 == name) else {
        return Ok(None);
    };
    let pipe = !fields.is_empty() && args.get_flag("stdin");
    let mut v = input(fields, pipe)?;
    let endpoint = Endpoint::new()?;
    if name == "login" {
        return endpoint.login(v, !pipe).await.map(Some);
    }
    let (route, signed) = match name {
        "logout" => ("auth/logout", true),
        "register" => ("auth/register", false),
        "forgot" => ("auth/password/forgot", false),
        "reset" => ("auth/password/reset", false),
        "password" => ("auth/password", true),
        "totp-setup" => ("auth/totp/setup", true),
        "totp-confirm" => ("auth/totp/confirm", true),
        "totp-disable" => ("auth/totp/disable", true),
        "request-deletion" => ("auth/account/delete", true),
        "confirm-deletion" => ("auth/account/delete/confirm", false),
        "reset-password" | "reset-totp" => {
            let user = uuid::Uuid::parse_str(v["id"].as_str().context("missing user id")?)?;
            v.as_object_mut().unwrap().remove("id");
            return endpoint
                .call(
                    "POST",
                    &format!("admin/users/{user}/{name}"),
                    &[],
                    Some(&v),
                    true,
                )
                .await
                .map(Some);
        }
        _ => unreachable!(),
    };
    endpoint
        .call("POST", route, &[], Some(&v), signed)
        .await
        .map(Some)
}

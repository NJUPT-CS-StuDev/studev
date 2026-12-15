mod attachments;
mod campus;
mod commands;
mod credentials;
#[path = "../../server/contract/http.rs"]
mod http;
mod mcp;
mod platform;
mod sync;

#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase")]
struct Product {
    version: String,
    campus_origin: String,
    attachment_origins: Vec<String>,
    origin: String,
}

static PRODUCT: std::sync::LazyLock<Product> = std::sync::LazyLock::new(|| {
    serde_json::from_str(include_str!(concat!(env!("OUT_DIR"), "/client.json")))
        .expect("invalid product.json")
});

#[tokio::main]
async fn main() -> std::process::ExitCode {
    match run().await {
        Ok(()) => std::process::ExitCode::SUCCESS,
        Err(e) => {
            eprintln!("studev: {e}");
            std::process::ExitCode::FAILURE
        }
    }
}
async fn run() -> anyhow::Result<()> {
    let m = commands::cli().get_matches();
    if let Some(c) = m.subcommand_matches("mcp") {
        return mcp::serve(c.subcommand_name().unwrap()).await;
    }
    if let Some(result) = credentials::run(&m).await? {
        println!("{}", serde_json::to_string_pretty(&result)?);
        return Ok(());
    }
    let (spec, args) = commands::cli_input(&m)?;
    let verify = m
        .subcommand_matches("admin")
        .and_then(|c| c.subcommand())
        .is_some_and(|(n, c)| matches!(n, "create" | "update") && c.get_flag("verify"));
    let out = commands::execute(spec, &args, verify).await?;
    println!("{}", serde_json::to_string_pretty(&out)?);
    Ok(())
}

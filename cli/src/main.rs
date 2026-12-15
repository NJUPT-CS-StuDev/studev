mod campus;
mod commands;
mod http;
mod mcp;
mod platform;
mod snapshot;
mod storage;
mod transfers;

#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase")]
struct Product {
    version: String,
    campus_origin: String,
    storage: storage::Storage,
}

static PRODUCT: std::sync::LazyLock<Product> = std::sync::LazyLock::new(|| {
    serde_json::from_str(include_str!("../../product.json")).expect("invalid product.json")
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
    let (spec, args) = commands::cli_input(&m)?;
    let out = commands::execute(spec, &args).await?;
    println!("{}", serde_json::to_string_pretty(&out)?);
    Ok(())
}

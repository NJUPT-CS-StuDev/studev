#[path = "../../server/contract/http.rs"]
mod http;
mod platform;
mod snapshot;
mod storage;
mod transfers;

use anyhow::Result;
use clap::{Parser, Subcommand};
use std::sync::LazyLock;

#[derive(serde::Deserialize)]
struct Product {
    version: String,
    storage: storage::Storage,
}
static PRODUCT: LazyLock<Product> = LazyLock::new(|| {
    serde_json::from_str(include_str!("../../product.json")).expect("invalid product.json")
});

/// Back up, verify and prepare storage transfers using infrastructure grants.
#[derive(Parser)]
#[command(name = "studev-ops", version = PRODUCT.version.as_str())]
struct Options {
    #[command(subcommand)]
    operation: Operation,
}

#[derive(Subcommand)]
enum Operation {
    /// Publish a complete encrypted snapshot, or inspect existing backups.
    Snapshot {
        #[command(subcommand)]
        action: Option<Snapshot>,
    },
    /// Validate and decrypt a backup without contacting the application.
    Restore {
        #[arg(long)]
        id: String,
        #[arg(
            long,
            required_unless_present = "into_new",
            conflicts_with = "into_new"
        )]
        check: bool,
        /// Write a new local Blob file. Never overwrites or imports into production.
        #[arg(long)]
        into_new: Option<String>,
    },
    /// Copy and verify live attachments, leaving every source intact.
    Mirror,
    /// Plan a transfer. Supply the verified plan digest to prepare the target.
    Move {
        #[arg(long)]
        from: String,
        #[arg(long)]
        to: String,
        #[arg(long)]
        confirm: Option<String>,
    },
}

#[derive(Subcommand)]
enum Snapshot {
    /// List completed manifests.
    List,
    /// Check the ciphertext against its manifest without decrypting.
    Verify {
        #[arg(long)]
        id: String,
    },
}

#[tokio::main]
async fn main() -> Result<()> {
    let result = match Options::parse().operation {
        Operation::Snapshot { action: None } => snapshot::snapshot().await?,
        Operation::Snapshot {
            action: Some(Snapshot::List),
        } => snapshot::list().await?,
        Operation::Snapshot {
            action: Some(Snapshot::Verify { id }),
        } => snapshot::verify(&id).await?,
        Operation::Restore {
            id,
            check,
            into_new,
        } => snapshot::restore(&id, check, into_new.as_deref()).await?,
        Operation::Mirror => transfers::transfer(None).await?,
        Operation::Move { from, to, confirm } => {
            transfers::transfer(Some(transfers::Migration {
                from: &from,
                to: &to,
                confirm: confirm.as_deref(),
            }))
            .await?
        }
    };
    println!("{}", serde_json::to_string_pretty(&result)?);
    Ok(())
}

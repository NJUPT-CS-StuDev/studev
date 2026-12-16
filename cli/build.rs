use std::{env, fs, path::PathBuf};

fn main() {
    println!("cargo:rerun-if-changed=../product.json");
    let product: serde_json::Value =
        serde_json::from_slice(&fs::read("../product.json").unwrap()).unwrap();
    let endpoints: Vec<_> = product["storage"]["stores"]
        .as_object()
        .unwrap()
        .values()
        .map(|s| &s["endpoint"])
        .collect();
    let client = serde_json::json!({
        "attachmentOrigins":endpoints,"version":product["version"], "origin":product["origin"], "campusOrigin":product["campusOrigin"],"campus":product["campus"]["id"]
    });
    fs::write(
        PathBuf::from(env::var_os("OUT_DIR").unwrap()).join("client.json"),
        client.to_string(),
    )
    .unwrap();
}

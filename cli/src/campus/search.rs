//! Query the same published index as the graphical clients. Only the kernel
//! decides which postings and document pages are needed for a query.
use super::{INVALID, Snapshot, UNAVAILABLE, argument, catalog, offset};
use anyhow::{Context, Error, Result, ensure};
use futures_util::{StreamExt, stream};
use reqwest::{StatusCode, header};
use serde::Deserialize;
use serde_json::{Map, Value, json};
use wasm_search_core::{
    BlockRef, Query, SEARCH_BUNDLE_FORMAT, SearchBundleManifest, SearchEngine, SearchFilters,
};

#[derive(Deserialize)]
struct Channel {
    label: String,
    #[serde(default)]
    sources: Vec<String>,
    #[serde(default)]
    excluded: Vec<String>,
}
fn options() -> Vec<Channel> {
    serde_json::from_str(include_str!("../../../design/channels.json"))
        .expect("invalid search channels")
}
pub(crate) fn channels() -> Vec<String> {
    options().into_iter().map(|c| c.label).collect()
}

struct Packs<'a> {
    campus: &'a Snapshot,
    names: Vec<String>,
}
const MAX_PACK: u64 = 24 * 1024 * 1024;
fn validate(block: BlockRef) -> Result<()> {
    ensure!(
        block.bytes > 0
            && block
                .offset
                .checked_add(block.bytes)
                .is_some_and(|end| end <= MAX_PACK)
            && (1..=64 * 1024 * 1024).contains(&block.decoded_bytes),
        "{INVALID}"
    );
    Ok(())
}
impl Packs<'_> {
    fn path(&self, index: u32) -> Result<String> {
        let r = &self.campus.release;
        let name = self.names.get(index as usize).context(INVALID)?;
        let (base, file) = if let Some(rel) = name.strip_prefix("../") {
            let (id, file) = rel.split_once('/').context(INVALID)?;
            let base = r.search_stable_base.as_deref().context(INVALID)?;
            ensure!(base.strip_prefix("/search/") == Some(id), "{INVALID}");
            (base, file)
        } else {
            (r.search_base.as_str(), name.as_str())
        };
        let number = file
            .strip_prefix("pack-")
            .and_then(|p| p.strip_suffix(".bin"))
            .context(INVALID)?;
        let path = format!("{base}/{file}");
        ensure!(
            !number.is_empty()
                && number.bytes().all(|b| b.is_ascii_digit())
                && r.all.contains(&path),
            "{INVALID}"
        );
        Ok(path)
    }

    async fn bytes(&self, group: &[BlockRef]) -> Result<Vec<u8>> {
        let first = group[0];
        let start = first.offset;
        let end = group
            .iter()
            .map(|b| b.offset + b.bytes)
            .max()
            .context(INVALID)?;
        let path = self.path(first.pack)?;
        let range = format!("{start}-{}", end - 1);
        let response = self
            .campus
            .client
            .get(format!("{}{path}", self.campus.origin))
            .header(header::RANGE, format!("bytes={range}"))
            .header(header::ACCEPT_ENCODING, "identity")
            .send()
            .await
            .context(UNAVAILABLE)?;
        if response.status() == StatusCode::PARTIAL_CONTENT {
            let received = response
                .headers()
                .get(header::CONTENT_RANGE)
                .and_then(|v| v.to_str().ok())
                .and_then(|v| v.strip_prefix("bytes "))
                .and_then(|v| v.split_once('/'))
                .context(INVALID)?;
            ensure!(
                received.0 == range && received.1.parse::<u64>().is_ok_and(|n| n >= end),
                "{INVALID}"
            );
            let size = (end - start) as usize;
            let data = crate::http::read_bytes(response, size).await?;
            ensure!(data.len() == size, "{INVALID}");
            Ok(data)
        } else {
            // Static local mirrors can serve whole packs without supporting ranges.
            ensure!(response.status() == StatusCode::OK, "{UNAVAILABLE}");
            let data = crate::http::read_bytes(response, MAX_PACK as usize).await?;
            Ok(data
                .get(start as usize..end as usize)
                .context(INVALID)?
                .to_vec())
        }
    }

    // Coalesce nearby blocks once per query phase. Keep bounded parallel requests.
    async fn load(
        &self,
        mut blocks: Vec<BlockRef>,
        mut accept: impl FnMut(BlockRef, &[u8]) -> Result<(), String>,
    ) -> Result<()> {
        blocks.sort_by_key(|b| (b.pack, b.offset));
        let mut groups: Vec<Vec<BlockRef>> = Vec::new();
        for block in blocks {
            validate(block)?;
            if !groups
                .last()
                .and_then(|g| g.last())
                .is_some_and(|b| b.pack == block.pack && block.offset <= b.offset + b.bytes + 65536)
            {
                groups.push(Vec::new());
            }
            groups.last_mut().context(INVALID)?.push(block);
        }
        let requests = groups
            .iter()
            .map(|group| self.bytes(group))
            .collect::<Vec<_>>();
        let mut pending = stream::iter(requests).buffered(4);
        for group in &groups {
            let data = pending.next().await.context(INVALID)??;
            for &b in group {
                let i = (b.offset - group[0].offset) as usize;
                accept(b, &data[i..i + b.bytes as usize]).map_err(Error::msg)?;
            }
        }
        Ok(())
    }
}
pub(super) async fn query(s: &Snapshot, args: &Map<String, Value>) -> Result<Value> {
    let query = argument(args, "query")?;
    let at = offset(args)?;
    let label = args.get("in").and_then(Value::as_str).unwrap_or("全部");
    let channel = options()
        .into_iter()
        .find(|c| c.label == label)
        .with_context(|| format!("请选择搜索范围（{}）", channels().join("、")))?;
    let request = Query {
        query: query.to_string(),
        offset: at,
        limit: 6,
        sort: Default::default(),
        filters: SearchFilters {
            source_ids: channel.sources,
            excluded_source_ids: channel.excluded,
            ..Default::default()
        },
    };
    let manifest: SearchBundleManifest = s.published(&s.release.search_base, "manifest").await?;
    ensure!(manifest.format == SEARCH_BUNDLE_FORMAT, "{INVALID}");
    let packs = Packs {
        campus: s,
        names: manifest.packs,
    };
    let index = BlockRef::new(0, manifest.index);
    validate(index)?;
    let bytes = packs.bytes(&[index]).await?;
    let mut engine =
        SearchEngine::new(&bytes, index.decoded_bytes, manifest.profile).map_err(Error::msg)?;
    for seg in manifest.segments {
        packs
            .load(vec![BlockRef::new(0, seg)], |b, buf| {
                engine.add_segment(buf, b.decoded_bytes, b.pack)
            })
            .await?;
    }
    ensure!(
        at <= engine.document_count() as usize,
        "offset 超出搜索范围，请使用上一页返回的 next"
    );
    let prep = engine.begin_query(&request).map_err(Error::msg)?;
    packs
        .load(engine.required_posting_chunks(&prep), |b, buf| {
            engine.load_postings_chunk(b.id, buf, b.decoded_bytes)
        })
        .await?;
    let plan = engine.plan_query(&prep).map_err(Error::msg)?;
    packs
        .load(engine.required_pages(&plan, at, request.limit), |b, buf| {
            engine.load_page(b.id, buf, b.decoded_bytes)
        })
        .await?;
    let response = engine
        .hydrate_results(&plan, at, request.limit)
        .map_err(Error::msg)?;
    let mut items = Vec::new();
    for hit in response.results {
        let id = if hit.id.starts_with("topics/") || hit.id.starts_with("sections/") {
            catalog::text_key(&hit.id)
        } else {
            hit.id
        };
        let mut item = json!({"id":id,"source":hit.source_name,"title":hit.title,"url":hit.url,"snippet":hit.snippet});
        if let Some(date) = hit.published_at.as_deref().and_then(|d| d.get(..10)) {
            item["date"] = date.into()
        }
        items.push(item)
    }
    let mut out = json!({"query":query,"in":label,"count":response.total_candidates,"items":items});
    if !items.is_empty() && at + items.len() < response.total_candidates {
        out["next"] = (at + items.len()).into()
    }
    Ok(out)
}

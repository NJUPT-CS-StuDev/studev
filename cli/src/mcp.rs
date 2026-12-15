use crate::commands::{self, Access, Spec, TABLE};
use anyhow::{Result, bail, ensure};
use axum::{
    Router,
    extract::Request,
    http::{StatusCode, header},
    middleware::{self, Next},
    response::{IntoResponse, Response},
};
use rmcp::{
    ErrorData, RoleServer, ServerHandler, ServiceExt,
    model::*,
    service::RequestContext,
    transport::streamable_http_server::{
        StreamableHttpServerConfig, StreamableHttpService, session::local::LocalSessionManager,
    },
};
use std::{collections::BTreeSet, env, sync::Arc};
use subtle::ConstantTimeEq;

#[derive(Clone)]
struct Studev {
    allowed: Arc<BTreeSet<String>>,
}
impl Studev {
    fn from_env() -> Result<Self> {
        let requested = env::var("STUDEV_MCP_TOOLS").ok();
        Self::configured(requested.as_deref())
    }
    fn configured(requested: Option<&str>) -> Result<Self> {
        let Some(selection) = requested else {
            return Ok(Self {
                allowed: Arc::new(
                    TABLE
                        .iter()
                        .filter(|s| s.access == Access::Public)
                        .map(|s| s.name.to_owned())
                        .collect(),
                ),
            });
        };
        let mut allowed = BTreeSet::new();
        for k in selection.split(',').map(str::trim) {
            if k.is_empty() {
                continue;
            }
            ensure!(TABLE.iter().any(|s| s.name == k), "unknown MCP tool {k}");
            allowed.insert(k.to_owned());
        }
        Ok(Self {
            allowed: Arc::new(allowed),
        })
    }
    fn visible(&self, s: &Spec) -> bool {
        self.allowed.contains(s.name)
    }
}
impl ServerHandler for Studev {
    fn get_info(&self) -> ServerConfig {
        ServerConfig::new(ServerCapabilities::builder().enable_tools().build()).with_server_info(
            Implementation::new("studev", crate::PRODUCT.version.as_str()),
        )
    }
    async fn list_tools(
        &self,
        _: Option<PaginatedRequestParams>,
        _: RequestContext<RoleServer>,
    ) -> Result<ListToolsResult, ErrorData> {
        Ok(ListToolsResult {
            tools: TABLE
                .iter()
                .filter(|s| self.visible(s))
                .map(|s| {
                    Tool::new(s.name, s.help, Arc::new(commands::schema(s))).with_annotations(
                        ToolAnnotations::new()
                            .read_only(matches!(s.access, Access::Public | Access::Read))
                            .destructive(s.access == Access::Delete),
                    )
                })
                .collect(),
            ..Default::default()
        })
    }
    async fn call_tool(
        &self,
        r: CallToolRequestParams,
        _: RequestContext<RoleServer>,
    ) -> Result<CallToolResponse, ErrorData> {
        let s = TABLE
            .iter()
            .find(|s| s.name == r.name && self.visible(s))
            .ok_or_else(|| ErrorData::invalid_params("unknown or disabled tool", None))?;
        let result = match commands::execute(s, &r.arguments.unwrap_or_default(), false).await {
            Ok(v) => CallToolResult::success(vec![ContentBlock::text(v.to_string())]),
            Err(e) if s.path[0] == "campus" => {
                CallToolResult::error(vec![ContentBlock::text(e.to_string())])
            }
            Err(_) => CallToolResult::error(vec![ContentBlock::text(
                "Operation failed; check the configured scope, arguments and service state.",
            )]),
        };
        Ok(result.into())
    }
}
pub async fn serve(mode: &str) -> Result<()> {
    let api = Studev::from_env()?;
    match mode {
        "stdio" => {
            api.serve(rmcp::transport::stdio()).await?.waiting().await?;
        }
        "http" => {
            let token = crate::http::setting("STUDEV_MCP_TOKEN")?;
            ensure!(
                token.len() >= 32,
                "loopback HTTP requires an explicit bearer of at least 32 bytes"
            );
            let expected = Arc::new(format!("Bearer {token}"));
            let port: u16 = env::var("STUDEV_MCP_PORT")
                .unwrap_or_else(|_| "18789".into())
                .parse()?;
            ensure!(port != 0, "choose an explicit nonzero port");
            let service = StreamableHttpService::<_, LocalSessionManager>::new(
                move || Ok(api.clone()),
                Default::default(),
                StreamableHttpServerConfig::default()
                    .with_max_request_body_bytes(65536)
                    .with_json_response(true),
            );
            let app = Router::new()
                .route_service("/mcp", service)
                .layer(middleware::from_fn(move |req: Request, next: Next| {
                    let expected = expected.clone();
                    async move {
                        if req.headers().contains_key(header::ORIGIN) {
                            return StatusCode::FORBIDDEN.into_response();
                        }
                        let allowed = req
                            .headers()
                            .get(header::AUTHORIZATION)
                            .map(|v| bool::from(v.as_bytes().ct_eq(expected.as_bytes())))
                            .unwrap_or(false);
                        if !allowed {
                            return StatusCode::UNAUTHORIZED.into_response();
                        }
                        let r: Response = next.run(req).await;
                        r
                    }
                }));
            let sock = tokio::net::TcpListener::bind((std::net::Ipv4Addr::LOCALHOST, port)).await?;
            axum::serve(sock, app)
                .with_graceful_shutdown(async {
                    let _ = tokio::signal::ctrl_c().await;
                })
                .await?;
        }
        _ => bail!("expected stdio or http"),
    };
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn catalogue_and_dispatch_follow_the_same_scope() {
        let default = Studev::configured(None).unwrap();
        let disabled = Studev::configured(Some("")).unwrap();
        for s in TABLE {
            assert_eq!(default.visible(s), s.access == Access::Public, "{}", s.name);
            assert!(!disabled.visible(s));
            let requested = Studev::configured(Some(s.name));
            {
                let requested = requested.unwrap();
                assert!(requested.visible(s));
                assert_eq!(
                    TABLE
                        .iter()
                        .filter(|entry| requested.visible(entry))
                        .count(),
                    1
                );
            }
        }
        for denied in [
            "campus_courses,unknown",
            "state_snapshot",
            "state_move",
            "account_login",
            "account_password",
        ] {
            assert!(Studev::configured(Some(denied)).is_err());
        }
    }
}

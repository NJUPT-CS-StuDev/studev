use crate::commands::{self, Spec, TABLE};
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
        let defaults = "campus_rooms,campus_courses,campus_exams,account_show,organization_list,collection_list,collection_mine";
        let mut allowed = BTreeSet::new();
        for k in env::var("STUDEV_MCP_TOOLS")
            .unwrap_or_else(|_| defaults.into())
            .split(',')
            .map(str::trim)
        {
            if k.is_empty() {
                continue;
            }
            ensure!(
                TABLE.iter().any(|s| s.name == k && !s.local),
                "unknown or CLI-only MCP tool {k}"
            );
            allowed.insert(k.to_owned());
        }
        Ok(Self {
            allowed: Arc::new(allowed),
        })
    }
    fn visible(&self, s: &Spec) -> bool {
        !s.local && self.allowed.contains(s.name)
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
                .map(|s| Tool::new(s.name, s.help, Arc::new(commands::schema(s))))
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
        let result = match commands::execute(s, &r.arguments.unwrap_or_default()).await {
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
            let token = crate::platform::setting("STUDEV_MCP_TOKEN")?;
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

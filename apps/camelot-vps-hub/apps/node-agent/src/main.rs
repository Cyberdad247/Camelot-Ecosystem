use axum::{http::StatusCode, routing::post, Json, Router};
use serde::{Deserialize, Serialize};
use std::net::SocketAddr;

#[derive(Deserialize)]
struct ExecutionRequest {
    task_id: String,
    wasm_payload: String, // Path or Base64
}

#[derive(Serialize)]
struct ExecutionResponse {
    status: String,
    message: String,
    execution_time_ms: u64,
}

#[tokio::main]
async fn main() {
    tracing_subscriber::fmt::init();

    let app = Router::new().route("/execute", post(handle_execute));

    let addr = SocketAddr::from(([127, 0, 0, 1], 3010));
    tracing::info!("Node Agent starting on {}", addr);
    let listener = tokio::net::TcpListener::bind(addr).await.unwrap();
    axum::serve(listener, app).await.unwrap();
}

/// Runs nothing. This build has no sandbox, and a success reply would be taken
/// as proof that the task ran. The working agent is in the Camelot-VPS repo.
async fn handle_execute(
    Json(payload): Json<ExecutionRequest>,
) -> (StatusCode, Json<ExecutionResponse>) {
    tracing::warn!(
        task_id = %payload.task_id,
        payload_bytes = payload.wasm_payload.len(),
        "Task refused: this build can't run WASM"
    );
    (
        StatusCode::NOT_IMPLEMENTED,
        Json(ExecutionResponse {
            status: "unavailable".into(),
            message: "This build can't run WASM. The task was not run.".into(),
            execution_time_ms: 0,
        }),
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn never_claims_a_task_ran() {
        let request = ExecutionRequest {
            task_id: "t-1".into(),
            wasm_payload: "AGFzbQEAAAA=".into(),
        };
        let (status, Json(reply)) = handle_execute(Json(request)).await;
        assert_eq!(status, StatusCode::NOT_IMPLEMENTED);
        assert_eq!(reply.status, "unavailable");
    }
}

use axum::{http::StatusCode, routing::post, Json, Router};
use serde::{Deserialize, Serialize};

#[derive(Deserialize)]
struct VerifyRequest {
    mission_id: String,
    manifest_hash: String,
}

/// Verdict names come from `contracts/gideon-verdict.schema.json`. `PASS` is
/// missing on purpose: this service has no verifier yet, so it must not be able
/// to say it. Add it together with the check that earns it.
#[derive(Debug, PartialEq, Serialize)]
#[serde(rename_all = "UPPERCASE")]
enum Verdict {
    Fail,
    Inconclusive,
}

#[derive(Serialize)]
struct VerifyResponse {
    verdict: Verdict,
    reason: String,
    manifest_hash: String,
}

#[tokio::main]
async fn main() {
    tracing_subscriber::fmt::init();

    let app = Router::new().route("/verify", post(handle_verify));

    let addr = std::net::SocketAddr::from(([127, 0, 0, 1], 3011));
    tracing::info!("Gideon Verification Gate starting on {}", addr);
    tracing::warn!("No verifier is connected. Every mission will be refused.");
    let listener = tokio::net::TcpListener::bind(addr).await.unwrap();
    axum::serve(listener, app).await.unwrap();
}

async fn handle_verify(Json(payload): Json<VerifyRequest>) -> (StatusCode, Json<VerifyResponse>) {
    let (status, verdict, reason) = judge(&payload);
    tracing::warn!(
        mission_id = %payload.mission_id,
        manifest_hash = %payload.manifest_hash,
        ?verdict,
        "Mission refused"
    );
    (
        status,
        Json(VerifyResponse {
            verdict,
            reason: reason.into(),
            manifest_hash: payload.manifest_hash,
        }),
    )
}

/// Refuses every mission. The status is never 2xx, so a caller that looks only
/// at the status is stopped too.
fn judge(request: &VerifyRequest) -> (StatusCode, Verdict, &'static str) {
    if request.mission_id.trim().is_empty() {
        return (
            StatusCode::UNPROCESSABLE_ENTITY,
            Verdict::Fail,
            "mission_id is empty.",
        );
    }
    if !is_sha256(&request.manifest_hash) {
        return (
            StatusCode::UNPROCESSABLE_ENTITY,
            Verdict::Fail,
            "manifest_hash must be \"sha256:\" followed by 64 hex digits.",
        );
    }
    (
        StatusCode::FORBIDDEN,
        Verdict::Inconclusive,
        "Not verified: no verifier is connected, so this mission can't be approved.",
    )
}

fn is_sha256(value: &str) -> bool {
    value
        .strip_prefix("sha256:")
        .is_some_and(|hex| hex.len() == 64 && hex.bytes().all(|b| b.is_ascii_hexdigit()))
}

#[cfg(test)]
mod tests {
    use super::*;

    async fn verify(mission_id: &str, manifest_hash: &str) -> (StatusCode, VerifyResponse) {
        let (status, Json(body)) = handle_verify(Json(VerifyRequest {
            mission_id: mission_id.into(),
            manifest_hash: manifest_hash.into(),
        }))
        .await;
        (status, body)
    }

    #[tokio::test]
    async fn a_well_formed_mission_is_refused_as_unverified() {
        let hash = format!("sha256:{}", "a".repeat(64));
        let (status, body) = verify("M-1", &hash).await;
        assert_eq!(status, StatusCode::FORBIDDEN);
        assert_eq!(body.verdict, Verdict::Inconclusive);
        assert_eq!(body.manifest_hash, hash);
    }

    #[tokio::test]
    async fn malformed_requests_fail() {
        let good = format!("sha256:{}", "a".repeat(64));
        let short = format!("sha256:{}", "a".repeat(63));
        let not_hex = format!("sha256:{}", "z".repeat(64));
        let no_prefix = "a".repeat(64);
        for (mission, hash) in [
            ("", good.as_str()),
            ("  ", good.as_str()),
            ("M-1", ""),
            ("M-1", short.as_str()),
            ("M-1", not_hex.as_str()),
            ("M-1", no_prefix.as_str()),
        ] {
            let (status, body) = verify(mission, hash).await;
            assert_eq!(
                status,
                StatusCode::UNPROCESSABLE_ENTITY,
                "{mission:?} {hash:?}"
            );
            assert_eq!(body.verdict, Verdict::Fail);
        }
    }

    #[tokio::test]
    async fn the_answer_uses_the_contract_wording() {
        let (_, body) = verify("M-1", &format!("sha256:{}", "a".repeat(64))).await;
        let json = serde_json::to_value(&body).unwrap();
        assert_eq!(json["verdict"], "INCONCLUSIVE");
    }
}

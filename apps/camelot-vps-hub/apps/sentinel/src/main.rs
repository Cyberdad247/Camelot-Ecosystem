use axum::{extract::State, http::StatusCode, routing::post, Json, Router};
use camelot_lease::{CapabilityLease, EffectManifest, LeaseAuthority, LeaseRefusal};
use serde::{Deserialize, Serialize};
use std::sync::Arc;

#[derive(Debug, Deserialize)]
pub struct EvaluationRequest {
    pub manifest: EffectManifest,
    pub lease: CapabilityLease,
}

#[derive(Debug, Serialize)]
pub struct PolicyDecision {
    pub allowed: bool,
    pub reason: String,
}

/// `None` until a trusted key is configured. Everything is refused until then.
type Authority = Arc<Option<LeaseAuthority>>;

#[tokio::main]
async fn main() {
    tracing_subscriber::fmt::init();

    let app = Router::new()
        .route("/evaluate", post(evaluate_policy))
        .with_state(load_authority());

    // Sentinel runs on internal port 3002. Only Bifrost/Scheduler can talk to it.
    let listener = tokio::net::TcpListener::bind("127.0.0.1:3002")
        .await
        .unwrap();
    tracing::info!(
        "Sentinel Policy Engine listening on {}",
        listener.local_addr().unwrap()
    );
    axum::serve(listener, app).await.unwrap();
}

fn load_authority() -> Authority {
    let authority = LeaseAuthority::from_env();
    match &authority {
        Ok(found) => tracing::info!(
            "Trusting leases signed by CAMELOT_SENTINEL_PUBLIC_KEY={}",
            found.public_key()
        ),
        Err(error) => tracing::error!("Every request will be refused: {error}"),
    }
    Arc::new(authority.ok())
}

async fn evaluate_policy(
    State(authority): State<Authority>,
    Json(request): Json<EvaluationRequest>,
) -> (StatusCode, Json<PolicyDecision>) {
    let (status, reason) = match judge(authority.as_ref().as_ref(), &request) {
        Ok(()) => (
            StatusCode::OK,
            "Manifest authorized by active valid lease".to_string(),
        ),
        Err(refusal) => refusal,
    };
    let allowed = status == StatusCode::OK;
    tracing::info!(lease_id = %request.lease.lease_id, allowed, %reason, "Lease evaluated");
    (status, Json(PolicyDecision { allowed, reason }))
}

fn judge(
    authority: Option<&LeaseAuthority>,
    request: &EvaluationRequest,
) -> Result<(), (StatusCode, String)> {
    let (lease, manifest) = (&request.lease, &request.manifest);
    let forbid = |reason: String| Err((StatusCode::FORBIDDEN, reason));

    let Some(authority) = authority else {
        let reason = "Sentinel has no trusted issuer key, so it can't verify leases";
        return Err((StatusCode::SERVICE_UNAVAILABLE, reason.into()));
    };
    match authority.check(lease) {
        Ok(()) => {}
        Err(LeaseRefusal::Untrusted(reason)) => return Err((StatusCode::UNAUTHORIZED, reason)),
        Err(LeaseRefusal::NotCurrent) => return forbid("Lease expired or revoked".into()),
    }
    if !lease.has_capability(&manifest.required_lease_type) {
        let wanted = &manifest.required_lease_type;
        return forbid(format!("Lease lacks required capability: {wanted}"));
    }
    if !lease.resource_allows(&manifest.target_resource) {
        let target = &manifest.target_resource;
        return forbid(format!("Lease does not cover resource: {target}"));
    }
    Ok(())
}

#[cfg(test)]
mod tests;

mod issue;
mod rules;

use axum::{
    extract::{rejection::JsonRejection, State},
    http::{header::AUTHORIZATION, HeaderMap, StatusCode},
    routing::{get, post},
    Json, Router,
};
use camelot_lease::{CapabilityLease, EffectManifest, LeaseAuthority, LeaseRefusal};
use issue::{IssueRequest, Issuer, Refusal, ISSUER_ID, MAX_LEASE_SECONDS};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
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

/// Without a trusted key every request is refused. Without an issuer, leases
/// are checked but none are handed out.
#[derive(Default)]
struct Sentinel {
    authority: Option<LeaseAuthority>,
    issuer: Option<Issuer>,
}

type ApiError = (StatusCode, Json<Value>);

#[tokio::main]
async fn main() {
    tracing_subscriber::fmt::init();

    // Sentinel runs on internal port 3002. Only Bifrost/Scheduler can talk to it.
    let listener = tokio::net::TcpListener::bind("127.0.0.1:3002")
        .await
        .unwrap();
    tracing::info!(
        "Sentinel Policy Engine listening on {}",
        listener.local_addr().unwrap()
    );
    axum::serve(listener, router(load_sentinel()))
        .await
        .unwrap();
}

fn router(sentinel: Sentinel) -> Router {
    Router::new()
        .route("/evaluate", post(evaluate_policy))
        .route("/leases/issue", post(issue_lease))
        .route("/identity", get(identity))
        .with_state(Arc::new(sentinel))
}

fn load_sentinel() -> Sentinel {
    let authority = match LeaseAuthority::from_env() {
        Ok(authority) => authority,
        Err(error) => {
            tracing::error!("Every request will be refused: {error}");
            return Sentinel::default();
        }
    };
    tracing::info!(
        "Trusting leases signed by CAMELOT_SENTINEL_PUBLIC_KEY={}",
        authority.public_key()
    );
    let issuer = Issuer::from_env(&authority)
        .map_err(|error| tracing::warn!("No leases will be issued: {error}"))
        .ok();
    Sentinel {
        authority: Some(authority),
        issuer,
    }
}

/// Lets clients pin the key they should expect on leases.
async fn identity(State(sentinel): State<Arc<Sentinel>>) -> Result<Json<Value>, ApiError> {
    let (Some(authority), Some(issuer)) = (&sentinel.authority, &sentinel.issuer) else {
        return Err(api_error(issuing_is_off()));
    };
    Ok(Json(json!({
        "issuerId": ISSUER_ID,
        "publicKey": authority.public_key(),
        "tenantId": issuer.tenant_id(),
        "authorityEpoch": authority.epoch(),
        "dynamicEpoch": false,
        "knightRegistryEnabled": false,
        "maxLeaseSeconds": MAX_LEASE_SECONDS,
    })))
}

async fn issue_lease(
    State(sentinel): State<Arc<Sentinel>>,
    headers: HeaderMap,
    body: Result<Json<IssueRequest>, JsonRejection>,
) -> Result<(StatusCode, Json<CapabilityLease>), ApiError> {
    let issuer = sentinel
        .issuer
        .as_ref()
        .ok_or_else(|| api_error(issuing_is_off()))?;
    let authorization = headers.get(AUTHORIZATION).and_then(|v| v.to_str().ok());
    if !issuer.admits(authorization) {
        tracing::warn!("Lease refused: missing or wrong token");
        let reason = "missing or wrong Sentinel token".to_string();
        return Err(api_error((StatusCode::UNAUTHORIZED, reason)));
    }
    let Json(request) = body.map_err(|error| api_error((error.status(), error.body_text())))?;
    let actor = request.actor_id.clone();
    let lease = issuer.issue(request).map_err(|refusal| {
        tracing::warn!(?actor, reason = ?refusal.1, "Lease refused");
        api_error(refusal)
    })?;
    tracing::info!(
        lease_id = %lease.lease_id, ?actor, session = ?lease.session_id,
        capabilities = ?lease.capabilities, resources = ?lease.resource_bounds,
        expires_at = %lease.expires_at, "Lease issued"
    );
    Ok((StatusCode::CREATED, Json(lease)))
}

fn issuing_is_off() -> Refusal {
    let reason = "Sentinel is not set up to issue leases";
    (StatusCode::SERVICE_UNAVAILABLE, reason.into())
}

fn api_error((status, reason): Refusal) -> ApiError {
    (status, Json(json!({ "error": reason })))
}

async fn evaluate_policy(
    State(sentinel): State<Arc<Sentinel>>,
    Json(request): Json<EvaluationRequest>,
) -> (StatusCode, Json<PolicyDecision>) {
    let (status, reason) = match judge(sentinel.authority.as_ref(), &request) {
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

fn judge(authority: Option<&LeaseAuthority>, request: &EvaluationRequest) -> Result<(), Refusal> {
    let Some(authority) = authority else {
        let reason = "Sentinel has no trusted issuer key, so it can't verify leases";
        return Err((StatusCode::SERVICE_UNAVAILABLE, reason.into()));
    };
    match authority.check(&request.lease) {
        Ok(()) => {}
        Err(LeaseRefusal::Untrusted(reason)) => return Err((StatusCode::UNAUTHORIZED, reason)),
        Err(LeaseRefusal::NotCurrent) => {
            return Err((StatusCode::FORBIDDEN, "Lease expired or revoked".into()))
        }
    }
    check_scope(&request.lease, &request.manifest).map_err(|reason| (StatusCode::FORBIDDEN, reason))
}

fn check_scope(lease: &CapabilityLease, manifest: &EffectManifest) -> Result<(), String> {
    if lease.knight_binding.is_some() || rules::is_knight(&lease.actor_id) {
        return Err("Knight registry is not configured, so Knight leases can't be checked".into());
    }
    if !lease.has_capability(&manifest.required_lease_type) {
        let wanted = &manifest.required_lease_type;
        return Err(format!("Lease lacks required capability: {wanted}"));
    }
    if !lease.resource_allows(&manifest.target_resource) {
        let target = &manifest.target_resource;
        return Err(format!("Lease does not cover resource: {target}"));
    }
    if lease.session_id.is_some_and(|id| id != manifest.task_id) {
        return Err("Manifest is not bound to the lease session".into());
    }
    Ok(())
}

#[cfg(test)]
mod issue_tests;
#[cfg(test)]
mod tests;

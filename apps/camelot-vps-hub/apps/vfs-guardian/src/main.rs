use axum::{extract::State, http::StatusCode, routing::post, Json, Router};
use camelot_lease::{CapabilityLease, LeaseAuthority};
use camelot_vfs::{FileOperation, VfsAttestation};
use chrono::Utc;
use serde::{Deserialize, Serialize};
use std::sync::Arc;
use uuid::Uuid;

#[derive(Debug, Deserialize)]
pub struct VfsRequest {
    pub workspace_id: Uuid,
    pub operation: FileOperation,
    pub lease: CapabilityLease,
}

#[derive(Debug, Serialize)]
pub struct VfsResponse {
    pub allowed: bool,
    pub reason: String,
    pub attestation: Option<VfsAttestation>,
}

/// `None` until a trusted key is configured. Everything is refused until then.
type Authority = Arc<Option<LeaseAuthority>>;

#[tokio::main]
async fn main() {
    tracing_subscriber::fmt::init();

    let app = Router::new()
        .route("/vfs/access", post(request_access))
        .with_state(load_authority());

    // VFS Guardian runs on internal port 3003
    let listener = tokio::net::TcpListener::bind("127.0.0.1:3003")
        .await
        .unwrap();
    tracing::info!(
        "VFS Guardian listening on {}",
        listener.local_addr().unwrap()
    );
    axum::serve(listener, app).await.unwrap();
}

fn load_authority() -> Authority {
    let authority = LeaseAuthority::from_env();
    if let Err(error) = &authority {
        tracing::error!("Every request will be refused: {error}");
    }
    Arc::new(authority.ok())
}

async fn request_access(
    State(authority): State<Authority>,
    Json(payload): Json<VfsRequest>,
) -> (StatusCode, Json<VfsResponse>) {
    let (status, reason) = match judge(authority.as_ref().as_ref(), &payload) {
        Ok(()) => (
            StatusCode::OK,
            "Access granted and workspace state attested.",
        ),
        Err(refusal) => refusal,
    };
    let allowed = status == StatusCode::OK;
    (
        status,
        Json(VfsResponse {
            allowed,
            reason: reason.into(),
            attestation: allowed.then(|| attest(payload.workspace_id)),
        }),
    )
}

fn judge(
    authority: Option<&LeaseAuthority>,
    request: &VfsRequest,
) -> Result<(), (StatusCode, &'static str)> {
    // Hard check: Path escape denial
    let path = &request.operation.path;
    if path.contains("..") || path.starts_with('/') {
        return Err((
            StatusCode::FORBIDDEN,
            "VFS Path Escape Denied. Paths must be relative to workspace root.",
        ));
    }
    // Hard check: the lease must come from Sentinel and allow this operation
    let Some(authority) = authority else {
        return Err((
            StatusCode::SERVICE_UNAVAILABLE,
            "VFS Guardian has no trusted issuer key, so it can't verify leases",
        ));
    };
    let capability = format!("vfs:{}", request.operation.op_type.to_lowercase());
    if authority.check(&request.lease).is_err() || !request.lease.has_capability(&capability) {
        return Err((
            StatusCode::FORBIDDEN,
            "Missing or invalid VFS capability lease",
        ));
    }
    Ok(())
}

/// Mocks the Merkle root and signature (Phase 0).
fn attest(workspace_id: Uuid) -> VfsAttestation {
    VfsAttestation {
        attestation_id: Uuid::new_v4(),
        workspace_id,
        epoch: 1,
        merkle_root: "sha256:0000000000000000000000000000000000000000000000000000000000000000"
            .into(),
        timestamp: Utc::now(),
        vfs_signature: "mock_signature".into(),
    }
}

#[cfg(test)]
mod tests;

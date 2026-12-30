use crate::rules;
use axum::http::StatusCode;
use camelot_crypto::{hash_payload, KeyPair};
use camelot_lease::{load_signing_key, CapabilityLease, LeaseAuthority};
use chrono::{Duration, Utc};
use serde::Deserialize;
use std::env;
use uuid::Uuid;

pub const ISSUER_ID: &str = "camelot-sentinel";
pub const MAX_LEASE_SECONDS: i64 = 900;
const DEFAULT_LEASE_SECONDS: i64 = 300;
const MIN_LEASE_SECONDS: i64 = 30;
const MIN_TOKEN_LENGTH: usize = 24;

pub type Refusal = (StatusCode, String);

#[derive(Debug, Deserialize)]
pub struct IssueRequest {
    pub actor_id: String,
    #[serde(default)]
    pub knight_package_id: Option<String>,
    pub session_id: Uuid,
    pub capabilities: Vec<String>,
    pub resource_bounds: Vec<String>,
    pub ttl_seconds: Option<i64>,
}

/// Signs leases for callers that hold the token.
///
/// The token is the whole approval: its holder chooses the actor name and any
/// of the issuable capabilities, but only within the session it names.
pub struct Issuer {
    signer: KeyPair,
    token_hash: String,
    tenant_id: Uuid,
    epoch: u64,
}

impl Issuer {
    pub fn from_env(authority: &LeaseAuthority) -> Result<Self, String> {
        let token = env::var("CAMELOT_SENTINEL_TOKEN").unwrap_or_default();
        let tenant = env::var("CAMELOT_TENANT_ID").unwrap_or_default();
        let tenant_id = match tenant.trim() {
            "" => Uuid::nil(),
            id => Uuid::parse_str(id).map_err(|_| "CAMELOT_TENANT_ID is not a UUID")?,
        };
        Self::new(load_signing_key()?, &token, tenant_id, authority)
    }

    pub fn new(
        signer: KeyPair,
        token: &str,
        tenant_id: Uuid,
        authority: &LeaseAuthority,
    ) -> Result<Self, String> {
        let token = token.trim();
        // The example file's placeholder is public, and long enough to pass.
        if token.len() < MIN_TOKEN_LENGTH || token.starts_with("replace-with") {
            return Err("CAMELOT_SENTINEL_TOKEN needs 24 or more random characters".into());
        }
        if signer.public_key_hex() != authority.public_key() {
            return Err("the signing key doesn't match CAMELOT_SENTINEL_PUBLIC_KEY".into());
        }
        Ok(Self {
            signer,
            token_hash: hash_payload(token),
            tenant_id,
            epoch: authority.epoch(),
        })
    }

    pub fn tenant_id(&self) -> Uuid {
        self.tenant_id
    }

    /// Compares hashes, so response times say nothing useful about the token.
    pub fn admits(&self, authorization: Option<&str>) -> bool {
        authorization
            .and_then(|value| value.strip_prefix("Bearer "))
            .is_some_and(|token| hash_payload(token) == self.token_hash)
    }

    pub fn issue(&self, request: IssueRequest) -> Result<CapabilityLease, Refusal> {
        rules::check(&request)?;
        let seconds = request
            .ttl_seconds
            .unwrap_or(DEFAULT_LEASE_SECONDS)
            .clamp(MIN_LEASE_SECONDS, MAX_LEASE_SECONDS);
        let now = Utc::now();
        let mut lease = CapabilityLease {
            lease_id: Uuid::new_v4(),
            tenant_id: self.tenant_id,
            actor_id: request.actor_id,
            knight_binding: None,
            session_id: Some(request.session_id),
            capabilities: request.capabilities,
            resource_bounds: request.resource_bounds,
            issued_at: now,
            expires_at: now + Duration::seconds(seconds),
            issuer_id: ISSUER_ID.into(),
            nonce: Uuid::new_v4().to_string(),
            authority_epoch: self.epoch,
            revoked: false,
            issuer_public_key: None,
            signature: None,
        };
        lease
            .sign_with(&self.signer)
            .map_err(|error| (StatusCode::INTERNAL_SERVER_ERROR, error))?;
        Ok(lease)
    }
}

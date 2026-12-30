use crate::issue::{IssueRequest, Refusal};
use axum::http::StatusCode;
use uuid::Uuid;

const MAX_ACTOR_LENGTH: usize = 96;
const MAX_RESOURCE_BOUNDS: usize = 4;
const ISSUABLE_CAPABILITIES: &[&str] = &[
    "shadow.read",
    "shadow.write",
    "shadow.plan",
    "bifrost.request",
    "vfs:read",
    "vfs:write",
    "vfs:delete",
    "vfs:quarantine",
    "execute:wasm",
    "cloudbrain:retrieve",
];

/// What a request must satisfy before a lease is signed for it.
pub fn check(request: &IssueRequest) -> Result<(), Refusal> {
    check_actor(&request.actor_id, request.knight_package_id.is_some())?;
    check_capabilities(&request.capabilities)?;
    check_resources(&request.resource_bounds, request.session_id)
}

/// Any spelling of the prefix counts, so "Knight:x" can't pass as someone else.
pub fn is_knight(actor: &str) -> bool {
    actor
        .trim_start()
        .to_ascii_lowercase()
        .starts_with("knight:")
}

fn check_actor(actor: &str, names_package: bool) -> Result<(), Refusal> {
    let is_padded = actor.trim() != actor;
    if actor.is_empty()
        || actor.len() > MAX_ACTOR_LENGTH
        || is_padded
        || actor.contains(char::is_control)
    {
        return Err((StatusCode::BAD_REQUEST, "invalid actor id".into()));
    }
    if is_knight(actor) {
        // Their leases must be tied to a signed package this build can't check.
        let reason = "Knight registry is not configured";
        return Err((StatusCode::SERVICE_UNAVAILABLE, reason.into()));
    }
    if names_package {
        let reason = "knight_package_id is valid only for knight: actors";
        return Err((StatusCode::BAD_REQUEST, reason.into()));
    }
    Ok(())
}

fn check_capabilities(capabilities: &[String]) -> Result<(), Refusal> {
    if capabilities.is_empty() || capabilities.len() > ISSUABLE_CAPABILITIES.len() {
        return Err((StatusCode::BAD_REQUEST, "invalid capability set".into()));
    }
    let refused = capabilities
        .iter()
        .find(|wanted| !ISSUABLE_CAPABILITIES.contains(&wanted.as_str()));
    match refused {
        None => Ok(()),
        Some(capability) => Err((
            StatusCode::FORBIDDEN,
            format!("capability not issuable: {capability}"),
        )),
    }
}

fn check_resources(resources: &[String], session_id: Uuid) -> Result<(), Refusal> {
    if resources.is_empty() || resources.len() > MAX_RESOURCE_BOUNDS {
        return Err((StatusCode::BAD_REQUEST, "invalid resource bounds".into()));
    }
    let refused = resources
        .iter()
        .find(|resource| !belongs_to_session(resource, session_id));
    match refused {
        None => Ok(()),
        Some(resource) => Err((
            StatusCode::FORBIDDEN,
            format!("resource outside session authority: {resource}"),
        )),
    }
}

fn belongs_to_session(resource: &str, session_id: Uuid) -> bool {
    // These could climb out of the session, directly or once decoded.
    let climbs = resource.split('/').any(|part| part == ".." || part == ".");
    if climbs || resource.contains(['\\', '%']) {
        return false;
    }
    let trees = [
        format!("shadow://{session_id}/workspace"),
        format!("vfs://{session_id}"),
        format!("cloudbrain://notebooklm/{session_id}"),
    ];
    resource == "bifrost://governed"
        || resource == format!("executor://node-agent/{session_id}")
        || trees.iter().any(|tree| {
            resource
                .strip_prefix(tree.as_str())
                .is_some_and(|rest| rest.is_empty() || rest.starts_with('/'))
        })
}

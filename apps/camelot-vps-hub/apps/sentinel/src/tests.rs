use super::*;
use camelot_crypto::KeyPair;
use serde_json::json;

fn request(target: &str, needs: &str) -> EvaluationRequest {
    serde_json::from_value(json!({
        "manifest": {
            "manifest_id": "00000000-0000-0000-0000-000000000001",
            "task_id": "00000000-0000-0000-0000-000000000002",
            "proposed_action": "write",
            "target_resource": target,
            "parameters": {},
            "required_lease_type": needs,
            "estimated_cost_credits": 0.0,
            "hash": "sha256:00"
        },
        "lease": {
            "lease_id": "00000000-0000-0000-0000-000000000003",
            "tenant_id": "00000000-0000-0000-0000-000000000004",
            "actor_id": "sir_codex",
            "capabilities": ["repo.write"],
            "resource_bounds": ["repo://camelot/**"],
            "issued_at": "2020-01-01T00:00:00Z",
            "expires_at": "2099-01-01T00:00:00Z",
            "issuer_id": "camelot-sentinel",
            "authority_epoch": 1,
            "revoked": false,
            "signature": "anything"
        }
    }))
    .unwrap()
}

fn status(authority: Option<&LeaseAuthority>, request: &EvaluationRequest) -> StatusCode {
    match judge(authority, request) {
        Ok(()) => StatusCode::OK,
        Err((status, _)) => status,
    }
}

#[test]
fn a_made_up_signature_is_refused() {
    let authority = LeaseAuthority::new(&KeyPair::generate().public_key_hex(), 1).unwrap();
    let forged = request("repo://camelot/src/a.rs", "repo.write");
    assert_eq!(status(Some(&authority), &forged), StatusCode::UNAUTHORIZED);
}

#[test]
fn a_real_lease_is_allowed_only_within_its_scope() {
    let sentinel = KeyPair::generate();
    let authority = LeaseAuthority::new(&sentinel.public_key_hex(), 1).unwrap();
    for (target, needs, expected) in [
        ("repo://camelot/src/a.rs", "repo.write", StatusCode::OK),
        (
            "repo://camelot/src/a.rs",
            "repo.admin",
            StatusCode::FORBIDDEN,
        ),
        ("repo://other/src/a.rs", "repo.write", StatusCode::FORBIDDEN),
        (
            "repo://camelot/../other",
            "repo.write",
            StatusCode::FORBIDDEN,
        ),
    ] {
        let mut request = request(target, needs);
        request.lease.sign_with(&sentinel).unwrap();
        assert_eq!(
            status(Some(&authority), &request),
            expected,
            "{target} {needs}"
        );
    }
}

#[test]
fn everything_is_refused_without_a_trusted_key() {
    let mut request = request("repo://camelot/src/a.rs", "repo.write");
    request.lease.sign_with(&KeyPair::generate()).unwrap();
    assert_eq!(status(None, &request), StatusCode::SERVICE_UNAVAILABLE);
}

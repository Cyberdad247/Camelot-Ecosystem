use super::*;
use camelot_crypto::KeyPair;
use serde_json::json;

fn request(op_type: &str, path: &str) -> VfsRequest {
    serde_json::from_value(json!({
        "workspace_id": "00000000-0000-0000-0000-000000000001",
        "operation": { "op_type": op_type, "path": path, "expected_hash": null },
        "lease": {
            "lease_id": "00000000-0000-0000-0000-000000000003",
            "tenant_id": "00000000-0000-0000-0000-000000000004",
            "actor_id": "sir_codex",
            "capabilities": ["vfs:read"],
            "resource_bounds": [],
            "issued_at": "2020-01-01T00:00:00Z",
            "expires_at": "2099-01-01T00:00:00Z",
            "issuer_id": "camelot-sentinel",
            "authority_epoch": 1,
            "revoked": false
        }
    }))
    .unwrap()
}

fn status(authority: Option<&LeaseAuthority>, request: &VfsRequest) -> StatusCode {
    match judge(authority, request) {
        Ok(()) => StatusCode::OK,
        Err((status, _)) => status,
    }
}

#[test]
fn unsigned_and_self_signed_leases_are_refused() {
    let authority = LeaseAuthority::new(&KeyPair::generate().public_key_hex(), 1).unwrap();
    let mut forged = request("READ", "src/a.rs");
    assert_eq!(status(Some(&authority), &forged), StatusCode::FORBIDDEN);
    forged.lease.sign_with(&KeyPair::generate()).unwrap();
    assert_eq!(status(Some(&authority), &forged), StatusCode::FORBIDDEN);
}

#[test]
fn a_real_lease_allows_only_what_it_names() {
    let sentinel = KeyPair::generate();
    let authority = LeaseAuthority::new(&sentinel.public_key_hex(), 1).unwrap();
    for (op, path, expected) in [
        ("READ", "src/a.rs", StatusCode::OK),
        ("DELETE", "src/a.rs", StatusCode::FORBIDDEN),
        ("READ", "../secrets", StatusCode::FORBIDDEN),
        ("READ", "/etc/passwd", StatusCode::FORBIDDEN),
    ] {
        let mut request = request(op, path);
        request.lease.sign_with(&sentinel).unwrap();
        assert_eq!(status(Some(&authority), &request), expected, "{op} {path}");
    }
}

#[test]
fn everything_is_refused_without_a_trusted_key() {
    let mut request = request("READ", "src/a.rs");
    request.lease.sign_with(&KeyPair::generate()).unwrap();
    assert_eq!(status(None, &request), StatusCode::SERVICE_UNAVAILABLE);
}

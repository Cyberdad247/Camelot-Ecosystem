use super::*;
use camelot_crypto::KeyPair;
use uuid::Uuid;

const TOKEN: &str = "test-only-token-0123456789abcdef";
const SESSION: &str = "11111111-1111-4111-8111-111111111111";
const OTHER: &str = "22222222-2222-4222-8222-222222222222";

fn authority(signer: &KeyPair) -> LeaseAuthority {
    LeaseAuthority::new(&signer.public_key_hex(), 3).unwrap()
}

fn sentinel() -> Arc<Sentinel> {
    let signer = KeyPair::generate();
    let authority = authority(&signer);
    let issuer = Issuer::new(signer, TOKEN, Uuid::nil(), &authority).unwrap();
    Arc::new(Sentinel {
        authority: Some(authority),
        issuer: Some(issuer),
    })
}

fn request(change: impl FnOnce(&mut Value)) -> IssueRequest {
    let mut body = json!({
        "actor_id": "sir_codex",
        "session_id": SESSION,
        "capabilities": ["vfs:read"],
        "resource_bounds": [format!("vfs://{SESSION}/**")],
    });
    change(&mut body);
    serde_json::from_value(body).unwrap()
}

fn refused(change: impl FnOnce(&mut Value)) -> u16 {
    let sentinel = sentinel();
    let issuer = sentinel.issuer.as_ref().unwrap();
    issuer.issue(request(change)).unwrap_err().0.as_u16()
}

async fn ask(sentinel: &Arc<Sentinel>, authorization: Option<&str>) -> StatusCode {
    let mut headers = HeaderMap::new();
    if let Some(value) = authorization {
        headers.insert(AUTHORIZATION, value.parse().unwrap());
    }
    let body = Ok(Json(request(|_| {})));
    match issue_lease(State(sentinel.clone()), headers, body).await {
        Ok((status, _)) | Err((status, _)) => status,
    }
}

#[tokio::test]
async fn only_the_token_holder_gets_a_lease() {
    let sentinel = sentinel();
    let good = format!("Bearer {TOKEN}");
    assert_eq!(ask(&sentinel, Some(&good)).await, StatusCode::CREATED);
    for wrong in [
        None,
        Some(""),
        Some("Bearer "),
        Some(TOKEN),
        Some("Bearer x"),
    ] {
        let status = ask(&sentinel, wrong).await;
        assert_eq!(status, StatusCode::UNAUTHORIZED, "{wrong:?}");
    }
    let off = Arc::new(Sentinel::default());
    let status = ask(&off, Some(&good)).await;
    assert_eq!(status, StatusCode::SERVICE_UNAVAILABLE);
}

#[test]
fn an_issued_lease_works_for_its_own_session_only() {
    let sentinel = sentinel();
    let lease = sentinel
        .issuer
        .as_ref()
        .unwrap()
        .issue(request(|_| {}))
        .unwrap();
    for (task, target, expected) in [
        (SESSION, format!("vfs://{SESSION}/src/a.rs"), 200),
        (OTHER, format!("vfs://{SESSION}/src/a.rs"), 403),
        (SESSION, format!("vfs://{OTHER}/src/a.rs"), 403),
    ] {
        let manifest = serde_json::from_value(json!({
            "manifest_id": Uuid::new_v4(), "task_id": task, "proposed_action": "read",
            "target_resource": target, "parameters": {}, "required_lease_type": "vfs:read",
            "estimated_cost_credits": 0.0, "hash": "sha256:00"
        }));
        let request = EvaluationRequest {
            manifest: manifest.unwrap(),
            lease: lease.clone(),
        };
        let status =
            judge(sentinel.authority.as_ref(), &request).map_or_else(|e| e.0, |_| StatusCode::OK);
        assert_eq!(status.as_u16(), expected, "{task} {target}");
    }
}

#[test]
fn leases_are_always_short() {
    let sentinel = sentinel();
    let issuer = sentinel.issuer.as_ref().unwrap();
    for (asked, given) in [
        (json!(null), 300),
        (json!(60), 60),
        (json!(-5), 30),
        (json!(i64::MAX), 900),
    ] {
        let lease = issuer.issue(request(|b| b["ttl_seconds"] = asked)).unwrap();
        assert_eq!((lease.expires_at - lease.issued_at).num_seconds(), given);
    }
}

#[test]
fn refuses_resources_outside_the_session() {
    for resource in [
        "**".to_string(),
        "vfs://**".into(),
        format!("vfs://{OTHER}/**"),
        format!("vfs://{SESSION}0/**"),
        format!("vfs://{SESSION}/../{OTHER}/**"),
        format!("shadow://{SESSION}/workspace/../../{OTHER}/workspace/**"),
        format!("vfs://{SESSION}/%2e%2e/{OTHER}/**"),
        format!("vfs://{SESSION}/..\\{OTHER}"),
        format!("shadow://{SESSION}/secrets"),
        "bifrost://governed/**".into(),
    ] {
        let status = refused(|b| b["resource_bounds"] = json!([resource]));
        assert_eq!(status, 403, "{resource}");
    }
    assert_eq!(refused(|b| b["resource_bounds"] = json!([])), 400);
}

#[test]
fn refuses_unknown_capabilities_and_actors() {
    for capability in ["*", "vfs:*", "repo.admin", "VFS:read", ""] {
        let status = refused(|b| b["capabilities"] = json!(["vfs:read", capability]));
        assert_eq!(status, 403, "{capability}");
    }
    assert_eq!(refused(|b| b["capabilities"] = json!([])), 400);
    for actor in ["", " ", " sir_codex", "sir\ncodex", &"a".repeat(97)] {
        assert_eq!(refused(|b| b["actor_id"] = json!(actor)), 400, "{actor:?}");
    }
    for actor in ["knight:sir_codex", "Knight:sir_codex"] {
        assert_eq!(refused(|b| b["actor_id"] = json!(actor)), 503, "{actor}");
    }
    assert_eq!(
        refused(|b| b["knight_package_id"] = json!("knightpkg_x")),
        400
    );
}

#[test]
fn refuses_to_start_issuing_with_a_weak_token_or_another_key() {
    for token in ["", "short", "replace-with-at-least-24-random-characters"] {
        let signer = KeyPair::generate();
        let trusted = authority(&signer);
        let issuer = Issuer::new(signer, token, Uuid::nil(), &trusted);
        assert!(issuer.is_err(), "{token}");
    }
    let trusted = authority(&KeyPair::generate());
    let stranger = Issuer::new(KeyPair::generate(), TOKEN, Uuid::nil(), &trusted);
    assert!(stranger.is_err());
}

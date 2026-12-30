use crate::CapabilityLease;
use camelot_crypto::{check_public_key_hex, verify_detached_hex, KeyPair};

/// The one issuer whose leases are trusted, and the epoch they must belong to.
///
/// The key comes from this service's own settings, never from the lease. A
/// lease that names its own key proves only that someone signed it.
#[derive(Debug, Clone)]
pub struct LeaseAuthority {
    public_key: String,
    epoch: u64,
}

#[derive(Debug, PartialEq, Eq)]
pub enum LeaseRefusal {
    /// Not signed by the trusted issuer.
    Untrusted(String),
    /// Signed, but revoked, expired, not started, or from another epoch.
    NotCurrent,
}

impl LeaseAuthority {
    pub fn new(public_key: &str, epoch: u64) -> Result<Self, String> {
        let public_key = public_key.trim().to_ascii_lowercase();
        check_public_key_hex(&public_key)?;
        if epoch == 0 {
            return Err("authority epoch must be 1 or higher".into());
        }
        Ok(Self { public_key, epoch })
    }

    /// Reads `CAMELOT_AUTHORITY_EPOCH` and the issuer's key. The key is
    /// `CAMELOT_SENTINEL_PUBLIC_KEY`, or for Sentinel itself the public half of
    /// the key file named by `CAMELOT_SENTINEL_SIGNING_KEY`.
    pub fn from_env() -> Result<Self, String> {
        if setting("CAMELOT_EPOCH_CERTIFICATE_PATH").is_some() {
            // Falling back to the fixed epoch could accept leases from an old one.
            return Err("this build can't read CAMELOT_EPOCH_CERTIFICATE_PATH".into());
        }
        let epoch = setting("CAMELOT_AUTHORITY_EPOCH")
            .ok_or("CAMELOT_AUTHORITY_EPOCH is not set")?
            .parse()
            .map_err(|_| "CAMELOT_AUTHORITY_EPOCH is not a whole number")?;
        if let Some(key) = setting("CAMELOT_SENTINEL_PUBLIC_KEY") {
            return Self::new(&key, epoch);
        }
        if setting("CAMELOT_SENTINEL_SIGNING_KEY").is_none() {
            return Err("CAMELOT_SENTINEL_PUBLIC_KEY is not set".into());
        }
        Self::new(&load_signing_key()?.public_key_hex(), epoch)
    }

    pub fn epoch(&self) -> u64 {
        self.epoch
    }

    pub fn public_key(&self) -> &str {
        &self.public_key
    }

    /// Checks who signed the lease first, because nothing else in it can be
    /// believed until that holds.
    pub fn check(&self, lease: &CapabilityLease) -> Result<(), LeaseRefusal> {
        let signature = lease
            .signature
            .as_deref()
            .ok_or_else(|| LeaseRefusal::Untrusted("lease is not signed".into()))?;
        let payload = lease.signing_payload().map_err(LeaseRefusal::Untrusted)?;
        verify_detached_hex(&self.public_key, &payload, signature).map_err(|_| {
            LeaseRefusal::Untrusted("lease was not signed by the trusted issuer".into())
        })?;
        if !lease.is_current_epoch(self.epoch) || !lease.is_valid() {
            return Err(LeaseRefusal::NotCurrent);
        }
        Ok(())
    }
}

/// Loads the key Sentinel signs leases with, from the file named by
/// `CAMELOT_SENTINEL_SIGNING_KEY`.
pub fn load_signing_key() -> Result<KeyPair, String> {
    let path =
        setting("CAMELOT_SENTINEL_SIGNING_KEY").ok_or("CAMELOT_SENTINEL_SIGNING_KEY is not set")?;
    let secret = std::fs::read_to_string(&path)
        .map_err(|error| format!("cannot read signing key {path}: {error}"))?;
    // The error must not repeat any part of the key.
    KeyPair::from_secret_hex(&secret)
        .map_err(|_| format!("signing key {path} is not 64 hex digits"))
}

fn setting(name: &str) -> Option<String> {
    std::env::var(name)
        .ok()
        .map(|value| value.trim().to_string())
        .filter(|value| !value.is_empty())
}

#[cfg(test)]
mod tests {
    use super::*;
    use chrono::{Duration, Utc};
    use uuid::Uuid;

    fn signed(signer: &KeyPair, change: impl FnOnce(&mut CapabilityLease)) -> CapabilityLease {
        let now = Utc::now();
        let mut lease = CapabilityLease {
            lease_id: Uuid::new_v4(),
            tenant_id: Uuid::nil(),
            actor_id: "sir_codex".into(),
            knight_binding: None,
            session_id: None,
            capabilities: vec!["vfs:read".into()],
            resource_bounds: vec!["workspace/**".into()],
            issued_at: now - Duration::minutes(1),
            expires_at: now + Duration::minutes(5),
            issuer_id: "camelot-sentinel".into(),
            nonce: "n-1".into(),
            authority_epoch: 7,
            revoked: false,
            issuer_public_key: None,
            signature: None,
        };
        change(&mut lease);
        lease.sign_with(signer).expect("sign lease");
        lease
    }

    fn untrusted(result: Result<(), LeaseRefusal>) -> bool {
        matches!(result, Err(LeaseRefusal::Untrusted(_)))
    }

    #[test]
    fn accepts_a_lease_from_the_trusted_issuer_after_a_json_round_trip() {
        let sentinel = KeyPair::generate();
        let authority = LeaseAuthority::new(&sentinel.public_key_hex(), 7).unwrap();
        let sent = serde_json::to_string(&signed(&sentinel, |_| {})).unwrap();
        assert_eq!(
            authority.check(&serde_json::from_str(&sent).unwrap()),
            Ok(())
        );
    }

    #[test]
    fn refuses_a_lease_its_holder_signed_themselves() {
        let sentinel = KeyPair::generate();
        let forged = signed(&KeyPair::generate(), |_| {});
        // Consistent with the key inside it, which is why that key isn't used.
        assert!(forged.verify_signature().is_ok());
        let authority = LeaseAuthority::new(&sentinel.public_key_hex(), 7).unwrap();
        assert!(untrusted(authority.check(&forged)));

        let mut relabelled = forged;
        relabelled.issuer_public_key = Some(sentinel.public_key_hex());
        assert!(untrusted(authority.check(&relabelled)));
    }

    #[test]
    fn refuses_missing_made_up_or_edited_leases() {
        let sentinel = KeyPair::generate();
        let authority = LeaseAuthority::new(&sentinel.public_key_hex(), 7).unwrap();
        for signature in [None, Some(""), Some("anything"), Some("mock_signature")] {
            let mut lease = signed(&sentinel, |_| {});
            lease.signature = signature.map(String::from);
            assert!(untrusted(authority.check(&lease)), "{signature:?}");
        }
        let mut wider = signed(&sentinel, |_| {});
        wider.capabilities.push("vfs:delete".into());
        assert!(untrusted(authority.check(&wider)));
        let mut longer = signed(&sentinel, |_| {});
        longer.expires_at += Duration::days(365);
        assert!(untrusted(authority.check(&longer)));
    }

    #[test]
    fn refuses_signed_leases_that_are_not_current() {
        let sentinel = KeyPair::generate();
        let authority = LeaseAuthority::new(&sentinel.public_key_hex(), 7).unwrap();
        let past = Utc::now() - Duration::minutes(1);
        for lease in [
            signed(&sentinel, |l| l.expires_at = past),
            signed(&sentinel, |l| l.issued_at = Utc::now() + Duration::hours(1)),
            signed(&sentinel, |l| l.revoked = true),
            signed(&sentinel, |l| l.authority_epoch = 6),
        ] {
            assert_eq!(authority.check(&lease), Err(LeaseRefusal::NotCurrent));
        }
    }

    #[test]
    fn refuses_keys_that_cannot_protect_anything() {
        let good = KeyPair::generate().public_key_hex();
        assert!(LeaseAuthority::new(&good, 0).is_err());
        // With an all-zero key, a signature can be made without any secret.
        for key in ["", "changeme", &"0".repeat(64), &good[..62]] {
            assert!(LeaseAuthority::new(key, 1).is_err(), "{key:?}");
        }
    }
}

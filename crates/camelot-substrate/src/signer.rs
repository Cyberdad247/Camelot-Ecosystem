//! Ed25519 Asymmetric Signer / Verifier (v0.5 Cliff 3)
//! ===================================================
//! Signer holds private key (writer/authority only).
//! Verifier holds public key (every replica — cannot forge).

use base64::engine::general_purpose::STANDARD as B64;
use base64::Engine;
use ed25519_dalek::{Signature, Signer, SigningKey, VerifyingKey};
use std::collections::BTreeMap;

pub const PREFIX: &str = "ed25519:";

#[derive(Clone)]
pub struct Ed25519Private {
    key: SigningKey,
}

impl Ed25519Private {
    pub fn from_seed(seed: [u8; 32]) -> Self {
        Self {
            key: SigningKey::from_bytes(&seed),
        }
    }

    pub fn from_seed_hex(seed_hex: &str) -> Result<Self, String> {
        let bytes = decode_hex_32(seed_hex)?;
        Ok(Self::from_seed(bytes))
    }

    pub fn public_b64(&self) -> String {
        B64.encode(self.key.verifying_key().as_bytes())
    }

    pub fn sign(&self, payload: &[u8]) -> String {
        let sig = self.key.sign(payload);
        format!("{}{}", PREFIX, B64.encode(sig.to_bytes()))
    }
}

#[derive(Clone, Debug)]
pub struct Ed25519Public {
    key: VerifyingKey,
}

impl Ed25519Public {
    pub fn from_b64(public_key_b64: &str) -> Result<Self, String> {
        let raw = B64
            .decode(public_key_b64)
            .map_err(|e| format!("invalid base64 public key: {}", e))?;
        let arr: [u8; 32] = raw
            .as_slice()
            .try_into()
            .map_err(|_| "public key must be 32 bytes".to_string())?;
        let key = VerifyingKey::from_bytes(&arr)
            .map_err(|e| format!("invalid ed25519 public key: {}", e))?;
        Ok(Self { key })
    }

    pub fn verify(&self, payload: &[u8], signature: &str) -> bool {
        let Some(encoded) = signature.strip_prefix(PREFIX) else {
            return false;
        };
        let Ok(raw) = B64.decode(encoded) else {
            return false;
        };
        let Ok(arr) = <[u8; 64]>::try_from(raw.as_slice()) else {
            return false;
        };
        let sig = Signature::from_bytes(&arr);
        self.key.verify_strict(payload, &sig).is_ok()
    }
}

/// Private signers by `bridge_id`. Writer-side only; never distributed to replicas.
#[derive(Default, Clone)]
pub struct SignerSet {
    signers: BTreeMap<String, Ed25519Private>,
}

impl SignerSet {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn add(&mut self, bridge_id: impl Into<String>, signer: Ed25519Private) {
        self.signers.insert(bridge_id.into(), signer);
    }

    pub fn sign(&self, bridge_id: &str, payload: &[u8]) -> Result<String, String> {
        self.signers
            .get(bridge_id)
            .map(|s| s.sign(payload))
            .ok_or_else(|| format!("unknown signer bridge_id: {}", bridge_id))
    }
}

fn decode_hex_32(hex: &str) -> Result<[u8; 32], String> {
    let trimmed = hex.trim();
    if trimmed.len() != 64 {
        return Err(format!("expected 64 hex chars, got {}", trimmed.len()));
    }
    let mut out = [0u8; 32];
    for i in 0..32 {
        out[i] = u8::from_str_radix(&trimmed[i * 2..i * 2 + 2], 16)
            .map_err(|e| format!("invalid hex byte: {}", e))?;
    }
    Ok(out)
}

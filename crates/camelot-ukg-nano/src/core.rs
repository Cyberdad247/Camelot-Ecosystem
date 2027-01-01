//! UKG_NANO Core Primitives (α · γ · ω · ∅ · Status)
//! ==================================================

use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Status {
    Built,
    Designed,
}

impl Status {
    pub fn as_str(&self) -> &'static str {
        match self {
            Status::Built => "built",
            Status::Designed => "designed",
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Alpha {
    pub id: String,
    pub name: String,
    pub statement: String,
    #[serde(default)]
    pub artifacts: Vec<String>,
}

impl Alpha {
    pub fn new(id: &str, name: &str, statement: &str, artifacts: &[&str]) -> Self {
        Self {
            id: id.to_string(),
            name: name.to_string(),
            statement: statement.to_string(),
            artifacts: artifacts.iter().map(|s| (*s).to_string()).collect(),
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Gamma {
    pub id: String,
    pub name: String,
    pub description: String,
}

impl Gamma {
    pub fn new(id: &str, name: &str, description: &str) -> Self {
        Self {
            id: id.to_string(),
            name: name.to_string(),
            description: description.to_string(),
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct OmegaElement {
    pub id: String,
    pub tier: u8,
    pub name: String,
    pub status: Status,
    pub composes: Vec<String>,
    #[serde(default)]
    pub artifacts: Vec<String>,
}

impl OmegaElement {
    pub fn new(
        id: &str,
        tier: u8,
        name: &str,
        status: Status,
        composes: &[&str],
        artifacts: &[&str],
    ) -> Self {
        Self {
            id: id.to_string(),
            tier,
            name: name.to_string(),
            status,
            composes: composes.iter().map(|s| (*s).to_string()).collect(),
            artifacts: artifacts.iter().map(|s| (*s).to_string()).collect(),
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Gap {
    pub id: String,
    pub severity: String,
    pub description: String,
    #[serde(default)]
    pub blocks: Vec<String>,
}

impl Gap {
    pub fn new(id: &str, severity: &str, description: &str, blocks: &[&str]) -> Self {
        Self {
            id: id.to_string(),
            severity: severity.to_string(),
            description: description.to_string(),
            blocks: blocks.iter().map(|s| (*s).to_string()).collect(),
        }
    }
}

//! The exact engine source and model this crate runs. Change both hash and
//! name together; a new commit builds into its own folder.

pub const LLAMA_REPO: &str = "https://github.com/ggml-org/llama.cpp";
/// llama.cpp v1.2.0
pub const LLAMA_COMMIT: &str = "7b923e60af99239b876f33c192b736623ab573cf";

pub struct ModelPin {
    pub alias: &'static str,
    pub file: &'static str,
    pub url: &'static str,
    pub bytes: u64,
    pub sha256: &'static str,
}

/// SmolLM3 3B, 4-bit, Apache-2.0.
pub const MODEL: ModelPin = ModelPin {
    alias: "smollm3-3b",
    file: "SmolLM3-Q4_K_M.gguf",
    url: "https://huggingface.co/ggml-org/SmolLM3-3B-GGUF/resolve/4965cb60b150737b68a0408c36aeefb65078f894/SmolLM3-Q4_K_M.gguf",
    bytes: 1_915_305_312,
    sha256: "8334b850b7bd46238c16b0c550df2138f0889bf433809008cc17a8b05761863e",
};

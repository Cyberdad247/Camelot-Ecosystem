//! Times the native engine and Ollama on the same request.

use std::time::{Duration, Instant};

use anyhow::{ensure, Context, Result};
use reqwest::blocking::Client;
use serde_json::{json, Value};

const PROMPT: &str = "Explain in about 200 words how a bridge carries weight.";
const MAX_TOKENS: u32 = 256;

pub struct Target {
    pub name: &'static str,
    pub base_url: String,
    pub model: String,
    pub key: Option<String>,
}

/// Middle speed of `runs` answers, in tokens per second.
/// One extra answer comes first and is not counted, because it loads the model.
pub fn tokens_per_second(target: &Target, runs: usize) -> Result<f64> {
    ensure!(runs > 0, "runs must be at least 1");
    let client = Client::builder()
        .no_proxy()
        .timeout(Duration::from_secs(600))
        .build()?;
    answer(&client, target)?;
    let mut speeds = Vec::with_capacity(runs);
    for _ in 0..runs {
        speeds.push(answer(&client, target)?);
    }
    Ok(median(speeds))
}

fn answer(client: &Client, target: &Target) -> Result<f64> {
    let mut request = client
        .post(format!("{}/v1/chat/completions", target.base_url))
        .json(&json!({
            "model": target.model,
            "messages": [{ "role": "user", "content": PROMPT }],
            "max_tokens": MAX_TOKENS,
            "temperature": 0,
        }));
    if let Some(key) = &target.key {
        request = request.bearer_auth(key);
    }
    let start = Instant::now();
    let body: Value = request
        .send()
        .and_then(|response| response.error_for_status())
        .with_context(|| format!("{} did not answer", target.name))?
        .json()?;
    let seconds = start.elapsed().as_secs_f64();
    let tokens = body["usage"]["completion_tokens"]
        .as_u64()
        .filter(|&count| count > 0)
        .with_context(|| format!("{} reported no tokens", target.name))?;
    Ok(tokens as f64 / seconds)
}

fn median(mut values: Vec<f64>) -> f64 {
    values.sort_by(f64::total_cmp);
    let middle = values.len() / 2;
    if values.len() % 2 == 1 {
        values[middle]
    } else {
        (values[middle - 1] + values[middle]) / 2.0
    }
}

#[cfg(test)]
mod tests {
    use super::median;

    #[test]
    fn median_ignores_one_slow_run() {
        assert_eq!(median(vec![30.0, 1.0, 32.0]), 30.0);
        assert_eq!(median(vec![4.0, 2.0]), 3.0);
    }
}

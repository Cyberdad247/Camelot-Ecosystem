use axum::{http::StatusCode, routing::post, Json, Router};
use camelot_receipts::Receipt;
use serde::Serialize;

#[derive(Debug, Serialize)]
struct ReceiptRefusal {
    error: &'static str,
}

#[tokio::main]
async fn main() {
    tracing_subscriber::fmt::init();

    let app = Router::new().route("/receipts", post(create_receipt));

    // Internal only, like the other hub services.
    let listener = tokio::net::TcpListener::bind("127.0.0.1:3001")
        .await
        .unwrap();
    tracing::info!(
        "Receipt service listening on {}",
        listener.local_addr().unwrap()
    );
    axum::serve(listener, app).await.unwrap();
}

/// Refuses every receipt. This build can't check a receipt's signature or its
/// link to the one before it, and a ledger that stores unchecked receipts would
/// vouch for forged ones. The working ledger is in the Camelot-VPS repo.
async fn create_receipt(Json(receipt): Json<Receipt>) -> (StatusCode, Json<ReceiptRefusal>) {
    tracing::warn!(receipt_id = %receipt.receipt_id, "Receipt refused: can't be verified");
    (
        StatusCode::NOT_IMPLEMENTED,
        Json(ReceiptRefusal {
            error: "This build can't verify receipts, so it doesn't store them",
        }),
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    use uuid::Uuid;

    #[tokio::test]
    async fn an_unverifiable_receipt_is_refused() {
        let receipt = Receipt::new(
            Uuid::nil(),
            "sir_codex".into(),
            "vfs.write".into(),
            "vfs://a".into(),
            "sha256:00".into(),
            None,
            "anything".into(),
        );
        let (status, _) = create_receipt(Json(receipt)).await;
        assert_eq!(status, StatusCode::NOT_IMPLEMENTED);
    }
}

use anyhow::Result;
use tokio;
use uday::{
    oauth::store::PostgresOAuthStore,
    stores::{db::require_database_uri, postgres::PostgresStore},
};

#[tokio::main]
async fn main() -> Result<(), anyhow::Error> {
    // rustls 0.23 panics at first TLS use when two crypto providers are
    // compiled (our ring + aws-sdk's aws-lc-rs): install ours process-wide
    // before the first pool handshake (same call as core_api/sqlite-worker).
    uday::install_default_tls_provider();

    // Both DSNs are validated BEFORE any connection: a missing/empty one
    // must fail loudly (non-zero exit) so a misconfigured migration task
    // cannot report success while initializing nothing (the pre-D4 behavior
    // silently skipped the store and exited 0).
    let core_db_uri =
        require_database_uri("CORE_DATABASE_URI", std::env::var("CORE_DATABASE_URI").ok())?;
    let oauth_db_uri = require_database_uri(
        "OAUTH_DATABASE_URI",
        std::env::var("OAUTH_DATABASE_URI").ok(),
    )?;

    let core_store = PostgresStore::new(&core_db_uri).await?;
    core_store.init().await?;

    let oauth_store = PostgresOAuthStore::new(&oauth_db_uri).await?;
    oauth_store.init().await?;

    Ok(())
}

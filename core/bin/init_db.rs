use anyhow::Result;
use dust::{
    oauth::store::PostgresOAuthStore,
    stores::{db::require_database_uri, postgres::PostgresStore},
};
use tokio;

#[tokio::main]
async fn main() -> Result<(), anyhow::Error> {
    // Both DSNs are REQUIRED: a missing one must fail loudly (non-zero exit) so a
    // misconfigured migration task cannot report success while initializing nothing
    // (the pre-D4 behavior silently skipped the store and exited 0).
    let core_db_uri =
        require_database_uri("CORE_DATABASE_URI", std::env::var("CORE_DATABASE_URI").ok())?;
    let s = PostgresStore::new(&core_db_uri).await?;
    s.init().await?;

    let oauth_db_uri = require_database_uri(
        "OAUTH_DATABASE_URI",
        std::env::var("OAUTH_DATABASE_URI").ok(),
    )?;
    let s = PostgresOAuthStore::new(&oauth_db_uri).await?;
    s.init().await?;

    Ok(())
}

use crate::oauth::connection::{
    Connection, ConnectionProvider, FinalizeResult, Provider, ProviderError, RefreshResult,
};
use crate::oauth::credential::Credential;
use anyhow::{anyhow, Result};
use async_trait::async_trait;
use serde_json::{json, Value};

/// The WhatsApp Connection provider (front ticket #459).
///
/// Deliberately a storage-only provider: the Embedded Signup v4 flow
/// exchanges the FB.login code for the customer-scoped business token on the
/// FRONT side (`front/lib/whatsapp/embedded_signup.ts` — the exchange is one
/// leg of the request-shape-tested server-side sequence: exchange →
/// register → subscribe → catalog), and the finalized connection is created
/// with migrated credentials (the token rides in at creation). Neither
/// `finalize` nor `refresh` can ever be reached for `whatsapp` connections:
/// finalize because completion happens via migrated credentials (the
/// connection is stored already-finalized), and refresh because Embedded
/// Signup business tokens are long-lived (the stored connection carries no
/// expiry, so core never schedules a refresh).
pub struct WhatsappConnectionProvider {}

impl WhatsappConnectionProvider {
    pub fn new() -> Self {
        WhatsappConnectionProvider {}
    }
}

#[async_trait]
impl Provider for WhatsappConnectionProvider {
    fn id(&self) -> ConnectionProvider {
        ConnectionProvider::Whatsapp
    }

    async fn finalize(
        &self,
        _connection: &Connection,
        _related_credentials: Option<Credential>,
        _code: &str,
        _redirect_uri: &str,
    ) -> Result<FinalizeResult, ProviderError> {
        Err(ProviderError::ActionNotSupportedError(
            "whatsapp connections finalize at creation via migrated credentials (Embedded Signup v4); there is no redirect-finalize step".to_string(),
        ))
    }

    async fn refresh(
        &self,
        _connection: &Connection,
        _related_credentials: Option<Credential>,
    ) -> Result<RefreshResult, ProviderError> {
        Err(ProviderError::ActionNotSupportedError(
            "whatsapp business tokens are long-lived; refresh is not supported".to_string(),
        ))
    }

    fn scrubbed_raw_json(&self, raw_json: &Value) -> Result<Value> {
        // The migrated raw_json carries no tokens by construction
        // (connection_service stores only `{ token_type: "bearer" }`).
        if !raw_json.is_object() {
            return Err(anyhow!("Invalid raw_json, not an object"));
        }
        Ok(json!({}))
    }
}

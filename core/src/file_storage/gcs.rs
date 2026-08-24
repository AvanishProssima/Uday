use anyhow::Result;
use cloud_storage::{ErrorList, GoogleErrorResponse, ListRequest, Object};

/// GCS implementation of the backend-neutral object-storage operations.
/// All cloud_storage error-shape matching lives HERE (moved from the call
/// sites during the #88 port) so the callers stay backend-blind.

fn is_not_found(err: &cloud_storage::Error) -> bool {
    match err {
        // Object::download returns an 'Other' error containing "No such
        // object" (cloud_storage crate quirk); Object::read/delete return
        // Google(GoogleErrorResponse) with a 404.
        cloud_storage::Error::Other(s) => s.contains("No such object"),
        cloud_storage::Error::Google(GoogleErrorResponse {
            error: ErrorList { code: 404, .. },
            ..
        }) => true,
        _ => false,
    }
}

pub async fn put_object(bucket: &str, path: &str, content_type: &str, body: Vec<u8>) -> Result<()> {
    Object::create(bucket, body, path, content_type).await?;
    Ok(())
}

pub async fn get_object(bucket: &str, path: &str) -> Result<Option<Vec<u8>>> {
    match Object::download(bucket, path).await {
        Ok(bytes) => Ok(Some(bytes)),
        Err(e) if is_not_found(&e) => Ok(None),
        Err(e) => Err(e)?,
    }
}

pub async fn delete_object(bucket: &str, path: &str) -> Result<()> {
    match Object::delete(bucket, path).await {
        Ok(_) => Ok(()),
        Err(e) if is_not_found(&e) => Ok(()),
        Err(e) => Err(e)?,
    }
}

pub async fn object_exists(bucket: &str, path: &str) -> Result<bool> {
    match Object::read(bucket, path).await {
        Ok(_) => Ok(true),
        // Not-found -> false; everything else propagates (parity with the
        // S3 impl — the old code swallowed every error, hiding perms/net
        // failures as "does not exist").
        Err(e) if is_not_found(&e) => Ok(false),
        Err(e) => Err(e)?,
    }
}

pub async fn list_objects(bucket: &str, prefix: &str) -> Result<Vec<(String, u64)>> {
    let list_request = ListRequest {
        prefix: Some(prefix.to_string()),
        delimiter: None,
        end_offset: None,
        include_trailing_delimiter: None,
        max_results: None,
        page_token: None,
        projection: None,
        start_offset: None,
        versions: None,
    };
    let stream = Object::list(bucket, list_request).await?;

    let mut pinned_stream = Box::pin(stream);
    let mut files = Vec::new();
    use async_std::stream::StreamExt;
    while let Some(result) = pinned_stream.next().await {
        match result {
            Ok(object_list) => {
                for object in object_list.items {
                    files.push((
                        object.name,
                        object
                            .time_created
                            .timestamp_millis()
                            .max(0)
                            .try_into()
                            .unwrap_or(0),
                    ));
                }
            }
            Err(e) => {
                return Err(anyhow::anyhow!("Failed to list objects in GCS: {}", e));
            }
        }
    }

    // Oldest first (the table-updates replay order).
    files.sort_by_key(|(_, created_ms)| *created_ms);
    Ok(files)
}

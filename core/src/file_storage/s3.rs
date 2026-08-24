use anyhow::Result;
use aws_sdk_s3::{config::BehaviorVersion, error::ProvideErrorMetadata, Client};
use tokio::sync::OnceCell;

/// S3 implementation of the backend-neutral object-storage operations
/// (#88). The client uses the DEFAULT credential chain (no static keys in
/// code) — on ECS this resolves to the attached task role; locally it
/// resolves to the ambient profile. The client is process-wide and lazily
/// initialized (construction needs the async config load).
static CLIENT: OnceCell<Client> = OnceCell::const_new();

async fn client() -> &'static Client {
    CLIENT
        .get_or_init(|| async {
            let config = aws_config::load_defaults(BehaviorVersion::latest()).await;
            Client::new(&config)
        })
        .await
}

fn is_not_found_svc_err<E>(err: &E) -> bool
where
    E: ProvideErrorMetadata,
{
    // NoSuchKey/NotFound for get/head; the S3 API surfaces deletes of
    // missing keys as SUCCESS, but be tolerant of NoSuchKey all the same.
    err.code() == Some("NoSuchKey")
        || err.code() == Some("NotFound")
        || err.message().map(|m| m.contains("404")).unwrap_or(false)
}

pub async fn put_object(bucket: &str, path: &str, content_type: &str, body: Vec<u8>) -> Result<()> {
    client()
        .await
        .put_object()
        .bucket(bucket)
        .key(path)
        .content_type(content_type)
        .body(aws_sdk_s3::primitives::ByteStream::from(body))
        .send()
        .await?;
    Ok(())
}

pub async fn get_object(bucket: &str, path: &str) -> Result<Option<Vec<u8>>> {
    let output = match client()
        .await
        .get_object()
        .bucket(bucket)
        .key(path)
        .send()
        .await
    {
        Ok(output) => output,
        Err(sdk_err) => {
            let svc_err = sdk_err.into_service_error();
            if is_not_found_svc_err(&svc_err) {
                return Ok(None);
            }
            return Err(svc_err)?;
        }
    };

    let bytes = output.body.collect().await?.into_bytes().to_vec();
    Ok(Some(bytes))
}

pub async fn delete_object(bucket: &str, path: &str) -> Result<()> {
    // S3 deletes of nonexistent keys succeed — nothing to tolerate, but we
    // still map service errors for uniformity.
    client()
        .await
        .delete_object()
        .bucket(bucket)
        .key(path)
        .send()
        .await?;
    Ok(())
}

pub async fn object_exists(bucket: &str, path: &str) -> Result<bool> {
    match client()
        .await
        .head_object()
        .bucket(bucket)
        .key(path)
        .send()
        .await
    {
        Ok(_) => Ok(true),
        Err(sdk_err) => {
            let svc_err = sdk_err.into_service_error();
            if is_not_found_svc_err(&svc_err) {
                Ok(false)
            } else {
                Err(svc_err)?
            }
        }
    }
}

pub async fn list_objects(bucket: &str, prefix: &str) -> Result<Vec<(String, u64)>> {
    let mut files = Vec::new();
    let mut paginator = client()
        .await
        .list_objects_v2()
        .bucket(bucket)
        .prefix(prefix)
        .into_paginator()
        .send();

    while let Some(page) = paginator.try_next().await? {
        for object in page.contents() {
            let created_ms: u64 = object
                .last_modified()
                .and_then(|t| t.to_millis().ok())
                .map(|ms| ms.max(0) as u64)
                .unwrap_or(0);
            if let Some(key) = object.key() {
                files.push((key.to_string(), created_ms));
            }
        }
    }

    // Oldest first (the table-updates replay order).
    files.sort_by_key(|(_, created_ms)| *created_ms);
    Ok(files)
}

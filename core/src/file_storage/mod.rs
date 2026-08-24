pub mod gcs;
pub mod s3;

use anyhow::Result;

/// Backend-neutral object-storage operations, mirroring front's
/// `lib/file_storage` abstraction (GEN1 across runtimes). All core
/// object-storage paths (tables CSV, table updates, data-source documents)
/// go through these functions; the backend is selected by `STORAGE_BACKEND`
/// on every call (a cheap env read; unset keeps GCS for local dev parity;
/// `s3` uses the default credential chain / task role on AWS).
///
/// Semantics (centralized here, callers stay backend-blind):
/// - `get_object` returns `None` when the object does not exist.
/// - `delete_object` treats a missing object as success.
pub fn is_s3_backend() -> bool {
    match std::env::var("STORAGE_BACKEND") {
        Ok(v) => v == "s3",
        Err(_) => false,
    }
}

pub async fn put_object(bucket: &str, path: &str, content_type: &str, body: Vec<u8>) -> Result<()> {
    if is_s3_backend() {
        s3::put_object(bucket, path, content_type, body).await
    } else {
        gcs::put_object(bucket, path, content_type, body).await
    }
}

pub async fn get_object(bucket: &str, path: &str) -> Result<Option<Vec<u8>>> {
    if is_s3_backend() {
        s3::get_object(bucket, path).await
    } else {
        gcs::get_object(bucket, path).await
    }
}

pub async fn delete_object(bucket: &str, path: &str) -> Result<()> {
    if is_s3_backend() {
        s3::delete_object(bucket, path).await
    } else {
        gcs::delete_object(bucket, path).await
    }
}

pub async fn object_exists(bucket: &str, path: &str) -> Result<bool> {
    if is_s3_backend() {
        s3::object_exists(bucket, path).await
    } else {
        gcs::object_exists(bucket, path).await
    }
}

/// Lists object paths under a prefix, oldest first. The timestamp is the
/// object's creation/modification time in milliseconds since the epoch
/// (GCS `time_created`; S3 `LastModified`) — used by the table-updates
/// processing to replay files in order.
pub async fn list_objects(bucket: &str, prefix: &str) -> Result<Vec<(String, u64)>> {
    if is_s3_backend() {
        s3::list_objects(bucket, prefix).await
    } else {
        gcs::list_objects(bucket, prefix).await
    }
}

/// URL scheme of the active backend, for log labels (`gs://` / `s3://`).
pub fn url_scheme() -> &'static str {
    if is_s3_backend() {
        "s3"
    } else {
        "gs"
    }
}

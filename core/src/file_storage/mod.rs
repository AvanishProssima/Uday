pub mod gcs;
pub mod s3;

use anyhow::Result;

/// Backend-neutral object-storage operations, mirroring front's
/// `lib/file_storage` abstraction (GEN1 across runtimes). All core
/// object-storage paths (tables CSV, table updates, data-source documents)
/// go through these functions; the backend is selected once per process by
/// `STORAGE_BACKEND` (`s3` on AWS via the default credential chain / task
/// role; anything else, including unset, keeps GCS for local dev parity).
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

/// Sentinel error for a missing object — callers that treat not-found as
/// "empty" (tables CSV) match on this instead of backend error shapes.
pub const OBJECT_NOT_FOUND_PREFIX: &str = "Object not found";

pub fn object_not_found_error(bucket: &str, path: &str) -> anyhow::Error {
    anyhow::anyhow!("{}: {}/{}", OBJECT_NOT_FOUND_PREFIX, bucket, path)
}

pub fn is_object_not_found(err: &anyhow::Error) -> bool {
    err.to_string().starts_with(OBJECT_NOT_FOUND_PREFIX)
}

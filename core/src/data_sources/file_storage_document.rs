use crate::file_storage;
use anyhow::{anyhow, Result};
use serde::{Deserialize, Serialize};
use tracing::{error, info};

use crate::utils;

use super::data_source::{DataSource, Document, DocumentVersion, Section};

#[derive(Serialize, Deserialize, Debug)]
pub struct FileStorageDocument {
    pub document_id: String,
    pub full_text: String,
    pub sections: Section,
}

impl FileStorageDocument {
    pub async fn get_bucket() -> Result<String> {
        match std::env::var("UDAY_DATA_SOURCES_BUCKET") {
            Ok(bucket) => Ok(bucket),
            Err(_) => Err(anyhow!("UDAY_DATA_SOURCES_BUCKET is not set")),
        }
    }

    pub fn get_legacy_content_path(
        data_source: &DataSource,
        document_id_hash: &str,
        document_hash: &str,
    ) -> String {
        let legacy_bucket_path = format!(
            "{}/{}/{}",
            data_source.project().project_id(),
            data_source.internal_id(),
            document_id_hash
        );

        format!("{}/{}/content.txt", legacy_bucket_path, document_hash)
    }

    pub fn get_legacy_document_id_path(data_source: &DataSource, document_id_hash: &str) -> String {
        let legacy_bucket_path = format!(
            "{}/{}/{}",
            data_source.project().project_id(),
            data_source.internal_id(),
            document_id_hash
        );

        format!("{}/document_id.txt", legacy_bucket_path)
    }

    pub async fn path_exists(path: &str) -> Result<bool> {
        let bucket = FileStorageDocument::get_bucket().await?;

        file_storage::object_exists(&bucket, path).await
    }

    pub async fn delete_if_exists(path: &str) -> Result<bool> {
        let bucket = FileStorageDocument::get_bucket().await?;

        // object_exists first: delete_object is 404-tolerant (would return
        // Ok even for a missing object), and the caller wants to know.
        // TOCTOU: an object deleted between the two calls reports Ok(true).
        if !file_storage::object_exists(&bucket, path).await? {
            return Ok(false);
        }
        file_storage::delete_object(&bucket, path).await?;
        Ok(true)
    }

    pub async fn get_stored_document(
        data_source: &DataSource,
        document_created: u64,
        document_id_hash: &str,
        document_hash: &str,
    ) -> Result<FileStorageDocument> {
        let file_path = FileStorageDocument::get_document_file_path(
            data_source,
            document_created,
            document_id_hash,
            document_hash,
        );
        let bucket = FileStorageDocument::get_bucket().await?;

        let now = utils::now();
        match file_storage::get_object(&bucket, &file_path).await {
            Ok(Some(bytes)) => {
                info!(
                    data_source_internal_id = data_source.internal_id(),
                    document_id_hash = document_id_hash,
                    duration = utils::now() - now,
                    size_bytes = bytes.len(),
                    blob_url = format!("{}://{}/{}", file_storage::url_scheme(), bucket, file_path),
                    "Downloaded document blob"
                );
                match String::from_utf8(bytes) {
                    Ok(content) => Ok(serde_json::from_str(&content)?),
                    Err(e) => Err(anyhow!("Failed to retrieve stored document: {}", e)),
                }
            }
            Ok(None) => Err(anyhow!(
                "Failed to retrieve stored document: not found: {}/{}",
                bucket,
                file_path
            )),
            Err(e) => {
                error!(
                    data_source_internal_id = data_source.internal_id(),
                    document_id_hash = document_id_hash,
                    duration = utils::now() - now,
                    error = %e,
                    blob_url = format!("{}://{}/{}", file_storage::url_scheme(), bucket, file_path),
                    "Failed to download document blob"
                );
                Err(e)
            }
        }
    }

    pub fn get_document_file_path(
        data_source: &DataSource,
        document_created: u64,
        document_id_hash: &str,
        document_hash: &str,
    ) -> String {
        let ds_bucket_path = format!(
            "{}/{}",
            data_source.project().project_id(),
            data_source.internal_id()
        );

        let filename = format!("{}_{}", document_created, document_hash);

        format!("{}/{}/{}.json", ds_bucket_path, document_id_hash, filename)
    }

    pub async fn scrub_document_version_from_file_storage(
        data_source: &DataSource,
        document_id: &str,
        document_id_hash: &str,
        version: &DocumentVersion,
    ) -> Result<()> {
        let bucket = FileStorageDocument::get_bucket().await?;

        let data_source_internal_id = data_source.internal_id();
        let document_hash = &version.hash;
        let created = version.created;

        let document_file_path = FileStorageDocument::get_document_file_path(
            data_source,
            created,
            document_id_hash,
            document_hash,
        );

        let now = utils::now();
        // 404-tolerant in the file_storage layer.
        file_storage::delete_object(&bucket, &document_file_path).await?;

        info!(
            data_source_internal_id = data_source_internal_id,
            document_id = document_id,
            duration = utils::now() - now,
            blob_url = format!(
                "{}://{}/{}",
                file_storage::url_scheme(),
                bucket,
                document_file_path
            ),
            "Scrubbed document blob"
        );

        Ok(())
    }

    pub async fn save_document_in_file_storage(
        data_source: &DataSource,
        document: &Document,
        document_id_hash: &str,
        full_text: &str,
        text: Section,
    ) -> Result<()> {
        let bucket = FileStorageDocument::get_bucket().await?;

        let data_source_internal_id = data_source.internal_id();
        let document_hash = &document.hash;
        let document_id = &document.document_id;

        let document_file_path = FileStorageDocument::get_document_file_path(
            data_source,
            document.created,
            document_id_hash,
            document_hash,
        );
        let file_storage_document = FileStorageDocument {
            document_id: document_id.to_string(),
            full_text: full_text.to_string(),
            sections: text,
        };
        let serialized_document = serde_json::to_vec(&file_storage_document)?;

        let now = utils::now();
        file_storage::put_object(
            &bucket,
            &document_file_path,
            "application/json",
            serialized_document,
        )
        .await?;

        info!(
            data_source_internal_id = data_source_internal_id,
            document_id = document_id,
            duration = utils::now() - now,
            blob_url = format!(
                "{}://{}/{}",
                file_storage::url_scheme(),
                bucket,
                document_file_path
            ),
            "Created document blob"
        );

        Ok(())
    }
}

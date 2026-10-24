use anyhow::{anyhow, Result};
use futures::future::try_join_all;
use std::collections::HashMap;
use tracing::error;
use uuid::Uuid;

use crate::{
    databases::{
        csv::BucketCSVContent,
        table::{Row, Table},
        table_schema::TableSchema,
    },
    databases_store::object_storage::write_rows_to_bucket,
    file_storage,
};

// This Store is used to pass upsert and delete call info from the APIs to the background worker
pub struct ObjectStorageBackgroundProcessingStore {}

impl ObjectStorageBackgroundProcessingStore {
    fn get_bucket() -> Result<String> {
        match std::env::var("UDAY_TABLE_UPDATES_BUCKET") {
            Ok(bucket) => Ok(bucket),
            Err(_) => Err(anyhow!("UDAY_TABLE_UPDATES_BUCKET is not set")),
        }
    }

    fn get_csv_storage_folder_path(table: &Table) -> String {
        format!(
            "project-{}/{}/{}/",
            table.project().project_id(),
            table.data_source_id(),
            table.table_id(),
        )
    }

    fn get_new_csv_storage_file_path(table: &Table, is_delete: bool) -> String {
        // We save the file differently if it's a delete operation
        let extension = if is_delete { "delete.csv" } else { "csv" };
        format!(
            "project-{}/{}/{}/{}.{}",
            table.project().project_id(),
            table.data_source_id(),
            table.table_id(),
            Uuid::new_v4().to_string(),
            extension
        )
    }

    async fn get_rows_from_csv(csv_path: String) -> Result<Vec<Row>> {
        let is_delete = csv_path.ends_with(".delete.csv");
        let csv = BucketCSVContent {
            bucket: Self::get_bucket()?,
            bucket_csv_path: csv_path.clone(),
        };
        // A missing table-updates file is an ERROR here (unlike the tables
        // store's empty-table semantics): the replay list comes from
        // list_objects, so the file existed moments ago.
        let mut rows = csv
            .parse()
            .await?
            .ok_or_else(|| anyhow::anyhow!("Table update file disappeared: {}", csv_path))?;

        // If it's a 'deleted rows' file, mark all rows as deleted
        if is_delete {
            for row in &mut rows {
                row.is_delete = true;
            }
        }
        Ok(rows)
    }

    pub async fn list_csv_file_names_for_table(table: &Table) -> Result<Vec<String>> {
        let bucket = Self::get_bucket()?;
        let bucket_folder_path = Self::get_csv_storage_folder_path(table);
        // list_objects returns (path, created_ms), oldest first.
        let files = file_storage::list_objects(&bucket, &bucket_folder_path).await?;

        // Extract only the file names
        Ok(files.into_iter().map(|(name, _)| name).collect())
    }

    pub async fn get_deduped_rows_from_all_files(files: &Vec<String>) -> Result<Vec<Row>> {
        let mut all_rows = Vec::new();

        // We read all the files concurrently to speed up the process
        let row_futures = files
            .iter()
            .map(|file| Self::get_rows_from_csv(file.clone()));

        let rows_vec = try_join_all(row_futures).await?;
        for rows in rows_vec {
            all_rows.extend(rows);
        }

        // Dedup rows by row_id, keeping only the last one
        let mut unique_rows = HashMap::new();
        for row in all_rows.into_iter() {
            unique_rows.insert(row.row_id.clone(), row);
        }

        Ok(unique_rows.into_values().collect())
    }

    pub async fn write_rows_to_csv(
        table: &Table,
        schema: &TableSchema,
        rows: &Vec<Row>,
    ) -> Result<(), anyhow::Error> {
        // If this csv is for delete operations, we'll save the file with a different extension
        let is_delete = rows.get(0).map(|row| row.is_delete).unwrap_or(false);

        write_rows_to_bucket(
            schema,
            rows,
            &Self::get_bucket()?,
            &Self::get_new_csv_storage_file_path(table, is_delete),
        )
        .await?;

        Ok(())
    }

    pub async fn delete_files(files: &Vec<String>) -> Result<()> {
        // We delete the files concurrently to speed up the process
        let bucket = Self::get_bucket()?;
        let delete_futures = files.iter().map(|file| {
            let bucket = bucket.clone();
            async move {
                if let Err(e) = file_storage::delete_object(&bucket, &file).await {
                    error!("Failed to delete file {}: {}", file, e);
                }
                Ok::<(), ()>(())
            }
        });

        // We ignore any deletion errors, other than logging them above
        let _results: Vec<Result<(), ()>> = futures::future::join_all(delete_futures).await;
        Ok(())
    }

    pub async fn delete_all_files_for_table(table: &Table) -> Result<()> {
        let files = Self::list_csv_file_names_for_table(table).await?;
        Self::delete_files(&files).await
    }
}

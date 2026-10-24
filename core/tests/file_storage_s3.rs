//! S3 integration test for the core object-storage port (#88) — the Rust
//! mirror of front's `lib/file_storage/backend.test.ts` contract suite.
//!
//! Opt-in via environment (skips gracefully without credentials, so plain
//! `cargo test` and CI without AWS access stay green):
//!   UDAY_TEST_STORAGE_BACKEND=s3
//!   UDAY_TEST_STORAGE_BUCKET=<a test bucket in the default-profile account>
//!   AWS_REGION=<the bucket's region>
//!
//! Run:
//!   UDAY_TEST_STORAGE_BACKEND=s3 UDAY_TEST_STORAGE_BUCKET=uday-test-storage-... \
//!   AWS_REGION=ap-southeast-2 cargo test --test file_storage_s3

use uday::file_storage;

fn configured() -> bool {
    let backend = std::env::var("UDAY_TEST_STORAGE_BACKEND").unwrap_or_default();
    let bucket = std::env::var("UDAY_TEST_STORAGE_BUCKET").unwrap_or_default();
    backend == "s3" && !bucket.is_empty()
}

fn unique_path(label: &str) -> String {
    format!(
        "core-file-storage-s3-test/{}/{}.txt",
        label,
        uuid::Uuid::new_v4()
    )
}

#[tokio::test]
async fn s3_put_get_delete_round_trip() {
    if !configured() {
        eprintln!("skipping: UDAY_TEST_STORAGE_BACKEND=s3 + UDAY_TEST_STORAGE_BUCKET not set");
        return;
    }
    std::env::set_var("STORAGE_BACKEND", "s3");
    let bucket = std::env::var("UDAY_TEST_STORAGE_BUCKET").unwrap();
    let path = unique_path("roundtrip");
    let body = b"hello core file_storage".to_vec();

    file_storage::put_object(&bucket, &path, "text/plain", body.clone())
        .await
        .unwrap();

    // Read-back.
    let got = file_storage::get_object(&bucket, &path).await.unwrap();
    assert_eq!(got, Some(body));

    // Exists.
    assert!(file_storage::object_exists(&bucket, &path).await.unwrap());

    // Delete is idempotent (404-tolerant).
    file_storage::delete_object(&bucket, &path).await.unwrap();
    file_storage::delete_object(&bucket, &path).await.unwrap();

    // After deletion: not found + not exists.
    assert_eq!(
        file_storage::get_object(&bucket, &path).await.unwrap(),
        None
    );
    assert!(!file_storage::object_exists(&bucket, &path).await.unwrap());
}

#[tokio::test]
async fn s3_get_missing_object_is_none() {
    if !configured() {
        eprintln!("skipping: UDAY_TEST_STORAGE_BACKEND=s3 + UDAY_TEST_STORAGE_BUCKET not set");
        return;
    }
    std::env::set_var("STORAGE_BACKEND", "s3");
    let bucket = std::env::var("UDAY_TEST_STORAGE_BUCKET").unwrap();
    let path = unique_path("never-exists");

    assert_eq!(
        file_storage::get_object(&bucket, &path).await.unwrap(),
        None
    );
    assert!(!file_storage::object_exists(&bucket, &path).await.unwrap());
}

#[tokio::test]
async fn s3_list_objects_prefix_and_order() {
    if !configured() {
        eprintln!("skipping: UDAY_TEST_STORAGE_BACKEND=s3 + UDAY_TEST_STORAGE_BUCKET not set");
        return;
    }
    std::env::set_var("STORAGE_BACKEND", "s3");
    let bucket = std::env::var("UDAY_TEST_STORAGE_BUCKET").unwrap();
    let prefix = format!("core-file-storage-s3-test/list-{}", uuid::Uuid::new_v4());

    // Two objects written with a gap so LastModified ordering is stable.
    file_storage::put_object(
        &bucket,
        &format!("{}/a.txt", prefix),
        "text/plain",
        b"a".to_vec(),
    )
    .await
    .unwrap();
    tokio::time::sleep(std::time::Duration::from_millis(1_500)).await;
    file_storage::put_object(
        &bucket,
        &format!("{}/b.txt", prefix),
        "text/plain",
        b"b".to_vec(),
    )
    .await
    .unwrap();

    let listed = file_storage::list_objects(&bucket, &prefix).await.unwrap();
    let names: Vec<&str> = listed.iter().map(|(n, _)| n.as_str()).collect();
    assert_eq!(
        names,
        vec![format!("{}/a.txt", prefix), format!("{}/b.txt", prefix)]
    );

    // Cleanup.
    for (name, _) in listed {
        file_storage::delete_object(&bucket, &name).await.unwrap();
    }
    let after = file_storage::list_objects(&bucket, &prefix).await.unwrap();
    assert!(after.is_empty());
}

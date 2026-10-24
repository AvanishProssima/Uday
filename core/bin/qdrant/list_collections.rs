use anyhow::Result;
use clap::Parser;
use uday::data_sources::qdrant::{QdrantClients, QdrantCluster};

/// Read-only Qdrant smoke: list the collections of a cluster through the
/// SAME authenticated gRPC client core-api uses (QDRANT_CLUSTER_0_URL +
/// QDRANT_CLUSTER_0_API_KEY). Unlike QdrantClients::build() — whose internal
/// compatibility health-check only prints a warning on failure — this bin
/// HARD-FAILS when the authenticated gRPC round-trip does not succeed, so it
/// is usable as a DoD proof (infra/aws/scripts/qdrant-smoke.sh calls it).
#[derive(Parser, Debug)]
#[command(version, about, long_about = None)]
struct Args {
    /// Name of the cluster.
    #[arg(short, long)]
    cluster: QdrantCluster,
}

#[tokio::main]
async fn main() -> Result<(), anyhow::Error> {
    let args = Args::parse();

    let qdrant_clients = QdrantClients::build().await?;
    let client = qdrant_clients.client(args.cluster);

    // The real authenticated gRPC round-trip: an unreachable/unauthenticated
    // cluster makes this return Err and the bin exit non-zero.
    let response = client.raw_client().list_collections().await.map_err(|e| {
        eprintln!(
            "Error listing collections on cluster {}: {}",
            args.cluster, e
        );
        e
    })?;

    let mut names: Vec<String> = response.collections.into_iter().map(|c| c.name).collect();
    names.sort();

    for name in &names {
        println!("{}", name);
    }
    println!(
        "Cluster {} reachable over authenticated gRPC: {} collection(s)",
        args.cluster,
        names.len()
    );

    Ok(())
}

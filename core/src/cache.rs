use anyhow::Result;
use lazy_static::lazy_static;
use redis::{AsyncCommands, Client as RedisClient, RedisError};
use std::time::Duration;
use std::{env, sync::Arc};
use tracing::error;

use crate::utils::emit_readiness_probe;

// Define a static Redis client with lazy initialization
lazy_static! {
    pub static ref REDIS_CLIENT: Option<Arc<RedisClient>> = {
        match env::var("REDIS_CACHE_URI") {
            Ok(redis_url) => match RedisClient::open(redis_url) {
                Ok(client) => Some(Arc::new(client)),
                Err(e) => {
                    error!("Failed to connect to Redis: {}. Continuing without Redis cache.", e);
                    None
                }
            },
            Err(_) => None, // Redis URL not configured
        }
    };
}

/// Gets a value from Redis cache
pub async fn get<T: for<'de> serde::de::Deserialize<'de>>(key: &str) -> Result<Option<T>> {
    if let Some(client) = &*REDIS_CLIENT {
        match client.get_async_connection().await {
            Ok(mut conn) => {
                // Try to get the cached description
                let cached_result: Result<Option<String>, RedisError> = conn.get(key).await;

                if let Ok(Some(cached_json)) = cached_result {
                    // Parse the cached JSON string back to type T
                    match serde_json::from_str(&cached_json) {
                        Ok(parsed_value) => {
                            return Ok(Some(parsed_value));
                        }
                        Err(e) => {
                            error!("Error parsing cached Redis value: {}. Cache miss.", e);
                            return Ok(None);
                        }
                    }
                }
            }
            Err(e) => {
                error!("Error connecting to Redis: {}.", e);
            }
        }
    }

    Ok(None) // Redis unavailable or cache miss
}

/// Reporting-only readiness probe for Redis (D3 follow-up #135): a `PING`
/// round-trip within `timeout`. NOTE: this probes the lock/queue Redis
/// (`REDIS_URI` — oauth's rslock locks, core's table-upserts), NOT the
/// `REDIS_CACHE_URI` cache this module otherwise serves (that var is unset
/// on core's task def, so the cache is inert in production).
///
/// `uri = None` (dependency not configured — local dev) skips the probe
/// entirely: Ok with NO emission (not-configured is not degraded). Failure
/// is never a gate — the caller reports it in the `degraded` list only.
/// Deliberately builds its own client rather than touching the lazy
/// statics in this module and in `table_upserts_background_worker`: they
/// `unwrap()` their env vars at first dereference, and a missing var must
/// not panic the `/ready` path. No #137-style cancel stages: the
/// connection is owned by this probe and dropped, never returned to a
/// pool.
pub async fn redis_ready(
    uri: Option<&str>,
    timeout: Duration,
    service: &'static str,
) -> Result<(), &'static str> {
    let Some(uri) = uri else {
        return Ok(());
    };
    let started = std::time::Instant::now();
    let client = match redis::Client::open(uri) {
        Ok(client) => client,
        Err(error) => {
            tracing::warn!(error = %error, "readiness probe: redis client open failed");
            emit_readiness_probe(service, "redis", "error", started.elapsed());
            return Err("redis");
        }
    };
    let mut ping = std::pin::pin!(async {
        let mut conn = client.get_async_connection().await?;
        let pong: String = redis::cmd("PING").query_async(&mut conn).await?;
        if pong == "PONG" {
            Ok(())
        } else {
            Err(anyhow::anyhow!("unexpected PING reply: {pong}"))
        }
    });
    match tokio::time::timeout(timeout, &mut ping).await {
        Ok(Ok(())) => {
            emit_readiness_probe(service, "redis", "ok", started.elapsed());
            Ok(())
        }
        Ok(Err(error)) => {
            tracing::warn!(error = %error, "readiness probe: redis ping failed");
            emit_readiness_probe(service, "redis", "error", started.elapsed());
            Err("redis")
        }
        Err(_) => {
            tracing::warn!("readiness probe: redis ping timed out");
            emit_readiness_probe(service, "redis", "timeout", started.elapsed());
            Err("redis")
        }
    }
}

/// Sets a value in Redis cache with a TTL
pub async fn set<T: serde::Serialize>(key: &str, value: &T, ttl_seconds: u64) -> Result<()> {
    if let Some(client) = &*REDIS_CLIENT {
        match client.get_async_connection().await {
            Ok(mut conn) => {
                // Convert value to JSON string for Redis storage
                if let Ok(json_string) = serde_json::to_string(value) {
                    // Use set_ex to set with expiration
                    let set_result: Result<(), RedisError> =
                        conn.set_ex(key, json_string, ttl_seconds).await;

                    if let Err(e) = set_result {
                        error!("Failed to store in Redis: {}", e);
                    }
                }
            }
            Err(e) => {
                error!("Failed to cache in Redis: {}", e);
            }
        }
    }

    Ok(())
}

#[cfg(test)]
mod redis_ready_tests {
    //! Tests for the #135 reporting-only redis probe (`redis_ready`).

    use super::redis_ready;
    use std::time::{Duration, Instant};
    use tokio::io::{AsyncReadExt, AsyncWriteExt};

    /// A server that accepts connections, HOLDS them open, and never
    /// speaks: the redis handshake/PING stalls against it. The probe must
    /// still fail within a small multiple of its deadline (its own
    /// timeout, not the protocol's). The socket is held — dropping an
    /// accepted connection would error the client's I/O instantly (the
    /// error arm, not the timeout arm this scenario is about).
    async fn silent_listener() -> u16 {
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let port = listener.local_addr().unwrap().port();
        tokio::spawn(async move {
            loop {
                let Ok((mut socket, _)) = listener.accept().await else {
                    return;
                };
                tokio::spawn(async move {
                    let mut buf = [0u8; 1024];
                    loop {
                        match socket.read(&mut buf).await {
                            Ok(0) | Err(_) => return,
                            Ok(_) => {}
                        }
                    }
                });
            }
        });
        port
    }

    /// A dumb RESP server: answers `+PONG` to every COMPLETE command
    /// (RESP array) received. Command-aware on purpose: redis-rs 0.24
    /// pipelines two `CLIENT SETINFO` commands during connection setup,
    /// and replies must stay 1:1 with commands in order or the stream
    /// desyncs (a chunk-granular listener sends one reply for the
    /// pipelined pair and the subsequent PING never sees its reply).
    async fn pong_listener() -> u16 {
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let port = listener.local_addr().unwrap().port();
        tokio::spawn(async move {
            loop {
                let Ok((mut socket, _)) = listener.accept().await else {
                    return;
                };
                tokio::spawn(async move {
                    let mut pending: Vec<u8> = Vec::new();
                    let mut chunk = [0u8; 1024];
                    loop {
                        match socket.read(&mut chunk).await {
                            Ok(0) | Err(_) => return,
                            Ok(n) => {
                                pending.extend_from_slice(&chunk[..n]);
                                while let Some(consumed) = parse_one_resp_command(&pending) {
                                    pending.drain(..consumed);
                                    if socket.write_all(b"+PONG\r\n").await.is_err() {
                                        return;
                                    }
                                }
                            }
                        }
                    }
                });
            }
        });
        port
    }

    /// Bytes of the first complete RESP array in `buf`, if any: a `*N`
    /// header line followed by N bulk strings (`$len` line + payload).
    fn parse_one_resp_command(buf: &[u8]) -> Option<usize> {
        let header_end = buf.windows(2).position(|w| w == b"\r\n")?;
        let count: usize = std::str::from_utf8(&buf[1..header_end])
            .ok()?
            .parse()
            .ok()?;
        let mut pos = header_end + 2;
        for _ in 0..count {
            let line_end = buf[pos..].windows(2).position(|w| w == b"\r\n")? + pos;
            let len: usize = std::str::from_utf8(&buf[pos + 1..line_end])
                .ok()?
                .parse()
                .ok()?;
            pos = line_end + 2 + len + 2;
            if pos > buf.len() {
                return None;
            }
        }
        Some(pos)
    }

    #[tokio::test]
    async fn test_redis_ready_skips_without_configured_uri() {
        // Not-configured is not degraded: immediate Ok, nothing probed.
        let started = Instant::now();
        let result = redis_ready(None, Duration::from_millis(100), "core").await;
        assert_eq!(result, Ok(()));
        assert!(started.elapsed() < Duration::from_millis(500));
    }

    #[tokio::test]
    async fn test_redis_ready_times_out_promptly_against_a_silent_server() {
        let port = silent_listener().await;
        let uri = format!("redis://127.0.0.1:{port}");

        let started = Instant::now();
        let result = redis_ready(Some(&uri), Duration::from_millis(100), "core").await;

        assert_eq!(result, Err("redis"));
        assert!(started.elapsed() < Duration::from_secs(2));
    }

    #[tokio::test]
    async fn test_redis_ready_errors_on_malformed_uri() {
        let result = redis_ready(Some("not-a-redis-uri"), Duration::from_millis(100), "core").await;
        assert_eq!(result, Err("redis"));
    }

    #[tokio::test]
    async fn test_redis_ready_succeeds_against_a_pong_server() {
        let port = pong_listener().await;
        let uri = format!("redis://127.0.0.1:{port}");

        let result = redis_ready(Some(&uri), Duration::from_secs(2), "core").await;
        assert_eq!(result, Ok(()));
    }
}

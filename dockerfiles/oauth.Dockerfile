# Build stage — full Rust toolchain + cmake (needed for sentencepiece)
# Keep the builder on bookworm: the runtime stage is bookworm-slim and binaries must not link
# against a newer glibc than the runtime provides.
FROM rust:1.94.1-bookworm AS builder

RUN apt-get update && apt-get install -y cmake && rm -rf /var/lib/apt/lists/*

WORKDIR /app

COPY /core/ .

RUN --mount=type=cache,id=oauth-cargo-registry,target=/usr/local/cargo/registry \
    --mount=type=cache,id=oauth-cargo-git,target=/usr/local/cargo/git \
    cargo build --release --bin oauth

# Runtime stage — only the compiled binary + minimal system libs
FROM debian:bookworm-slim AS oauth

# libstdc++6: C++ runtime, required by any C++ transitive dependencies
# ca-certificates: required for TLS connections to external OAuth providers
# curl: required by the ECS container health check (GET / - the bookworm-slim
# base ships no HTTP client; without it Fargate cannot probe liveness)
RUN apt-get update && \
  apt-get install -y libstdc++6 ca-certificates curl && \
  rm -rf /var/lib/apt/lists/*

COPY --from=builder /app/target/release/oauth /usr/local/bin/oauth

ARG COMMIT_HASH
ARG COMMIT_HASH_LONG
ARG DD_GIT_REPOSITORY_URL=https://github.com/prossima-ai/Beta-App-ProssimaAI
ARG DD_GIT_COMMIT_SHA=${COMMIT_HASH_LONG}
ENV DD_GIT_REPOSITORY_URL=${DD_GIT_REPOSITORY_URL}
ENV DD_GIT_COMMIT_SHA=${DD_GIT_COMMIT_SHA}

EXPOSE 3006

CMD ["oauth"]

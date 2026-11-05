#!/bin/bash
# ============================================================================
# Uday local stack — one-command startup (infra + temporal + litellm + apps)
# Idempotent + self-healing: retries failed container starts, re-pulls images
# if the docker content store got corrupted by an abrupt WSL shutdown.
# Runs automatically at WSL boot via dust-apps.service; also fine manually:
#   bash ~/dust/start-local.sh
# ============================================================================
cd ~/dust || exit 1
set -a; source .env; source .env.infra; set +a
. ~/.nvm/nvm.sh >/dev/null 2>&1; nvm use default >/dev/null 2>&1
mkdir -p ~/dust/.logs
LOG=~/dust/.logs/infra-start.log

# 0. Docker daemon (no-op once systemd autostarts it)
if ! docker info >/dev/null 2>&1; then
  sudo service docker start; sleep 6
fi

# 1. Infra containers, with self-heal on failure
heal_infra() {
  echo "[$(date +%T)] docker compose up infra (heal pass)" >> "$LOG"
  docker compose up -d db redis qdrant_primary elasticsearch >> "$LOG" 2>&1 || return 1
  for i in $(seq 1 24); do
    [ "$(docker inspect -f '{{.State.Health.Status}}' dev-elasticsearch 2>/dev/null)" = "healthy" ] && return 0
    sleep 5
  done
  return 1
}
if ! heal_infra; then
  echo "[$(date +%T)] infra failed -> re-pulling images + rebuilding ES" >> "$LOG"
  docker pull postgres:14.1-alpine redis:7.4-alpine qdrant/qdrant:v1.18.3 >> "$LOG" 2>&1
  docker builder prune -af >> "$LOG" 2>&1
  docker compose build elasticsearch >> "$LOG" 2>&1
  cd ~/dust && docker compose down --remove-orphans >> "$LOG" 2>&1
  heal_infra || echo "WARN: infra still unhealthy, see $LOG"
fi

# 2. Temporal: retry past its documented cold-start race with its postgres
( cd ~/dust/temporal && set -a && source .env && set +a
  for i in $(seq 1 8); do
    docker compose up -d temporal >> "$LOG" 2>&1
    sleep 6
    [ "$(docker inspect -f '{{.State.Status}}' temporal 2>/dev/null)" = "running" ] && break
  done )

# 3. LiteLLM: start existing container, else recreate it
if ! docker start litellm >> "$LOG" 2>&1; then
  echo "[$(date +%T)] litellm recreate" >> "$LOG"
  docker rm -f litellm >> "$LOG" 2>&1
  docker run -d --name litellm --restart unless-stopped -p 4000:4000 \
    -e AWS_ACCESS_KEY_ID -e AWS_SECRET_ACCESS_KEY -e AWS_REGION -e LITELLM_MASTER_KEY \
    -v ~/dust/litellm/config.yaml:/app/config.yaml:ro \
    ghcr.io/berriai/litellm:main-latest \
    --config /app/config.yaml --port 4000 --num_workers 4 >> "$LOG" 2>&1
fi
for i in $(seq 1 40); do
  curl -s --max-time 3 http://localhost:4000/health/liveliness >/dev/null 2>&1 && break
  sleep 3
done

# 4. App services
k(){ pkill -f "$1" 2>/dev/null; }
kill_port(){ command -v fuser >/dev/null && fuser -k "$1/tcp" 2>/dev/null; }

k 'target/debug/core-api'; k 'target/debug/oauth'; k 'target/debug/sqlite-worker'
kill_port 3001; kill_port 3006
cd ~/dust/core
setsid nohup ./target/debug/core-api      </dev/null > ~/dust/.logs/core-api.log      2>&1 &
disown
setsid nohup ./target/debug/oauth         </dev/null > ~/dust/.logs/oauth.log         2>&1 &
disown
setsid nohup ./target/debug/sqlite-worker </dev/null > ~/dust/.logs/sqlite-worker.log 2>&1 &
disown

k 'node dist/server.js'; kill_port 3000
cd ~/dust/front-api
setsid bash -c 'NODE_PATH=../front/node_modules NODE_COMPILE_CACHE=.cache/node-compile-cache HOSTNAME=127.0.0.1 PORT=3000 node dist/server.js' </dev/null > ~/dust/.logs/front-api.log 2>&1 &
disown

k vite; kill_port 3011
cd ~/dust/front-spa
setsid bash -c 'npm run dev:app' </dev/null > ~/dust/.logs/front-spa.log 2>&1 &
disown

k 'start_worker.ts'
cd ~/dust/front
setsid bash -c 'npx tsx ./start_worker.ts --workers agent_loop' </dev/null > ~/dust/.logs/front-worker.log 2>&1 &
disown

# 5. Readiness report
wait_port() {
  port=$1; name=$2; secs=${3:-300}; i=0
  until ss -tln | grep -q ":$port "; do
    i=$((i+5))
    if [ $i -ge $secs ]; then echo "TIMEOUT: $name on :$port (log: ~/dust/.logs)"; return 1; fi
    sleep 5
  done
  echo "OK  $name :$port"
}
wait_port 3001 core-api
wait_port 3006 oauth
wait_port 3000 front-api 300
wait_port 3011 front-spa 240

for i in $(seq 1 36); do
  grep -aq '"state":"RUNNING"' ~/dust/.logs/front-worker.log 2>/dev/null && break
  sleep 5
done
grep -aq '"state":"RUNNING"' ~/dust/.logs/front-worker.log \
  && echo "OK  front-worker RUNNING (agent-loop on temporal)" \
  || echo "WARN front-worker not RUNNING yet (log: ~/dust/.logs/front-worker.log)"

curl -s --max-time 5 http://localhost:3000/api/healthz >/dev/null \
  && echo "OK  front-api /api/healthz" || echo "FAIL front-api healthz"
echo "Stack ready -> http://localhost:3011"

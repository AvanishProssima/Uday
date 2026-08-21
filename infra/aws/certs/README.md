# Public CA material used by D2 task definitions

`amazon-root-cas.pem` - the four Amazon root CAs (1-4), extracted from this
host's system Mozilla trust store (/etc/ssl/certs/Amazon_Root_CA_*.pem).
PUBLIC material (same class as the Qdrant internal CA output). Purpose:
`REDIS_TLS_CA` on the three Node services - node-redis defaults
rejectUnauthorized=true and ElastiCache certs chain to these roots, which
are NOT in Node's own trust store (front/lib/api/redis_tls.ts,
connectors/src/types/shared/redis_client.ts). Amazon Root CA 1 fingerprint
(sha256): 8E:CD:E6:88:4F:3D:87:B1:12:5B:A3:1A:C3:FC:B1:3D:70:16:DE:7F:57:CC:
90:4F:E1:CB:97:C6:AE:98:19:6E. The authoritative upstream is
https://trust-store.ami.amazonaws.com/global-bundle.pem (unreachable from
this host during D2 - WSL2 egress degradation - hence the system-store
extraction; byte-identical certificates).

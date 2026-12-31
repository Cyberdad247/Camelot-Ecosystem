# Camelot-OS VPS systemd units

Install (as root on the hub VPS):

```sh
install -d /opt/camelot/bin /etc/camelot /var/lib/camelot/hermes
# copy binaries built from this repo
install -m 0755 bifrost-router hermes-prime s26-uplink s26-voice-orb camelot-doctor /opt/camelot/bin/
install -m 0644 systemd/*.slice systemd/*.service systemd/*.timer /etc/systemd/system/
systemctl daemon-reload
systemctl enable --now camelot-vps.slice camelot-bifrost-router.service camelot-hermes-prime.service \
  camelot-s26-uplink.service camelot-s26-voice-orb.service camelot-doctor.timer
```

## Memory budget

`camelot-vps.slice` sets `MemoryMax=2200M` and `MemoryHigh=1900M`.
The six units below have per-unit `MemoryMax` values that sum to **1,920 MiB**,
which is **below** the 2,200 MiB slice cap (the old 2,096 vs 2,112 MiB note
was a doc error; the slice setting is `2200M`):

| Unit | MemoryMax | GOMEMLIMIT | GOMAXPROCS |
| --- | --- | --- | --- |
| camelot-bifrost-router.service | 512M | 400MiB | 2 |
| camelot-hermes-prime.service | 640M | 512MiB | 2 |
| camelot-s26-uplink.service | 256M | 192MiB | 1 |
| camelot-s26-voice-orb.service | 256M | 192MiB | 2 |
| camelot-doctor.service | 128M | 96MiB | 1 |
| camelot-hermes-wal-verify.service | 128M | 96MiB | 1 |
| **Sum** | **1,920M** | | |

`GOMEMLIMIT` leaves headroom below each unit's cgroup `MemoryMax` so the Go
runtime collects garbage before the kernel kills the unit. The doctor unit is
also started every 15 minutes by `camelot-doctor.timer`; when it runs it uses
the already-budgeted 128M slot, so the sum does not change.

## Secrets and scale settings

Secret values live in `/etc/camelot/*.env` (mode 0600, never in git):

- `bifrost.env`: `CAMELOT_LEASE_KEY=...`, `CAMELOT_OPERATOR_TOKEN=...`
- `hermes.env`: `CAMELOT_HERMES_PRIMARY=...`, `CAMELOT_HERMES_SECONDARY=...`
- `uplink.env`: `CAMELOT_HUB_URL=...`, `CAMELOT_HUB_TOKEN=...`
- `orb.env`: optional overrides only

Optional tuning (defaults in parentheses):

| Service | Variable | Effect |
| --- | --- | --- |
| bifrost-router | `CAMELOT_REVOCATION_REDIS` | shared revocation store `host:port` or `redis://...` (unset = in-memory, single replica only) |
| bifrost-router | `CAMELOT_REVOCATION_REDIS_PASSWORD` | Redis password |
| bifrost-router | `CAMELOT_RATE_LIMIT_RPS` / `CAMELOT_RATE_LIMIT_BURST` | per-Knight token bucket (50 / 100; `0` disables) |
| hermes-prime | `CAMELOT_HERMES_WAL_MAX_BYTES` | compact the WAL after ack above this size (8 MiB) |
| hermes-prime | `CAMELOT_HERMES_WAL_BATCH` | max appends sharing one fsync (64) |
| hermes-prime | `CAMELOT_HERMES_METRICS_ADDR` | metrics bind address, e.g. `127.0.0.1:9101` (off) |
| s26-uplink | `CAMELOT_UPLINK_SPOOL_MAX_BYTES` | spool byte cap; oldest events drop first (8 MiB) |
| s26-uplink | `CAMELOT_UPLINK_GZIP` | `1` sends `Content-Encoding: gzip` batches (off; enable only if the hub reads gzip) |
| s26-voice-orb | `CAMELOT_VOICE_ORB_WORKERS` | UDP reader workers (2) |
| s26-voice-orb | `CAMELOT_VOICE_ORB_METRICS_ADDR` | metrics bind address (off) |

Example `bifrost.env` additions for two or more router replicas:

```sh
CAMELOT_REVOCATION_REDIS=127.0.0.1:6379
CAMELOT_REVOCATION_REDIS_PASSWORD=...
```

## Notes

- The router binds `:4433` on the host. Put it behind `tailscale0` or a
  firewall rule; embedding `tsnet` is not included in this repo.
- `/metrics` has no auth. Bind it to `127.0.0.1` or the tailnet only.
- Run `systemctl start camelot-doctor.service` and
  `systemctl start camelot-hermes-wal-verify.service` as on-demand checks;
  `camelot-doctor.timer` runs the doctor every 15 minutes.
- When you add a unit, re-check the memory table: the sum must stay under the
  slice cap (2,200M here; the server allowance is at most 8192M, nodes 4096M).

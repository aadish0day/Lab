# WordPress demo target — php2shell (CVE-2026-109618 / CVE-2026-109619)

⚠️ **AUTHORIZED TARGET ONLY.** This is a deliberately vulnerable stack owned by us,
for the educational write-up (demonstrate the technique, teach the fix). Never aimed
at third-party systems. Local-only until the deployment decision is made.

## What it is

Stock WordPress on **frozen vulnerable PHP** (`php:8.4-fpm` digest-pinned, pulled
before the Oct 21, 14:00 UTC release), **default PHP config** — that's the point:
a default-config stack falls. Nothing exotic: no vulnerable plugin, no misconfiguration.

## Isolation

- `db` and `fpm` live on a Docker **internal network** (no egress, no route to the
  host LAN, no pivot) — only `nginx` touches the outside, and it is **bound to
  127.0.0.1:8080** until deployment.
- Throwaway creds only (`demo-demo` admin, `demo-notsecret` DB). No data, no secrets.
- WordPress outbound calls fail silently by design (no egress from fpm).

## Run

```sh
sh setup.sh        # fetches WP + wp-cli, boots, installs, verifies
# target: http://127.0.0.1:8080
```

## Demo flow (after the release lands, v0.2.0)

1. Surface proof on WordPress: `python3 ../harness/race.py --port 8080 --path /wp-login.php --modes "" --rounds 1`
   then `docker compose exec fpm cat /tmp/sess/sess_*` → attacker-controlled
   `upload_progress_<key>` entry written by a stock WordPress.
2. T0: full chain per the official diff (race during a slow upload to `wp-login.php`
   → UAF → RCE as `www-data`), captured on video for the write-up.
3. Same harness against the **patched** build → clean run.

## Deployment decision (pending)

- **OCI VPS** (preferred): deploy this compose as-is, publish 80/443, point
  `wp.slabb.dev` at it. Check the provider AUP for intentionally-vulnerable targets.
- **Home network**: requires a router port-forward — exposure of the home LAN is the
  trade-off; not recommended before the isolation is re-audited.
- Either way: short-lived box, announce the takedown date in the write-up, and expect
  third-party scanning within minutes on release day.

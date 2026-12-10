# php2shell-lab — CVE-2026-109618 / CVE-2026-109619 lab

⚠️ **LOCAL TARGET ONLY (127.0.0.1).** Never aimed at third-party systems. PoC for
demonstration and remediation purposes only.

## Layout

```
php2shell-lab/
├── docker-compose.yml      # fpm+nginx (realistic target), vuln-stock (php -S), ASAN A/B
├── target/www/index.php    # target: session + peek/destroy/regenerate/gc actions
├── fpm/zz-lab.ini          # lab INI (cleanup=Off, freq=1, min_freq=0)
├── fpm/nginx.conf          # fastcgi_request_buffering off (streamed body)
├── asan/Dockerfile         # AddressSanitizer PHP build of an arbitrary commit (ARG PHP_COMMIT)
├── harness/race.py         # throttled multipart upload + concurrent disturbances
```

## Vulnerable images, frozen (pulled BEFORE the Oct 21, 14:00 UTC release)

- `php:8.4-cli@sha256:e2432ac8…` (pulled 11:15 CEST)
- `php:8.4-fpm@sha256:f5431b57…` (pulled 11:25 CEST)

Docker Hub overwrites the tags with patched builds at release time — the digests
pinned in docker-compose.yml keep a reproducible vulnerable reference.

## Start

```bash
docker compose up -d fpm nginx        # realistic target on 127.0.0.1:8898
curl 'http://127.0.0.1:8898/index.php?a=ping'
```

## Harness (composable disturbances)

```bash
python3 harness/race.py --port 8898 --modes destroy --rounds 20
# modes: destroy | regenerate | gc | double | abort  (comma-separated)
# --modes "" = slow upload alone (observation)
```

Proven in the lab: after a completed upload, the session contains the
`upload_progress_<attacker-key>` entry (full metadata). The feature is **enabled by
default** since PHP 5.4 — which is exactly where the leak's "every PHP ≥ 5.4" claim comes from.

## T0 procedure (after the Oct 21, 14:00 UTC release)

```bash
cd php-src && git fetch origin
git log --oneline origin/PHP-8.4 -15          # locate the fix commit(s)
git diff <parent>..<fix> -- ext/session/      # root cause
# ASAN A/B (~10 min builds each):
PHP_COMMIT_VULN=<parent sha> PHP_COMMIT_FIXED=<fix sha> docker compose --profile asan build
docker compose --profile asan up -d           # vuln-asan :8900, fixed-asan :8901
python3 harness/race.py --port 8900 --modes ... # UAF expected on the vuln build
python3 harness/race.py --port 8901 --modes ... # expected clean on the fixed build
```

ASAN is baked into the images (USE_ZEND_ALLOC=0 forced in the compose file so ASAN
sees allocations instead of ZendMM). Any target crash = `docker compose logs`.

## Production fix

Upgrade to the patched releases published on Oct 21 — never an INI-only mitigation
(insufficient per the PHP release managers).

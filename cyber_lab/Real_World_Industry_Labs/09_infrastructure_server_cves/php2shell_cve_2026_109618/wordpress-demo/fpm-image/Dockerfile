# Derived from the FROZEN vulnerable build (digest-pinned parent) with mysqli
# baked in, so the extension survives container recreation. The PHP core —
# the vulnerable part — is the pinned parent, untouched.
FROM php:8.4-fpm@sha256:f5431b57bda75455d5271967cc6b67df8f0d0b943832756e0c78eccdc98767dd
RUN docker-php-ext-install mysqli

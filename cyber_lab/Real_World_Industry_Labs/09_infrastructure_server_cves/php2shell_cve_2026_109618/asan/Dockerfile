# Build PHP (arbitrary commit) with AddressSanitizer — to prove the UAF.
#   docker compose --profile asan build vuln-asan   (with PHP_COMMIT_VULN=<parent sha>)
FROM debian:bookworm-slim

ARG PHP_COMMIT
ENV DEBIAN_FRONTEND=noninteractive

RUN apt-get update && apt-get install -y --no-install-recommends \
        build-essential autoconf bison re2c pkg-config \
        libxml2-dev curl ca-certificates git \
    && rm -rf /var/lib/apt/lists/*

RUN mkdir -p /src && \
    curl -fsSL "https://codeload.github.com/php/php-src/tar.gz/${PHP_COMMIT}" \
      | tar xz -C /src && \
    mv /src/php-src-* /src/php-src

WORKDIR /src/php-src
RUN ./buildconf --force && \
    ./configure \
        --disable-all \
        --enable-session \
        --enable-cli \
        --disable-cgi \
        --disable-phpdbg \
        --without-pear \
        --prefix=/opt/php \
        CFLAGS="-g -O1 -fno-omit-frame-pointer -fsanitize=address" \
        LDFLAGS="-fsanitize=address" \
    && make -j"$(nproc)" && make install

RUN /opt/php/bin/php -v

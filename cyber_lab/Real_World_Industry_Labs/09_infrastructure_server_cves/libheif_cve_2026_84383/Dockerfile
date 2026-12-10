# syntax=docker/dockerfile:1.7
# Vulnerable application image for the isolated CVE-2026-84383 lab.

ARG DISCOURSE_IMAGE=discourse/discourse@sha256:709c40fed5ea6fc8d2945aff57fd9bd4b11629195d1bda03eb3ec55b92e3e44a
ARG LIBHEIF_VERSION=1.23.1
ARG LIBHEIF_SHA256=0de0327f60fcd47de90d5654c6fe152232738d60d84fe084ec3e0f35e03b166a

FROM ${DISCOURSE_IMAGE} AS libheif_builder

ARG LIBHEIF_VERSION
ARG LIBHEIF_SHA256
USER root
ENV DEBIAN_FRONTEND=noninteractive

RUN apt-get update \
 && apt-get install -y --no-install-recommends \
      build-essential ca-certificates cmake curl ninja-build pkg-config \
      libaom-dev libdav1d-dev libde265-dev libjpeg-dev libpng-dev \
      libwebp-dev libx265-dev zlib1g-dev \
 && rm -rf /var/lib/apt/lists/*

RUN set -eux; \
    curl -fsSL --retry 3 \
      "https://github.com/strukturag/libheif/releases/download/v${LIBHEIF_VERSION}/libheif-${LIBHEIF_VERSION}.tar.gz" \
      -o /tmp/libheif.tar.gz; \
    echo "${LIBHEIF_SHA256}  /tmp/libheif.tar.gz" | sha256sum -c -; \
    tar -xzf /tmp/libheif.tar.gz -C /tmp; \
    cmake -S "/tmp/libheif-${LIBHEIF_VERSION}" -B /tmp/libheif-build -G Ninja \
      -DCMAKE_BUILD_TYPE=RelWithDebInfo \
      -DCMAKE_INSTALL_PREFIX=/opt/libheif \
      -DCMAKE_INSTALL_LIBDIR=lib \
      -DBUILD_SHARED_LIBS=ON \
      -DBUILD_TESTING=OFF \
      -DWITH_EXAMPLES=ON \
      -DWITH_UNCOMPRESSED_CODEC=ON \
      -DWITH_LIBDE265=ON \
      -DWITH_X265=ON \
      -DWITH_DAV1D=ON \
      -DWITH_RAV1E=OFF \
      -DENABLE_PLUGIN_LOADING=OFF \
      -DCMAKE_C_FLAGS_RELWITHDEBINFO="-O1 -g -DNDEBUG -fno-omit-frame-pointer" \
      -DCMAKE_CXX_FLAGS_RELWITHDEBINFO="-O1 -g -DNDEBUG -fno-omit-frame-pointer"; \
    cmake --build /tmp/libheif-build --target heif heif-dec heif-enc -j"$(nproc)"; \
    install -D -m 0755 "/tmp/libheif-build/libheif/libheif.so.${LIBHEIF_VERSION}" \
      "/opt/libheif/lib/libheif.so.${LIBHEIF_VERSION}"; \
    install -D -m 0755 /tmp/libheif-build/examples/heif-dec /opt/libheif/bin/heif-dec-lab; \
    install -D -m 0755 /tmp/libheif-build/examples/heif-enc /opt/libheif/bin/heif-enc-lab; \
    /opt/libheif/bin/heif-enc-lab --help 2>&1 | grep -q -- "--uncompressed"

FROM ${DISCOURSE_IMAGE}

ARG LIBHEIF_VERSION
USER root

COPY --from=libheif_builder /opt/libheif/ /opt/libheif/

RUN set -eux; \
    libdir=/usr/lib/x86_64-linux-gnu; \
    install -m 0755 "/opt/libheif/lib/libheif.so.${LIBHEIF_VERSION}" "$libdir/"; \
    ln -sfn "libheif.so.${LIBHEIF_VERSION}" "$libdir/libheif.so.1"; \
    install -m 0755 /opt/libheif/bin/heif-dec-lab /usr/local/bin/heif-dec-lab; \
    install -m 0755 /opt/libheif/bin/heif-enc-lab /usr/local/bin/heif-enc-lab; \
    ldconfig; \
    test "$(readlink -f "$libdir/libheif.so.1")" = "$libdir/libheif.so.${LIBHEIF_VERSION}"; \
    test "$(sha256sum /usr/local/bin/magick | cut -d ' ' -f 1)" = \
      "4e0d474fa9f0e86e50920fbdb16c384c9fefabd8a27fb4f7fc7de43bf2058d28"; \
    test "$(sha256sum /usr/lib/x86_64-linux-gnu/libx265.so.199 | cut -d ' ' -f 1)" = \
      "40d78df44817cd89c2ebd891eda7810b8d4bce99f1e7e5c6813ff89884b57235"; \
    ldd /usr/local/bin/magick | grep -F 'libheif.so.1'; \
    magick -list format | grep -Eq '^ *HEI[CF]'; \
    grep -q 'def convert_heif!' /var/www/discourse/lib/upload_creator.rb; \
    grep -q 'Discourse::Utils.execute_command' /var/www/discourse/lib/upload_creator.rb

LABEL org.opencontainers.image.title="CVE-2026-84383 Discourse lab" \
      org.opencontainers.image.version="libheif-1.23.1" \
      org.opencontainers.image.description="Internal-network-only research image; never deploy"

# Keep the base image's /sbin/boot command.

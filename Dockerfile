FROM node:22-bookworm-slim AS build
RUN corepack enable
WORKDIR /app
COPY . .
RUN pnpm install --frozen-lockfile=false && pnpm -r build

FROM debian:bookworm-slim AS osscad
ARG OSS_CAD_SUITE_VERSION=2026-07-15
ARG TARGETARCH
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates curl tar python3 && rm -rf /var/lib/apt/lists/*
RUN set -eux; \
    case "$TARGETARCH" in amd64|'') arch=linux-x64;; arm64) arch=linux-arm64;; *) echo "unsupported TARGETARCH=$TARGETARCH"; exit 2;; esac; \
    stamp="$(echo "$OSS_CAD_SUITE_VERSION" | tr -d '-')"; \
    file="oss-cad-suite-${arch}-${stamp}.tgz"; \
    curl -fL --retry 3 "https://github.com/YosysHQ/oss-cad-suite-build/releases/download/${OSS_CAD_SUITE_VERSION}/${file}" -o /tmp/osscad.tgz; \
    mkdir -p /opt; tar -xzf /tmp/osscad.tgz -C /opt; rm /tmp/osscad.tgz; \
    /opt/oss-cad-suite/bin/yosys -V

FROM node:22-bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates libusb-1.0-0 udev && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY --from=build /app /app
COPY --from=osscad /opt/oss-cad-suite /opt/oss-cad-suite
ENV OPENHDL_DATA=/data OPENHDL_WEB=/app/apps/web/dist PORT=4310 OSS_CAD_SUITE_ROOT=/opt/oss-cad-suite
ENV PATH=/opt/oss-cad-suite/bin:/opt/oss-cad-suite/py3bin:$PATH
EXPOSE 4310
VOLUME ["/data"]
CMD ["node","apps/server/dist/index.js"]

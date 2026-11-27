# --- Stage 1: Build ---
FROM debian:trixie AS builder
WORKDIR /app

# Install compiler and dev headers first so Docker caches this layer
RUN apt-get update && apt-get install -y --no-install-recommends \
    cmake \
    g++ \
    make \
    pkg-config \
    protobuf-compiler \
    protobuf-compiler-grpc \
    libprotobuf-dev \
    libgrpc++-dev \
    && rm -rf /var/lib/apt/lists/*

# Preserve the monorepo folder layout so "../../contracts" in CMakeLists.txt works
COPY contracts ./contracts
COPY services/physics-engine ./services/physics-engine

# Configure (Release = -O3 optimizations) and compile using all CPU cores (-j)
RUN cmake -S services/physics-engine -B build -DCMAKE_BUILD_TYPE=Release \
    && cmake --build build -j

# --- Stage 2: Runtime ---
FROM debian:trixie-slim
WORKDIR /app

# Install only minimal runtime shared libraries
RUN apt-get update && apt-get install -y --no-install-recommends \
    libgrpc++1.51t64 \
    libprotobuf32t64 \
    && rm -rf /var/lib/apt/lists/*

# Copy only the compiled binary from Stage 1
COPY --from=builder /app/build/traffic_server ./traffic_server

USER nobody

EXPOSE 50051
ENTRYPOINT ["./traffic_server"]
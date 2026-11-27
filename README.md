# Adaptive Traffic Signal & Stochastic Flow Simulator

**Live Interactive Demo:** [https://ongyiumark.com/projects/traffic-sim](https://ongyiumark.com/projects/traffic-sim)

A distributed, polyglot cloud simulation platform that models microscopic urban intersection dynamics using the **Intelligent Driver Model (IDM)** and evaluates **Fixed-Timer** versus **Sensor-Actuated Adaptive** signal control across parallel Monte Carlo ensembles.

Visitors configure directional arrival rates, signal cycle bounds, and driver physics parameters, dispatch asynchronous simulation batches, inspect pooled wait-time tail distributions ($P_{50}$ / $P_{95}$), and watch emergent backward-propagating traffic shockwaves at 60 FPS in an interactive 2D top-down replay.

---

## System Architecture

Compute-intensive C++ physics loops are isolated behind an internal HTTP/2 gRPC boundary and decoupled from public web traffic via an asynchronous message queue and stateless Cloud Run workers that scale to zero when idle.

```mermaid
flowchart LR
    Client["Web Client<br/>(React / Next.js + 60 FPS Canvas)"]

    subgraph GCP["Google Cloud Platform (us-central1)"]
        Gateway["API Gateway<br/>(Node.js 24 / TypeScript / Express)<br/>Public Ingress • Rate Limited"]
        Firestore[("Cloud Firestore<br/>Job State & Summary KPIs")]
        PubSub[["Cloud Pub/Sub<br/>simulation-jobs"]]
        Orchestrator["Orchestrator Worker<br/>(Python 3.15 / FastAPI / grpc.aio)<br/>Private • OIDC Push • VPC Egress"]
        Engine["Traffic Physics Engine<br/>(C++23 / gRPC HTTP/2)<br/>Internal Ingress Only"]
        GCS[("Cloud Storage<br/>2D Trajectory Replays<br/>7-Day Lifecycle TTL")]
    end

    Client -- "1. POST /simulate (JSON)" --> Gateway
    Gateway -- "2. Write PENDING" --> Firestore
    Gateway -- "3. Publish Job" --> PubSub
    Gateway -. "202 Accepted {job_id}" .-> Client

    PubSub -- "4. Authenticated Push (OIDC)" --> Orchestrator
    Orchestrator -- "5. N Parallel Unary RPCs<br/>(Binary Protobuf / TLS + OIDC)" --> Engine
    Orchestrator -- "6. Upload Run-0 Replay" --> GCS
    Orchestrator -- "7. Write Summary + DONE" --> Firestore

    Client -- "8. Poll GET /jobs/:id" --> Gateway
    Client -- "9. GET /jobs/:id/replay (Cached)" --> Gateway
    Gateway -- "Read Summary" --> Firestore
    Gateway -- "Stream Replay" --> GCS
```

### Services & Responsibilities

| Component | Stack | Ingress / Auth | Responsibility |
| :--- | :--- | :--- | :--- |
| **Contracts** (`contracts/traffic/v1/`) | Protobuf (`proto3`) | Compile-time IDL | Canonical cross-language wire schema for C++ and Python stubs. |
| **API Gateway** (`services/api-gateway/`) | Node.js 24, TypeScript, Express 5, Zod | Public HTTPS, CORS-restricted, IP rate-limited | Validates payloads at the edge, writes `PENDING` job records, publishes to Pub/Sub, and serves job status & immutable cached replays. |
| **Orchestrator Worker** (`services/orchestrator/`) | Python 3.15, FastAPI, `grpc.aio`, NumPy | Private (Pub/Sub OIDC Push only) | Perturbs stochastic scenario parameters, fans out $M$ bounded-concurrency gRPC calls over multiplexed HTTP/2, aggregates percentiles, and persists outputs. |
| **Physics Engine** (`services/physics-engine/`) | C++23 (`-O3`), gRPC, CMake, Debian Trixie | `--ingress=internal` + IAM OIDC | Executes deterministic microscopic 2D intersection rollouts at $\Delta t = 0.1\text{ s}$ with zero external I/O dependencies. |
| **Frontend Widget** (`frontend/`) | React, TypeScript, Tailwind CSS, HTML5 Canvas | Static / Next.js Client Component | Renders interactive parameter controls, wait-time histograms, and 60 FPS interpolated vehicle trajectories. |

---

## Mathematical Formulation

### 1. Stochastic Arrival Process & Spillback
Each approach $d \in \{\text{North, East, South, West}\}$ generates vehicles according to an independent homogeneous **Poisson process** with arrival rate $\lambda_d$ ($\text{veh/s}$). Inter-arrival times are sampled exactly via inverse-transform exponential draws:

$$\Delta t_k^{(d)} \sim \operatorname{Exp}(\lambda_d), \qquad f(\Delta t; \lambda_d) = \lambda_d e^{-\lambda_d \Delta t}$$

A generated arrival enters the approach at $s_{\text{spawn}} = -100\text{ m}$ only if the tail vehicle on lane $d$ satisfies $s_{\text{tail}} > s_{\text{spawn}} + L + s_0$ (vehicle length $L = 4.5\text{ m}$, minimum jam gap $s_0 = 2.0\text{ m}$), naturally capturing upstream queue spillback under oversaturated demand.

### 2. Microscopic Car-Following: Intelligent Driver Model (IDM)
Longitudinal dynamics along each approach follow the continuous-time **Intelligent Driver Model** ([Treiber, Hennecke, & Helbing, 2000](https://doi.org/10.1103/PhysRevE.62.1805)). For vehicle $\alpha$ at position $s_\alpha$ and speed $v_\alpha$, facing net bumper-to-bumper gap $s_{\text{net}} = s_{\alpha-1} - s_\alpha - L$ and approaching rate $\Delta v_\alpha = v_\alpha - v_{\alpha-1}$ relative to its leader $\alpha - 1$:

$$\dot{v}_\alpha = a \left[ 1 - \left(\frac{v_\alpha}{v_0}\right)^4 - \left(\frac{s^*(v_\alpha, \Delta v_\alpha)}{s_{\text{net}}}\right)^2 \right]$$

where the desired dynamical gap $s^*$ combines the static jam distance $s_0$, safe time headway $v_\alpha T$, and kinematic anticipatory braking distance:

$$s^*(v_\alpha, \Delta v_\alpha) = s_0 + \max\!\left(0,\; v_\alpha T + \frac{v_\alpha \, \Delta v_\alpha}{2\sqrt{a b}}\right)$$

- $v_0$: desired free-flow speed ($\text{m/s}$)
- $T$: safe time headway / reaction time ($\text{s}$)
- $a$: maximum acceleration ($\text{m/s}^2$)
- $b = 3.0\text{ m/s}^2$: comfortable braking deceleration

**Virtual Red-Light Obstacle:** When an approach signal is `RED` or `YELLOW` and $s_\alpha < s_{\text{stop}}$ ($s_{\text{stop}} = -8\text{ m}$), the stop line is modeled as a stationary virtual obstacle ($v_{\text{obs}} = 0$, $s_{\text{obs}} = s_{\text{stop}} - s_\alpha$). Each vehicle responds to $\min(s_{\text{net}}, s_{\text{obs}})$, producing smooth deceleration profiles and realistic backward-propagating shockwaves without discontinuous stopping rules. State updates use a synchronous two-pass step ($\Delta t = 100\text{ ms}$) so all vehicles evaluate accelerations against state at $t$ before integrating $(v_\alpha, s_\alpha)$ to $t + \Delta t$:

$$v_\alpha(t + \Delta t) = \max\!\big(0,\; v_\alpha(t) + \dot{v}_\alpha(t)\,\Delta t\big), \qquad s_\alpha(t + \Delta t) = s_\alpha(t) + v_\alpha(t + \Delta t)\,\Delta t$$

### 3. Signal Control State Machine
Both controllers cycle through a 6-phase safety sequence with yellow and all-red clearance intervals:
`NS_GREEN` $\to$ `NS_YELLOW` $\to$ `ALL_RED` $\to$ `EW_GREEN` $\to$ `EW_YELLOW` $\to$ `ALL_RED`.

- **Fixed-Timer:** Switches out of green strictly at $t_{\text{phase}} \ge T_{\text{green}}$.
- **Sensor-Actuated Adaptive:** Enforces bounds $T_{\min} \le t_{\text{phase}} \le T_{\max}$ and evaluates approach loop detectors covering $[s_{\text{stop}} - 30\text{ m},\, s_{\text{stop}}]$. Once $t_{\text{phase}} \ge T_{\min}$, the active green phase terminates early (*gap-out*) if the active axis has zero approaching demand while the opposing red axis has waiting vehicles.

### 4. Monte Carlo Uncertainty Quantification & Censoring
Across $M$ rollouts ($m = 0, \dots, M-1$), the Orchestrator combines **aleatoric** Poisson arrival randomness (distinct 64-bit Mersenne Twister seeds) with **epistemic** scenario variation via multiplicative Gaussian perturbations clamped to physical bounds:

$$\theta^{(m)} = \operatorname{clip}\!\Big(\theta_0 \cdot \xi^{(m)},\; \theta_{\min},\; \theta_{\max}\Big), \qquad \xi^{(m)} \sim \mathcal{N}(1, \sigma_\theta^2)$$

with $\sigma_\lambda = 0.15$ (demand surge variability), $\sigma_T = 0.10$ (driver headway dispersion), and $\sigma_{v_0} = 0.08$ (free-flow speed spread).

To avoid **survivorship bias** under heavy congestion (where gridlocked vehicles fail to exit before $t = T_{\text{end}}$) without introducing **zero-dilution** from newly spawned vehicles far upstream, pooled wait-time statistics ($P_{50}$, $P_{95}$, mean, and 20-bin empirical histograms) include all exited vehicles plus in-network vehicles that have already crossed the stop line or accumulated positive queueing delay ($v_\alpha < 0.5\text{ m/s}$ upstream of $s_{\text{stop}}$).

---

## Architectural Trade-offs & Engineering Decisions

1. **REST/JSON at the Edge vs. Binary gRPC Internally**
   - Browsers communicate with the API Gateway over standard REST/JSON (`POST /simulate` $\to$ `202 Accepted`), maximizing client compatibility and cacheability.
   - Internal Orchestrator $\leftrightarrow$ Physics Engine calls use **gRPC over HTTP/2** generated from a single canonical `contracts/traffic/v1/traffic.proto`. Warm persistent HTTP/2 channels and TTL-cached OIDC tokens (guarded by double-checked async locking against metadata stampedes and drained cleanly via ASGI lifespan hooks) multiplex 50 concurrent rollouts behind an `asyncio.Semaphore(16)` while allowing Cloud Run to load-balance unary RPCs across auto-scaled C++ instances.

2. **Asynchronous Pub/Sub Push vs. Pull Workers (Scale-to-Zero)**
   - Pull subscribers require continuously running background processes (`min-instances >= 1`), incurring idle compute charges.
   - Using **Pub/Sub Push** delivers jobs as OIDC-authenticated HTTP `POST` webhooks to FastAPI, allowing all three Cloud Run services to scale to **0 instances (\$0 idle cost)**. The worker enforces **idempotency** via Firestore status checks and distinguishes permanent validation failures (`204` ACK to prevent poison-pill retry storms) from transient downstream errors (`503` NACK for exponential backoff).

3. **Storage Tiering: Firestore Summaries vs. Cloud Storage Replays**
   - A 120-second 2D trajectory replay contains ~600 frames (~1 MB of JSON), right at Firestore's hard **1 MiB document limit**.
   - The Orchestrator sets `record_trajectory = true` on **Run 0 only** (`false` on Runs $1 \dots M-1$, cutting wire serialization overhead by ~98%), writes compact statistical summaries (~1 KB) to **Firestore** for fast polling, and offloads the Run-0 trajectory blob to **Cloud Storage** with a 7-day auto-delete lifecycle policy and `Cache-Control: public, max-age=3600` headers.

4. **5 Hz Server Sampling $\to$ 60 FPS Client Interpolation**
   - Emitting trajectory snapshots at 5 Hz ($200\text{ ms}$ intervals) keeps replay payloads compact while the HTML5 Canvas renderer linearly interpolates vehicle positions and speeds between bracketing frames $(f_k, f_{k+1})$ via `requestAnimationFrame` for smooth 60 FPS playback.

5. **Zero-Trust Security & Cost Guardrails**
   - **Least-Privilege IAM:** Four isolated GCP Service Accounts (`physics-sa` carries **zero** IAM roles; `gateway-sa` has publish-only on the topic and read-only `objectViewer` on the replay bucket; `orchestrator-sa` is the sole principal granted `roles/run.invoker` on `physics-engine`).
   - **Network Isolation:** `physics-engine` runs with `--ingress=internal`, reachable only from `orchestrator` via Direct VPC Egress with Private Google Access.
   - **Abuse & Budget Controls:** Multi-layer input validation (Zod $\to$ Pydantic $\to$ C++ IEEE-754 bounds), per-IP rate limiting on `POST /simulate`, strict `--max-instances=3` caps, and multi-stage non-root container images (`USER nobody` / `USER node`).

---

## Repository Layout

```text
.
├── contracts/
│   └── traffic/v1/traffic.proto      # Single source of truth gRPC/Protobuf contract
├── services/
│   ├── api-gateway/                  # Node.js 24 + TypeScript + Express 5 + Zod
│   ├── orchestrator/                 # Python 3.15 + FastAPI + grpc.aio + NumPy
│   └── physics-engine/               # C++23 + gRPC + CMake (Hexagonal domain split)
├── frontend/                         # React + TypeScript + Tailwind + 2D Canvas widget
└── docker-compose.yml                # Full local stack + GCP Firestore & Pub/Sub Emulators
```

---

## Local Development Quickstart

Run the entire 5-container stack locally (including official Google Cloud Pub/Sub and Firestore Emulators) with zero cloud credentials required.

### Prerequisites
- Docker (OrbStack or Docker Desktop)
- Node.js 22+ (for the frontend dev server)

### 1. Boot the Microservices & GCP Emulators
```bash
mkdir -p .local-replays && chmod 777 .local-replays
docker compose up --build
```
`pubsub-init` automatically provisions the local `simulation-jobs` topic and wires the Push subscription to `http://orchestrator:8080/pubsub/push`. The API Gateway listens on `http://localhost:3000`.

### 2. Start the Frontend UI
```bash
cd frontend
npm install
npm run dev
```
Open `http://localhost:5173` to configure intersection parameters, run Monte Carlo batches, and inspect 2D shockwave replays locally.

---

## REST API Reference

### `POST /simulate`
Validates simulation parameters, creates a `PENDING` job record, enqueues the batch on Pub/Sub, and returns `202 Accepted`.

```bash
curl -X POST http://localhost:3000/simulate \
  -H "Content-Type: application/json" \
  -d '{
    "num_runs": 50,
    "signal_mode": "ADAPTIVE",
    "arrival_rates": { "northbound": 0.35, "southbound": 0.35, "eastbound": 0.10, "westbound": 0.10 },
    "signal_config": { "min_green_duration_sec": 10, "max_green_duration_sec": 45, "yellow_duration_sec": 3, "all_red_clearance_sec": 1 }
  }'
```

### `GET /jobs/:id`
Returns current job status (`PENDING`, `RUNNING`, `DONE`, or `FAILED`) and pooled Monte Carlo summary metrics once `DONE`.

### `GET /jobs/:id/replay`
Returns the Run-0 2D trajectory frames (`timestamp_ms`, `ns_light`, `ew_light`, and per-vehicle `position_x`, `position_y`, `heading_rad`, `speed`, `acceleration`), cached immutably for 1 hour.

---

## References

- Treiber, M., Hennecke, A., & Helbing, D. (2000). *Congested traffic states in empirical observations and microscopic simulations.* Physical Review E, **62**(2), 1805–1824. [https://doi.org/10.1103/PhysRevE.62.1805](https://doi.org/10.1103/PhysRevE.62.1805)

export type SignalMode = "FIXED_TIMER" | "ADAPTIVE"
export type JobStatus = "PENDING" | "RUNNING" | "DONE" | "FAILED"
export type LightState = "RED" | "YELLOW" | "GREEN"

export interface VehicleState {
    vehicle_id: number;
    position_x: number;
    position_y: number;
    heading_rad: number;
    speed: number;
    acceleration: number;
}

export interface TrajectoryFrame {
    timestamp_ms: number;
    ns_light: LightState;
    ew_light: LightState;
    vehicle_states: VehicleState[];
}

export interface ReplayData {
    trajectory_frames: TrajectoryFrame[]
}

export interface ArrivalRates {
    northbound: number;
    eastbound: number;
    southbound: number;
    westbound: number;
}

export interface SignalConfig {
    green_duration_sec: number;
    yellow_duration_sec: number;
    all_red_clearance_sec: number;
    min_green_duration_sec: number;
    max_green_duration_sec: number;
}

export interface SimulatePayload {
    num_runs: number;
    base_seed: number;
    arrival_rates: ArrivalRates;
    signal_mode: SignalMode;
    signal_config: SignalConfig;
    duration_sec: number;
    desired_speed_mps: number;
    reaction_time_sec: number;
    max_acceleration_mps2: number;
}

export interface JobSummary {
    mean_wait_time_sec: number;
    p50_wait_time_sec: number;
    p95_wait_time_sec: number;
    histogram_counts: number[];
    histogram_bin_edges: number[];
    mean_throughput: number;
    p50_throughput: number;
    mean_max_queue_length: number;
    p50_max_queue_length: number;
    p95_max_queue_length: number;
    worst_max_queue_length: number;
    num_runs: number;
    elapsed_ms: number;
}

export interface JobResponse {
    job_id: string;
    status: JobStatus;
    summary?: JobSummary;
    replay_path?: string;
    error?: string;
}

export interface SubmitJobResponse {
    job_id: string;
    status: JobStatus;
}




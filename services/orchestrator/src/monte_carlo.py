
from typing import Literal, Any, assert_never
from pydantic import BaseModel, Field
import numpy as np
import grpc
import asyncio
import time

from google.oauth2 import id_token
from google.auth.transport.requests import Request as GoogleAuthRequest
from traffic.v1 import traffic_pb2, traffic_pb2_grpc

DURATION_MAX_SEC: float = 3600.0
DESIRED_SPEED_MAX_MPS: float = 60.0
REACTION_TIME_MAX_SEC: float = 10.0
MAX_ACCELERATION_MAX_MPS2: float = 15.0
ARRIVAL_RATE_MAX: float = 5.0
SIGNAL_DURATION_MAX: float = 300.0

class ArrivalRates(BaseModel):
    northbound: float = Field(default=0.2, ge=0.0, le=ARRIVAL_RATE_MAX)
    eastbound: float = Field(default=0.2, ge=0.0, le=ARRIVAL_RATE_MAX)
    southbound: float = Field(default=0.2, ge=0.0, le=ARRIVAL_RATE_MAX)
    westbound: float = Field(default=0.2, ge=0.0, le=ARRIVAL_RATE_MAX)


class SignalConfig(BaseModel):
    green_duration_sec: float = Field(default=25.0, ge=0.0, le=SIGNAL_DURATION_MAX)
    yellow_duration_sec: float = Field(default=3.0, gt=0.0, le=SIGNAL_DURATION_MAX)
    all_red_clearance_sec: float = Field(default=1.0, ge=0.0, le=SIGNAL_DURATION_MAX)
    min_green_duration_sec: float = Field(default=10.0, ge=0.0, le=SIGNAL_DURATION_MAX)
    max_green_duration_sec: float = Field(default=45.0, ge=0.0, le=SIGNAL_DURATION_MAX)


class MonteCarloConfig(BaseModel):
    num_runs: int = Field(default=50, gt=0, le=200)
    base_seed: int = Field(default=42, ge=0)
    arrival_rates: ArrivalRates = Field(default_factory=ArrivalRates)
    signal_mode: Literal["FIXED_TIMER", "ADAPTIVE"] = "FIXED_TIMER"
    signal_config: SignalConfig = Field(default_factory=SignalConfig)
    duration_sec: float = Field(default=120.0, gt=0.0, le=DURATION_MAX_SEC)
    desired_speed_mps: float = Field(default=13.9, gt=0.0, le=DESIRED_SPEED_MAX_MPS)
    reaction_time_sec: float = Field(default=1.5, gt=0.0, le=REACTION_TIME_MAX_SEC)
    max_acceleration_mps2: float = Field(default=2.0, gt=0.0, le=MAX_ACCELERATION_MAX_MPS2)


def perturb(value: float, rel_std: float, lo: float, hi: float, rng: np.random.Generator) -> float:
    return float(np.clip(value * rng.normal(1.0, rel_std), lo, hi))

def to_proto_signal_mode(mode: Literal["FIXED_TIMER", "ADAPTIVE"]) -> int:
    if mode == "FIXED_TIMER":
        return traffic_pb2.SIGNAL_MODE_FIXED_TIMER
    if mode == "ADAPTIVE":
        return traffic_pb2.SIGNAL_MODE_ADAPTIVE

    assert_never(mode)

def to_string_light_state(state: int) -> str:
    if state == traffic_pb2.TRAFFIC_LIGHT_STATE_RED:
        return "RED"
    if state == traffic_pb2.TRAFFIC_LIGHT_STATE_YELLOW:
        return "YELLOW"
    if state == traffic_pb2.TRAFFIC_LIGHT_STATE_GREEN:
        return "GREEN"

    raise ValueError(f"Unexpected light state: {state}")

_channels: dict[tuple[str, bool], grpc.aio.Channel] = {}
_token_cache: dict[str, tuple[str, float]] = {}
_token_lock = asyncio.Lock()
TOKEN_TTL_SEC = 3000.0

def _get_channel(physics_target: str, use_tls: bool) -> grpc.aio.Channel:
    key = (physics_target, use_tls)
    if key not in _channels:
        _channels[key] = (
            grpc.aio.secure_channel(physics_target, grpc.ssl_channel_credentials())
            if use_tls
            else grpc.aio.insecure_channel(physics_target)
        )
    return _channels[key]

async def _get_auth_metadata(physics_target: str, use_tls: bool) -> list[tuple[str, str]] | None:
    if not use_tls:
        return None

    audience = f"https://{physics_target.split(':')[0]}"
    cached = _token_cache.get(audience)
    if cached and time.monotonic() < cached[1]:
        return [("authorization", f"Bearer {cached[0]}")]

    async with _token_lock:
        cached = _token_cache.get(audience)
        if cached and time.monotonic() < cached[1]:
            return [("authorization", f"Bearer {cached[0]}")]

        token = await asyncio.to_thread(id_token.fetch_id_token, GoogleAuthRequest(), audience)
        _token_cache[audience] = (token, time.monotonic() + TOKEN_TTL_SEC)
        return [("authorization", f"Bearer {token}")]

async def close_channels() -> None:
    for ch in _channels.values():
        await ch.close()
    _channels.clear()


async def run_monte_carlo(config: MonteCarloConfig, physics_target: str, use_tls: bool = False) -> tuple[dict[str, Any], dict[str, Any]]:
    t0 = time.perf_counter()

    rng = np.random.default_rng(config.base_seed)
    requests = []
    for i in range(config.num_runs):
        random_seed: int = int(rng.integers(1, 2**63-1))

        p_reaction_time_sec: float = perturb(
            value=config.reaction_time_sec,
            rel_std=0.10,
            lo=0.5,
            hi=REACTION_TIME_MAX_SEC,
            rng=rng
        )
        p_desired_speed_mps: float = perturb(
            value=config.desired_speed_mps,
            rel_std=0.08,
            lo=3.0,
            hi=DESIRED_SPEED_MAX_MPS,
            rng=rng
        )
        p_arrival_rates: ArrivalRates = ArrivalRates(
            northbound=perturb(value=config.arrival_rates.northbound, rel_std=0.15, lo=0, hi=ARRIVAL_RATE_MAX, rng=rng),
            eastbound=perturb(value=config.arrival_rates.eastbound, rel_std=0.15, lo=0, hi=ARRIVAL_RATE_MAX, rng=rng),
            southbound=perturb(value=config.arrival_rates.southbound, rel_std=0.15, lo=0, hi=ARRIVAL_RATE_MAX, rng=rng),
            westbound=perturb(value=config.arrival_rates.westbound, rel_std=0.15, lo=0, hi=ARRIVAL_RATE_MAX, rng=rng)
        )

        requests.append(traffic_pb2.RunSimulationRequest(
            random_seed=random_seed,
            arrival_rates=traffic_pb2.ArrivalRates(
                northbound=p_arrival_rates.northbound,
                eastbound=p_arrival_rates.eastbound,
                southbound=p_arrival_rates.southbound,
                westbound=p_arrival_rates.westbound,
            ),
            signal_mode=to_proto_signal_mode(config.signal_mode),
            signal_config=traffic_pb2.SignalConfig(
                green_duration_sec=config.signal_config.green_duration_sec,
                yellow_duration_sec=config.signal_config.yellow_duration_sec,
                all_red_clearance_sec=config.signal_config.all_red_clearance_sec,
                min_green_duration_sec=config.signal_config.min_green_duration_sec,
                max_green_duration_sec=config.signal_config.max_green_duration_sec
            ),
            duration_sec=config.duration_sec,
            desired_speed_mps=p_desired_speed_mps,
            reaction_time_sec=p_reaction_time_sec,
            max_acceleration_mps2=config.max_acceleration_mps2,
            record_trajectory=(i==0)
        ))

    
    sem = asyncio.Semaphore(16)
    
    async def run_one(stub: traffic_pb2_grpc.TrafficServiceStub, req: traffic_pb2.RunSimulationRequest, metadata: list[tuple[str, str]] | None):
        async with sem:
            return await stub.RunSimulation(req, timeout=15.0, metadata=metadata)

    responses = []
    channel = _get_channel(physics_target, use_tls)
    metadata = await _get_auth_metadata(physics_target, use_tls)
    stub = traffic_pb2_grpc.TrafficServiceStub(channel)
    responses = await asyncio.gather(*(run_one(stub, r, metadata) for r in requests))

    elapsed_ms = round((time.perf_counter()-t0)*1000.0, 2)
    all_wait_times = np.concatenate([r.vehicle_wait_times_sec for r in responses])
    all_throughputs = [r.throughput for r in responses]
    all_max_queue_lengths = [r.max_queue_length for r in responses]

    p50_wait_time_sec, p95_wait_time_sec, mean_wait_times_sec = 0.0, 0.0, 0.0
    histogram_counts, histogram_bin_edges = [], []

    if all_wait_times.size > 0:
        p50_wait_time_sec, p95_wait_time_sec = np.percentile(all_wait_times, [50, 95])
        histogram_counts, histogram_bin_edges = np.histogram(all_wait_times, bins=20)
        mean_wait_times_sec = np.mean(all_wait_times)

    summary = {
        "mean_wait_time_sec": round(float(mean_wait_times_sec), 2),
        "p50_wait_time_sec": round(float(p50_wait_time_sec), 2),
        "p95_wait_time_sec": round(float(p95_wait_time_sec), 2),
        "histogram_counts": [int(x) for x in histogram_counts],
        "histogram_bin_edges": [round(float(x), 2) for x in histogram_bin_edges],
        "mean_throughput": round(float(np.mean(all_throughputs)), 2),
        "p50_throughput": round(float(np.percentile(all_throughputs, 50)), 2),
        "mean_max_queue_length": round(float(np.mean(all_max_queue_lengths)), 2),
        "p50_max_queue_length": round(float(np.percentile(all_max_queue_lengths, 50)), 2),
        "p95_max_queue_length": round(float(np.percentile(all_max_queue_lengths, 95)), 2),
        "worst_max_queue_length": int(np.max(all_max_queue_lengths)),
        "num_runs": config.num_runs,
        "elapsed_ms": elapsed_ms
    }


    replay = {
        "trajectory_frames": [{
            "timestamp_ms": frame.timestamp_ms,
            "ns_light": to_string_light_state(frame.ns_light_state),
            "ew_light": to_string_light_state(frame.ew_light_state),
            "vehicle_states": [{
                "vehicle_id": v.vehicle_id,
                "position_x": round(v.position_x, 2),
                "position_y": round(v.position_y, 2),
                "heading_rad": round(v.heading_rad, 2),
                "speed": round(v.speed, 2),
                "acceleration": round(v.acceleration, 2)
            } for v in frame.vehicle_states]
        } for frame in responses[0].trajectory_frames]
    }

    return (summary, replay)
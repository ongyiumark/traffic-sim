"use client"

import { useEffect, useRef, useState } from "react";
import { submitSimulation, pollJobUntilDone, fetchReplay } from "../api";
import type { JobStatus, JobSummary, ReplayData, SimulatePayload } from "../types";
import { SliderField } from "./LabeledSlider";
import { KpiCard } from "./KpiCard";
import { IntersectionCanvas } from "./IntersectionCanvas";

interface Props {
    apiBaseUrl: string;
}


export function TrafficSimulator({ apiBaseUrl } : Props) {
    const [payload, setPayload] = useState<SimulatePayload>({
        num_runs: 50,
        base_seed: 42,
        arrival_rates: {northbound: 0.2, eastbound: 0.2, southbound: 0.2, westbound: 0.2},
        signal_mode: "FIXED_TIMER",
        signal_config: {
            green_duration_sec: 25.0,
            yellow_duration_sec: 3.0,
            all_red_clearance_sec: 1.0,
            min_green_duration_sec: 10.0,
            max_green_duration_sec: 45.0
        },
        duration_sec: 120.0,
        desired_speed_mps: 13.9,
        reaction_time_sec: 1.5,
        max_acceleration_mps2: 2.0
    });
    const [jobStatus, setJobStatus] = useState<"IDLE" | JobStatus>("IDLE");
    const [summary, setSummary] = useState<JobSummary | null>(null);
    const [replay, setReplay] = useState<ReplayData | null>(null);
    const [error, setError] = useState<string | null>(null);

    const abortRef = useRef<AbortController | null>(null);
    useEffect(() => () => abortRef.current?.abort(), []); // cancel on unmount

    const isRunning = jobStatus === "PENDING" || jobStatus === "RUNNING";

    async function handleSubmit(e: React.FormEvent) {
        e.preventDefault();
        abortRef.current?.abort();
        const controller = new AbortController();
        abortRef.current = controller;

        setError(null);
        setJobStatus("PENDING");

        try {
            const { job_id } = await submitSimulation(apiBaseUrl, payload, controller.signal);
            const job = await pollJobUntilDone(apiBaseUrl, job_id, setJobStatus, { signal: controller.signal });
            if (job.status === "FAILED") {
                setError(job.error ?? "Simulation failed");
                return;
            }
            setSummary(job.summary ?? null);
            setReplay(await fetchReplay(apiBaseUrl, job.job_id, controller.signal));
        } catch (err) {
            if (err instanceof DOMException && err.name === "AbortError") return;
            setError(err instanceof Error ? err.message : "Unknown error");
            setJobStatus("FAILED");
        }
    }

    const maxBin = summary ? Math.max(...summary.histogram_counts, 1) : 1;

    return (
        <div className="mx-auto max-w-6xl space-y-6 p-6">
            <div className="grid grid-cols-1 lg:grid-cols-[340px_1fr] gap-6">
                <form onSubmit={handleSubmit} className="space-y-4 rounded-xl bg-slate-900 p-5 text-white">
                    <p className="block text-lg font-bold">Signal Mode</p>
                    <div className="grid grid-cols-2 rounded-lg bg-slate-950 p-1">
                        {(["FIXED_TIMER", "ADAPTIVE"] as const).map((m) => {
                            const active = payload.signal_mode === m;
                            return (
                                <button
                                    key={m}
                                    type="button"
                                    aria-pressed={active}
                                    onClick={() => setPayload((p) => ({...p, signal_mode: m}))}
                                    className={`rounded-md py-1.5 px-2 mx-2 text-xs font-semibold transition 
                                        ${active ? "bg-emerald-500 text-slate-950" : "text-slate-400 hover:text-white"}`}
                                >
                                    {m === "FIXED_TIMER" ? "Fixed" : "Adaptive"}
                                </button>
                            )
                        })}
                    </div>


                    <p className="block text-lg mt-7 font-bold">Traffic Demand</p>
                    <SliderField
                        label="North-South Rate:"
                        min={0.05}
                        max={0.45}
                        step={0.01}
                        value={payload.arrival_rates.northbound}
                        onChange={(val) => setPayload((p) => ({
                            ...p,
                            arrival_rates: {
                                ...p.arrival_rates,
                                northbound: val,
                                southbound: val
                            }
                        }))}
                    />
                    <SliderField
                        label="East-West Rate:"
                        min={0.05}
                        max={0.45}
                        step={0.01}
                        value={payload.arrival_rates.eastbound}
                        onChange={(val) => setPayload((p) => ({
                            ...p,
                            arrival_rates: {
                                ...p.arrival_rates,
                                eastbound: val,
                                westbound: val
                            }
                        }))}
                    />


                    <p className="block text-lg mt-7 font-bold">Signal Timing</p>
                    { payload.signal_mode === "FIXED_TIMER" && (
                        <SliderField 
                            label="Green Duration"
                            min={10.0}
                            max={90.0}
                            step={0.1}
                            value={payload.signal_config.green_duration_sec}
                            unit=" s"
                            onChange={(val) => setPayload((p) => ({
                                ...p,
                                signal_config: {
                                    ...p.signal_config,
                                    green_duration_sec: val
                                }
                            }))}
                        />
                    )}

                    { payload.signal_mode === "ADAPTIVE" && (
                        <>
                            <SliderField 
                                label="Min Green Duration"
                                min={5}
                                max={90}
                                value={payload.signal_config.min_green_duration_sec}
                                unit=" s"
                                onChange={(val) => setPayload((p) => ({
                                    ...p,
                                    signal_config: {
                                        ...p.signal_config,
                                        min_green_duration_sec: val,
                                        max_green_duration_sec: Math.max(p.signal_config.max_green_duration_sec, val)
                                    }
                                }))}
                            />
                            <SliderField 
                                label="Max Green Duration"
                                min={5}
                                max={90}
                                value={payload.signal_config.max_green_duration_sec}
                                unit=" s"
                                onChange={(val) => setPayload((p) => ({
                                    ...p,
                                    signal_config: {
                                        ...p.signal_config,
                                        min_green_duration_sec: Math.min(p.signal_config.min_green_duration_sec, val),
                                        max_green_duration_sec: val
                                    }
                                }))}
                            />
                        </>
                    )}

                    <p className="block text-lg mt-7 font-bold">Monte Carlo Runs</p>
                    <SliderField 
                        label="Runs"
                        value={payload.num_runs}
                        min={1}
                        max={200}
                        onChange={(val) => setPayload((p) => ({
                            ...p, num_runs: val
                        }))}
                    />

                    <details className="rounded-lg border border-slate-800 bg-slate-950/60 p-3">
                        <summary className="cursor-pointer text-xs font-semibold uppercase tracking-wider text-slate-400">
                            Advanced IDM Physics
                        </summary>
                        <div className="mt-3 space-y-3">
                            <SliderField 
                                label="Desired Speed"
                                value={payload.desired_speed_mps}
                                min={5.0}
                                max={60.0}
                                step={0.1}
                                unit=" m/s"
                                onChange={(val) => setPayload((p) => ({
                                    ...p, desired_speed_mps: val
                                }))}
                            />
                            <SliderField 
                                label="Max Acceleration"
                                value={payload.max_acceleration_mps2}
                                min={0.5}
                                max={15.0}
                                step={0.1}
                                unit={" m/s\u00B2"}
                                onChange={(val) => setPayload((p) => ({
                                    ...p, max_acceleration_mps2: val
                                }))}
                            />
                            <SliderField 
                                label="Reaction Time"
                                value={payload.reaction_time_sec}
                                min={0.5}
                                max={10.0}
                                step={0.1}
                                unit=" s"
                                onChange={(val) => setPayload((p) => ({
                                    ...p, reaction_time_sec: val
                                }))}
                            />
                            
                        </div>
                    </details>

                    <button
                        type="submit" disabled={isRunning}
                        className="rounded-lg bg-emerald-500 px-4 py-2 font-semibold text-slate-950 disabled:opacity-50"
                    >
                        {isRunning ? `Running (${jobStatus})...` : "Simulate"}
                    </button>
                </form>
                <div className="space-y-6">
                    { error && <p className="rounded-lg bg-red-950 p-3 text-red-300">{error}</p>}
                    
                    <IntersectionCanvas
                        replay={replay}
                        desiredSpeedMps={payload.desired_speed_mps}
                    />
                    
                    { summary && (
                        <>
                            <div className="grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-5 gap-3">
                                <KpiCard 
                                    label="P50 Wait"
                                    value={`${summary.p50_wait_time_sec.toFixed(2)} s`} 
                                    sub={`Mean ${summary.mean_wait_time_sec.toFixed(2)} s`}
                                />
                                <KpiCard 
                                    label="P95 Wait"
                                    value={`${summary.p95_wait_time_sec.toFixed(2)} s`}
                                    sub="Tail delay"
                                />
                                <KpiCard
                                    label="Throughput"
                                    value={`${summary.mean_throughput.toFixed(2)}`}
                                    sub="cars/run"
                                />
                                <KpiCard 
                                    label="Worst Queue"
                                    value={`${summary.worst_max_queue_length} cars`}
                                    sub={`P95: ${summary.p95_max_queue_length} cars`}
                                />
                                <KpiCard 
                                    label="Compute Time"
                                    value={
                                        summary.elapsed_ms >= 1000
                                            ? `${(summary.elapsed_ms / 1000).toFixed(2)} s`
                                            : `${Math.round(summary.elapsed_ms)} ms`
                                        }
                                    sub={`${summary.num_runs} C++ runs`}
                                />
                            </div>
                            <div className="rounded-xl border border-slate-800 bg-slate-900 p-4">
                                <div className="flex items-baseline justify-between">
                                    <h3 className="text-sm font-semibold text-white">Wait-Time Distribution</h3>
                                    <span className="text-xs text-slate-400">Pooled across {summary.num_runs} runs</span>
                                </div>

                                <div className="flex h-40 items-end gap-1 pt-8">
                                    {summary.histogram_counts.map((count, i) => {
                                        const lo = summary.histogram_bin_edges[i].toFixed(1);
                                        const hi = summary.histogram_bin_edges[i+1].toFixed(1);
                                        return (
                                            <div key={i} className="group relative flex h-full flex-1 items-end">
                                                <div
                                                    style={{ height: `${count/maxBin*100}%` }}
                                                    className="w-full rounded-t bg-sky-400 transition group-hover:bg-emerald-400"
                                                ></div>
                                                <div className="pointer-events-none absolute -top-8 left-1/2 z-10 -translate-x-1/2 whitespace-nowrap rounded bg-slate-950 px-2 py-1 text-[11px] text-white opacity-0 shadow transition group-hover:opacity-100">
                                                    {lo}s-{hi}s: {count} cars
                                                </div>
                                            </div>
                                        );
                                    })}
                                </div>

                                <div className="mt-2 flex justify-between font-mono text-xs text-slate-500">
                                    <span>0s</span>
                                    <span>Wait Time</span>
                                    <span>{summary.histogram_bin_edges.at(-1)?.toFixed(1)}s</span>
                                </div>
                            </div>
                        </>
                    )}
                </div> 
            </div>
        </div>
    )
}   
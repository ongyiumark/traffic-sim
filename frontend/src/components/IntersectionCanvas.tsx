"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { ReplayData } from "../types";
import { drawIntersectionFrame } from "../renderer";

interface Props {
    replay: ReplayData | null;
    desiredSpeedMps: number;
}

const SIZE = 520;

export function IntersectionCanvas({ replay, desiredSpeedMps } : Props) {
    const canvasRef = useRef<HTMLCanvasElement | null>(null);
    const simTimeRef = useRef(0);
    const lastUiSyncRef = useRef(0);
    const desiredSpeedRef = useRef(desiredSpeedMps);

    useEffect(() => {
        desiredSpeedRef.current = desiredSpeedMps
    }, [desiredSpeedMps]);

    const [isPlaying, setIsPlaying] = useState(true);
    const [speed, setSpeed] = useState<1 | 2 | 4>(1);
    const [displayTimeMs, setDisplayTimeMs] = useState(0);

    const frames = replay?.trajectory_frames;
    const maxTimeMs = frames?.at(-1)?.timestamp_ms ?? 0;

    // Shared draw helper
    const renderAt = useCallback((timeMs: number) => {
        const canvas = canvasRef.current;
        if (!canvas || !frames|| frames.length === 0) return;
        const ctx = canvas.getContext("2d");
        if (!ctx) return;

        const dpr = window.devicePixelRatio || 1;
        if (canvas.width !== SIZE * dpr) {
            canvas.width = SIZE * dpr;
            canvas.height = SIZE * dpr;
        }
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

        const stepMs = frames.length > 1 ? frames[1].timestamp_ms - frames[0].timestamp_ms : 200;
        const rawIdx = (timeMs - frames[0].timestamp_ms) / stepMs;
        const idx = Math.max(0, Math.min(frames.length - 1, Math.floor(rawIdx)));
        const f0 = frames[idx];
        const f1 = frames[idx+1] ?? null;
        const alpha = f1 ? Math.max(0, Math.min(1, (timeMs - f0.timestamp_ms)/(f1.timestamp_ms-f0.timestamp_ms))) : 0;

        drawIntersectionFrame(ctx, SIZE, f0, f1, alpha, desiredSpeedRef.current);
    }, [frames]);

    // Reset clock & auto-play
    useEffect(() => {
        if (!frames?.length) return;
        simTimeRef.current = frames[0].timestamp_ms;
        setDisplayTimeMs(frames[0].timestamp_ms);
        setIsPlaying(true);
        renderAt(frames[0].timestamp_ms);
    }, [frames, renderAt]);

    // 60fps loop
    useEffect(() => {
        if (!frames?.length || !isPlaying) return;
        let rafId = 0;
        let lastRaf = performance.now();

        const tick = (now: number) => {
            const deltaMs = Math.min(now - lastRaf, 100);
            lastRaf = now;

            let nextTime = simTimeRef.current + deltaMs * speed;
            if (nextTime > maxTimeMs) nextTime = frames[0].timestamp_ms;
            simTimeRef.current = nextTime;

            renderAt(nextTime);

            // Update scrubber
            if (now - lastUiSyncRef.current > 100) {
                lastUiSyncRef.current = now;
                setDisplayTimeMs(nextTime);
            }

            rafId = requestAnimationFrame(tick);
        };

        rafId = requestAnimationFrame(tick);
        return () => cancelAnimationFrame(rafId);
    }, [frames, isPlaying, speed, maxTimeMs, renderAt]);

    // Scrubber handler
    function handleScrub(newTimeMs: number) {
        simTimeRef.current = newTimeMs;
        setDisplayTimeMs(newTimeMs);
        renderAt(newTimeMs);
    }

    if (!frames?.length) {
        return (
            <div className="flex h-[520px] items-center justify-center rounded-xl border border-dashed border-slate-800 bg-slate-900/50 text-sm text-slate-500">
                Configure parameters on the left and click Simulate to watch the 2D traffic replay.
            </div>
        );
    }

    const minTimeMs = frames[0].timestamp_ms;

    return (
        <div className="flex flex-col items-center gap-4 rounded-xl border border-slate-800 bg-slate-900 p-4">
            <canvas 
                ref={canvasRef}
                style={{ width: SIZE, height: SIZE}}
                className="max-w-full rounded-lg border border-slate-800"
            />
            
            {/* Playback Controls */}
            <div className="flex w-full flex-wrap items-center gap-3">
                <button
                    type="button"
                    onClick={() => setIsPlaying((p) => !p)}
                    className="w-20 rounded-lg bg-emerald-500 px-3 py-1.5 text-xs font-semibold text-slate-950"
                >
                    {isPlaying ? "Pause" : "Play"}
                </button>

                <input
                    type="range"
                    min={minTimeMs}
                    max={maxTimeMs}
                    step={100}
                    value={displayTimeMs}
                    onChange={(e) => handleScrub(Number(e.target.value))}
                    className="min-w-[140px] flex-1 accent-emerald-500"
                />

                <span className="font-mono text-xs tabular-nums text-slate-400">
                    {(displayTimeMs/1000).toFixed(1)}s / {(maxTimeMs/1000).toFixed(1)}s
                </span>

                <div className="flex rounded-lg bg-slate-950 p-0.5">
                    {([1, 2, 4] as const).map((s) => (
                        <button
                            key={s}
                            type="button"
                            onClick={() => setSpeed(s)}
                            className={`rounded-md px-2 py-1 text-xs font-semibold ${
                                speed === s ? "bg-slate-700 text-white" : "text-slate-400 hover:text-white"}`
                            }
                        >
                            {s}x
                        </button>
                    ))}
                </div>
            </div>

            {/* Speed Shockwave Legend */}
            <div className="flex w-full items-center gap-3 text-[11px] text-slate-400">
                <span>Stopped (0 m/s)</span>
                <div className="h-2 flex-1 rounded-full bg-gradient-to-r from-red-500 via-amber-400 to-emerald-500" />
                <span>Cruising ({desiredSpeedMps.toFixed(1)} m/s)</span>
            </div>
        </div>
    );
}
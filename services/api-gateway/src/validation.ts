import { z } from "zod";

const DURATION_MAX_SEC = 3600.0;
const DESIRED_SPEED_MAX_MPS = 60.0;
const REACTION_TIME_MAX_SEC = 10.0;
const MAX_ACCELERATION_MAX_MPS2 = 15.0;
const ARRIVAL_RATE_MAX = 5.0;
const SIGNAL_DURATION_MAX = 300.0;

const arrivalRatesSchema = z.object({
    northbound: z.number().min(0.0).max(ARRIVAL_RATE_MAX).default(0.2),
    eastbound: z.number().min(0.0).max(ARRIVAL_RATE_MAX).default(0.2),
    southbound: z.number().min(0.0).max(ARRIVAL_RATE_MAX).default(0.2),
    westbound: z.number().min(0.0).max(ARRIVAL_RATE_MAX).default(0.2)
});

const signalConfigSchema = z.object({
    green_duration_sec: z.number().min(0.0).max(SIGNAL_DURATION_MAX).default(25.0),
    yellow_duration_sec: z.number().gt(0.0).max(SIGNAL_DURATION_MAX).default(3.0),
    all_red_clearance_sec: z.number().min(0.0).max(SIGNAL_DURATION_MAX).default(1.0),
    min_green_duration_sec: z.number().min(0.0).max(SIGNAL_DURATION_MAX).default(10.0),
    max_green_duration_sec: z.number().min(0.0).max(SIGNAL_DURATION_MAX).default(45.0)
});

export const simulateRequestSchema = z.object({
    num_runs: z.number().int().gt(0).max(200).default(50),
    base_seed: z.number().int().gte(0).default(42),
    arrival_rates: arrivalRatesSchema.prefault({}),
    signal_mode: z.enum(["FIXED_TIMER", "ADAPTIVE"]).default("FIXED_TIMER"),
    signal_config: signalConfigSchema.prefault({}),
    duration_sec: z.number().gt(0.0).max(DURATION_MAX_SEC).default(120.0),
    desired_speed_mps: z.number().gt(0.0).max(DESIRED_SPEED_MAX_MPS).default(13.9),
    reaction_time_sec: z.number().gt(0.0).max(REACTION_TIME_MAX_SEC).default(1.5),
    max_acceleration_mps2: z.number().gt(0.0).max(MAX_ACCELERATION_MAX_MPS2).default(2.0),
}).superRefine((data, ctx) => {
    if (data.signal_mode === "FIXED_TIMER" && data.signal_config.green_duration_sec <= 0.0) {
        ctx.addIssue({
            code: "custom",
            path: ["signal_config"],
            message: "Fixed timer mode requires positive green duration"
        });
    }

    if (data.signal_mode === "ADAPTIVE") {
        if (data.signal_config.min_green_duration_sec <= 0.0) {
            ctx.addIssue({
                code: "custom",
                path: ["signal_config"],
                message: "Adaptive mode requires positive min green duration"
            })
        }
        if (data.signal_config.min_green_duration_sec > data.signal_config.max_green_duration_sec) {
            ctx.addIssue({
                code: "custom",
                path: ["signal_config"],
                message: "Max green duration must be greater or equal to min green duration"
            })
        }
    }
});

export type SimulateRequest = z.infer<typeof simulateRequestSchema>;
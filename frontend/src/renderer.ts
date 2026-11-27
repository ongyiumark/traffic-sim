import type { LightState, TrajectoryFrame } from "./types";

export function drawIntersectionFrame(
    ctx: CanvasRenderingContext2D,
    size: number,
    frame: TrajectoryFrame,
    nextFrame: TrajectoryFrame | null,
    alpha: number,
    desiredSpeedMps: number
): void {
    // Coordinate transform
    const WORLD_HALF = 85;
    const ROAD_HALF = 5;
    const STOP_LINE = 8;
    const LANE_OFFSET = 2;
    const scale = size / (WORLD_HALF * 2);

    const toX = (x: number):number => (x + WORLD_HALF) * scale;
    const toY = (y: number):number => (WORLD_HALF - y) * scale;
    const lerp = (a: number, b: number, t: number): number => (a + (b-a)*t);
    
    // Roads & markings
    ctx.fillStyle = "#0f172a";
    ctx.fillRect(0, 0, size, size);

    const roadWidthPx = ROAD_HALF * 2 * scale;
    ctx.fillStyle = "#1e293b";
    ctx.fillRect(toX(-ROAD_HALF), 0, roadWidthPx, size); // N-S road
    ctx.fillRect(0, toY(ROAD_HALF), size, roadWidthPx); // E-W road
   
    // Center lines
    ctx.strokeStyle = "rgba(245, 158, 11, 0.45)";
    ctx.lineWidth = 2;
    ctx.setLineDash([8,8]);
    ctx.beginPath();
    ctx.moveTo(toX(0), 0); // N-S center lines
    ctx.lineTo(toX(0), toY(STOP_LINE));
    ctx.moveTo(toX(0), toY(-STOP_LINE));
    ctx.lineTo(toX(0), size);

    ctx.moveTo(0, toY(0)); // E-W center lines
    ctx.lineTo(toX(-STOP_LINE), toY(0));
    ctx.moveTo(toX(STOP_LINE), toY(0));
    ctx.lineTo(size, toY(0));

    ctx.stroke();
    ctx.setLineDash([]);

    // Stop lines
    ctx.strokeStyle = "#e2e8f0";
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.moveTo(toX(0), toY(-STOP_LINE)); // Northbound stop line
    ctx.lineTo(toX(ROAD_HALF), toY(-STOP_LINE));

    ctx.moveTo(toX(-ROAD_HALF), toY(STOP_LINE)); // Southbound stop line
    ctx.lineTo(toX(0), toY(STOP_LINE));

    ctx.moveTo(toX(-STOP_LINE), toY(-ROAD_HALF)); // Eastbound stop line
    ctx.lineTo(toX(-STOP_LINE), toY(0));

    ctx.moveTo(toX(STOP_LINE), toY(0)); // Westbound stop line
    ctx.lineTo(toX(STOP_LINE), toY(ROAD_HALF));
    ctx.stroke();

    // Traffic lights
    const toLightColor = (lightState: LightState) => {
        if (lightState === "RED") return "#ef4444"
        else if (lightState === "YELLOW") return "#f59e0b";
        else return "#22c55e";
    }
    ctx.fillStyle = toLightColor(frame.ns_light); // N-S
    ctx.shadowColor = toLightColor(frame.ns_light); 
    ctx.shadowBlur = 10;
    ctx.beginPath();
    ctx.arc(toX(ROAD_HALF+LANE_OFFSET), toY(-STOP_LINE), 5, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.arc(toX(-ROAD_HALF-LANE_OFFSET), toY(STOP_LINE), 5, 0, Math.PI * 2);
    ctx.fill();
    ctx.shadowBlur = 0;

    ctx.fillStyle = toLightColor(frame.ew_light); // E-W
    ctx.shadowColor = toLightColor(frame.ew_light); 
    ctx.shadowBlur = 10;
    ctx.beginPath();
    ctx.arc(toX(-STOP_LINE), toY(-ROAD_HALF-LANE_OFFSET), 5, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.arc(toX(STOP_LINE), toY(ROAD_HALF+LANE_OFFSET), 5, 0, Math.PI * 2);
    ctx.fill();
    ctx.shadowBlur = 0;

    // Interpolated, speed-colored vehicles
    const nextById = new Map(nextFrame?.vehicle_states.map((v) => [v.vehicle_id, v]) ?? []);
    const carLenPx = 4.5 * scale;
    const carWidPx = 2.1 * scale;
    for (const currState of frame.vehicle_states) {
        const nextState = nextById.get(currState.vehicle_id);
        const x = nextState ? lerp(currState.position_x, nextState.position_x, alpha) : currState.position_x;
        const y = nextState ? lerp(currState.position_y, nextState.position_y, alpha) : currState.position_y;
        const speed = nextState ? lerp(currState.speed, nextState.speed, alpha) : currState.speed;
        const speedRatio = Math.min(1, Math.max(0, speed/desiredSpeedMps));
        

        ctx.save();
        ctx.translate(toX(x), toY(y));
        ctx.rotate(-currState.heading_rad);
        ctx.fillStyle = `hsl(${Math.round(speedRatio * 135)}, 85%, 52%)`;
        ctx.beginPath();
        ctx.roundRect(-carLenPx/2, -carWidPx/2, carLenPx, carWidPx, 2);
        ctx.fill();
        ctx.restore();
    }

    // Text HUD
    ctx.fillStyle = "#94a3b8";
    ctx.font = "12px monospace";
    ctx.fillText(`t = ${(frame.timestamp_ms/1000).toFixed(1)}s`, 12, 24);
}
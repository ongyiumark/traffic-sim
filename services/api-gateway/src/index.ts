import express, {type Request, type Response, type NextFunction } from "express";
import cors from "cors";
import { randomUUID } from "node:crypto";
import { z } from "zod"; 
import { simulateRequestSchema } from "./validation.js";
import { createPendingJob, getJob, publishJob, readReplay } from "./gcp.js";
import rateLimit from "express-rate-limit";

const app = express();
const uuidSchema = z.uuid();

app.set("trust proxy", 1);

const simulateLimiter = rateLimit({
    windowMs: 60*1000,
    limit: 10,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    message: { error: "Too many simulations requested. Please try again in a minute." }
});


// Middleware
const rawOrigins = process.env.ALLOWED_ORIGINS?.trim();
const corsOrigin = !rawOrigins || rawOrigins === "*"
  ? "*"
  : rawOrigins.split(",").map((s) => s.trim());
app.use(cors({ origin: corsOrigin }));
app.use(express.json({ limit: "64kb" }));

// Routes
app.get("/health", (_req: Request, res: Response) => {
    res.json({ status: "ok" });
});

app.post("/simulate", simulateLimiter, async (req: Request, res: Response) => {
    const parsed = simulateRequestSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
        res.status(400).json({
            error: "Invalid request",
            details: parsed.error.issues
        });
        return;
    }

    const jobId = randomUUID();
    await createPendingJob(jobId, parsed.data);
    await publishJob(jobId, parsed.data);
    
    res.status(202).json({ job_id: jobId, status: "PENDING" });
});

app.get("/jobs/:id", async (req: Request, res: Response) => {
    const idParsed = uuidSchema.safeParse(req.params.id);
    if (!idParsed.success) {
        res.status(400).json({ error: "Invalid job ID" });
        return;
    }

    const job = await getJob(idParsed.data);
    if (!job) {
        res.status(404).json({ error: "Job not found" });
        return;
    }

    res.json({ job_id: idParsed.data, ...job })
});

app.get("/jobs/:id/replay", async (req: Request, res: Response) => {
    const idParsed = uuidSchema.safeParse(req.params.id);
    if (!idParsed.success) {
        res.status(400).json({ error: "Invalid job ID" });
        return;
    }

    const replay = await readReplay(idParsed.data);
    if (!replay) {
        res.status(404).json({ error: "Replay not found" });
        return;
    }

    res.set("Cache-Control", "public, max-age=3600");
    res.json(replay);
});

// Global JSON error handler
app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    if (err instanceof SyntaxError && "body" in err) {
        res.status(400).json({ error: "Malformed JSON body" });
        return;
    }
    console.error("Unhandled error:", err);
    res.status(500).json({ error: "Internal server error" });
});

const port = Number(process.env.PORT ?? 3000);
app.listen(port, "0.0.0.0", () => {
    console.log(`API Gateway listening on 0.0.0.0:${port}`);
});
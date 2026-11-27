import { Firestore, FieldValue } from "@google-cloud/firestore";
import { PubSub } from "@google-cloud/pubsub";
import { Storage } from "@google-cloud/storage";
import { readFile } from "node:fs/promises";
import path from "node:path";
import type { SimulateRequest } from "./validation.js";

const JOB_COLLECTIONS = "traffic_sim_jobs"

const projectId = process.env.GCP_PROJECT_ID ?? "local-dev";
const pubsubTopic = process.env.PUBSUB_TOPIC ?? "simulation-jobs"
const db = new Firestore({ projectId });
const pubsub = new PubSub({ projectId });
const storage = new Storage();

export async function createPendingJob(jobId: string, config: SimulateRequest): Promise<void> {
    await db.collection(JOB_COLLECTIONS).doc(jobId).set({
        status: "PENDING",
        config,
        created_at: FieldValue.serverTimestamp(),
        updated_at: FieldValue.serverTimestamp()
    });
}

export async function getJob(jobId: string): Promise<Record<string, unknown> | null> {
    const snap = await db.collection(JOB_COLLECTIONS).doc(jobId).get();
    return snap.exists ? (snap.data() ?? null) : null;
}

export async function publishJob(jobId: string, config: SimulateRequest): Promise<string> {
    return pubsub.topic(pubsubTopic).publishMessage({
        json: { job_id: jobId, config }
    });
}

export async function readReplay(jobId: string): Promise<unknown | null> {
    const safeId = path.basename(jobId)
    const bucketName = process.env.GCS_BUCKET;
    try {
        if (bucketName) {
            const blobPath = `replays/${safeId}.json`;
            const [contents] = await storage.bucket(bucketName).file(blobPath).download();
            return JSON.parse(contents.toString("utf-8"))
        }
        const localDir = process.env.LOCAL_REPLAY_DIR ?? "./replays";
        const localPath = path.join(localDir, `${safeId}.json`);
        const localContents = await readFile(localPath);
        return JSON.parse(localContents.toString("utf-8"));
    } catch (err: unknown) {
        const code = (err as {code?: unknown})?.code;
        if (code === 404 || code === "ENOENT") {
            return null;
        }
        throw err;
    }
}
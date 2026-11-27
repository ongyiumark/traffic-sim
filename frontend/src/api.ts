import { type SimulatePayload, type SubmitJobResponse, type JobResponse, type ReplayData, type JobStatus } from "./types";

async function fetchJson<T>(url: string, init?: RequestInit): Promise<T> {
    const res = await fetch(url, init);
    if (!res.ok) {
        const text = await res.text().catch(() => "");
        throw new Error(`HTTP ${res.status}: ${text || res.statusText}`);
    }
    return (await res.json()) as T;
}


export async function submitSimulation(apiBaseUrl: string, payload: SimulatePayload, signal?: AbortSignal) {
    return fetchJson<SubmitJobResponse>(`${apiBaseUrl}/simulate`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
        signal
    });
}

export async function getJob(apiBaseUrl: string, jobId: string, signal?: AbortSignal) {
    return fetchJson<JobResponse>(`${apiBaseUrl}/jobs/${jobId}`, { signal });
}

export async function fetchReplay(apiBaseUrl: string, jobId: string, signal?: AbortSignal) {
    return fetchJson<ReplayData>(`${apiBaseUrl}/jobs/${jobId}/replay`, { signal });
}


function sleep(ms: number, signal?: AbortSignal): Promise<void> {
    if (signal?.aborted) return Promise.reject(new DOMException("Aborted", "AbortError"));
    
    return new Promise((resolve, reject) => {
        const timer = setTimeout(resolve, ms);
        signal?.addEventListener("abort", () => {
            clearTimeout(timer);
            reject(new DOMException("Aborted", "AbortError"));
        }, { once: true });
    });
}

export interface PollOptions {
    intervalMs?: number;
    maxAttempts?: number;
    signal?: AbortSignal;
}

export async function pollJobUntilDone(
    apiBaseUrl: string,
    jobId: string, 
    onStatus?: (status: JobStatus) => void,
    options: PollOptions = {}
): Promise<JobResponse> {
    const { intervalMs = 400, maxAttempts = 60, signal } = options
    for (let attempt = 0; attempt < maxAttempts; attempt++) {
        const job = await getJob(apiBaseUrl, jobId, signal);
        onStatus?.(job.status);

        if (job.status === "DONE" || job.status === "FAILED") {
            return job;
        }

        await sleep(intervalMs, signal);
    }

    throw new Error(`Timed out waiting for job ${jobId}`);
}


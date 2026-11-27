from functools import lru_cache
import os
from typing import Any
import json
from pathlib import Path

from google.cloud import firestore, storage

JOBS_COLLECTION = "traffic_sim_jobs"

@lru_cache(maxsize=1)
def _get_db() -> firestore.Client:
    # Passing project explicitly lets the local Firestore Emulator work
    # without needing a GCP credentials file.
    project = os.getenv("GCP_PROJECT_ID", "local-dev")
    return firestore.Client(project=project)


@lru_cache(maxsize=1)
def _get_gcs() -> storage.Client:
    return storage.Client()


def get_job_status(job_id: str) -> str | None:
    snap = _get_db().collection(JOBS_COLLECTION).document(job_id).get()
    if not snap.exists:
        return None

    data = snap.to_dict() or {}
    return data.get("status")


def update_job(job_id: str, fields: dict[str, Any]) -> None:
    payload = {**fields, "updated_at": firestore.SERVER_TIMESTAMP}
    # merge=True: creates the doc if missing, or updates ONLY these keys if it exists
    _get_db().collection(JOBS_COLLECTION).document(job_id).set(payload, merge=True)


def save_replay(job_id: str, replay: dict[str, Any]) -> str:
    bucket_name = os.getenv("GCS_BUCKET")
    safe_id = Path(job_id).name
    blob_path = f"replays/{safe_id}.json"


    if bucket_name:
        blob = _get_gcs().bucket(bucket_name).blob(blob_path)
        blob.upload_from_string(json.dumps(replay, separators=(",", ":")), content_type="application/json")
        return f"gs://{bucket_name}/{blob_path}"

    # Local fallback
    local_dir = Path(os.getenv("LOCAL_REPLAY_DIR", "./replays"))
    local_dir.mkdir(parents=True, exist_ok=True)
    out_file = local_dir / f"{safe_id}.json"
    out_file.write_text(json.dumps(replay, separators=(",", ":")), encoding="utf-8")
    return str(out_file)
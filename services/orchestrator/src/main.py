import asyncio
import base64
import json
import logging
from fastapi import FastAPI, HTTPException, Response, status
from pydantic import BaseModel
import os
import grpc
from contextlib import asynccontextmanager

from monte_carlo import MonteCarloConfig, run_monte_carlo, close_channels
from storage import update_job, get_job_status, save_replay


logging.basicConfig(level=logging.INFO)
logger = logging.getLogger(__name__)

@asynccontextmanager
async def lifespan(_app: FastAPI):
    yield
    await close_channels()

# Create the ASGI app
app = FastAPI(title="Traffic Sim Worker", lifespan=lifespan)

# Model the Pub/Sub Push JSON envelope
class PubSubMessage(BaseModel):
    data: str
    messageId: str | None = None


class PubSubPushEnvelope(BaseModel):
    message: PubSubMessage
    subscription: str | None = None


# Get route
@app.get("/health")
async def health() -> dict[str, str]:
    return {"status": "ok"}

# Post route
@app.post("/pubsub/push")
async def pubsub_push(envelope: PubSubPushEnvelope) -> Response:
    # Decode and Validate
    job_id: str | None = None
    try:
        raw_bytes = base64.b64decode(envelope.message.data)
        payload = json.loads(raw_bytes.decode("utf-8"))
        job_id = payload["job_id"]
        if not isinstance(job_id, str) or not job_id:
            raise ValueError("job_id must be a non-empty string")
        mc_config = MonteCarloConfig.model_validate(payload["config"])
    except Exception as e:
        logger.warning("Malformed message (job_id=%s): %s", job_id, e)
        if isinstance(job_id, str) and job_id:
            await asyncio.to_thread(update_job, job_id, {"status": "FAILED", "error": str(e)})
        return Response(status_code=status.HTTP_204_NO_CONTENT)

    try:
        # Idempocy Guard
        current_status = await asyncio.to_thread(get_job_status, job_id)
        if current_status == "DONE":
            return Response(status_code=status.HTTP_204_NO_CONTENT)
    except Exception as e:
        raise HTTPException(status_code=503, detail=str(e))

    try:
        # Run Monte Carlo
        await asyncio.to_thread(update_job, job_id, {"status": "RUNNING"})
        physics_target = os.getenv("PHYSICS_ENGINE_URL", "localhost:50051")
        use_tls = os.getenv("PHYSICS_ENGINE_USE_TLS", "false").lower() == "true"
        summary, replay = await run_monte_carlo(mc_config, physics_target, use_tls)

        replay_path = await asyncio.to_thread(save_replay, job_id, replay)
        await asyncio.to_thread(update_job, job_id, {"status": "DONE", "summary": summary, "replay_path": replay_path})
        logger.info("Job %s DONE in %.f ms", job_id, summary["elapsed_ms"])
    except grpc.aio.AioRpcError as e:
        if e.code() == grpc.StatusCode.INVALID_ARGUMENT:
            logger.warning("Permanent engine rejection (job_id=%s): %s", job_id, e.details())
            await asyncio.to_thread(update_job, job_id, {"status": "FAILED", "error": e.details()})
            return Response(status_code=status.HTTP_204_NO_CONTENT)

        logger.error("Transient physics engine error (job_id=%s): %s", job_id, e.details())
        raise HTTPException(status_code=503, detail=f"Physics engine unavailable: {e.details()}")

    
    return Response(status_code=status.HTTP_204_NO_CONTENT)
    
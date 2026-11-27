FROM python:3.15-slim
WORKDIR /app

COPY services/orchestrator/requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt

# Generate /contracts
COPY contracts ./contracts
RUN mkdir -p generated && \
    python -m grpc_tools.protoc \
    -I contracts \
    --python_out=generated \
    --grpc_python_out=generated \
    traffic/v1/traffic.proto

COPY services/orchestrator/src ./src
ENV PYTHONPATH=/app/generated:/app/src
ENV LOCAL_REPLAY_DIR=/tmp/replays

USER nobody

EXPOSE 8080
CMD ["sh", "-c", "uvicorn main:app --host 0.0.0.0 --port ${PORT:-8080}"]
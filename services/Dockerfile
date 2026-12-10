# syntax=docker/dockerfile:1
# The LCAPIX services (OCR, the local model, embeddings) as a container (doc 15 R6.13). The same code and the same
# package versions as lcapix-services on Shreya's Mac, held to the same rule: every package file must be one PyPI
# published for that release (pip --require-hashes, every published sha256 in the lock files), every model file must
# match the hub's own record (tools/fetch_models.py). Nothing is fetched at run time.
#
#   docker build -t lcapix-services services
#   docker run -e LCAPIX_SERVICES_TOKEN=... -p 127.0.0.1:8765:8765 lcapix-services
#
# It listens on 0.0.0.0 inside the container, so serve.py refuses to start without LCAPIX_SERVICES_TOKEN (32+ chars).
# The models take about 2.4 GB of memory once loaded.

FROM python:3.13-slim AS packages
RUN apt-get update && apt-get install -y --no-install-recommends build-essential && rm -rf /var/lib/apt/lists/*
RUN python -m venv /venv
COPY requirements.lock llama.lock /tmp/
# Wheels only for everything but llama-cpp-python, which has no Linux ARM wheel: it is built from its source release
# with the build tools the first lock installs (cmake, scikit-build-core), without fetching anything else.
RUN /venv/bin/pip install --no-cache-dir --require-hashes --only-binary :all: -r /tmp/requirements.lock
# GGML_NATIVE=OFF: built for the architecture in general, not this build machine's own CPU, so an image built on one
# ARM machine runs on another (set LLAMA_NATIVE=ON when building on the server itself, for its full speed).
ARG LLAMA_NATIVE=OFF
RUN CMAKE_ARGS="-DGGML_NATIVE=${LLAMA_NATIVE}" /venv/bin/pip install --no-cache-dir --require-hashes \
      --no-build-isolation --no-deps -r /tmp/llama.lock

FROM python:3.13-slim AS models
COPY tools/fetch_models.py /tmp/fetch_models.py
RUN python -I /tmp/fetch_models.py /models

FROM python:3.13-slim
RUN apt-get update && apt-get install -y --no-install-recommends libgomp1 && rm -rf /var/lib/apt/lists/* \
 && useradd --system --uid 1001 --home /app services
WORKDIR /app
COPY --from=packages /venv /venv
COPY --from=models --chown=services /models /app/models
COPY --chown=services serve.py /app/serve.py
USER services
ENV LCAPIX_SERVICES_HOST=0.0.0.0 LCAPIX_SERVICES_PORT=8765 PYTHONDONTWRITEBYTECODE=1
EXPOSE 8765
# /health needs the token like every other route.
HEALTHCHECK --interval=30s --timeout=5s --start-period=30s CMD ["/venv/bin/python", "-I", "-c", "import os, urllib.request as u; u.urlopen(u.Request('http://127.0.0.1:8765/health', headers={'authorization': 'Bearer ' + os.environ['LCAPIX_SERVICES_TOKEN']}), timeout=4)"]
CMD ["/venv/bin/python", "-I", "/app/serve.py"]

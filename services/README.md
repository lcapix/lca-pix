# LCAPIX services, as deployed (doc 15 R6.13)

OCR for scans, a small local model for typed choices, and embeddings for matching names: the heavy work the app calls
over HTTP (`lib/services/client.ts`) and does not carry itself. `serve.py` is the same file as
`~/lca/lcapix-services/serve.py`, the development copy on Shreya's Mac, where every package and model file was checked
before use (that folder's README). This folder packages it for a server.

- `requirements.lock`, `llama.lock`: the same 56 package versions as the development copy (all released on or before
  2026-11-02), each with every sha256 PyPI publishes for that release. pip installs them with `--require-hashes`, so a
  file PyPI did not publish for that release is refused. Every one has a Linux ARM or pure-Python wheel except
  llama-cpp-python, which is built from its source release, as on the Mac.
- `tools/fetch_models.py`: the two models at pinned revisions (Qwen/Qwen3-4B-GGUF `bc640142`, the Q4_K_M file,
  2,497,280,256 bytes, sha256 `7485fe6f...fdf5`; Qdrant/bge-small-en-v1.5-onnx-Q `aa8f8b06`), every file checked
  against the hub's own record. Run once, at image build.
- `Dockerfile`: the three steps above, then serve.py as a non-root user on 0.0.0.0:8765 inside the container. It
  refuses to start without `LCAPIX_SERVICES_TOKEN` (32+ characters), and then answers only requests carrying it.

```
docker build -t lcapix-services services
```

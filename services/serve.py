"""LCAPIX local services: typed choices, OCR and embeddings over HTTP, on this machine only.

    .venv/bin/python -I serve.py            listens on 127.0.0.1:8765 (LCAPIX_SERVICES_PORT to change)

On a server of its own (doc 15 R6.12): LCAPIX_SERVICES_TOKEN set (at least 32 characters, the same value as the app's
setting of that name) makes every request carry it (Authorization: Bearer ...), else 401; LCAPIX_SERVICES_HOST (for
one, 0.0.0.0) listens beyond this machine, and only with the token set. Unset, nothing changes.

The web app calls these and carries none of them (Shreya, 2026-11-13: they move to a separate backend server later,
which is then a change of address, LCAPIX_SERVICES_URL on the app's side). Every model is a verified local file
(README); nothing is fetched, and the Hugging Face libraries are told to stay offline.

    GET  /health    what is loaded, and from which files
    POST /choose    one typed choice from a fixed list, or "unsure"; never free text, never a number
    POST /ocr       a PDF's pages rendered by pdfium and read by RapidOCR: text boxes with position and confidence
    POST /embed     384-dimension vectors (bge-small-en-v1.5), normalised, for matching names by meaning
"""
import hmac
import io
import json
import os
import pathlib
import threading
import time

os.environ['HF_HUB_OFFLINE'] = '1'
os.environ['TRANSFORMERS_OFFLINE'] = '1'

from fastapi import FastAPI, HTTPException, Request  # noqa: E402
from pydantic import BaseModel, Field  # noqa: E402

ROOT = pathlib.Path(__file__).resolve().parent
MODEL_FILE = ROOT / 'models' / 'Qwen3-4B-Q4_K_M.gguf'
MODEL_BYTES = 2_497_280_256  # the verified file (README): sha256 7485fe6f...fdf5
MODEL_SHA256 = '7485fe6f11af29433bc51cab58009521f205840f5b4ae3a32fa7f92e8534fdf5'
EMBED_DIR = ROOT / 'models' / 'bge-small-en-v1.5-onnx-q'

MAX_PDF_BYTES = 25 * 1024 * 1024
MAX_OCR_PAGES = 30

app = FastAPI(title='LCAPIX local services', docs_url=None, redoc_url=None, openapi_url=None)

TOKEN = os.environ.get('LCAPIX_SERVICES_TOKEN', '')
HOST = os.environ.get('LCAPIX_SERVICES_HOST', '127.0.0.1')


@app.middleware('http')
async def need_token(request: Request, call_next):
    # R6.12: with a token set, nothing is answered without it (compared in constant time); the body is not read first.
    if TOKEN:
        given = request.headers.get('authorization', '')
        if not hmac.compare_digest(given.encode(), f'Bearer {TOKEN}'.encode()):
            from fastapi.responses import JSONResponse
            return JSONResponse({'detail': 'not authorised'}, status_code=401)
    return await call_next(request)

_lock = {'llm': threading.Lock(), 'ocr': threading.Lock(), 'embed': threading.Lock()}
_loaded: dict = {}


def _llm():
    with _lock['llm']:
        if 'llm' not in _loaded:
            if MODEL_FILE.stat().st_size != MODEL_BYTES:
                raise RuntimeError('model file is not the verified one (size differs); see README')
            from llama_cpp import Llama
            t = time.time()
            _loaded['llm'] = Llama(model_path=str(MODEL_FILE), n_ctx=4096, n_gpu_layers=-1, verbose=False, seed=0)
            _loaded['llm_seconds'] = round(time.time() - t, 1)
        return _loaded['llm']


def _ocr():
    with _lock['ocr']:
        if 'ocr' not in _loaded:
            from rapidocr import RapidOCR
            _loaded['ocr'] = RapidOCR()  # models bundled in the verified wheel; nothing downloaded
        return _loaded['ocr']


def _embedder():
    with _lock['embed']:
        if 'embed' not in _loaded:
            from fastembed import TextEmbedding
            _loaded['embed'] = TextEmbedding(model_name='BAAI/bge-small-en-v1.5', specific_model_path=str(EMBED_DIR))
        return _loaded['embed']


@app.get('/')
@app.get('/health')
def health():
    return {
        'ok': True,
        'loaded': {k: k in _loaded for k in ('llm', 'ocr', 'embed')},
        'choose': {'model': MODEL_FILE.name, 'sha256': MODEL_SHA256},
        'ocr': {'engine': 'RapidOCR 3.10.0 with its bundled models', 'renderer': 'pdfium (pypdfium2)'},
        'embed': {'model': 'BAAI/bge-small-en-v1.5 (Qdrant ONNX, revision aa8f8b06)', 'dimensions': 384},
    }


class Choice(BaseModel):
    question: str = Field(min_length=1, max_length=500)
    evidence: str = Field(min_length=1, max_length=4000)
    options: list[str] = Field(min_length=2, max_length=50)


SYSTEM = (
    'You make one typed choice for a tool that reads business documents. Choose exactly one option from the list. '
    'If the evidence does not settle the choice, choose "unsure". Answer with JSON only. /no_think'
)


@app.post('/choose')
def choose(body: Choice):
    options = [o.strip() for o in body.options]
    if any(not o or len(o) > 100 for o in options) or len(set(options)) != len(options) or 'unsure' in options:
        raise HTTPException(422, 'options must be distinct, non-empty, at most 100 characters, and not "unsure"')
    allowed = options + ['unsure']
    llm = _llm()
    t = time.time()
    with _lock['llm']:
        out = llm.create_chat_completion(
            messages=[
                {'role': 'system', 'content': SYSTEM},
                {'role': 'user', 'content': f'Question: {body.question}\nEvidence:\n{body.evidence}\nOptions: '
                                            + ', '.join(json.dumps(o) for o in allowed)},
            ],
            response_format={'type': 'json_object', 'schema': {
                'type': 'object', 'properties': {'choice': {'type': 'string', 'enum': allowed}}, 'required': ['choice']}},
            temperature=0,
            max_tokens=64,
        )
    choice = json.loads(out['choices'][0]['message']['content']).get('choice')
    if choice not in allowed:  # the grammar forbids this; checked anyway
        choice = 'unsure'
    return {'choice': choice, 'model': MODEL_FILE.name, 'ms': round((time.time() - t) * 1000)}


@app.post('/ocr')
async def ocr(request: Request, scale: float = 2.0, first_page: int = 1, last_page: int | None = None):
    declared = int(request.headers.get('content-length') or 0)
    if declared > MAX_PDF_BYTES:
        raise HTTPException(413, f'larger than {MAX_PDF_BYTES} bytes')
    data = await request.body()
    if len(data) > MAX_PDF_BYTES:
        raise HTTPException(413, f'larger than {MAX_PDF_BYTES} bytes')
    if not data.startswith(b'%PDF-'):
        raise HTTPException(415, 'send the PDF itself (its bytes start with %PDF-)')
    if not 0.5 <= scale <= 4:
        raise HTTPException(422, 'scale must be between 0.5 and 4')
    import pypdfium2 as pdfium
    try:
        pdf = pdfium.PdfDocument(io.BytesIO(data))
    except pdfium.PdfiumError as e:
        raise HTTPException(422, f'pdfium could not open it: {e}')
    n = len(pdf)
    last = min(last_page or n, n)
    if first_page < 1 or first_page > last:
        raise HTTPException(422, f'pages {first_page} to {last} do not exist (the file has {n})')
    if last - first_page + 1 > MAX_OCR_PAGES:
        raise HTTPException(413, f'at most {MAX_OCR_PAGES} pages per call')
    engine = _ocr()
    pages = []
    t = time.time()
    for i in range(first_page - 1, last):
        page = pdf[i]
        width, height = page.get_size()  # PDF points
        img = page.render(scale=scale).to_pil()
        with _lock['ocr']:
            res = engine(img)
        boxes = []
        for text, score, box in zip(res.txts or [], res.scores or [], res.boxes if res.boxes is not None else []):
            # Pixel corners back to PDF points, origin top left, so boxes line up with the text layer's positions.
            boxes.append({'text': text, 'score': round(float(score), 4),
                          'box': [[round(float(x) / scale, 2), round(float(y) / scale, 2)] for x, y in box]})
        pages.append({'page': i + 1, 'width': round(width, 2), 'height': round(height, 2), 'boxes': boxes})
    return {'pages': pages, 'page_count': n, 'scale': scale, 'engine': 'RapidOCR 3.10.0',
            'ms': round((time.time() - t) * 1000)}


class Texts(BaseModel):
    texts: list[str] = Field(min_length=1, max_length=256)


@app.post('/embed')
def embed(body: Texts):
    if any(len(s) > 2000 for s in body.texts):
        raise HTTPException(422, 'each text at most 2000 characters')
    model = _embedder()
    t = time.time()
    with _lock['embed']:
        vecs = [[round(float(x), 6) for x in v] for v in model.embed(body.texts)]
    return {'vectors': vecs, 'model': 'BAAI/bge-small-en-v1.5', 'dimensions': len(vecs[0]), 'normalised': True,
            'ms': round((time.time() - t) * 1000)}


if __name__ == '__main__':
    import uvicorn
    if TOKEN and len(TOKEN) < 32:
        raise SystemExit('LCAPIX_SERVICES_TOKEN must be at least 32 characters')
    if HOST not in ('127.0.0.1', '::1', 'localhost') and not TOKEN:
        raise SystemExit(f'listening on {HOST} needs LCAPIX_SERVICES_TOKEN: beyond this machine, every request carries it')
    uvicorn.run(app, host=HOST, port=int(os.environ.get('LCAPIX_SERVICES_PORT', '8765')), workers=1,
                log_level='info')

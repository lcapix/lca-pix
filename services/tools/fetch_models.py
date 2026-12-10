"""Fetch the services' two models at pinned revisions and check every byte against the hub's own record (R6.13).

The same files, by the same checks, as lcapix-services/README.md (2026-11-16):
  - Qwen3-4B-Q4_K_M.gguf from Qwen/Qwen3-4B-GGUF: size 2,497,280,256 and sha256 7485fe6f...fdf5 (the hub's LFS digest).
  - Qdrant/bge-small-en-v1.5-onnx-Q at revision aa8f8b06: each large file by its LFS sha256, each small file by its
    git blob id (sha1 of "blob <size>\\0<bytes>").
A file that does not match is not kept and the run fails.

    python -I tools/fetch_models.py /models
"""
import hashlib
import json
import pathlib
import sys
import urllib.request

OUT = pathlib.Path(sys.argv[1])
QWEN = ('Qwen/Qwen3-4B-GGUF', 'bc640142c66e1fdd12af0bd68f40445458f3869b', 'Qwen3-4B-Q4_K_M.gguf',
        2_497_280_256, '7485fe6f11af29433bc51cab58009521f205840f5b4ae3a32fa7f92e8534fdf5')
BGE = ('Qdrant/bge-small-en-v1.5-onnx-Q', 'aa8f8b060edb00e03bfdd08813a2949946c8ba55', 'bge-small-en-v1.5-onnx-q')


def fetch(url: str, path: pathlib.Path, sha256: str | None = None) -> tuple[int, str, str]:
    """Stream to a temporary file, hashing as it goes; returns (size, sha256, sha1 of the git blob)."""
    tmp = path.with_suffix(path.suffix + '.part')
    h256 = hashlib.sha256()
    chunks = []
    size = 0
    with urllib.request.urlopen(url) as r, open(tmp, 'wb') as w:
        while block := r.read(1 << 20):
            h256.update(block)
            size += len(block)
            w.write(block)
            if size <= 8 << 20:
                chunks.append(block)
    blob = hashlib.sha1(b'blob %d\0' % size + b''.join(chunks)).hexdigest() if size <= 8 << 20 else ''
    return size, h256.hexdigest(), blob


def main() -> int:
    OUT.mkdir(parents=True, exist_ok=True)
    bad = 0
    repo, rev, name, size, sha = QWEN
    path = OUT / name
    got_size, got_sha, _ = fetch(f'https://huggingface.co/{repo}/resolve/{rev}/{name}', path)
    ok = got_size == size and got_sha == sha
    path.with_suffix(path.suffix + '.part').rename(path) if ok else path.with_suffix(path.suffix + '.part').unlink()
    print(f'{"ok  " if ok else "FAIL"}  {name}  {got_size} bytes  sha256 {got_sha[:12]}...')
    bad += not ok

    repo, rev, folder = BGE
    dest = OUT / folder
    dest.mkdir(exist_ok=True)
    tree = json.load(urllib.request.urlopen(f'https://huggingface.co/api/models/{repo}/tree/{rev}?expand=true'))
    for f in tree:
        if f['type'] != 'file' or f['path'] in ('.gitattributes', 'README.md'):
            continue
        path = dest / f['path']
        got_size, got_sha, blob = fetch(f'https://huggingface.co/{repo}/resolve/{rev}/{f["path"]}', path)
        ok = got_sha == f['lfs']['oid'] if f.get('lfs') else blob == f['oid']
        part = path.with_suffix(path.suffix + '.part')
        part.rename(path) if ok else part.unlink()
        print(f'{"ok  " if ok else "FAIL"}  {folder}/{f["path"]}  {got_size} bytes')
        bad += not ok
    print('all files match the hub' if not bad else f'{bad} failed (not kept)')
    return 1 if bad else 0


if __name__ == '__main__':
    sys.exit(main())

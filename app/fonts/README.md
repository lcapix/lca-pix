# Fonts kept in the repo (2026-12-10)

The build used to fetch these from Google Fonts (`next/font/google`). Google sometimes answers with a font address
the Next.js loader cannot read, and the build stops (3 of 6 Docker builds on 2026-12-10). Keeping the files here
means the build never calls Google. Same fonts, same weights, Latin letters only, as before.

| File | Font | Weights | Downloaded from |
|---|---|---|---|
| inter-tight-latin-400-800.woff2 | Inter Tight (variable) | 400 to 800 | https://fonts.gstatic.com/s/intertight/v9/NGSwv5HMAFg6IuGlBNMjxLsH8ahuQ2e8.woff2 |
| ibm-plex-mono-latin-400.woff2 | IBM Plex Mono | 400 | https://fonts.gstatic.com/s/ibmplexmono/v23/-F63fjptAgt5VM-kVkqdyU8n1i8q131nj-o.woff2 |
| ibm-plex-mono-latin-500.woff2 | IBM Plex Mono | 500 | https://fonts.gstatic.com/s/ibmplexmono/v23/-F6qfjptAgt5VM-kVkqdyU8n3twJwlBFgsAXHNk.woff2 |
| ibm-plex-mono-latin-600.woff2 | IBM Plex Mono | 600 | https://fonts.gstatic.com/s/ibmplexmono/v23/-F6qfjptAgt5VM-kVkqdyU8n3vAOwlBFgsAXHNk.woff2 |

The addresses are the Latin entries of Google's CSS for `Inter+Tight:wght@400..800` and `IBM+Plex+Mono:wght@400;500;600`.

Both are under the SIL Open Font License 1.1, which allows bundling them unchanged with software; the licence texts
are `OFL-InterTight.txt` and `OFL-IBMPlexMono.txt` (from github.com/google/fonts, ofl/intertight and ofl/ibmplexmono).
The files are not modified.

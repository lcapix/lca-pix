import { readFileSync } from 'node:fs'


// V2's screens open in the new screens (plan 08 P4): each V2 address a place carries (lib/workspace/places.json)
// opens that place, so a link inside a V2 screen keeps the person in the /w frame. A dynamic address (a study's
// screens) is not a place's own and stays where it is.
const PLACES = JSON.parse(readFileSync(new URL('./lib/workspace/places.json', import.meta.url), 'utf8'))
const placeRedirects = PLACES.screens.flatMap((s) => s.places
  .filter((p) => p.v2 && !p.v2.includes('['))
  .map((p) => ({ source: p.v2, destination: `${s.href}/${p.slug}`, permanent: false })))
// Parked screens (hardening plan, doc 14, R0): this version leaves them out and their code is on branch v2-parked. Each
// address a parked place had, its /w page and its V2 screen, opens the screen it sat under, so an old link or bookmark
// never reaches a parked screen. The V1 study screens (Products: Studies opened them) go to Products.
const parkedRedirects = (PLACES.parked ?? []).flatMap((p) => [
  { source: `${p.screen}/${p.slug}`, destination: p.screen, permanent: false },
  { source: `${p.screen}/${p.slug}/:rest*`, destination: p.screen, permanent: false },
  ...(p.v2 && !p.v2.includes('[') ? [{ source: p.v2, destination: p.screen, permanent: false }] : []),
]).concat([
  { source: '/project/:rest*', destination: '/w/products', permanent: false },
])
// R6.5 (doc 15): the old profile page is Your account now. A server redirect, since a prerendered page's own redirect()
// answers 200 and moves only once its script runs.
const movedRedirects = [{ source: '/profile', destination: '/w/account', permanent: false }]

// The Content Security Policy is set by middleware.ts with a fresh script nonce per request (lib/csp.ts, doc 15
// R6.10), so it is not among these fixed headers.
const securityHeaders = [
  { key: 'Strict-Transport-Security', value: 'max-age=63072000; includeSubDomains' },
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
  { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=()' },
  { key: 'X-Frame-Options', value: 'DENY' },
]

// Exactly the paths middleware.ts's matcher leaves out (tests/api-real/security/headers.test.ts holds the two together).
const STATIC_FILES = [
  '/_next/static/:path*',
  '/_next/image',
  '/favicon.ico',
  '/robots.txt',
  '/:file(.*\\.(?:png|jpg|jpeg|svg|ico|webp|woff2?|css|js|map))',
]
const STATIC_CSP = [
  "default-src 'self'",
  "script-src 'none'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data:",
  "frame-ancestors 'none'",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
].join('; ')

/** @type {import('next').NextConfig} */
const nextConfig = {
  // Don't advertise the framework in an X-Powered-By header.
  poweredByHeader: false,

  async headers() {
    return [
      { source: '/:path*', headers: securityHeaders },
      // The files the middleware does not run on (its matcher) get a fixed policy instead: they are never pages, so
      // nothing in them may run a script. It matters for an SVG opened on its own, which a browser treats as a document.
      ...STATIC_FILES.map((source) => ({ source, headers: [{ key: 'Content-Security-Policy', value: STATIC_CSP }] })),
    ]
  },

  async redirects() {
    return [...placeRedirects, ...parkedRedirects, ...movedRedirects]
  },

  // Type and lint errors don't block `next build`; CI runs a tsc ratchet
  // instead (scripts/tsc-ratchet.mjs) until the baseline reaches zero.
  eslint: {
    ignoreDuringBuilds: true,
  },
  typescript: {
    ignoreBuildErrors: true,
  },
  images: {
    unoptimized: true,
  },
  // pdfkit reads its font-metric (.afm) files from disk at runtime; webpack
  // bundling breaks those reads ("ENOENT … Helvetica.afm"). Keep it (and the
  // pptx generator) external so they resolve from node_modules normally.
  serverExternalPackages: ['pdfkit', 'pptxgenjs'],

  // AWS / container builds: set BUILD_STANDALONE=1 to emit a self-contained
  // `.next/standalone` server (used by the Dockerfile for App Runner / ECS /
  // EC2). Left undefined for Vercel, which uses its own build output — so this
  // is a no-op for the current production deploy.
  output: process.env.BUILD_STANDALONE ? 'standalone' : undefined,

  // Standalone/container ONLY: the standalone tracer doesn't follow pdfkit's
  // runtime fs reads of its .afm font-metric data, so include them explicitly
  // or PDF export 500s in a container with "ENOENT … Helvetica.afm".
  //
  // Must NOT run on Vercel: this globs `./node_modules/pdfkit/...`, and under
  // pnpm that path is a symlink into the virtual store, which makes Vercel's
  // packager reject the function ("invalid deployment package … symlinked
  // directories"). On Vercel, `serverExternalPackages: ['pdfkit']` already
  // keeps pdfkit (and its .afm data) resolvable from node_modules at runtime,
  // so the explicit include is unnecessary there. Gate it on BUILD_STANDALONE
  // exactly like `output` above.
  ...(process.env.BUILD_STANDALONE
    ? {
        outputFileTracingIncludes: {
          '/api/assessments/**': ['./node_modules/pdfkit/js/data/**/*'],
        },
      }
    : {}),
}

// T9: a request that passes middleware keeps only its first 10 MB unless told otherwise, so a file of 10 to 40 MB on
// Records was refused as unreadable. The one file limit (FILE_MAX_BYTES and UPLOAD_OVERHEAD_BYTES in
// lib/uploads/limits.ts) is said here too; tests/lib/uploads/body-limit.test.ts holds the two together.
nextConfig.experimental = { ...nextConfig.experimental, middlewareClientMaxBodySize: 40 * 1024 * 1024 + 64 * 1024 }

export default nextConfig

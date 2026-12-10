// Request headers for the import page's fetch calls. The browser's session is
// its httpOnly cookie (R6.10), which every same-origin fetch carries, so no
// token goes in a header.

/** JSON content type, unless json is false (multipart bodies, where the browser sets the boundary). */
export function authHeaders(json = true): Record<string, string> {
  return json ? { 'Content-Type': 'application/json' } : {}
}

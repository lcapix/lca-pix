/** The platform refuses a request body over 4.5 MB (4.5 × 1024 × 1024). */
export const DOCUMENT_MAX_BYTES = 4_718_592

/** Said in the browser, before the file is sent, and by the route that refuses it. */
export const DOCUMENT_TOO_LARGE =
  'That file is larger than 4.5 MB. The hosted app refuses a request this large, so it is not kept.'

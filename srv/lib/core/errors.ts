/** An error CAP sends to the client with the given HTTP status (instead of 500). */
export class HttpError extends Error {
  readonly code: number
  constructor(
    readonly status: number,
    message: string
  ) {
    super(message)
    this.code = status
  }
}

export function httpError(status: number, message: string): HttpError {
  return new HttpError(status, message)
}

export function errMsg(e: unknown): string {
  return e instanceof Error ? e.message : String(e)
}

/** Cuts a text to `max` characters, marking the cut with "...". */
export function truncate(s: string, max: number): string {
  return s.length > max ? s.slice(0, max - 3) + '...' : s
}

/** Cuts a payload to its first `maxBytes` (UTF-8), marking the cut with "... [truncated]"; shorter ones stay as they are. */
export function truncateBytes(s: string, maxBytes: number): string {
  if (Buffer.byteLength(s) <= maxBytes) return s
  // a multi-byte character split at the limit becomes U+FFFD: drop it
  return Buffer.from(s).subarray(0, maxBytes).toString('utf8').replace(/�$/, '') + '\n... [truncated]'
}

/** The text with every occurrence of the secret replaced by *** (secrets of fewer than 3 characters are not searched). */
export function masked(text: string, secret?: string | null): string {
  return secret && secret.length >= 3 ? text.split(secret).join('***') : text
}

// Only retry explicit transient HTTP failures. A disconnected transport may
// have completed a billable generation without returning its response.
export function retryDelayMs(
  status: number | undefined,
  retryAfter: string | undefined,
  now = Date.now(),
) {
  if (!status || ![408, 429, 500, 502, 503, 504].includes(status)) return null;
  const backoff = 100;
  if (retryAfter === undefined) return backoff;
  const value = retryAfter.trim();
  const delay = /^\d+$/.test(value)
    ? Number(value) * 1000
    : value.endsWith(' GMT')
      ? Date.parse(value) - now
      : Number.NaN;
  return Number.isSafeInteger(delay) ? Math.max(backoff, delay) : null;
}

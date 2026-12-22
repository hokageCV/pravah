// Wall time includes waiting for storage, the provider and retry delays.
// Workers account for CPU separately and can terminate the isolate earlier.
export function runDeadline(request: AbortSignal, timeoutMs: number) {
  const end = performance.now() + timeoutMs;
  const signal = AbortSignal.any([request, AbortSignal.timeout(timeoutMs)]);
  const remaining = () => Math.max(0, end - performance.now());
  const expired = () => signal.aborted || remaining() === 0;

  // libSQL has no AbortSignal parameter. Bound the wait and never resume the
  // run from a late result. An in-flight reservation might still be charged.
  async function wait<T>(start: () => PromiseLike<T>): Promise<T> {
    if (expired()) throw new Error('Run stopped');
    const pending = start();
    return new Promise<T>((resolve, reject) => {
      const stop = () => {
        signal.removeEventListener('abort', stop);
        reject(new Error('Run stopped'));
      };
      signal.addEventListener('abort', stop, { once: true });
      if (expired()) stop();
      pending.then(
        (result) => {
          signal.removeEventListener('abort', stop);
          if (expired()) stop();
          else resolve(result);
        },
        (error) => {
          signal.removeEventListener('abort', stop);
          reject(error);
        },
      );
    });
  }

  async function pause(ms: number) {
    if (expired() || ms >= remaining()) return false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      await wait(
        () =>
          new Promise<void>((resolve) => {
            timer = setTimeout(resolve, ms);
          }),
      );
      return true;
    } catch {
      return false;
    } finally {
      clearTimeout(timer);
    }
  }

  return { signal, expired, wait, pause };
}

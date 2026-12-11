/**
 * Async mutex for protocol mutations.
 *
 * The engine mutates a shared state object. JavaScript is single-threaded,
 * but await points let two requests interleave read-modify-write sequences.
 * Every mutating route wraps its work in this lock, which serializes them in
 * arrival order - the same guarantee a validator's UTxO consumption provides
 * on chain.
 */
type Release = () => void;

const queue: Release[] = [];
let locked = false;

export function acquireLock(): Promise<Release> {
  return new Promise((resolve) => {
    const release: Release = () => {
      const next = queue.shift();
      if (next) next();
      else locked = false;
    };
    if (!locked) {
      locked = true;
      resolve(release);
    } else {
      queue.push(() => resolve(release));
    }
  });
}

export async function withProtocolLock<T>(fn: () => Promise<T> | T): Promise<T> {
  const release = await acquireLock();
  try {
    return await fn();
  } finally {
    release();
  }
}

/**
 * Small functional helpers for the API layer (debounce for workers/timers, memoize for pure caches).
 * Prefer domain-specific caching (Redis) for cross-request data.
 */

export function debounce<Args extends unknown[]>(
  fn: (...args: Args) => void | Promise<void>,
  waitMs: number,
): ((...args: Args) => void) & { cancel: () => void } {
  let timer: ReturnType<typeof setTimeout> | null = null
  const wrapped = (...args: Args) => {
    if (timer !== null) clearTimeout(timer)
    timer = setTimeout(() => {
      timer = null
      void fn(...args)
    }, waitMs)
  }
  wrapped.cancel = () => {
    if (timer !== null) clearTimeout(timer)
    timer = null
  }
  return wrapped
}

export function curry2<A, B, R>(fn: (a: A, b: B) => R): (a: A) => (b: B) => R {
  return (a: A) => (b: B) => fn(a, b)
}

export function memoize<TArgs extends unknown[], R>(
  fn: (...args: TArgs) => R,
  keyFn?: (...args: TArgs) => string,
): (...args: TArgs) => R {
  const cache = new Map<string, R>()
  return (...args: TArgs) => {
    const key = keyFn?.(...args) ?? JSON.stringify(args)
    if (cache.has(key)) {
      return cache.get(key) as R
    }
    const next = fn(...args)
    cache.set(key, next)
    return next
  }
}

export function deepClone<T>(value: T): T {
  if (typeof structuredClone === 'function') {
    return structuredClone(value)
  }
  try {
    return JSON.parse(JSON.stringify(value)) as T
  } catch {
    throw new Error('deepClone: value is not JSON-serializable and structuredClone is unavailable')
  }
}

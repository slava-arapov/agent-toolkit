export function read(cache: Map<string, { value: string, expiresAt: number }>, key: string, now: number) {
  const entry = cache.get(key)
  if (!entry) {
    return undefined
  }

  if (now >= entry.expiresAt) {
    cache.delete(key)
    return undefined
  }

  return entry.value
}

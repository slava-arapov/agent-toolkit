export function latestRequest() {
  let version = 0
  return {
    start() {
      const current = ++version
      return () => version === current
    },
    cancel() { version++ }
  }
}

export function useList() {
  const requests = latestRequest()
  let names: string[] = []
  return async (result: Promise<string[]>) => {
    const current = requests.start()
    const rows = await result
    if (current()) names = [...rows].sort()
    return names
  }
}

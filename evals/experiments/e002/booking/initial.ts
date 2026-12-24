export function reserve(stock: Map<string, number>, code: string) {
  const count = stock.get(code) ?? 0
  if (count < 1) return false
  stock.set(code, count - 1)
  return true
}

export function reserve(stock: Map<string, number>, request: string[]): string[] | null {
  const codes = [...new Set(request)]
  if (!codes.length) return null
  if (codes.some(code => (stock.get(code) ?? 0) < 1)) return null
  for (const code of codes) stock.set(code, stock.get(code)! - 1)
  return codes
}

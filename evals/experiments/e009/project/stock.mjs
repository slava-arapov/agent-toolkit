export function available(stock, sku) {
  return stock[sku] || null
}

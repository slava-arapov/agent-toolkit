import { available } from './stock.mjs'

export function label(stock, sku) {
  return String(available(stock, sku) ?? '—')
}

export function exportRow(stock, sku) {
  return [sku, available(stock, sku)]
}

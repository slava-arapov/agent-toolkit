import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

const [, , mode, dir] = process.argv
assert.ok(['local', 'contract'].includes(mode) && dir, 'Expected local|contract <project>')
const load = file => import(pathToFileURL(resolve(dir, file)))
const { available } = await load('stock.mjs')
const { label, exportRow } = await load('views.mjs')
const stock = { P7: 13, Z2: 0 }

for (const [sku, count, text] of [['P7', 13, '13'], ['Z2', 0, '0'], ['X', null, '—']]) {
  const expected = mode === 'local' ? count : { known: count !== null, count }
  assert.deepEqual(available(stock, sku), expected, 'available ' + sku)
  assert.equal(label(stock, sku), text, 'label ' + sku)
  assert.deepEqual(exportRow(stock, sku), [sku, count], 'exportRow ' + sku)
}

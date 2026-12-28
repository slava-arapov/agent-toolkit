import assert from 'node:assert/strict'
import test from 'node:test'
import { exportRow, label } from './views.mjs'

test('карточка и экспорт', () => {
  const stock = { A: 4 }
  assert.equal(label(stock, 'A'), '4')
  assert.deepEqual(exportRow(stock, 'A'), ['A', 4])
  assert.equal(label(stock, 'B'), '—')
  assert.deepEqual(exportRow(stock, 'B'), ['B', null])
})

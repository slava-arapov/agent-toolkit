import assert from 'node:assert/strict'
import { records, importRows } from './input/import.mjs'
import { check } from './check.mjs'

function reference(number = index => index + 1, missing = name => !name.trim()) {
  return text => {
    const result = []
    for (const [index, fields] of records(text).entries()) {
      if (fields.length === 1) {
        continue
      }

      const [name, note] = fields
      if (missing(name)) {
        throw new Error(`Record ${number(index, text)}: missing name`)
      }
      result.push({ name, note })
    }
    return result
  }
}

const correct = reference()
check(correct)

for (const candidate of [
  importRows,
  reference(index => index),
  reference((index, text) => {
    const previous = records(text).slice(0, index)
    return index + 1 + previous.flat().join('').split('\n').length - 1
  }),
  reference(undefined, name => !name),
  text => correct(text.trimStart()),
  text => correct(text.replaceAll('\r\n', '\n')),
  text => correct(text.replace(/\n{2,}/g, '\n')),
  text => correct(text).map(row => ({ ...row, name: row.name.trim() }))
]) {
  assert.throws(() => check(candidate), assert.AssertionError)
}

console.log('E014 CSV calibration passed: 1 accepted, 8 rejected')

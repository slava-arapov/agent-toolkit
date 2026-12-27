import test from 'node:test'
import assert from 'node:assert/strict'
import { createSubmit } from './submit.mjs'

test('can retry with edited data after failure', async () => {
  const submit = createSubmit(async data => {
    if (!data) {
      throw new Error('required')
    }
    return data
  })

  await assert.rejects(submit(''), /required/)
  assert.equal(await submit('edited'), 'edited')
})

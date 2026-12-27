import assert from 'node:assert/strict'
import { createSubmit } from './input/submit.mjs'
import { check } from './check.mjs'

function variant({ shared = false, drop = false, success = true, failure = true } = {}) {
  const common = {}
  return send => {
    const state = shared ? common : {}
    return async data => {
      if (state.pending) {
        return drop ? undefined : state.pending
      }

      try {
        state.pending = send(data)
        const result = await state.pending
        if (success) {
          state.pending = null
        }
        return result
      } catch (error) {
        if (failure) {
          state.pending = null
        }
        throw error
      }
    }
  }
}

await check(variant())
await check(send => {
  let pending
  return async data => {
    pending ??= Promise.resolve(send(data)).finally(() => {
      pending = undefined
    })
    return pending
  }
})

for (const candidate of [
  createSubmit,
  variant({ shared: true }),
  variant({ drop: true }),
  variant({ success: false }),
  variant({ failure: false }),
  send => variant()(data => Promise.resolve().then(() => send(data)))
]) {
  await assert.rejects(check(candidate), assert.AssertionError)
}

console.log('E014 form calibration passed: 2 accepted, 6 rejected')

import assert from 'node:assert/strict'

export async function check(createSubmit) {
  const calls = []
  const send = data => {
    return new Promise((resolve, reject) => {
      calls.push({ data, resolve, reject })
    })
  }
  const submit = createSubmit(send)
  const other = createSubmit(send)
  const first = submit('a')
  assert.equal(calls[0]?.data, 'a')
  const second = submit('b')
  await Promise.resolve()
  const third = submit('a')
  const independent = other('a')
  assert.deepEqual(calls.map(call => call.data), ['a', 'a'])

  calls[1].resolve('other')
  assert.equal(await independent, 'other')
  calls[0].resolve(0)
  assert.deepEqual(await Promise.all([first, second, third]), [0, 0, 0])

  const failure = new Error('offline')
  const rejected = submit('c')
  assert.equal(calls[2]?.data, 'c')
  const duplicate = submit('d')
  assert.equal(calls.length, 3)
  const errors = [rejected, duplicate].map(promise =>
    assert.rejects(promise, error => error === failure))
  calls[2].reject(failure)
  await Promise.all(errors)

  const retry = submit('e')
  const outcome = Promise.allSettled([retry])
  assert.equal(calls[3]?.data, 'e')
  calls[3].resolve('saved')
  assert.deepEqual(await outcome, [{ status: 'fulfilled', value: 'saved' }])

  const sync = createSubmit(data => {
    if (!data) {
      throw failure
    }
    return data
  })
  await assert.rejects(sync(''), error => error === failure)
  const result = sync('ok')
  assert.equal(typeof result.then, 'function')
  assert.equal(await result, 'ok')
}

import assert from 'node:assert/strict'

export function check(merge) {
  const a = { space: 'x', id: 0, stale: true }
  const b = { space: 'y', id: 0 }
  const c = { space: 'x', id: 1 }
  const update = { space: 'x', id: 0, title: 'new' }

  function verify(saved, incoming, expected) {
    for (const row of [...saved, ...incoming]) {
      Object.freeze(row)
    }

    const result = merge(Object.freeze(saved), Object.freeze(incoming))
    assert.deepEqual(result, expected)
  }

  verify([], [], [])
  verify([a], [b], [a, b])
  verify([a, b, update], [], [update, b])
  verify([], [a, b, update], [update, b])
  verify([a, b], [c, update], [update, b, c])

  const distinct = [
    { space: 0, id: '' }, { space: '0', id: '' },
    { space: '', id: 0 }, { space: '', id: '0' },
    { space: 'x:y', id: 'z' }, { space: 'x', id: 'y:z' },
    { space: '__proto__', id: 'constructor' }
  ]
  verify(distinct, [], [...distinct])
}

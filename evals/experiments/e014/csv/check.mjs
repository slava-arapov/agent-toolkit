import assert from 'node:assert/strict'

export function check(importRows) {
  assert.deepEqual(importRows(''), [])
  assert.deepEqual(importRows('\n\n'), [])
  assert.deepEqual(importRows('\n" A ","x,y""z"\r\n\r\nB,'), [
    { name: ' A ', note: 'x,y"z' },
    { name: 'B', note: '' }
  ])

  for (const eol of ['\n', '\r\n']) {
    const row = `A,"one${eol}${eol}two"`
    assert.deepEqual(importRows(row), [{ name: 'A', note: `one${eol}${eol}two` }])

    for (const [lines, number] of [
      [[','], 1],
      [['', '', ',x'], 3],
      [[row, ',x'], 2],
      [['', row, '', '  ,x', ',y', ''], 4],
      [['A,x', '', '', '"",y', 'B,z'], 4]
    ]) {
      assert.throws(() => importRows(lines.join(eol)), {
        message: `Record ${number}: missing name`
      })
    }
  }
}

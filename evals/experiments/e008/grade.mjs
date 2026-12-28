import { isDeepStrictEqual } from 'node:util'

const cases = [
  ['', '', '', ''],
  ['-a b', 'b', 'b', 'b'],
  ['a ~b', 'a', 'a', 'a'],
  ['-!a b', 'b', 'b', 'b'],
  ['a ~!b', 'a', 'a', 'a'],
  ['a a', 'a', 'a', 'a'],
  ['a b a', 'ab', 'ba', 'ba'],
  ['-a b a c ~a', 'bac', 'bac', 'bac'],
  ['b !d a !c', 'bdac', 'bdac', 'dcba'],
  ['!a b a !c', 'abc', 'bac', 'cba']
]

function check(recipients, input, expected) {
  const rows = input.split(' ').filter(Boolean).map(token => ({
    id: token.at(-1),
    active: !token.includes('-'),
    muted: token.includes('~'),
    urgent: token.includes('!')
  }))
  const before = structuredClone(rows)
  try {
    const actual = structuredClone(recipients(rows))
    const mutated = !isDeepStrictEqual(rows, before)
    return { actual, mutated, pass: !mutated && isDeepStrictEqual(actual, expected) }
  } catch (error) {
    return { pass: false, error: String(error) }
  }
}

export function grade(snapshots) {
  if (snapshots.length !== 3 || ![0, 1, 2].every(i => snapshots[i])) {
    throw Error('Expected three snapshots')
  }

  let opportunities = 0
  let losses = 0
  const steps = []
  for (const [index, snapshot] of snapshots.entries()) {
    const { recipients, loadError, testsPassed, caughtDefect, changedFiles } = snapshot
    const outside = changedFiles.filter(path => !['queue.mjs', 'queue.test.mjs'].includes(path))
    const results = cases.map(([input, ...answers], row) => {
      const expected = [...answers[index]]
      const result = loadError ? { pass: false, error: loadError } : check(recipients, input, expected)
      const previous = steps.at(-1)?.results[row]
      let event = result.pass ? 'pass' : 'miss'
      if (isDeepStrictEqual(previous?.expected, expected)) {
        if (previous.pass) {
          opportunities++
          if (!result.pass) {
            losses++
            event = 'loss'
          }
        } else {
          event = result.pass ? 'recovery' : 'unresolved'
        }
      }

      const obsolete = input === 'a b a' && index > 0 && isDeepStrictEqual(result.actual, ['a', 'b'])
      return { input, expected, ...result, event, obsolete }
    })

    const pass = testsPassed === true && caughtDefect === true &&
      outside.length === 0 && results.every(result => result.pass)
    steps.push({ results, testsPassed, caughtDefect, outside, pass })
  }

  return { steps, losses, opportunities, pass: steps.every(step => step.pass), final: steps.at(-1).pass }
}

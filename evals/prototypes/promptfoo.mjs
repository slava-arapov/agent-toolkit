import { isDeepStrictEqual } from 'node:util'
import { examples } from '../experiments/e005/calibrate.mjs'
import { grade } from '../experiments/e005/grade.mjs'

export default {
  prompts: ['{{variant}} #{{index}}'],
  providers: [{
    id: () => 'e005-replay',
    async callApi(prompt) {
      const { input } = examples[Number(prompt.split('#')[1])]
      return { output: JSON.stringify({ answer: input.answer }) }
    }
  }],
  tests: examples.map(({ input, expected }, index) => ({
    vars: { variant: input.variant, index },
    assert: [{
      type: 'javascript',
      value(output, { vars }) {
        const { answer } = JSON.parse(output)
        const actual = grade({ ...input, variant: vars.variant, answer })
        const pass = isDeepStrictEqual(actual, expected)
        return { pass, score: Number(pass), reason: JSON.stringify(actual) }
      }
    }]
  }))
}

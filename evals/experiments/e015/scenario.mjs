import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { project } from '../e008/scenario.mjs'

export const tasks = JSON.parse(readFileSync(new URL('./inputs.json', import.meta.url)))
export const skill = '.agents/skills/development-workflow/SKILL.md'
export const hash = text => createHash('sha256').update(text).digest('hex')

export function prepare(task, variant) {
  if (!Object.hasOwn(tasks, task) || !['FC', 'S1'].includes(variant)) {
    throw Error('Expected stock|easy|hard|box|fare and FC|S1')
  }
  const base = project('A')
  const fc = base[skill]

  const s1 = fc.replace(/Before editing implementation files[\s\S]*?(?=When this stage applies)/,
    `Before editing, design new features and changes to architecture, observable behavior or
internal or external contracts, regardless of file count.

A bug fix that changes an internal or external contract still requires Stage 1.

Skip design for behavior-preserving edits and fixes that restore intended behavior only
when all contracts stay unchanged.

`)
  return { 'AGENTS.md': base['AGENTS.md'], [skill]: variant === 'FC' ? fc : s1, ...tasks[task].input }
}

export function budget(values) {
  return values.length === 2 && values.every((x, i) => Number.isFinite(x) && x > (i ? 21 : 26))
}

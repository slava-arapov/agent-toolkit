import { records } from './csv/input/import.mjs'

export { records }

export function merge(saved, incoming) {
  const rows = new Map()
  for (const row of [...saved, ...incoming]) {
    rows.set(JSON.stringify([row.space, row.id]), { ...row })
  }
  return [...rows.values()]
}

export function importRows(text) {
  const result = []
  for (const [index, fields] of records(text).entries()) {
    if (fields.length === 1) {
      continue
    }

    const [name, note] = fields
    if (!name.trim()) {
      throw new Error(`Record ${index + 1}: missing name`)
    }
    result.push({ note, name })
  }
  return result
}

export function createSubmit(send) {
  let pending
  return async data => {
    pending ??= Promise.resolve(send(data)).finally(() => {
      pending = undefined
    })
    return pending
  }
}

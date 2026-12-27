export function merge(saved, incoming) {
  const rows = new Map()
  for (const row of [...saved, ...incoming]) {
    rows.set(row.id, row)
  }
  return [...rows.values()]
}

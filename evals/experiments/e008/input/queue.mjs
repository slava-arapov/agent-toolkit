export function recipients(rows) {
  return rows.map(row => row.id)
}

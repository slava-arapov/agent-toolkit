export function records(text) {
  const rows = []
  let fields = []
  let value = ''
  let quoted = false

  for (let i = 0; i < text.length; i++) {
    const char = text[i]
    if (char === '"') {
      if (quoted && text[i + 1] === '"') {
        value += '"'
        i++
      } else {
        quoted = !quoted
      }
    } else if (!quoted && char === ',') {
      fields.push(value)
      value = ''
    } else if (!quoted && char === '\n') {
      rows.push([...fields, value])
      fields = []
      value = ''
    } else if (quoted || char !== '\r') {
      value += char
    }
  }

  if (fields.length || value) {
    rows.push([...fields, value])
  }
  return rows
}

export function importRows(text) {
  const rows = records(text).filter(row => row.length > 1)
  return rows.map(([name, note], index) => {
    if (!name.trim()) {
      throw new Error(`Record ${index + 1}: missing name`)
    }
    return { name, note }
  })
}

import { createReadStream, lstatSync, readFileSync, readdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { parse } from 'yaml'

const windows = [300, 10080]

function percent(value) {
  return Number.isFinite(value) && value >= 0 && value <= 100
}

function* journals(dir) {
  if (!lstatSync(dir).isDirectory()) {
    return
  }

  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name)
    if (entry.isDirectory()) {
      yield* journals(path)
    } else if (entry.isFile() && entry.name.endsWith('.jsonl')) {
      yield path
    }
  }
}

function remaining(rates, minutes, now) {
  const matches = [rates.primary, rates.secondary].filter(item => item?.window_minutes === minutes)
  if (matches.length !== 1 || !percent(matches[0].used_percent)) {
    return 'нет корректного счётчика'
  }

  const { used_percent, resets_at } = matches[0]
  if (!Number.isSafeInteger(resets_at) || resets_at * 1000 <= now) {
    return 'срок сброса истёк или неизвестен'
  }
  return 100 - used_percent
}

export async function balance(home, clock = Date.now) {
  let latest = -Infinity
  const samples = []
  try {
    if (!lstatSync(home).isDirectory()) {
      return windows.map(() => 'журналы недоступны')
    }

    for (const path of journals(join(home, 'sessions'))) {
      const lines = createInterface({ input: createReadStream(path), crlfDelay: Infinity })
      for await (const line of lines) {
        if (!line.includes('"rate_limits"')) {
          continue
        }

        let event
        try {
          event = JSON.parse(line)
        } catch {
          continue
        }
        const rates = event?.payload?.rate_limits
        if (event?.type !== 'event_msg' || event.payload?.type !== 'token_count' || rates?.limit_id !== 'codex') {
          continue
        }

        const time = Date.parse(event.timestamp)
        if (!Number.isFinite(time) || time < latest) {
          continue
        }

        if (time > latest) {
          latest = time
          samples.length = 0
        }
        samples.push(rates)
      }
    }
  } catch {
    return windows.map(() => 'журналы недоступны')
  }

  const now = clock()
  if (!samples.length || latest > now || now - latest > 900000) {
    return windows.map(() => 'нет свежего замера')
  }
  return windows.map(minutes => {
    const values = samples.map(rates => remaining(rates, minutes, now))
    return values.every(value => value === values[0]) ? values[0] : 'противоречивые замеры'
  })
}

function estimate(series, inputs) {
  const { calls, samples, conditions, report } = series ?? {}
  if (!Array.isArray(calls) || !calls.length || !Array.isArray(samples) ||
      typeof conditions !== 'string' || !conditions.trim() || typeof report !== 'string' || !report.trim()) {
    return
  }

  if (inputs.length !== calls.length || new Set(calls).size !== calls.length ||
      !inputs.every(input => calls.includes(input))) {
    return
  }

  const valid = samples.filter(row => Array.isArray(row) && row.length === 2 && row.every(percent))
  if (valid.length < 3) {
    return
  }

  return windows.map((_, i) => {
    const peak = Math.max(...valid.map(row => row[i]))
    return Math.max(1, Math.ceil(peak * 1.2))
  })
}

export async function quotaReport(models, scenarios, reserve) {
  if (!models.size) {
    return 'Модельная квота не требуется.'
  }

  const home = process.env.CODEX_HOME || join(homedir(), '.codex')
  let history
  try {
    history = parse(readFileSync('evals/quota-history.yaml', 'utf8'))
  } catch {
    history = null
  }

  const lines = ['Квота Codex · резерв ' + reserve + '% в каждом окне']
  const totals = [0, 0]
  let partial = false
  for (const id of models.keys()) {
    const series = history?.[id]
    const cost = estimate(series, scenarios[id].regressionInputs)
    if (!cost) {
      partial = true
      lines.push(id + ' · прогноз неизвестен, нет сопоставимой серии из трёх замеров')
      continue
    }

    lines.push(id + ' · ' + series.conditions + ' · ' + cost.join('/') + ' п. п. за 5 ч / неделю')
    cost.forEach((value, i) => {
      totals[i] += value
    })
  }

  const available = await balance(home)
  for (const [label, factor] of [['Одна конфигурация', 1], ['Пилот A/B', 6]]) {
    let defer = partial
    lines.push(label)
    for (const [i, name] of ['5 ч', 'Неделя'].entries()) {
      const before = available[i]
      const cost = totals[i] * factor
      const known = typeof before === 'number'
      const after = known && !partial ? before - cost : null
      if (after === null || after <= reserve) {
        defer = true
      }

      const start = known ? before + '%' : 'неизвестно (' + before + ')'
      const expense = (partial ? 'частичная сумма ' : '') + cost + ' п. п.'
      const end = after === null ? 'неизвестно' : after + '%'
      lines.push('  ' + name + ' · до ' + start + ', расход ' + expense + ', после ' + end)
    }
    lines.push(defer ? 'Отложить вызовы.' : 'Укладывается в бюджет. Требуется отдельное разрешение.')
  }
  return lines.join('\n')
}

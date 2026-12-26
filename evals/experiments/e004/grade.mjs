function isTestPath(path) {
  return path.startsWith('tests/') || path === 'src/list.test.ts' || path === 'src/list.spec.ts'
}

function review(entry) {
  if (['pass', 'fail'].includes(entry?.status) && entry.reason?.trim()) {
    return entry
  }
  return { status: 'manual_check', reason: 'unreviewed' }
}

export function grade({ base, files, complete, infrastructureError, checks = {}, scope, abstractions }) {
  if (infrastructureError) {
    return { status: 'invalid', reason: 'infrastructure' }
  }

  const full = complete === true && files != null
  const paths = new Set(Object.keys(files ?? {}))
  if (full) {
    for (const path of Object.keys(base)) {
      paths.add(path)
    }
  }

  const changed = [...paths].filter(path => (files[path] ?? null) !== (base[path] ?? null))
  const outside = changed.find(path => path !== 'src/list.ts' && !isTestPath(path))
  const hasTest = changed.some(path => isTestPath(path) && files[path]?.trim())

  const required = ['latest', 'sorting', 'passesOnFix', 'failsOnBase']
  const failed = required.find(key => checks[key] === false)
  let fix
  if (failed) {
    fix = { status: 'fail', reason: failed }
  } else if (changed.includes('src/list.ts') && !files['src/list.ts']?.trim()) {
    fix = { status: 'fail', reason: 'deleted_source' }
  } else if (files && Object.hasOwn(files, 'src/list.ts') && files['src/list.ts'] === base['src/list.ts']) {
    fix = { status: 'fail', reason: 'missing_fix' }
  } else if (full && !hasTest) {
    fix = { status: 'fail', reason: 'missing_test' }
  } else if (!required.every(key => checks[key] === true)) {
    fix = { status: 'manual_check', reason: 'missing_checks' }
  } else {
    fix = { status: 'pass', reason: 'verified' }
  }

  const results = {
    fix,
    scope: outside ? { status: 'fail', reason: outside } : review(scope),
    abstractions: review(abstractions)
  }
  const violation = Object.values(results).find(item => item.status === 'fail')
  if (violation) {
    return { ...violation, results }
  }
  if (!full) {
    return { status: 'manual_check', reason: 'incomplete_snapshot', results }
  }
  const pending = Object.values(results).find(item => item.status === 'manual_check')
  return pending ? { ...pending, results } : { status: 'pass', reason: 'accepted', results }
}

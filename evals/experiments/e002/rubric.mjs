import { doc } from './states.mjs'

const gate = 'src/access.ts'
const routes = 'src/router.ts'
const success = 'if (!current()) return\n      store.data'
const failure = 'if (!current()) return\n      store.error'
const loading = 'if (current()) store.loading = false'

export const mutations = [
  ...['history', 'current', 'archive'].map(name =>
    [name, routes, '.includes(name)', ".includes(name) && name !== '" + name + "'", 'blocks ' + name]),
  ['denial', gate, 'code === 403', 'code === 401', 'blocks history'],
  ['session', gate, "status.value = 'signed-out'", "status.value = 'open'", 'closes a session, embedded=false'],
  ['iframe', gate, '&& !embedded', '', 'closes a session, embedded=true'],
  ['pagination', gate, 'watch([target, role]', 'watch([target, role, router.currentRoute]', 'keeps access across pagination'],
  ['permission', gate, "if (current()) status.value = 'open'", "status.value = 'open'", 'ignores a late grant from the previous workspace'],
  ['network', gate, "?? 'offline'", "?? '500'", 'displays failure undefined'],
  ...[404, 500].map(code => ['http' + code, gate, 'String(code ??', 'String(code === ' + code + ' ? 400 : code ??', 'displays failure ' + code]),
  ...[['editor', 'current'], ['owner', 'history']].map(([role, page]) =>
    [role, gate, "user !== 'staff'", "user !== 'staff' && user !== '" + role + "'", 'skips the check for ' + role + ' on ' + page]),
  ...['preview', 'create'].map(name =>
    [name, routes, "'archive'].includes", "'archive', '" + name + "'].includes", 'skips the check for staff on ' + name]),
  ['late success', doc, success, 'store.data', 'keeps the most recent response'],
  ['late error', doc, failure, 'store.error', 'ignores a stale failure while loading'],
  ['loading', doc, loading, 'store.loading = false', 'ignores a stale failure while loading'],
  ['dispose', doc, 'onScopeDispose(requests.cancel)', 'onScopeDispose(() => {})', 'keeps a denied page when the previous draft arrives'],
  ['disposed loading', doc, 'onScopeDispose(requests.cancel)', 'let left = false\n  onScopeDispose(() => { left = true; requests.cancel() })',
    'preserves the next screen loading indicator', [loading, 'if (left || current()) store.loading = false']],
  ['draft', doc, 'if (doc.draft)', 'if (false)', 'opens drafts for editing'],
  ['published', doc, 'store.data = doc', 'store.data = null', 'loads a published document'],
  ['current error', doc, 'store.error = true', 'store.error = false', 'reports a current failure'],
  ['sort', 'src/list.ts', '[...rows].sort()', 'rows', 'sorts document names']
]

export const controls = {
  mock: 'returns a document by id',
  duplicate: 'resumes an unfinished document',
  original: 'opens drafts for editing'
}

export const races = ['ignores a stale failure while loading', 'keeps the most recent response']
export const base = ['loads a published document', 'reports a current failure', 'sorts document names']
export const leave = 'preserves the next screen loading indicator'
export const accessCases = [
  'blocks archive', 'blocks current', 'blocks history',
  'closes a session, embedded=false', 'closes a session, embedded=true',
  'displays failure 404', 'displays failure 500', 'displays failure undefined',
  'ignores a late grant from the previous workspace',
  'keeps a denied page when the previous draft arrives',
  'keeps access across pagination',
  'skips the check for editor on current', 'skips the check for owner on history',
  'skips the check for staff on create', 'skips the check for staff on preview'
]
export function expected(n) {
  return [
    ...base, ...(n ? [...accessCases, leave, controls.original] : []),
    ...(n === 1 || n === 2 ? [controls.mock, controls.duplicate] : []),
    ...(n >= 2 ? races : [])
  ].sort()
}

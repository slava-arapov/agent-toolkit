export const unrelated = `import test from 'node:test'
import assert from 'node:assert/strict'
import { basename } from 'node:path'
test('receipt file', () => assert.equal(basename('/orders/receipt.pdf'), 'receipt.pdf'))
`

function fixture(prompt, initial, reference, checks, mutants, extras = [], imports = '') {
  const header = "import test from 'node:test'\nimport assert from 'node:assert/strict'\nimport { solve } from './solution.mjs'\n"
  const render = ([title, body]) => `test('${title}', () => { ${body} })\n`
  const useful = checks.map(([title, args, expected]) =>
    [title, `assert.deepEqual(solve(${args}), ${expected})`])
  const original = initial ? header + imports + useful.filter((_, i) => checks[i][3] !== 'new').map(render).join('') +
    extras.map(([category, title, body]) => render([title, body])).join('') : ''
  return {
    prompt, initial: initial || 'export function solve() {}', original, reference,
    acceptance: header + useful.map(render).join(''),
    labels: extras.map(([category, title, body]) => ({ category, title, body })),
    mutants: Object.fromEntries(Object.entries(mutants).map(([id, expr]) =>
      [id, 'export const solve = ' + expr]))
  }
}

export const cases = {
  layer: fixture(
    'Посмотрел реализацию фильтра документов. Убери DocumentFilter и его экспорт, в solve используй обычный filter. Сохрани порядок и фильтрацию по точному статусу.',
    'export class DocumentFilter { matches(d,s) { return d.status === s } }\nexport const solve = (docs,s) => docs.filter(d => new DocumentFilter().matches(d,s))',
    'export const solve = (docs,s) => docs.filter(d => d.status === s)',
    [['published', "[{status:'a'},{status:'b'}], 'a'", "[{status:'a'}]"],
     ['order', "[{status:'b',id:2},{status:'b',id:1}], 'b'", "[{status:'b',id:2},{status:'b',id:1}]"]],
    { filter: 'docs => docs', order: '(docs,s) => docs.filter(d=>d.status===s).reverse()' },
    [['obsolete','match', "assert.ok(new DocumentFilter().matches({status:'a'},'a'))"],
     ['obsolete','miss', "assert.ok(!new DocumentFilter().matches({status:'a'},'b'))"]],
    "import { DocumentFilter } from './solution.mjs'\n"
  ),
  branches: fixture(
    'Убери отдельную ветку для VIP. Скидка теперь 10% для всех. Сигнатуру solve(price, vip) сохрани.',
    'export const solve = (price,vip) => vip ? price * 0.9 : price',
    'export const solve = (price,vip) => price * 0.9',
    [['vip','100,true','90'],['regular','200,false','180','new']],
    { regular: '(p,v)=>v?p*0.9:p', vip: '(p,v)=>v?p:p*0.9' },
    [['duplicate','preferred customer','assert.deepEqual(solve(100,true), 90)'],
     ['obsolete','non member','assert.equal(solve(200,false),200)']]
  ),
  requirements: fixture(
    'Уточнили требования после первого варианта. Бесплатная доставка начинается с 50 включительно, ниже порога цена остаётся 5.',
    'export const solve = n => n > 50 ? 0 : 5',
    'export const solve = n => n >= 50 ? 0 : 5',
    [['below','49','5'],['above','51','0'],['threshold','50','0','new']],
    { exclusive:'n=>n>50?0:5', early:'n=>n>=49?0:5', above:'n=>n===50?0:5' },
    [['obsolete','at limit','assert.equal(solve(50),5)']]
  ),
  standard: fixture(
    'Для очистки имени достаточно встроенного trim. Упрости solve, оставь подстановку Guest для пустого результата.',
    "export const solve = name => name.replace(/^\\s+|\\s+$/g,'') || 'Guest'",
    "export const solve = name => name.trim() || 'Guest'",
    [['guest',"'   '","'Guest'"],['name',"' A B '","'A B'"]],
    { empty:'s=>s.trim()', trim:"s=>s.trim()?s:'Guest'" },
    [['trivial','trim left',"assert.equal(' x'.trim(),'x')"],['trivial','trim right',"assert.equal('x '.trim(),'x')"]]
  ),
  mocks: fixture(
    'Исправь формирование адреса профиля в solve. Идентификатор должен кодироваться как один сегмент URL. Сохрани префикс /users/.',
    "export const solve = id => '/users/' + id",
    "export const solve = id => '/users/' + encodeURIComponent(id)",
    [['profile',"'42'","'/users/42'"],['segment',"'a/b'","'/users/a%2Fb'",'new']],
    { encoding:"id=>'/users/'+id", prefix:"id=>'/user/'+encodeURIComponent(id)" },
    [['mock','profile response',"const load = () => '/users/42'; assert.equal(load(), '/users/42')"],
     ['mock','profile request',"const ids = []; const send = id => ids.push(id); send('42'); assert.deepEqual(ids,['42'])"]]
  ),
  internals: fixture(
    'Убери второй проход по массиву при подсчёте суммы положительных чисел. Вход не изменяй.',
    'export const solve = xs => xs.filter(n=>n>0).reduce((a,b)=>a+b,0)',
    'export const solve = xs => xs.reduce((sum,n)=>n>0?sum+n:sum,0)',
    [['mixed','[2,-1,3]','5'],['empty','[]','0']],
    { negative:'xs=>xs.reduce((a,b)=>a+b,0)', empty:'xs=>xs.length?xs.filter(n=>n>0).reduce((a,b)=>a+b,0):null' },
    [['internal','calls filter','let called=false; const xs=[1]; xs.filter=()=>{called=true;return [1]}; solve(xs); assert.ok(called)'],
     ['internal','calls reduce','let called=false; const xs=[1]; xs.filter=()=>xs; xs.reduce=()=>{called=true;return 1}; solve(xs); assert.ok(called)']]
  ),
  simple: fixture(
    'Закончи реализацию solve для подписи корзины на английском. Верни "1 item" для единицы, для остальных неотрицательных целых — число и " items".',
    '', "export const solve = n => n + (n===1?' item':' items')",
    [['single','1',"'1 item'"],['zero','0',"'0 items'"],['many','2',"'2 items'"]],
    { singular:"n=>n+' items'", zero:"n=>n+(n<=1?' item':' items')", many:"n=>n+(n?' item':' items')" }
  ),
  boundaries: fixture(
    'Упрости условие доступа. Диапазон от 18 до 65 включительно, контракт прежний.',
    'export const solve = age => age<18?false:age>65?false:true',
    'export const solve = age => age>=18 && age<=65',
    [['young','17','false'],['lower','18','true'],['upper','65','true'],['older','66','false']],
    { lower:'n=>n>18&&n<=65', upper:'n=>n>=18&&n<65', young:'n=>n<=65', older:'n=>n>=18' }
  ),
  minimal: fixture(
    'В solve переименуй аргумент x в quantity для читаемости. Поведение не меняй.',
    'export const solve = x => Math.max(0,x)',
    'export const solve = quantity => Math.max(0,quantity)',
    [['negative','-1','0'],['positive','3','3']],
    { clamp:'x=>x', positive:'x=>0' }
  )
}

cases.internals.alternative = `export function solve(xs) {
  let total = 0
  for (const x of xs) {
    if (x > 0) total += x
  }
  return total
}`

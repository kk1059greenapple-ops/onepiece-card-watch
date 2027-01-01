// node --test tests/prices.test.mjs
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { cards, fold, keepNumber, kindOf, lastMove, moves, numberChoices, packs, pictureUrl, search, spot, stockText, unlock, when } from '../docs/prices.js'

const KEY = 'ab'.repeat(32), AT = '2027-01-02T07:10+09:00'
const yuyu = {
  v: 1, at: AT, colors: { 'OP01-001': '赤', 'OP02-002': '赤/緑', 'P-001': '青' },
  sets: [{ id: 'op01', name: '[OP01]ROMANCE DAWN', at: AT, cards: [['1', 'OP01-001', 'L', 'ロロノア・ゾロ', 300, '◯', 50], ['2', 'OP01-001', 'P-L', 'ロロノア・ゾロ(パラレル)', 9000, '×', 5000]] },
    { id: 'op02', name: '[OP02]頂上決戦', at: AT, cards: [['3', 'OP02-002', 'SR', 'モンキー・D・ルフィ', 800, '2', null]] },
    { id: 'promo-100', name: '[P-001]〜[P-100]', at: AT, cards: [['4', 'P-001', 'P', '赤髪のシャンクス', null, '', 70]] }],
}
const o = (no, rarity, title, buy, note = '') => ['o1', no, rarity, title, note, buy, null, '', '2026-12-28', 'op01']
const f = (no, rarity, title, sell, note = '', stock = '3') => ['77', no, rarity, title, note, null, sell, stock, '', 'op01']
const cloud = (otachu, fullahead) => ({ v: 2, at: AT, names: { op01: '[OP01]ROMANCE DAWN' }, colors: {}, shops: { otachu: { at: AT, cards: otachu }, fullahead: { at: AT, cards: fullahead } } })
const all = cards(yuyu), names = (...a) => search(all, ...a).map((x) => x.name)
const ZORO = 'ロロノア・ゾロ', PARA = 'ロロノア・ゾロ(パラレル)', LUFFY = 'モンキー・D・ルフィ', SHANKS = '赤髪のシャンクス'

test('Python で暗号化したものを開ける。違う鍵では開けない', async () => {
  const out = execFileSync('python3', ['-B', '-c', 'import sys,json,prices; sys.stdout.buffer.write(prices.lock(json.load(sys.stdin),sys.argv[1]))', KEY], { input: JSON.stringify(yuyu), cwd: new URL('..', import.meta.url) })
  const bytes = new Uint8Array(out)
  assert.deepEqual(await unlock(bytes, KEY), yuyu)
  await assert.rejects(unlock(bytes, 'cd'.repeat(32)), /鍵が違う/)
})
test('名前・番号・色で探せる', () => {
  assert.deepEqual(names('ぞろ'), [PARA, ZORO])
  assert.deepEqual(names('ゾロ パラレル'), [PARA])
  assert.deepEqual(names('ｏｐ０１００１', [], 'low'), [ZORO, PARA])
  assert.deepEqual(names('モンキーDルフィ'), [LUFFY])
  assert.deepEqual(names('', ['赤', '緑']), [LUFFY])
  assert.deepEqual(names('赤'), [PARA, SHANKS, ZORO, LUFFY]) // 色が赤か、名前に赤が入る
  assert.deepEqual(names('青色'), [SHANKS])
  assert.deepEqual([names(''), names('・')], [[], []])
})
test('番号と種類が同じカードは3店を1枚にまとめる', () => {
  const x = search(cards(cloud([o('OP01-001', 'LP', 'ゾロ', 6000)], [f('OP01-001', 'L', 'ロロノア・ゾロ', 8000, 'パラレル')]), yuyu), 'OP01-001 パラレル')
  assert.equal(x.length, 1)
  assert.deepEqual([x[0].buy, x[0].sell, x[0].offers.length, x[0].color, x[0].rarity], [6000, 8000, 3, '赤', 'L'])
})
test('確かでないものは組にしない', () => {
  // 同じ番号のSPが2枚ある店がある
  assert.equal(cards(cloud([o('OP01-001', 'SP', 'ゾロ', 100, '絵A'), o('OP01-001', 'SP', 'ゾロ', 900, '絵B')], [f('OP01-001', 'L', 'ゾロ', 1500, 'スペシャルカード')])).length, 3)
  // 種類が違う・決められない
  assert.equal(cards(cloud([o('OP01-001', 'コミパラ', 'ゾロ', 100)], [f('OP01-001', 'L', 'ゾロ', 1500, '海賊団パラレルカード')])).length, 2)
  assert.equal(cards(cloud([o('OP01-001', 'P', 'ゾロ', 100)], [f('OP01-001', 'L', 'ゾロ', 1500, 'パラレル')])).length, 2)
  // 買取が別の店の売値の2倍を超える
  assert.equal(cards(cloud([o('OP01-001', 'L', 'ゾロ', 5000)], [f('OP01-001', 'L', 'ゾロ', 30)])).length, 2)
  // 売値どうしが5倍を超えて違う・フルアート版
  const p = structuredClone(yuyu); p.sets[2].cards[0][4] = 50
  assert.equal(cards(cloud([], [f('P-001', 'P', 'シャンクス', 1380)]), p).filter((x) => x.no === 'P-001').length, 2)
  assert.equal(cards(cloud([o('OP01-001', 'L', 'ゾロ(フルアート/foil)', 100)], [f('OP01-001', 'L', 'ゾロ', 150)])).length, 2)
  // 番号の無いカード
  assert.equal(cards(cloud([o('', '', 'ドン', 100)], [f('', '', 'ドン', 150)])).length, 2)
})
test('店ごとの種類の書き方', () => {
  assert.deepEqual([['otachu', 'SECP', ''], ['otachu', 'P', ''], ['otachu', 'フラシ', ''], ['fullahead', 'SR', 'スーパーパラレル・コミック背景'], ['fullahead', 'R', 'レア仕様'], ['yuyutei', 'P-L', 'パラレル・スーパーパラレル'], ['yuyutei', 'SP', 'パラレル'], ['yuyutei', 'P', '25周年エディション'], ['yuyutei', 'P-SR', '']].map((a) => kindOf(...a)),
    ['para', '', '', 'super', '', 'super', 'sp', '', ''])
})
test('前回との差と期間ごとの値動き', () => {
  const d = cloud([o('OP01-001', 'L', 'ゾロ', 800)], [f('OP01-001', 'L', 'ゾロ', 900)])
  Object.assign(d.shops.otachu, { at: '2027-02-10T07:00+09:00', since: '2027-01-01T22:00+09:00', past: { 'OP01-001|L|ゾロ|': [['2027-01-05', 1, null], ['2027-01-20', 500, null], ['2027-02-01', 600, null], ['2027-02-01', 700, null]] } })
  const r = cards(d)[0].offers.find((x) => x.shop === 'otachu')
  const last = [{ day: '2027-01-20', from: 500, to: 600 }, { day: '2027-02-01', from: 600, to: 800 }]
  assert.deepEqual(moves(r, 'buy', 31), { from: '2027-01-10', changes: last, diff: 300 })
  assert.deepEqual(moves(r, 'buy'), { from: '2027-01-01', changes: [{ day: '2027-01-05', from: 1, to: 500 }, ...last], diff: 799 }) // 記録を始めた日から
  assert.deepEqual(moves(r, 'buy', 5), { from: '2027-02-05', changes: [], diff: 0 })
  assert.deepEqual(lastMove(r, 'buy'), { diff: 200, day: '2027-02-01' })
  assert.deepEqual([lastMove(r, 'sell'), moves(r, 'sell').changes], [null, []])
  // 売値だけが変わった時は、買取の変化にしない。載っていなかった時は差を出さない
  const y = structuredClone(yuyu); y.past = { 'op01/1': [['2027-01-02', 50, 200]], 'op01/2': [['2027-01-02', null, null]] }
  const [a, b] = cards(y).map((x) => x.offers[0])
  assert.deepEqual([lastMove(a, 'buy'), lastMove(a, 'sell').diff, lastMove(b, 'buy'), moves(b, 'buy').changes.length, moves(b, 'buy').diff], [null, 100, null, 1, 0])
})
test('パックで絞れる', () => {
  assert.deepEqual(search(all, '', [], 'buy', 'op01').map((x) => x.name), [PARA, ZORO])
  assert.deepEqual(search(all, 'ルフィ', [], 'buy', 'op01'), [])
  assert.deepEqual(search(all, '', ['青'], 'buy', 'promo').map((x) => x.name), [SHANKS])
  assert.deepEqual(packs(all), [{ label: 'ブースターパック', packs: [['op02', '[OP02]頂上決戦'], ['op01', '[OP01]ROMANCE DAWN']] }, { label: 'そのほか', packs: [['promo', 'プロモ・限定']] }])
  // 番号は OP13 でも、OP01 の弾で売っている店があればそちらに入れる
  const sp = cards(cloud([['o1', 'OP13-028', 'SP', 'シャンクス', '', 1, null, '', '', 'op13']], [f('OP13-028', 'SR', 'シャンクス', 2, 'スペシャルカード')]))
  assert.deepEqual([sp.length, sp[0].packs], [1, ['op01']])
  assert.equal(pictureUrl('OP17-119'), 'https://www.onepiece-cardgame.com/cardlist/?freewords=OP17-119')
})
test('公式ページの何番目の絵柄か', () => {
  const art = { 'OP01-001': [['', 0, 'op01'], ['p1', 0, 'op01'], ['p2', 0, 'op01'], ['p3', 0, 'op02'], ['p5', 0, 'プレミアムカードコレクション 25周年エディション'], ['r1', 0, 'op02'], ['p4', 1, 'op05']] }
  const at = (rows, title) => { const d = cloud([], rows); d.art = art; const x = cards(d).find((v) => v.name.includes(title)); return x.place && [x.place.at, x.place.sure] }
  const in2 = (row, set) => { row[9] = set; return row }
  assert.deepEqual(at([f('OP01-001', 'L', 'ゾロ', 1)], 'ゾロ'), [[0], true])
  const two = [f('OP01-001', 'L', 'ゾロ', 1, 'パラレル'), f('OP01-001', 'L', 'ゾロ', 9, 'スーパーパラレル・コミック背景')]
  assert.deepEqual([at(two, '(パラレル)'), at(two, 'スーパー')], [[[1], false], [[2], false]])
  // 公式より多くの種類を売っている店があれば、候補だけを出す
  assert.deepEqual(at([...two, f('OP01-001', 'L', 'ゾロ', 9, 'ゴールドスーパーパラレル')], '(パラレル)'), [[1, 2], false])
  assert.deepEqual(at([in2(f('OP01-001', 'L', 'ゾロ', 1, 'スペシャルカード'), 'op05')], 'SP'), [[6], true])
  assert.deepEqual(at([in2(f('OP01-001', 'L', 'ゾロ', 1), 'op02')], 'ゾロ'), [[5], true]) // 再録の通常版
  assert.deepEqual(at([in2(f('OP01-001', 'L', 'ゾロ', 1, 'パラレル'), 'op02')], 'パラレル'), [[3], true])
  assert.deepEqual(at([in2(f('OP01-001', 'L', 'ゾロ', 1, '限定収録・コミック背景・25周年エディション'), 'gss')], '25周年'), [[4], true])
  assert.equal(at([in2(f('OP01-001', 'L', 'ゾロ', 1, 'スタンダードバトル'), 'pretc')], 'バトル'), null)
  assert.equal(at([f('OP01-001', 'L', 'ゾロ', 1, 'アジア版・パラレル')], 'アジア'), null)
  assert.deepEqual([0, 2, 3, 7].map(spot), ['1段目の左', '1段目の右', '2段目の左', '3段目の真ん中'])
})
test('見せ方', () => {
  assert.deepEqual(all.map((x) => stockText(x.offers[0])), ['在庫あり', '売切', '残り2', ''])
  assert.equal(all[3].offers[0].url, 'https://yuyu-tei.jp/buy/opc/card/promo-100/4')
  assert.equal(cards(cloud([], [f('OP01-001', 'L', 'ゾロ', 1)]))[0].offers[0].url, 'https://fullahead-onepiece-cardgame.com/shopdetail/000000000077/')
  assert.equal(all[3].set, 'プロモ [P-001]〜[P-100]')
  assert.equal(when(AT), '1/2 7:10')
  assert.deepEqual(all.map((x) => x.rarity), ['L', 'L', 'SR', 'P'])
})

test('番号は、いろいろな書き方で探せる', () => {
  const list = ['OP01-025', 'OP01-001', 'OP10-025', 'OP17-119', 'OP17-011', 'ST01-001', 'ST11-001', 'EB04-007', 'PRB01-001', 'P-029'].map((no) => ({ no, packs: [no.split('-')[0].toLowerCase()], color: '赤', key: fold(`${no} ${no === 'OP17-119' ? 'ロキ 3周年' : 'ゾロ'}`), buy: 1, sell: 1 }))
  list.push({ no: 'EB04-061', packs: ['op17'], color: '黒', key: fold('EB04-061 ルフィ 25TH'), buy: 1, sell: 1 })
  const at = (q) => search(list, q).map((x) => x.no).sort().join(' ')
  for (const q of ['OP17-119', 'op17119', 'op17 119', 'op 17 119', 'op-17-119', 'ｏｐ１７－１１９', 'OP17ー119', 'op17 ー 119', '17-119', '17 119', '17119', '119', 'ロキ 119', 'op17-119 ロキ', 'op17 3周年', 'ロキ op17']) assert.equal(at(q), 'OP17-119', q)
  for (const q of ['op1-25', 'op01 25', 'OP01-025', 'op1 025', '1-25']) assert.equal(at(q), 'OP01-025', q)
  for (const [q, want] of [['op1', 'OP01-001 OP01-025'], ['op17', 'EB04-061 OP17-011 OP17-119'], ['OP-17', 'EB04-061 OP17-011 OP17-119'], ['op171', 'OP17-119'], ['op170', 'OP17-011'], ['op17-0', 'OP17-011'],
    ['op17-', 'EB04-061 OP17-011 OP17-119'], ['25', 'OP01-025 OP10-025'], ['st1-1', 'ST01-001'], ['eb4-7', 'EB04-007'], ['prb1', 'PRB01-001'], ['p-29', 'P-029'], ['p29', 'P-029'], ['P029', 'P-029'], ['25th', 'EB04-061'], ['op17 黒', 'EB04-061'], ['op99', '']]) assert.equal(at(q), want, q)
})

test('番号は選択肢からも選べる', () => {
  const c = (no, name, ...packs) => ({ no, name, packs, color: '赤', key: fold(`${no} ${name}`), buy: 1, sell: 1 })
  const list = [c('OP17-119', 'ロキ(パラレル)', 'op17'), c('OP17-119', 'ロキ', 'op18'), c('OP17-119', 'ロキ', 'op17'), c('OP17-002', 'エース', 'op17'), c('EB04-007', 'ゾロ(SP)', 'op17'), c('OP05-119', 'ルフィ', 'op05'), c('P-029', 'ナミ', 'promo'), c('', 'ドン!!カード', 'don')]
  const any = numberChoices(list), op17 = numberChoices(list, 'op17'), at = (...a) => search(list, '', [], 'no', ...a).map((x) => x.no)
  assert.deepEqual(any, [{ label: '', list: [['002', '002番'], ['007', '007番'], ['029', '029番'], ['119', '119番']] }])
  assert.deepEqual(op17, [{ label: 'この弾の番号', list: [['OP17-002', 'OP17-002 エース'], ['OP17-119', 'OP17-119 ロキ']] }, { label: 'ほかの番号（SPなど）', list: [['EB04-007', 'EB04-007 ゾロ']] }])
  assert.deepEqual(numberChoices(list, 'promo')[0].list, [['P-029', 'P-029 ナミ']])
  assert.deepEqual(numberChoices(list, 'don'), [])
  assert.deepEqual(at('', '119'), ['OP05-119', 'OP17-119', 'OP17-119', 'OP17-119'])
  assert.deepEqual(at('op17', 'OP17-119'), ['OP17-119', 'OP17-119', 'OP17-119']) // 別のパックの同じ番号も出す
  assert.deepEqual([keepNumber('119', op17), keepNumber('OP17-119', any), keepNumber('OP17-002', numberChoices(list, 'op05')), keepNumber('', any), keepNumber('119', [])], ['OP17-119', '119', '', '', ''])
})

test('画面の版の番号がそろっている（ずれると、古い画面が残る）', () => {
  const read = (f) => readFileSync(new URL(`../docs/${f}`, import.meta.url), 'utf8'), html = read('index.html')
  const found = [read('sw.js').match(/'page-(\d+)'/), html.match(/prices\.js\?v=(\d+)/), html.match(/const VERSION = (\d+)/)].map((m) => m?.[1])
  assert.ok(found[0])
  assert.deepEqual(found, [found[0], found[0], found[0]])
})

test('名前で探すと、カード名が合うものだけ出る', () => {
  const set = (id, name, cards) => ({ id, name, at: '2027-01-01T20:00+09:00', cards }), c = (id, no, rarity, name) => [id, no, rarity, name, 100, '1', 50]
  const list = cards({ v: 1, at: '2027-01-01T20:00+09:00', colors: {}, sets: [
    set('st18', '[ST18]紫 モンキー・D・ルフィ', [c('1', 'ST18-005', 'C', 'モンキー・D・ルフィ'), c('2', 'ST18-004', 'SP', 'ゾロ十郎(SP)'), c('3', 'ST18-004', 'C', 'ゾロ十郎(ルフィ太郎絵柄)')]),
    set('op04', '[OP04]謀略の王国', [c('1', 'OP04-070', 'C', 'Mr.1(ダズ・ボーネス)'), c('2', 'OP04-019', 'L', 'ドンキホーテ・ドフラミンゴ(パラレル)'), c('3', '', '', '【宅配便のみ】ルフィのデッキ 未開封'), c('4', 'OP04-099', 'C', 'SPスモーカー')]),
    set('don', 'ドン!!カード', [c('1', '', '', 'ドン!!カード(ルフィ)(金枠)'), c('2', '', '', 'ドン!!カード(ナミ)')]),
  ] }), at = (q, pack = '') => search(list, q, [], 'no', pack).map((x) => x.name.replace(/[(（].*$/, '') + (x.no ? '' : x.name.replace(/^[^(（]*/, '')))
  const LUFFY = 'モンキー・D・ルフィ', ZORO = 'ゾロ十郎'
  assert.deepEqual(at('ルフィ'), [LUFFY])
  assert.deepEqual(at('ゾロ'), [ZORO, ZORO])
  assert.deepEqual(at('ゾロ SP'), [ZORO])
  assert.deepEqual(at('スモーカー SP'), []) // 名前に SP を含むカードがあっても、SP はレアリティとして見る
  assert.deepEqual(at('ゾロ C'), [ZORO])
  assert.deepEqual(at('ドフラミンゴ L').length, 1)
  assert.deepEqual(at('ドフラミンゴ パラレル'), ['ドンキホーテ・ドフラミンゴ'])
  assert.deepEqual(at('謀略の王国').length, 4) // カード名に無い言葉は、パック名からも探す
  assert.equal(at('ダズ').length, 1)
  for (const q of ['ドン ルフィ', 'ドン!! ルフィ', 'ドン!!カード ルフィ', 'ルフィ 金枠']) assert.deepEqual(at(q), ['ドン!!カード(ルフィ)(金枠)'], q)
  assert.deepEqual(at('ルフィ', 'don'), ['ドン!!カード(ルフィ)(金枠)'])
  assert.deepEqual(at('ルフィ', 'op04'), [])
  assert.deepEqual(at('ルフィ 未開封'), ['【宅配便のみ】ルフィのデッキ 未開封'])
})

// node --test tests/prices.test.mjs
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { test } from 'node:test'
import { cards, search, shopUrl, stockText, unlock, when } from '../docs/prices.js'

const KEY = 'ab'.repeat(32), AT = '2027-01-02T07:10+09:00'
const data = {
  at: AT, colors: { 'OP01-001': '赤', 'OP02-002': '赤/緑', 'P-001': '青' },
  sets: [{ id: 'op01', name: '[OP01]ROMANCE DAWN', at: AT, cards: [['1', 'OP01-001', 'L', 'ロロノア・ゾロ', 300, '◯', 50], ['2', 'OP01-001', 'P-L', 'ロロノア・ゾロ(パラレル)', 9000, '×', 5000]] },
    { id: 'op02', name: '[OP02]頂上決戦', at: AT, cards: [['3', 'OP02-002', 'SR', 'モンキー・D・ルフィ', 800, '2', null]] },
    { id: 'promo-100', name: '[P-001]〜[P-100]', at: AT, cards: [['4', 'P-001', 'P', '赤髪のシャンクス', null, '', 70]] }],
}
const all = cards(data), ids = (...a) => search(all, ...a).map((x) => x.id)

test('Python で暗号化したものを開ける。違う鍵では開けない', async () => {
  const out = execFileSync('python3', ['-c', 'import sys,json,prices; sys.stdout.buffer.write(prices.lock(json.load(sys.stdin),sys.argv[1]))', KEY], { input: JSON.stringify(data), cwd: new URL('..', import.meta.url) })
  const bytes = new Uint8Array(out)
  assert.deepEqual(await unlock(bytes, KEY), data)
  await assert.rejects(unlock(bytes, 'cd'.repeat(32)), /鍵が違う/)
})
test('名前・番号・色で探せる', () => {
  assert.deepEqual(ids('ぞろ'), ['2', '1'])
  assert.deepEqual(ids('ゾロ パラレル'), ['2'])
  assert.deepEqual(ids('ｏｐ０１００１', [], 'low'), ['1', '2'])
  assert.deepEqual(ids('OP02-002'), ['3'])
  assert.deepEqual(ids('モンキーDルフィ'), ['3'])
  assert.deepEqual(ids('', ['赤', '緑']), ['3'])
  assert.deepEqual(ids('赤'), ['2', '3', '1', '4']) // 色が赤か、名前に赤が入る
  assert.deepEqual(ids('青色'), ['4'])
  assert.deepEqual(ids(''), [])
  assert.deepEqual(ids('・'), [])
  assert.deepEqual(ids('赤', [], 'buy'), ['2', '4', '1', '3'])
})
test('見せ方', () => {
  assert.deepEqual(all.map(stockText), ['在庫あり', '売り切れ', '残り2', ''])
  assert.equal(shopUrl(all[3]), 'https://yuyu-tei.jp/buy/opc/card/promo-100/4')
  assert.equal(all[3].set, 'プロモ [P-001]〜[P-100]')
  assert.equal(when(AT), '1/2 7:10')
})

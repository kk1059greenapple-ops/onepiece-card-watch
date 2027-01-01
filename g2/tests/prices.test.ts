import { getTextWidth } from '@evenrealities/pretext'
import { execFileSync } from 'node:child_process'
import { describe, expect, it, vi } from 'vitest'
import { cards, unlock, type Card, type Data } from '../../docs/prices.js'
import { App, BODY_WIDTH, LINES, ROWS, ROW_WIDTH, type Input, type Screen } from '../src/app'
import { keyFrom, unlockPlain } from '../src/store'

const KEY = 'ab'.repeat(32), AT = '2027-02-10T07:10+09:00', NOW = Date.parse('2027-02-10T12:00+09:00')
const row = (id: number, name = 'シャンクス') => [String(id), `OP01-${String(id).padStart(3, '0')}`, 'SR', name, 1000 + id, '3', 100 + id]
const data = {
  v: 1, at: AT, since: '2027-01-01T22:00+09:00', past: { 'op01/1': [['2027-02-01', 300, 1001]] },
  colors: Object.fromEntries(Array.from({ length: 20 }, (_, i) => [`OP01-${String(i + 1).padStart(3, '0')}`, i % 2 ? '赤' : '青'])),
  sets: [{ id: 'op01', name: '[OP01]ROMANCE DAWN', at: AT, cards: Array.from({ length: 20 }, (_, i) => row(i + 1, i ? `${'とても長い名前の'.repeat(6)}${i}` : 'シャンクス')) },
    { id: 'don', name: 'ドン!!カード', at: AT, cards: [['9', '', '', 'ドン!!カード(赤)', 50, '×', null]] }],
}
const all = cards(data as Data)

const q = (text: string) => ({ title: text, text })
async function make(prices: () => Promise<Card[]> = async () => all, key = true) {
  const shown: Screen[] = [], exit = vi.fn(), now = { t: NOW }
  const app = new App({ read: async () => ({ products: {}, lotteries: {}, fails: {} }), prices, hasKey: () => key, version: '0', now: () => now.t, exit, draw: (s) => shown.push(s) })
  await app.load()
  const wait = () => new Promise((r) => setTimeout(r))
  const last = () => shown.at(-1)! as { kind: string; title: string; items: string[]; cursor: number; body: string; text: string }
  return { app, exit, last, now, wait, go: async (...x: Input[]) => { for (const i of x) { app.input(i); await wait() } } }
}

describe('相場', () => {
  it('パック → 色 → カード → 価格と進み、同じ道を戻る', async () => {
    const t = await make()
    expect(t.last().items[0]).toContain('カードの相場')
    await t.go('press')
    expect(t.last().items).toEqual(['スマホで検索する', '番号で選ぶ', 'ブースターパック  1', 'そのほか  1'])
    expect(t.last().cursor).toBe(1)
    await t.go('next', 'press', 'press')
    expect(t.last().items).toEqual(['すべて  20枚', '赤  10枚', '青  10枚'])
    await t.go('next', 'next', 'press')
    expect(t.last().title).toBe('青 [OP01]ROMANCE DAWN  1/2')
    expect(t.last().items).toHaveLength(ROWS)
    expect(t.last().items.every((x) => getTextWidth(x) <= ROW_WIDTH)).toBe(true)
    await t.go('prev', 'press') // 買取が一番安い、最後のカード
    expect(t.last()).toMatchObject({ kind: 'page', title: '青 [OP01]ROMANCE DAWN  10/10' })
    expect(t.last().body.split('\n')).toEqual(['シャンクス', 'OP01-001 SR 青 [OP01]ROMANCE DAWN', '買取 101円  遊々亭 2/10（2/1に-199円）', '売値 1,001円  遊々亭 残り3', '1/1から  遊々亭の買取 -199円'])
    await t.go('next')
    expect(t.last().title).toContain('10/10')
    await t.go('prev')
    expect(t.last().title).toContain('9/10')
    expect(t.last().body.split('\n').length).toBeLessThanOrEqual(LINES)
    expect(t.last().body.split('\n').every((x) => getTextWidth(x) <= BODY_WIDTH)).toBe(true)
    await t.go('back', 'back', 'back', 'back')
    expect(t.last().title).toContain('カードの相場')
    await t.go('back')
    expect(t.last()).toMatchObject({ kind: 'grid', cursor: 0 })
    expect(t.exit).not.toHaveBeenCalled()
  })
  it('メガネだけで、番号から選べる', async () => {
    const t = await make()
    await t.go('press', 'press')
    expect(t.last().items).toEqual(['OP  ブースターパック'])
    await t.go('press')
    expect(t.last().items).toEqual(['[OP01]ROMANCE DAWN'])
    await t.go('press')
    expect(t.last().items).toEqual(['OP01-001〜010  10枚', 'OP01-011〜020  10枚'])
    await t.go('next', 'press')
    expect(t.last().items[0]).toMatch(/^OP01-011  買111 売1,011 /)
    await t.go('press')
    expect(t.last().body).toContain('OP01-011 SR')
    await t.go('back', 'back', 'back', 'back', 'back')
    expect(t.last()).toMatchObject({ cursor: 1 })
    expect(t.last().items[1]).toBe('番号で選ぶ')
    await t.app.openPrices(q('op1 20'))
    expect(t.last().items[0]).toContain('買120')
    expect(t.last().items).toHaveLength(1)
  })
  it('スマホ側で選んだ番号やパックが、メガネに出る', async () => {
    const t = await make()
    await t.app.openPrices({ title: 'OP01-020', text: '', pack: 'op01', no: 'OP01-020' })
    expect(t.last()).toMatchObject({ kind: 'grid', title: '「OP01-020」' })
    expect(t.last().items).toHaveLength(1)
    await t.go('back')
    expect(t.last().items[0]).toBe('スマホの検索「OP01-020」  1件')
    await t.app.openPrices({ title: 'ドン!!カード', text: '', pack: 'don', no: '' })
    expect(t.last().items).toHaveLength(1)
  })
  it('番号で選ぶと、別のパックの同じ番号も出る', async () => {
    const other = (id: string, no: string) => ({ id, name: `[${id.toUpperCase()}]別`, at: AT, cards: [['1', no, 'SR', 'シャンクス(箔押し)', 90000, '1', 50000]] })
    const more = cards({ ...data, sets: [...data.sets, other('op02', 'OP01-011'), other('promo', 'OP01-012'), other('op03', 'OP03-011')] } as Data)
    const t = await make(async () => more)
    await t.go('press', 'press', 'press', 'next', 'next', 'press', 'next', 'press') // OP03, OP02, OP01 の順
    expect(t.last().title).toBe('OP01-011〜020  1/2')
    expect(t.last().items[0]).toBe('OP01-011  買50,000 売90,000  [OP02]シャンクス(箔押し)')
    expect(t.last().items[1]).toMatch(/^OP01-011  買111 売1,011  とても/)
    expect(t.last().items[2]).toContain('[別]シャンクス')
    expect(t.last().items.join()).not.toContain('OP03')
    await t.go('press')
    expect(t.last().body).toContain('[OP02]別')
  })
  it('プロモも番号から選べる', async () => {
    const promo = { id: 'promo', name: 'プロモ', at: AT, cards: [['1', 'P-029', 'P', 'ナミ', 300, '1', 100], ['2', 'OP01-001', 'L', 'ゾロ', 300, '1', 100]] }
    const t = await make(async () => cards({ ...data, sets: [...data.sets, promo] } as Data))
    await t.go('press', 'press')
    expect(t.last().items).toEqual(['OP  ブースターパック', 'P  プロモ'])
    await t.go('next', 'press')
    expect(t.last().items).toEqual(['P-021〜030  1枚'])
    await t.go('press')
    expect(t.last().items).toEqual(['P-029  買100 売300  ナミ'])
  })
  it('色の分からないパックは、そのままカードへ。買取が無い時は「なし」', async () => {
    const t = await make()
    await t.go('press', 'next', 'next', 'press', 'press')
    expect(t.last().items[0]).toMatch(/^買なし 売50 /)
    await t.go('press')
    expect(t.last().body).toContain('買取 なし\n売値 50円  遊々亭 売切')
  })
  it('スマホの検索は、どの画面からでもメガネに出る', async () => {
    const t = await make()
    await t.app.openPrices(q('シャンクス'))
    expect(t.last()).toMatchObject({ kind: 'grid', title: '「シャンクス」' })
    await t.app.openPrices(q('とても長い'), 2)
    expect(t.last()).toMatchObject({ kind: 'page', title: '「とても長い」  3/19' })
    await t.go('back', 'back')
    expect(t.last().items[0]).toBe('スマホの検索「とても長い」  19件')
    await t.app.openPrices(q('ない名前'))
    expect(t.last().text).toContain('見つかりませんでした')
    await t.go('back')
    expect(t.last().kind).toBe('grid')
  })
  it('鍵が無い時・読めない時・検索していない時の案内', async () => {
    const a = await make(async () => all, false)
    await a.go('press')
    expect(a.last().text).toContain('リンク')
    await a.go('press', 'back')
    expect(a.last().kind).toBe('grid')
    let ok = false
    const b = await make(async () => { if (!ok) throw new Error('x'); return all })
    await b.go('press')
    expect(b.last().text).toContain('読めませんでした')
    ok = true
    await b.go('press')
    expect(b.last().items).toHaveLength(4)
    await b.go('prev', 'press')
    expect(b.last().text).toContain('番号を選んで')
  })
  it('読むのは1回だけ。1時間たったら読み直し、失敗したら前の価格を使う', async () => {
    const read = vi.fn(async () => all), t = await make(read)
    await t.go('press', 'back', 'press', 'back')
    expect(read).toHaveBeenCalledTimes(1)
    t.now.t += 3_700_000
    read.mockRejectedValue(new Error('x'))
    await t.go('press')
    expect(read).toHaveBeenCalledTimes(2)
    expect(t.last().items).toHaveLength(4)
  })
  it('読んでいる間に戻ったら、後から勝手に出ない', async () => {
    let done = (_: Card[]) => {}
    const t = await make(() => new Promise((r) => { done = r }))
    await t.go('press', 'back')
    done(all)
    await t.wait()
    expect(t.last()).toMatchObject({ kind: 'grid', cursor: 0 })
    expect(t.last().items[0]).toContain('カードの相場')
  })
})

describe('鍵', () => {
  it('リンクでも鍵だけでも受け取り、違うものは断る', () => {
    expect([`https://x/#k=${KEY}`, ` ${KEY}\n`, `https://x/#k=${KEY}0`, 'https://x/', ''].map(keyFrom)).toEqual([KEY, KEY, null, null, null])
  })
  it('暗号の機能が無い画面でも、同じように開ける', async () => {
    const out = new Uint8Array(execFileSync('python3', ['-B', '-c', 'import sys,json,prices; sys.stdout.buffer.write(prices.lock(json.load(sys.stdin),sys.argv[1]))', KEY], { input: JSON.stringify(data), cwd: new URL('../..', import.meta.url).pathname }))
    expect(await unlockPlain(out, KEY)).toEqual(data)
    expect(await unlock(out, KEY)).toEqual(data)
    await expect(unlockPlain(out, 'cd'.repeat(32))).rejects.toThrow('鍵が違う')
  })
})

import { getTextWidth } from '@evenrealities/pretext'
import { describe, expect, it, vi } from 'vitest'
import type { Card } from '../../docs/prices.js'
import { App, BODY_WIDTH, LINES, ROWS, ROW_WIDTH, type Screen } from '../src/app'
import { checked, compact, plain, shelves, todayJst, wrap, type Lottery, type State } from '../src/data'

const lot = (title: string, start: string | null, end: string | null): Lottery => ({ title, period: '近日公開', start, end, url: 'https://p-bandai.jp/item/1/' })
const state = (o: Partial<State> = {}): State => ({
  products: {
    a: { title: 'ブースターパック 応答せよ、世界【OP-19】', release: '2027-02-27' }, b: { title: 'エクストラブースター EAST BLUE【EB-06】', release: '2027-01-30' },
    c: { title: '古い商品', release: '2026-12-31' }, d: { title: 'オフィシャルプレイマット -ナミ&ロビン-', release: null },
  },
  lotteries: { 1: lot('終わった', '2026-11-01', '2026-11-05'), 2: lot('先の', '2027-01-20', '2027-01-25'), 3: lot('今の【EB-06】抽選販売', '2026-12-30', '2027-01-02'), 4: lot('不明の', null, null) },
  fails: {}, checked_at: '2027-01-01T21:38+09:00',
  notices: [{ at: '2027-01-01T08:07+09:00', text: '📢 公式のお知らせ\n古い方\nhttps://e/1' }, { at: '2027-01-01T21:38+09:00', text: '🗓️ 予定が載りました\n新しい方\n応募ページ：https://e/2' }],
  news: [{ title: 'お知らせA', date: '2026-12-24', url: 'https://e/3' }], ...o,
})
const NOW = Date.parse('2027-01-01T22:00+09:00')
async function make(read = async () => state(), prices: () => Promise<Card[]> = async () => [], hasKey = false) {
  const shown: Screen[] = [], exit = vi.fn()
  const app = new App({ prices, hasKey: () => hasKey, read, version: '0', now: () => NOW, exit, draw: (s) => shown.push(s) })
  await app.load()
  const now = () => shown.at(-1)!
  const go = (...x: Parameters<App['input']>[0][]) => x.forEach((i) => app.input(i))
  app.input('next') // 一番上は相場。見張りのテストは抽選から始める
  return { app, exit, now, go, items: () => (now() as Extract<Screen, { kind: 'grid' }>).items, cursor: () => (now() as Extract<Screen, { kind: 'grid' }>).cursor }
}

describe('中身', () => {
  const [l, r, n] = shelves(state(), '2027-01-01')
  it('抽選は受付中・予定・要確認・終了の順', () => {
    expect(l.items.map((x) => x.label.split('  ')[0])).toEqual(['受付中 締切明日', '1/20から', '期間は要確認', '終了'])
    expect(l.note).toBe('受付中1件（締切明日）')
    expect(l.items[2].text).toContain('近日公開')
    expect(shelves(state(), '2027-01-02')[0].note).toContain('締切今日')
    expect(shelves(state(), '2027-01-03')[0].items[0].label).toMatch(/^1\/20から/)
  })
  it('発売予定は近い順、発売済みは出さない', () => {
    expect(r.items.map((x) => x.label)).toEqual(['1/30 あと29日  EB-06 EAST BLUE', '2/27 あと57日  OP-19 応答せよ、世界', '日付なし  オフィシャルプレイマット -ナミ&ロビン-'])
  })
  it('通知は新しい順で、絵文字とリンクを外す', () => {
    expect(n.items[0]).toEqual({ label: '1/1 21:38  抽選予定  新しい方', text: '1/1 21:38\n予定が載りました\n新しい方' })
    const one = (text: string) => shelves(state({ notices: [{ at: '2027-01-01T08:07+09:00', text }] }), '2027-01-01')[2].items[0].label
    expect(one('🚨 今日(1/1)が最終日です\nA【EB-06】')).toBe('1/1 08:07  最終日  EB-06 A')
    expect(one('⚠️ 公式を読めていません\nValueError: x')).toBe('1/1 08:07  公式を読めていません')
    expect(plain('✅ a\nhttps://x\nb 12')).toBe('a\nb 12')
  })
  it('前の形の記録でも開ける。読めない情報元と古さを出す', () => {
    const old = state({ checked_at: undefined, notices: undefined, news: undefined, last_checked: '2027-01-01' })
    expect(shelves(old, '2027-01-01')).toHaveLength(4)
    expect(checked(old, NOW)).toBe('1/1 確認')
    expect(checked(state(), NOW)).toBe('1/1 21:38 確認')
    expect(checked(state(), NOW + 86_400_000)).toContain('古い')
    expect(shelves(state({ fails: { R: 3, S: 2 } }), '2027-01-01')[4].items).toHaveLength(1)
  })
  it('日付は日本時間、行は幅に収まる', () => {
    expect(todayJst(Date.parse('2027-01-01T15:30Z'))).toBe('2027-01-02')
    expect(compact('ブースターパック 神の支配 4 pack set【OP-18】')).toBe('OP-18 神の支配 4 pack set')
    const text = 'あいう abc '.repeat(40)
    const lines = wrap(text, BODY_WIDTH)
    expect(lines.every((x) => getTextWidth(x) <= BODY_WIDTH)).toBe(true)
    expect(lines.join('').replace(/ /g, '')).toBe(text.replace(/ /g, ''))
  })
})

describe('操作', () => {
  it('開いて戻ると、見ていた所に印がある', async () => {
    const t = await make()
    expect(t.items()).toHaveLength(6)
    t.go('next', 'press', 'next', 'press')
    expect(t.now()).toMatchObject({ kind: 'page', title: '発売予定  2/3' })
    t.go('next', 'next', 'back') // 最後の件で止まる
    expect(t.cursor()).toBe(2)
    t.go('back')
    expect(t.cursor()).toBe(2)
    t.go('back')
    expect(t.exit).toHaveBeenCalledOnce()
  })
  it('長い一覧と長い文は、分けて全部見られる', async () => {
    const notices = Array.from({ length: 20 }, (_, i) => ({ at: '2027-01-01T08:07+09:00', text: `📰 記事\n${i} ${'長い題名'.repeat(80)}` }))
    const t = await make(async () => state({ notices }))
    t.go('next', 'next', 'press')
    expect(t.items()).toHaveLength(ROWS)
    expect(t.items().every((x) => getTextWidth(x) <= ROW_WIDTH)).toBe(true)
    t.go(...Array(ROWS).fill('next'))
    expect(t.now()).toMatchObject({ title: '届いた通知  20件  2/3', cursor: 0 })
    t.go('press')
    let body = ''
    for (let i = 0; i < 9 && (t.now() as { title: string }).title.endsWith('10/20'); i++) {
      const p = t.now() as Extract<Screen, { kind: 'page' }>
      expect(p.body.split('\n').length).toBeLessThanOrEqual(LINES)
      body += p.body
      t.go('next')
    }
    expect(body.replace(/\n/g, '').match(/長い題名/g)).toHaveLength(80)
  })
  it('空の一覧・読めない時・読み直し', async () => {
    const t = await make(async () => state({ notices: [] }))
    t.go('next', 'next', 'press')
    expect(t.now()).toMatchObject({ kind: 'message' })
    t.go('press', 'back')
    expect(t.cursor()).toBe(3)
    let ok = false
    const u = await make(async () => { if (!ok) throw new Error('x'); return state() })
    expect((u.now() as { text: string }).text).toContain('読めませんでした')
    ok = true
    u.go('press')
    await new Promise((r) => setTimeout(r))
    expect(u.items()[1]).toContain('抽選')
    ok = false
    u.go('prev', 'press')
    await new Promise((r) => setTimeout(r))
    u.go('back') // 読み直しに失敗しても、前の記録に戻れる
    expect(u.items()[1]).toContain('抽選')
    expect(u.exit).not.toHaveBeenCalled()
  })
})

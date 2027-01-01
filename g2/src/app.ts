// 画面の流れ（メガネの部品には触らないので、そのままテストできる）
// 最初の画面 → 一覧 → 全文。押す＝開く、2回押す＝戻る、なぞる＝選ぶ・続きを読む
import type { Card } from '../../docs/prices.js'
import { PriceView, type Query } from './prices'
import { checked, fit, shelves, todayJst, wrap, type Shelf, type State } from './data'

export type Screen =
  | { kind: 'grid'; title: string; items: string[]; cursor: number }
  | { kind: 'message'; text: string }
  | { kind: 'page'; title: string; body: string; footer: string }
export type Input = 'press' | 'back' | 'next' | 'prev'
export type Io = { read: () => Promise<State>; version: string; now: () => number; draw: (s: Screen) => void; exit: () => void; prices: () => Promise<Card[]>; hasKey: () => boolean }

export const ROWS = 9 // 一覧の1画面の行数
export const LINES = 8 // 全文の1画面の行数
export const ROW_WIDTH = 536
export const BODY_WIDTH = 560
const PRICES = 'カードの相場  買取・売値を調べる'
const RELOAD = '読み直す'

export class App {
  private step: 'loading' | 'error' | 'home' | 'list' | 'page' | 'prices' = 'loading'
  private state: State | null = null
  private all: Shelf[] = []
  private home = 0 // 0 は相場、最後は読み直し、その間が見張りの一覧
  private at = 0
  private page = 0
  private turn = 0 // やめた後に届いた答えを捨てるための番号

  private prices: PriceView

  constructor(private io: Io) {
    this.prices = new PriceView({
      read: io.prices, hasKey: io.hasKey, now: io.now, draw: (s) => this.step === 'prices' && io.draw(s),
      leave: () => { this.home = 0; this.state ? this.showHome() : void this.load() },
    })
  }

  /** スマホで検索した時・選んだ時・鍵を貼った時に呼ぶ。どの画面からでも相場へ移る。 */
  openPrices(query?: Query, only?: number) {
    this.turn++
    this.step = 'prices'
    return this.prices.open(query, only)
  }

  /** スマホ側の一覧にも、メガネと同じものを使う。 */
  cards() { return this.prices.ready() }

  newKey() {
    this.prices.forget()
    return this.openPrices()
  }

  async load() {
    this.step = 'loading'
    this.prices.forget()
    this.prices.preload()
    const t = ++this.turn
    this.io.draw({ kind: 'message', text: '見張りの記録を読んでいます…' })
    try {
      const s = await this.io.read()
      if (t !== this.turn) return
      this.state = s
      this.all = shelves(s, todayJst(this.io.now()))
      this.home = 0
      this.showHome()
    } catch {
      if (t !== this.turn) return
      this.step = 'error'
      this.io.draw({ kind: 'message', text: '記録を読めませんでした。\nスマホの通信を確かめてください\n\n押す：もう一度\n2回押す：戻る' })
    }
  }

  private get shelf() { return this.all[this.home - 1] }

  private showHome() {
    this.step = 'home'
    const items = [PRICES, ...this.all.map((s) => `${s.name}  ${s.note}`), RELOAD].map((x) => fit(x, ROW_WIDTH))
    this.io.draw({ kind: 'grid', title: `ワンピカード  ${checked(this.state!, this.io.now())}  v${this.io.version}`, items, cursor: this.home })
  }

  private showList() {
    this.step = 'list'
    const { name, items } = this.shelf
    const from = Math.floor(this.at / ROWS) * ROWS
    const pages = Math.ceil(items.length / ROWS)
    this.io.draw({
      kind: 'grid', title: `${name}  ${items.length}件${pages > 1 ? `  ${from / ROWS + 1}/${pages}` : ''}`,
      items: items.slice(from, from + ROWS).map((x) => fit(x.label, ROW_WIDTH)), cursor: this.at - from,
    })
  }

  private parts(): string[] {
    const lines = wrap(this.shelf.items[this.at].text, BODY_WIDTH)
    return Array.from({ length: Math.ceil(lines.length / LINES) }, (_, i) => lines.slice(i * LINES, (i + 1) * LINES).join('\n'))
  }

  private showPage() {
    this.step = 'page'
    const { name, items } = this.shelf
    const parts = this.parts()
    this.io.draw({
      kind: 'page', title: `${name}  ${this.at + 1}/${items.length}`, body: parts[this.page],
      footer: `${parts.length > 1 ? `${this.page + 1}/${parts.length}ページ  ` : ''}なぞる：${parts.length > 1 ? '続き・' : ''}前後  2回押す：戻る`,
    })
  }

  input(i: Input) {
    if (this.step === 'prices') return this.prices.input(i)
    if (i === 'back') return this.back()
    const d = i === 'next' ? 1 : -1
    switch (this.step) {
      case 'error':
        return i === 'press' ? void this.load() : undefined
      case 'home': {
        const n = this.all.length + 2
        if (i !== 'press') {
          this.home = (this.home + d + n) % n
          return this.showHome()
        }
        if (this.home === 0) return void this.openPrices()
        if (this.home === n - 1) return void this.load()
        this.at = 0
        if (this.shelf.items.length) return this.showList()
        this.step = 'list'
        return this.io.draw({ kind: 'message', text: `${this.shelf.empty}\n\n2回押す：戻る` })
      }
      case 'list': {
        const n = this.shelf.items.length
        if (!n) return
        if (i === 'press') {
          this.page = 0
          return this.showPage()
        }
        this.at = (this.at + d + n) % n
        return this.showList()
      }
      case 'page': {
        if (i === 'press') return
        if (this.parts()[this.page + d] !== undefined) this.page += d
        else if (this.shelf.items[this.at + d]) {
          this.at += d
          this.page = 0
        } else return
        return this.showPage()
      }
    }
  }

  private back() {
    if (this.step === 'page') return this.showList()
    if (this.step === 'list') return this.showHome()
    if (this.step !== 'home' && this.state) { // 読み直しをやめた時は、前の記録に戻る
      this.turn++
      this.home = Math.min(this.home, this.all.length + 1)
      return this.showHome()
    }
    this.io.exit()
  }
}

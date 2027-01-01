// 相場の画面の流れ：入口 → パックの種類 → パック → 色 → カードの一覧 → 1枚の価格。番号で選ぶ時は、入口 → OPなど → 弾 → 10番ごと。スマホの検索結果からも入る
import { COLORS, SHOPS, lastMove, moves, packs, search, stockText, yen, type Card, type Offer } from '../../docs/prices.js'
import { fit, wrap } from './data'
import { BODY_WIDTH, LINES, ROWS, ROW_WIDTH, type Input, type Screen } from './app'

type List = { title: string; size: number; at: number; label: (i: number) => string; open: (i: number) => List | string; card?: (i: number) => string }
/** スマホ側で入れた・選んだもの。title はメガネに出す名前。 */
export type Query = { title: string; text: string; pack?: string; no?: string }
export type PriceIo = { read: () => Promise<Card[]>; hasKey: () => boolean; draw: (s: Screen) => void; leave: () => void; now: () => number }

const FRESH = 3_600_000 // 1時間たったら、入り直した時に読み直す
const day = (d: string) => `${+d.slice(5, 7)}/${+d.slice(8, 10)}`
const sign = (n: number) => `${n > 0 ? '+' : '-'}${yen(Math.abs(n))}`
const bare = (n: number | null) => (n === null ? 'なし' : n.toLocaleString('ja-JP'))

function side(x: Card, field: 'buy' | 'sell', label: string): string[] {
  const list = x.offers.filter((r) => r[field] !== null).sort((a, b) => (field === 'buy' ? b.buy! - a.buy! : a.sell! - b.sell!))
  const line = (r: Offer) => {
    const m = lastMove(r, field)
    return `${label} ${yen(r[field]!)}  ${SHOPS[r.shop]} ${field === 'buy' ? day(r.date || r.at) : stockText(r)}${m ? `（${day(m.day)}に${sign(m.diff)}）` : ''}`
  }
  return list.length ? list.map(line) : [`${label} なし`]
}

/** 1枚の全文：高く売れる店・安く買える店を先に、3か月の差を最後に。 */
export function detail(x: Card): string {
  const change = x.offers.flatMap((r) => (['buy', 'sell'] as const).flatMap((f) => {
    const m = r[f] === null ? null : moves(r, f, 92)
    return m?.diff ? [`${day(m.from)}から  ${SHOPS[r.shop]}の${f === 'buy' ? '買取' : '売値'} ${sign(m.diff)}`] : []
  }))
  return [x.name, [x.no, x.rarity, x.color, x.set].filter(Boolean).join(' '), ...side(x, 'buy', '買取'), ...side(x, 'sell', '売値'), ...change].join('\n')
}

const cardList = (title: string, list: Card[]): List => ({
  title, size: list.length, at: 0, open: (i) => detail(list[i]),
  label: (i) => `買${bare(list[i].buy)} 売${bare(list[i].sell)}  ${list[i].name} ${list[i].no}`,
})

/** 番号で選ぶ：10番ごとに分け、番号を頭に出す。その弾以外の番号（SPなど）は最後にまとめる。
 * 別のパックに入った同じ番号（箔押しなど高いものがある）も、パックの印を付けて出す。 */
function numberList(title: string, inPack: Card[], pack: string, all: Card[]): List {
  const nos = new Set(inPack.map((x) => x.no)), list = all.filter((x) => (x.no ? nos.has(x.no) : x.packs.includes(pack)))
  const from = (x: Card) => (x.packs.includes(pack) ? '' : /\d/.test(x.packs[0] ?? '') ? `[${x.packs[0].toUpperCase()}]` : '[別]')
  const head = pack === 'promo' ? 'P-' : `${pack.toUpperCase()}-`, sorted = [...list].sort((a, b) => a.no.localeCompare(b.no) || (b.buy ?? 0) - (a.buy ?? 0))
  const tens = new Map<number, Card[]>()
  for (const x of sorted) {
    const k = x.no.startsWith(head) ? Math.floor((+x.no.slice(head.length) - 1) / 10) : Infinity
    tens.set(k, [...(tens.get(k) ?? []), x])
  }
  const rows = [...tens].sort((a, b) => a[0] - b[0]), three = (n: number) => String(n).padStart(3, '0')
  const name = (k: number) => (k === Infinity ? 'ほかの番号' : `${head}${three(k * 10 + 1)}〜${three(k * 10 + 10)}`)
  return {
    title: `${title} 番号`, size: rows.length, at: 0, label: (i) => `${name(rows[i][0])}  ${rows[i][1].length}枚`,
    open: (i) => ({ ...cardList(name(rows[i][0]), rows[i][1]), label: (j) => { const x = rows[i][1][j]; return `${x.no || '番号なし'}  買${bare(x.buy)} 売${bare(x.sell)}  ${from(x)}${x.name}` } }),
  }
}

export class PriceView {
  private cards: Card[] | null = null
  private at = 0
  private stack: List[] = []
  private page = -1 // 0以上なら1枚の全文を見ている
  private note: 'loading' | 'error' | 'key' | 'hint' | null = null
  private turn = 0
  private query: Query = { title: '', text: '' }
  private reading: Promise<Card[]> | null = null

  constructor(private io: PriceIo) {}

  /** 先に読んでおく（入口を開いた時に待たせない）。失敗しても、開いた時にもう一度読む。 */
  preload() {
    if (this.io.hasKey()) void this.ready().catch(() => {})
  }

  forget() {
    this.cards = this.reading = null
  }

  /** 読み終わった相場。1時間以内に読んでいれば、それを使う。 */
  ready(): Promise<Card[]> {
    if (this.cards && this.io.now() - this.at < FRESH) return Promise.resolve(this.cards)
    const before = this.cards
    const mine: Promise<Card[]> = this.reading ??= this.io.read().then((c) => {
      if (this.reading === mine) {
        this.cards = c
        this.at = this.io.now()
        this.reading = null
      }
      return c
    }, (e) => {
      if (this.reading === mine) this.reading = null
      if (before) return before // 読み直せない時は、前に読んだ価格を使う
      throw e
    })
    return mine
  }

  private say(note: NonNullable<PriceView['note']>, text: string) {
    this.note = note
    this.io.draw({ kind: 'message', text })
  }

  /** 相場の入口を開く。query があれば、スマホの検索結果まで進む。only があればその1枚を出す。 */
  async open(query?: Query, only?: number) {
    const t = ++this.turn
    if (query) this.query = query
    if (!this.io.hasKey()) return this.say('key', 'スマホのこのアプリの画面に、\n相場のQRコードのリンクを\n貼ってください（最初の1回だけ）\n\n2回押す：戻る')
    if (!this.cards) this.say('loading', 'カードの相場を読んでいます…\n\n2回押す：戻る')
    let all: Card[]
    try {
      all = await this.ready()
    } catch {
      if (t === this.turn) this.say('error', '相場を読めませんでした。\nスマホの通信か、貼ったリンクを\n確かめてください\n\n押す：もう一度\n2回押す：戻る')
      return
    }
    if (t !== this.turn) return
    this.stack = [this.menu(all)]
    this.page = -1
    if (query?.title) {
      const found = this.stack[0].open(0) as List
      if (found.size) {
        this.stack.push(found)
        if (only !== undefined && only < found.size) {
          found.at = only
          this.page = 0
        }
      } else return this.say('hint', `「${fit(this.query.title, 300)}」は見つかりませんでした\n\n2回押す：戻る`)
    }
    this.show()
  }

  private menu(all: Card[]): List {
    const groups = packs(all), { title, text, pack, no } = this.query, found = title ? search(all, text, [], 'buy', pack, no) : []
    return {
      title: `カードの相場  ${all.length.toLocaleString('ja-JP')}枚`, size: groups.length + 2, at: title ? 0 : 1,
      label: (i) => (i > 1 ? `${groups[i - 2].label}  ${groups[i - 2].packs.length}` : i ? '番号で選ぶ' : title ? `スマホの検索「${title}」  ${found.length}件` : 'スマホで検索する'),
      open: (i) => (i > 1 ? this.packList(all, groups[i - 2]) : i ? this.kindList(all) : cardList(`「${title}」`, found)),
    }
  }

  /** 番号で選ぶ：OP・EB・PRB・ST・P → 弾 → 10番ごと → カード。 */
  private kindList(all: Card[]): List {
    const kinds = packs(all).filter((g) => /\d/.test(g.packs[0][0])), promo = all.filter((x) => x.no.startsWith('P-'))
    return {
      title: '番号で選ぶ', size: kinds.length + (promo.length ? 1 : 0), at: 0,
      label: (i) => (kinds[i] ? `${kinds[i].packs[0][0].replace(/\d/g, '').toUpperCase()}  ${kinds[i].label}` : 'P  プロモ'),
      open: (i) => {
        if (!kinds[i]) return numberList('プロモ', promo, 'promo', all)
        const sets = kinds[i].packs
        return { title: `番号で選ぶ  ${kinds[i].label}`, size: sets.length, at: 0, label: (k) => sets[k][1], open: (k) => numberList(sets[k][1], search(all, '', [], 'buy', sets[k][0]), sets[k][0], all) }
      },
    }
  }

  private packList(all: Card[], g: { label: string; packs: [string, string][] }): List {
    return { title: g.label, size: g.packs.length, at: 0, label: (i) => g.packs[i][1], open: (i) => this.colorList(search(all, '', [], 'buy', g.packs[i][0]), g.packs[i][1]) }
  }

  private colorList(list: Card[], name: string): List {
    const colors = COLORS.map((c) => [c, list.filter((x) => x.color.includes(c))] as const).filter(([, l]) => l.length)
    if (colors.length < 2) return cardList(name, list)
    return {
      title: name, size: colors.length + 1, at: 0, label: (i) => (i ? `${colors[i - 1][0]}  ${colors[i - 1][1].length}枚` : `すべて  ${list.length}枚`),
      open: (i) => (i ? cardList(`${colors[i - 1][0]} ${name}`, colors[i - 1][1]) : cardList(name, list)),
    }
  }

  private get top() { return this.stack.at(-1)! }

  private parts(): string[] {
    const lines = wrap(this.top.open(this.top.at) as string, BODY_WIDTH)
    return Array.from({ length: Math.ceil(lines.length / LINES) }, (_, i) => lines.slice(i * LINES, (i + 1) * LINES).join('\n'))
  }

  private show() {
    this.note = null
    const { title, size, at, label } = this.top
    if (this.page >= 0) {
      const parts = this.parts()
      return this.io.draw({
        kind: 'page', title: `${fit(title, 380)}  ${at + 1}/${size}`, body: parts[this.page],
        footer: `${parts.length > 1 ? `${this.page + 1}/${parts.length}ページ  ` : ''}なぞる：${parts.length > 1 ? '続き・' : ''}前後  2回押す：戻る`,
      })
    }
    const from = Math.floor(at / ROWS) * ROWS, pages = Math.ceil(size / ROWS)
    this.io.draw({
      kind: 'grid', title: `${fit(title, 400)}${pages > 1 ? `  ${from / ROWS + 1}/${pages}` : ''}`, cursor: at - from,
      items: Array.from({ length: Math.min(ROWS, size - from) }, (_, i) => fit(label(from + i), ROW_WIDTH)),
    })
  }

  input(i: Input) {
    if (i === 'back') return this.back()
    if (this.note) return this.note === 'error' && i === 'press' ? void this.open() : undefined
    const list = this.top, d = i === 'next' ? 1 : -1
    if (this.page >= 0) {
      if (i === 'press') return
      if (this.parts()[this.page + d] !== undefined) this.page += d
      else if (list.at + d >= 0 && list.at + d < list.size) {
        list.at += d
        this.page = 0
      } else return
      return this.show()
    }
    if (i !== 'press') {
      list.at = (list.at + d + list.size) % list.size
      return this.show()
    }
    if (this.stack.length === 1 && list.at === 0 && !this.query.title) {
      return this.say('hint', 'スマホのこのアプリの画面で、\n名前を入れるか、番号を選んでください。\n結果がここに出ます\n\n2回押す：戻る')
    }
    const next = list.open(list.at)
    if (typeof next === 'string') this.page = 0
    else if (next.size) this.stack.push(next)
    else return this.say('hint', '見つかりませんでした\n\n2回押す：戻る')
    this.show()
  }

  private back() {
    if (this.note === 'hint') return this.show()
    if (this.note) {
      this.turn++
      return this.io.leave()
    }
    if (this.page >= 0) this.page = -1
    else {
      this.stack.pop()
      if (!this.stack.length) return this.io.leave()
    }
    this.show()
  }
}

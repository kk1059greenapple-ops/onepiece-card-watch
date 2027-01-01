// 見張りの記録（state/state.json）を読んで、メガネに出す一覧に直す
import { getTextWidth, pxTruncate } from '@evenrealities/pretext'

export type Lottery = { title: string; period: string; start: string | null; end: string | null; url: string }
/** checked_at・notices・news は 2027-01-01 から記録がある。 */
export type State = {
  products: Record<string, { title: string; release: string | null }>
  lotteries: Record<string, Lottery>
  fails: Record<string, number>
  last_checked?: string
  checked_at?: string
  notices?: { at: string; text: string }[]
  news?: { title: string; date: string; url: string }[]
}
/** label は一覧の1行、text は開いた時の全文。 */
export type Item = { label: string; text: string }
export type Shelf = { name: string; note: string; items: Item[]; empty: string }

const URL_STATE: string = import.meta.env.VITE_STATE ?? 'https://raw.githubusercontent.com/kk1059greenapple-ops/onepiece-card-watch/main/state/state.json'

export async function read(): Promise<State> {
  const r = await fetch(URL_STATE, { cache: 'no-store', signal: AbortSignal.timeout(20_000) })
  if (!r.ok) throw new Error(`HTTP ${r.status}`)
  const s = (await r.json()) as State
  if (!s.products || !s.lotteries) throw new Error('記録の形が違います')
  return s
}

const WEEK = '日月火水木金土'
export const todayJst = (now = Date.now()) => new Date(now + 9 * 3_600_000).toISOString().slice(0, 10)
const left = (day: string, today: string) => Math.round((Date.parse(day) - Date.parse(today)) / 86_400_000)
const short = (day: string) => `${+day.slice(5, 7)}/${+day.slice(8, 10)}`
const long = (day: string) => `${day.slice(0, 4)}/${short(day)}(${WEEK[new Date(`${day}T00:00:00Z`).getUTCDay()]})`
const rest = (n: number) => (n === 0 ? '今日' : n === 1 ? '明日' : `あと${n}日`)
/** 記録の時刻はいつも日本時間。 */
const time = (at: string) => `${short(at)} ${at.slice(11, 16)}`

/** 一覧では後ろが切れるので、型番（EB-06 など）を頭に出す。 */
export function compact(title: string): string {
  const m = title.match(/【([A-Z]+-?\d+)】/)
  const body = title.replace(/【[A-Z]+-?\d+】/, ' ').replace(/^(ONE PIECEカードゲーム|プレミアムエクストラブースター|エクストラブースター|ブースターパック|スタートデッキ|オフィシャル|リミテッド)\s*/, '').replace(/\s+/g, ' ').trim()
  return m ? `${m[1]} ${body}` : title
}
/** メガネの文字に無い絵文字とリンクを外す。 */
export const plain = (text: string) => text.split('\n').filter((l) => !/^(応募ページ：)?https?:\/\//.test(l))
  .join('\n').replace(/[\p{Extended_Pictographic}\u{FE0F}]\s*/gu, '').trim()

const shop = (url: string) => (/^https:\/\/p-bandai\.jp\//.test(url) ? 'プレミアムバンダイ' : url.replace(/^https?:\/\/([^/]+).*$/, '$1'))

function lotteries(s: State, today: string): Shelf {
  const all = Object.values(s.lotteries).map((l) => {
    const phase = !l.start || !l.end ? 2 : l.end < today ? 3 : l.start <= today ? 0 : 1
    return { l, phase }
  })
  const key = (x: (typeof all)[number]) => (x.phase === 1 ? x.l.start! : x.l.end ?? '')
  all.sort((a, b) => a.phase - b.phase || (a.phase === 3 ? key(b).localeCompare(key(a)) : key(a).localeCompare(key(b))))
  const items = all.map(({ l, phase }) => {
    const state = phase === 0 ? `受付中 締切${rest(left(l.end!, today))}` : phase === 1 ? `${short(l.start!)}から` : phase === 2 ? '期間は要確認' : '終了'
    const period = phase === 2 ? `${l.period || '記載なし'}\n（自動で読めないため、応募ページで確認）` : `${long(l.start!)} 〜 ${long(l.end!)}`
    return {
      label: `${state}  ${compact(l.title)}`,
      text: `${l.title}\n\n${phase === 0 ? `受付中（締切は${rest(left(l.end!, today))}）` : phase === 1 ? `受付前（始まりは${rest(left(l.start!, today))}）` : phase === 2 ? '' : '受付は終わりました'}\n応募期間：${period}\n応募先：${shop(l.url)}${phase === 3 ? '' : '\n応募はスマホで。リンクはLINEの通知にあります'}`.replace(/\n{3,}/g, '\n\n'),
    }
  })
  const n = (p: number) => all.filter((x) => x.phase === p).length
  const open = all.find((x) => x.phase === 0)
  const note = open ? `受付中${n(0)}件（締切${rest(left(open.l.end!, today))}）` : n(1) ? `予定${n(1)}件` : n(2) ? `要確認${n(2)}件` : '受付中なし'
  return { name: '抽選・受注', note, items, empty: '抽選・受注の案内はありません' }
}

function releases(s: State, today: string): Shelf {
  const all = Object.values(s.products)
  const coming = all.filter((p) => p.release && p.release >= today).sort((a, b) => a.release!.localeCompare(b.release!))
  const items = coming.map((p) => ({
    label: `${short(p.release!)} ${rest(left(p.release!, today))}  ${compact(p.title)}`,
    text: `${p.title}\n\n発売日：${long(p.release!)}\n${rest(left(p.release!, today))}`,
  }))
  const undated = all.filter((p) => !p.release)
    .map((p) => ({ label: `日付なし  ${compact(p.title)}`, text: `${p.title}\n\n公式の商品一覧に、発売日が載っていません。` }))
  return { name: '発売予定', note: coming.length ? `次は${short(coming[0].release!)} ${compact(coming[0].title)}` : '日付の決まったものなし', items: [...items, ...undated], empty: '発売予定はありません' }
}

/** 通知の頭の絵文字（watch.py）→ 一覧に出す種類。ここに無いものは、1行目をそのまま出す。 */
const KINDS: [string, string][] = [['🚨', '最終日'], ['⏰', '締切前日'], ['🎯', '抽選'], ['🗓', '抽選予定'], ['🆕', '新商品'], ['📅', '発売日'], ['📢', '公式'], ['📰', '記事']]

function notices(s: State): Shelf {
  const items = [...(s.notices ?? [])].reverse().map((n) => {
    const text = plain(n.text)
    const [head, body] = text.split('\n')
    const kind = KINDS.find(([mark]) => n.text.startsWith(mark))?.[1]
    return { label: `${time(n.at)}  ${kind && body ? `${kind}  ${compact(body)}` : head}`, text: `${time(n.at)}\n${text}` }
  })
  return { name: '届いた通知', note: items.length ? `${items.length}件` : 'まだなし', items, empty: 'まだ通知はありません。\n新しい動きがあると、LINEと同じ内容がここに残ります' }
}

function news(s: State): Shelf {
  const items = (s.news ?? []).map((n) => ({ label: `${n.date ? `${short(n.date)}  ` : ''}${n.title}`, text: `${n.date ? `${long(n.date)}\n` : ''}${n.title}` }))
  return { name: '公式のお知らせ', note: items.length ? `${items.length}件` : 'まだなし', items, empty: 'お知らせの記録がまだありません' }
}

export function shelves(s: State, today: string): Shelf[] {
  const bad = Object.entries(s.fails ?? {}).filter(([, n]) => n >= 3)
  return [lotteries(s, today), releases(s, today), notices(s), news(s),
    ...(bad.length ? [{ name: '読めていない情報元', note: `${bad.length}件`, items: bad.map(([k, n]) => ({ label: k, text: `${k}\n\n${n}回続けて読めていません。\nこの間の情報は届きません。` })), empty: '' }] : [])]
}

/** 最後に見張った時刻。1日以上たっていたら止まっているかもしれないと書く。 */
export function checked(s: State, now = Date.now()): string {
  if (!s.checked_at) return s.last_checked ? `${short(s.last_checked)} 確認` : ''
  return `${time(s.checked_at)} 確認${now - Date.parse(s.checked_at) > 86_400_000 ? '（古い）' : ''}`
}

export const fit = (text: string, width: number) => pxTruncate(text.replace(/\s*\n\s*/g, ' '), width)

/** メガネの字の幅で行に分ける。 */
export function wrap(text: string, width: number): string[] {
  return text.split('\n').flatMap((line) => {
    const out: string[] = []
    let cur = ''
    for (const c of line) {
      if (cur && getTextWidth(cur + c) > width) {
        out.push(cur)
        cur = c === ' ' ? '' : c
      } else cur += c
    }
    return [...out, cur]
  })
}

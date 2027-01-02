// 暗号化した価格を開いて、名前・番号・色で探す（画面には触らない。メガネのアプリからも使う）
const utf8 = new TextEncoder()
const DAMAGED = '鍵が違うか、中身が壊れています'

/** prices.py の lock() の逆。 */
export async function unlock(data, key) {
  const { subtle } = crypto
  const body = data.slice(0, -32), tag = data.slice(-32)
  const macKey = await subtle.importKey('raw', await subtle.digest('SHA-256', utf8.encode('mac:' + key)), { name: 'HMAC', hash: 'SHA-256' }, false, ['verify'])
  if (!(await subtle.verify('HMAC', macKey, tag, body))) throw new Error(DAMAGED)
  const base = await subtle.importKey('raw', utf8.encode(key), 'PBKDF2', false, ['deriveBits'])
  const bits = new Uint8Array(await subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: body.slice(8, 16), iterations: 10000 }, base, 384))
  const aes = await subtle.importKey('raw', bits.slice(0, 32), 'AES-CBC', false, ['decrypt'])
  const zipped = await subtle.decrypt({ name: 'AES-CBC', iv: bits.slice(32) }, aes, body.slice(16))
  return new Response(new Blob([zipped]).stream().pipeThrough(new DecompressionStream('gzip'))).json()
}

/** 全角・半角、ひらがな・カタカナ、ハイフンや「・」の有無を気にせず比べるための形。 */
export const fold = (s) => s.normalize('NFKC').toUpperCase()
  .replace(/[ぁ-ゖ]/g, (c) => String.fromCharCode(c.charCodeAt(0) + 0x60)).replace(/[\s\-‐−–・.,!?'’"“”〜~()（）「」【】\[\]]/g, '')

export const COLORS = ['赤', '緑', '青', '紫', '黒', '黄']

export const SHOPS = { otachu: 'おたちゅう。', fullahead: 'フルアヘッド', yuyutei: '遊々亭' }
const KINDS = { base: '', para: 'パラレル', sp: 'SP', super: 'スーパーパラレル', crew: '海賊団スーパーパラレル' }
const BASE = /^(SEC|SR|R|UC|C|L|P|TR)$/

/**
 * 店ごとの書き方を、共通の種類に直す。確かでないものは ''（ほかの店と組にしない）。
 * おたちゅう。の「P」は、プロモの通常版と別の弾のパラレルの両方に使われるので決めない。
 */
export function kindOf(shop, rarity, note) {
  if (shop === 'otachu') {
    if (/^(SEC|SR|R|UC|C|L)P$/.test(rarity)) return 'para'
    return { SP: 'sp', コミパラ: 'super' }[rarity] ?? (BASE.test(rarity) && rarity !== 'P' ? 'base' : '')
  }
  if (shop === 'fullahead') {
    return { '': BASE.test(rarity) ? 'base' : '', パラレル: 'para', スペシャルカード: 'sp', スーパーパラレル: 'super', 'スーパーパラレル・コミック背景': 'super', リーダースーパーパラレル: 'super', 海賊団パラレルカード: 'crew' }[note] ?? ''
  }
  if (rarity === 'SP') return ['', 'パラレル'].includes(note) ? 'sp' : ''
  return { '': BASE.test(rarity) ? 'base' : '', パラレル: 'para', スーパーパラレル: 'super', 'パラレル・スーパーパラレル': 'super', 海賊団スーパーパラレル: 'crew', 'パラレル・海賊団スーパーパラレル': 'crew' }[note] ?? ''
}

/** 保存された形（v1＝遊々亭、v2＝クラウドの2店）を、店ごとの1行にそろえる。 */
function rows(data) {
  if (data.v === 2) {
    return Object.entries(data.shops).flatMap(([shop, s]) => s.cards.map(([id, no, rarity, title, note, buy, sell, stock, date, setId]) => ({
      shop, pid: id, no, rarity, title, note, buy, sell, stock, at: s.at, since: s.since ?? s.at, past: s.past?.[shop === 'otachu' ? [no, rarity, title, note].join('|') : id] ?? [], date, setId, set: data.names[setId] ?? setId.toUpperCase(),
      url: shop === 'otachu' ? 'https://otachu-akiba.com/1gocard/buying_price/onepiececard/' : `https://fullahead-onepiece-cardgame.com/shopdetail/${id.padStart(12, '0')}/`,
    })))
  }
  return data.sets.flatMap((s) => s.cards.map(([id, no, rarity, name, sell, stock, buy]) => {
    const notes = no ? [...name.matchAll(/[(（]([^()（）]*)[)）]/g)].map((m) => m[1]) : []
    return {
      shop: 'yuyutei', pid: `${s.id}/${id}`, no, rarity, title: no ? name.replace(/[(（][^()（）]*[)）]/g, '').trim() || name : name, note: notes.join('・'), buy, sell, stock, at: s.at, since: data.since ?? data.at, past: data.past?.[`${s.id}/${id}`] ?? [], date: '', setId: s.id,
      set: s.id.startsWith('promo') ? `プロモ ${s.name}` : s.name, url: `https://yuyu-tei.jp/${sell === null ? 'buy' : 'sell'}/opc/card/${s.id}/${id}`,
    }
  }))
}

/** お店の書いた名前から、カード名だけを取り出す。（ダズ・ボーネス）のような別名は残し、（フルアート）や【CS版】は外す。 */
function cardNames(title) {
  const alias = [...title.matchAll(/[(（]([ァ-ヶー・＝=]+)[)）]/g)].map((m) => m[1]).filter((a) => !/パラレル|フルアート|シリアル/.test(a))
  return [title.replace(/[(（【].*$/, '').replace(/シリアル\S*|(スーパー)?パラレル|CS版/g, ''), ...alias].map(fold).filter(Boolean)
}

/** 店ごとに違う弾の記号を、パックの選択肢にそろえる。 */
function packOf(setId) {
  if (/^(op|eb|prb|st)\d+$/.test(setId)) return setId
  if (/^(don|dn|ドンカード)$/.test(setId)) return 'don'
  return /^(promo|pr$|pretc$|gss$|pb$|p$)/.test(setId) ? 'promo' : 'other'
}

/**
 * 何店分かの価格を1枚ずつにまとめる。番号と種類が同じで、どの店にも1枚ずつしかない時だけ組にする。
 * 買取が別の店の売値の2倍を超える時や、買取どうし・売値どうしが5倍を超えて違う時（1,000円以上）は、違う版とみて組にしない。
 */
export function cards(...all) {
  const found = new Map(), colors = Object.assign({}, ...all.map((d) => d.colors)), out = []
  const pics = Object.assign({}, ...all.map((d) => d.pics))
  for (const r of all.flatMap(rows)) {
    r.kind = r.no && !/フルアート/.test(r.title) ? kindOf(r.shop, r.rarity, r.note) : ''
    r.pics = pics[`${r.shop}|${r.pid}`] // お店の写真と同じ公式の絵柄（写真を見比べたもの）
    const k = r.kind ? `${r.no}|${r.kind}` : Symbol()
    found.set(k, [...(found.get(k) ?? []), r])
  }
  const top = (list, n, f) => { const v = list.map((r) => r[n]).filter((x) => x !== null); return v.length ? f(...v) : null }
  const add = (list) => {
    const x = list.find((r) => r.shop === 'yuyutei') ?? list.find((r) => r.shop === 'fullahead') ?? list[0]
    const plain = list.find((r) => r.shop !== 'otachu' && BASE.test(r.rarity))?.rarity ?? x.rarity
    const label = KINDS[x.kind] || (x.kind ? '' : x.note), name = label ? `${x.title}(${label})` : x.title, color = colors[x.no] ?? ''
    // おたちゅう。の表には弾が無く、番号から決めている（再録のSPなどは元の弾になる）ので、ほかの店の弾を優先する
    const named = list.filter((r) => r.shop !== 'otachu'), packs = [...new Set((named.length ? named : list).map((r) => packOf(r.setId)))]
    out.push({
      packs,
      no: x.no, rarity: (x.kind ? plain : x.rarity).replace(/^P-/, ''), name, set: x.set, color, offers: list, buy: top(list, 'buy', Math.max), sell: top(list, 'sell', Math.min),
      key: fold([x.no, name, x.kind === 'super' ? 'コミパラ' : '', ...list.flatMap((r) => [r.title, r.rarity, r.note, r.set])].join(' ')),
    })
  }
  for (const list of found.values()) {
    const once = new Set(list.map((r) => r.shop)).size === list.length
    const odd = list.some((a) => a.buy !== null && list.some((b) => b.shop !== a.shop && b.sell !== null && a.buy > b.sell * 2))
    const far = ['buy', 'sell'].some((n) => { const v = list.map((r) => r[n]).filter((p) => p !== null); return Math.max(...v) >= 1000 && Math.max(...v) > Math.min(...v) * 5 })
    // 写真の絵柄が店どうしで違えば、別のカード
    const seen = list.filter((r) => r.pics?.length), apart = seen.some((a) => seen.some((b) => !a.pics.some((m) => b.pics.includes(m))))
    if (once && !odd && !far && !apart) add(list)
    else list.forEach((r) => add([r]))
  }
  // 同じ番号は同じカードなので、店ごとの書き方をまとめて、どの書き方でも名前で探せるようにする
  const called = new Map()
  for (const x of out) if (x.no) called.set(x.no, new Set([...(called.get(x.no) ?? []), ...x.offers.flatMap((r) => cardNames(r.title))]))
  for (const x of out) x.names = x.no ? [...called.get(x.no)].join('|') : ''
  const art = Object.assign({}, ...all.map((d) => d.art))
  for (const x of out) x.place = x.no ? place(x, art[x.no]) : null
  return out
}

/**
 * 公式カードリストで番号を検索した時の、何番目の絵柄か。art は [[絵柄の記号（通常版は空、p＝別の絵柄、r＝再録）, SPなら1, 弾か入手方法]]（公式の並び順）。
 * お店の商品写真と公式の絵を見比べた結果（pictures.py の pics）だけで決める。「パラレル」などの言葉からの推測は、外れが多かったのでしない（2027-01-02）。
 * 戻り値：{ at: [0から数えた位置], total }。同じ絵が2か所以上にあって決められない時は at が複数。写真で確かめていなければ null。
 */
export function place(x, art) {
  const seen = x.offers.filter((o) => o.pics?.length)
  if (!art || !seen.length) return null
  const list = art.map((r, i) => ({ n: r[0], from: r[2], i })).filter((v) => seen.every((o) => o.pics.includes(v.n))), own = list.filter((v) => x.packs.includes(v.from))
  const best = own.length ? own : list // 再録などで同じ絵が2か所にある時は、その弾のもの
  return best.length && best.length <= 3 ? { at: best.map((v) => v.i), total: art.length } : null
}

/** 「1段目の右」。スマホの公式ページは3列に並ぶ。 */
export const spot = (i) => `${Math.floor(i / 3) + 1}段目の${['左', '真ん中', '右'][i % 3]}`

const daysAgo = (at, n) => new Date(Date.parse(at.slice(0, 10)) - n * 864e5).toISOString().slice(0, 10)

/**
 * 1つの店の買取（buy）か売値（sell）の、days 日間の値動き。無ければ null は「その時は載っていなかった」。
 * 戻り値：from＝見ている期間の最初の日（記録がそれより短ければ記録を始めた日）、changes＝[{ day, from, to }]（古い順）、
 * diff＝期間の最初（載っていなければ、載った時）の価格との差。変わっていなければ 0
 */
export function moves(r, field, days = 186) {
  const i = field === 'buy' ? 1 : 2, first = daysAgo(r.at, days), start = r.since.slice(0, 10)
  const steps = r.past.map((p, n) => ({ day: p[0], from: p[i], to: n + 1 < r.past.length ? r.past[n + 1][i] : r[field] }))
  const changes = []
  for (const s of steps.filter((x) => x.day >= first)) {
    const last = changes.at(-1)
    if (last?.day === s.day) last.to = s.to // 同じ日に2回変わったら1つにまとめる
    else changes.push({ ...s })
  }
  const real = changes.filter((c) => c.from !== c.to), base = [...real.map((c) => c.from), r[field]].find((v) => v !== null)
  return { from: start > first ? start : first, changes: real, diff: r[field] === null ? null : r[field] - base }
}

/** 前回との差：{ diff, day }。変わっていないか、比べられない時は null。 */
export function lastMove(r, field) {
  const c = moves(r, field).changes.at(-1)
  return c && c.from !== null && c.to !== null ? { diff: c.to - c.from, day: c.day } : null
}

export const SORTS = {
  buy: (a, b) => (b.buy ?? -1) - (a.buy ?? -1) || (b.sell ?? 0) - (a.sell ?? 0),
  high: (a, b) => (b.sell ?? b.buy ?? 0) - (a.sell ?? a.buy ?? 0),
  low: (a, b) => (a.sell ?? a.buy ?? 0) - (b.sell ?? b.buy ?? 0),
  no: (a, b) => (a.no || '～').localeCompare(b.no || '～') || SORTS.buy(a, b),
}

const GROUPS = [['op', 'ブースターパック'], ['eb', 'エクストラブースター'], ['prb', 'プレミアムブースター'], ['st', 'スタートデッキ']]
/** パックの選択肢：[{ label, packs: [[記号, 名前]] }]。新しい弾が先。カードのあるものだけ。 */
export function packs(all) {
  const names = new Map()
  for (const r of all.flatMap((x) => x.offers)) {
    const p = packOf(r.setId)
    if (!names.has(p) || /^\[/.test(r.set)) names.set(p, r.set)
  }
  const has = new Set(all.flatMap((x) => x.packs)), number = (p) => +p.replace(/\D/g, '')
  const groups = GROUPS.map(([kind, label]) => ({ label, packs: [...has].filter((p) => p.replace(/\d/g, '') === kind).sort((a, b) => number(b) - number(a)).map((p) => [p, names.get(p)]) }))
  const rest = [['promo', 'プロモ・限定'], ['don', 'ドン!!カード'], ['other', 'そのほか']].filter(([p]) => has.has(p))
  return [...groups, { label: 'そのほか', packs: rest }].filter((g) => g.packs.length)
}

const tailOf = (no) => no.split('-')[1] ?? ''
/** 番号の選択肢：[{ label, list: [[値, 表示]] }]。パックを選んでいれば名前つきの番号、いなければ後ろの番号だけ（119番）。 */
export function numberChoices(all, pack = '') {
  if (!pack) return [{ label: '', list: [...new Set(all.map((x) => tailOf(x.no)).filter(Boolean))].sort().map((n) => [n, `${n}番`]) }]
  const names = new Map(), head = pack === 'promo' ? 'P-' : `${pack.toUpperCase()}-`
  for (const x of all) if (x.no && x.packs.includes(pack)) {
    const name = x.name.replace(/[(（].*$/, '').trim()
    if (!names.get(x.no) || (name && name.length < names.get(x.no).length)) names.set(x.no, name)
  }
  const rows = [...names].sort((a, b) => a[0].localeCompare(b[0])).map(([no, name]) => [no, `${no} ${name}`.trim()])
  return [{ label: 'この弾の番号', list: rows.filter(([no]) => no.startsWith(head)) }, { label: 'ほかの番号（SPなど）', list: rows.filter(([no]) => !no.startsWith(head)) }].filter((g) => g.list.length)
}
/** パックを変えた時に、選んでいた番号を引き継ぐ（119番 ⇔ OP17-119）。無ければ空。 */
export function keepNumber(no, choices) {
  const own = choices[0]?.list.map(([v]) => v) ?? [], every = choices.flatMap((g) => g.list.map(([v]) => v)), tail = tailOf(no) || no
  return !no ? '' : every.includes(no) ? no : own.find((v) => (tailOf(v) || v) === tail) ?? ''
}

/** 公式カードリストで、その番号の絵柄を全部見るページ。画像は転載できないので、公式のページを開く。 */
export const pictureUrl = (no) => `https://www.onepiece-cardgame.com/cardlist/?freewords=${encodeURIComponent(no)}`

// 番号の書き方：OP17-119・op17 119・op17119・OP-17・op1-25・17-119・17 119・P-29・119。0 は省いてよい
const SET_NO = /(?<![A-Z])(OP|ST|EB|PRB)[\s-]*(?:(\d\d)(\d{1,3})(?!\d)|(\d{1,2})(?:-(\d{1,3})(?!\d)|\s[\s-]*(\d{1,3})(?=\s|$)|(?!\d)))/g
const PROMO_NO = /(?<![A-Z])P[\s-]*(\d{1,3})(?!\d)/g
const BARE_NO = /(?<!\S)(?:(\d\d)(\d{3})|(?:(\d{1,2})(?:-|\s+))?(\d{1,3}))(?=\s|$)/g
const two = (n) => n && n.padStart(2, '0')

/** 文字の中の番号を抜き出す。返すのは、条件（番号の前・後ろ）の一覧と、残りの文字。 */
function numbers(text) {
  const found = [], take = (set, no, loose = false) => { found.push({ set, no, loose }); return ' ' }
  const rest = text.normalize('NFKC').toUpperCase().replace(/(?<=[A-Z\d\s])[ー‐‑–—―−~]+(?=\s*\d)/g, '-')
    .replace(SET_NO, (_, kind, a, b, c, d, e) => take(kind + two(a ?? c), b ?? d ?? e, b !== undefined && b.length < 3))
    .replace(PROMO_NO, (_, no) => take('P', no))
    .replace(BARE_NO, (_, a, b, c, d) => take(two(a ?? c), b ?? d))
  return { found, rest }
}

/** 番号の条件に合うか。弾だけの時は、その弾に入っている別の番号のカード（SPなど）と、名前や説明にその弾が出るカードも含める。 */
function fits(x, { set, no, loose }) {
  const [head, tail] = x.no.split('-')
  if (no === undefined) return head === set || x.packs.includes(set.toLowerCase()) || x.key.includes(set)
  if (!tail || (set && (/^\d/.test(set) ? head.replace(/\D/g, '') : head) !== set)) return false
  return loose || !+no ? tail.startsWith(no) : +tail === +no // 打っている途中（op171、op01-0）は前から合うもの
}

/**
 * 言葉が合うかを見る関数を作る。
 * カード名にある言葉は、カード名だけで探す（「ルフィ」で、ルフィのデッキに入った別のカードを出さない）。
 * どのカード名にも無い言葉（パラレル、SP、金枠など）は、種類・パック名・説明からも探す。
 * SP・SR などは、名前の一部ではなくレアリティとして見る。
 * 番号の無いもの（ドン!!カードや未開封品）は、名前だけでは出さない。「ドン ゾロ」のように書くか、パックで選んだ時に出す。
 */
function wordTest(all, words, pack) {
  const name = (x) => x.names ?? x.key
  const rare = (x, code) => x.rarity === code || (x.offers ?? []).some((r) => r.rarity === code || r.rarity === `${code}P` || (code === 'SP' && r.kind === 'sp'))
  for (const w of words) w.rarity = /^(SP|SEC|SR|R|UC|C|L|TR)$/.test(w.key)
  for (const w of words) w.isName = !w.rarity && all.some((x) => x.no && name(x).includes(w.key))
  const open = pack && !/\d/.test(pack)
  return (x) => {
    if (x.no) return words.every((w) => (w.rarity ? rare(x, w.key) : (w.isName ? name(x) : x.key).includes(w.key)) || (w.color && x.color.includes(w.color)))
    const don = x.packs.includes('don') || /^ドンカード/.test(x.key)
    return words.every((w) => (don && /^ドン(カード)?$/.test(w.key)) || x.key.includes(w.key))
      && (open || !words.length || words.some((w) => !w.isName || (don && /^ドン(カード)?$/.test(w.key))))
  }
}

/** 空白で区切った言葉を全部含み、選んだ色を全部持つカード。「赤」「赤色」だけの言葉は色としても探す。
 * no が OP17-119 のように1つに決まっている時は、別のパックに入った同じ番号（箔押しなど高いものがある）も全部出す。 */
export function search(all, text, colors = [], sort = 'buy', pack = '', no = '') {
  const { found, rest } = numbers(text)
  const words = rest.split(/\s+/).filter(Boolean).map((w) => ({ key: fold(w), color: COLORS.find((c) => w === c || w === `${c}色`) })).filter((w) => w.key)
  if (!found.length && !words.length && !colors.length && !pack && !no) return []
  const fitsWords = wordTest(all, words, pack)
  return all.filter((x) => (!pack || no.includes('-') || x.packs.includes(pack)) && (!no || x.no === no || tailOf(x.no) === no) && colors.every((c) => x.color.includes(c)) && found.every((n) => fits(x, n)) && fitsWords(x)).sort(SORTS[sort])
}

export const yen = (n) => `${n.toLocaleString('ja-JP')}円`
export const stockText = (r) => (r.sell === null ? '' : r.stock === '×' ? '売切' : /^\d+$/.test(r.stock) ? `残り${r.stock}` : r.stock === '◯' ? '在庫あり' : '')
/** 「2027-01-02T07:10+09:00」→「1/2 7:10」 */
export const when = (at) => `${+at.slice(5, 7)}/${+at.slice(8, 10)} ${+at.slice(11, 13)}:${at.slice(14, 16)}`

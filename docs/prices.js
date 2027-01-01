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

/** 1枚ずつの形に直す。buy・sell は円（無ければ null）。 */
export function cards(data) {
  return data.sets.flatMap((s) => s.cards.map(([id, no, rarity, name, sell, stock, buy]) => {
    const set = s.id.startsWith('promo') ? `プロモ ${s.name}` : s.name
    return { id, no, rarity, name, sell, stock, buy, set, setId: s.id, at: s.at, color: data.colors[no] ?? '', key: fold(`${no} ${name} ${rarity} ${s.name}`) }
  }))
}

export const SORTS = {
  high: (a, b) => (b.sell ?? b.buy ?? 0) - (a.sell ?? a.buy ?? 0),
  low: (a, b) => (a.sell ?? a.buy ?? 0) - (b.sell ?? b.buy ?? 0),
  buy: (a, b) => (b.buy ?? -1) - (a.buy ?? -1),
  no: (a, b) => (a.no || '～').localeCompare(b.no || '～') || SORTS.high(a, b),
}

/** 空白で区切った言葉を全部含み、選んだ色を全部持つカード。「赤」「赤色」だけの言葉は色としても探す。 */
export function search(all, text, colors = [], sort = 'high') {
  const words = text.normalize('NFKC').split(/\s+/).filter(Boolean).map((w) => ({ key: fold(w), color: COLORS.find((c) => w === c || w === `${c}色`) })).filter((w) => w.key)
  if (!words.length && !colors.length) return []
  return all.filter((x) => colors.every((c) => x.color.includes(c)) && words.every((w) => x.key.includes(w.key) || (w.color && x.color.includes(w.color)))).sort(SORTS[sort])
}

export const yen = (n) => `${n.toLocaleString('ja-JP')}円`
export const stockText = (x) => (x.sell === null ? '' : x.stock === '×' ? '売り切れ' : /^\d+$/.test(x.stock) ? `残り${x.stock}` : x.stock === '◯' ? '在庫あり' : '')
export const shopUrl = (x) => `https://yuyu-tei.jp/${x.sell === null ? 'buy' : 'sell'}/opc/card/${x.setId}/${x.id}`
/** 「2027-01-02T07:10+09:00」→「1/2 7:10」 */
export const when = (at) => `${+at.slice(5, 7)}/${+at.slice(8, 10)} ${+at.slice(11, 13)}:${at.slice(14, 16)}`

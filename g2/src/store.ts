// 相場のファイルを読んで開く。鍵はアプリに入れず、スマホで1回貼ってもらったものを端末に残す
import { cbc } from '@noble/ciphers/aes.js'
import { hmac } from '@noble/hashes/hmac.js'
import { pbkdf2 } from '@noble/hashes/pbkdf2.js'
import { sha256 } from '@noble/hashes/sha2.js'
import { cards, unlock, type Card, type Data } from '../../docs/prices.js'

const BASE: string = import.meta.env.VITE_PRICES ?? 'https://raw.githubusercontent.com/kk1059greenapple-ops/onepiece-card-watch/'
const FILES = ['prices-cloud/prices.bin', 'prices/prices.bin'] // クラウドの2店と、Macが読む遊々亭

/** 貼られた文字（QRコードのリンクか鍵そのもの）から鍵を取り出す。 */
export const keyFrom = (text: string): string | null => text.trim().match(/(?:^|#k=)([0-9a-f]{64})$/)?.[1] ?? null

/** ブラウザの暗号の機能が使えない画面（https でない時など）でも開けるようにした、unlock と同じもの。 */
export async function unlockPlain(data: Uint8Array, key: string): Promise<Data> {
  const utf8 = (s: string) => new TextEncoder().encode(s)
  const body = data.slice(0, -32), tag = data.slice(-32)
  const mark = hmac(sha256, sha256(utf8('mac:' + key)), body)
  if (mark.reduce((d, x, i) => d | (x ^ tag[i]), mark.length ^ tag.length)) throw new Error('鍵が違うか、中身が壊れています')
  const bits = pbkdf2(sha256, utf8(key), body.slice(8, 16), { c: 10_000, dkLen: 48 })
  const zipped = cbc(bits.slice(0, 32), bits.slice(32)).decrypt(body.slice(16))
  return new Response(new Blob([zipped as BlobPart]).stream().pipeThrough(new DecompressionStream('gzip'))).json()
}

/** 片方のファイルだけでも使う。両方だめなら失敗にする。 */
export async function readCards(key: string): Promise<Card[]> {
  const got = await Promise.all(FILES.map(async (f) => {
    try {
      const r = await fetch(BASE + f, { cache: 'no-cache', signal: AbortSignal.timeout(30_000) })
      return r.ok ? new Uint8Array(await r.arrayBuffer()) : null
    } catch { return null }
  }))
  const files = got.filter((x) => x !== null)
  if (!files.length) throw new Error('通信できません')
  const open = globalThis.crypto?.subtle ? unlock : unlockPlain
  return cards(...(await Promise.all(files.map((f) => open(f, key)))))
}

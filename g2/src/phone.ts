// スマホ側の画面：最初の1回だけ鍵を貼る欄と、メガネに結果を出す検索欄
import type { EvenAppBridge } from '@evenrealities/even_hub_sdk'
import { search, yen, type Card } from '../../docs/prices.js'
import type { App } from './app'
import { keyFrom } from './store'

const NAME = 'priceKey'
const SHOWN = 30
const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T
type Key = { now: () => string; save: (k: string) => Promise<void> }

/** 鍵はEvenアプリの保存場所に残す。使えない時のために、画面側の保存場所にも残す。 */
async function key(bridge: EvenAppBridge): Promise<Key> {
  const local = () => { try { return localStorage.getItem(NAME) ?? '' } catch { return '' } }
  let now = keyFrom((await bridge.getLocalStorage(NAME).catch(() => '')) || '') ?? keyFrom(local()) ?? (import.meta.env.DEV ? keyFrom(location.href) : null) ?? '' // アドレスから読むのは、手元で試す時だけ
  return {
    now: () => now,
    save: async (k) => {
      now = k
      try { localStorage.setItem(NAME, k) } catch { /* Evenアプリ側に残る */ }
      await bridge.setLocalStorage(NAME, k).catch(() => false)
    },
  }
}

function start(app: App, key: Key) {
  const q = $<HTMLInputElement>('q'), paste = $<HTMLInputElement>('key'), note = $('note')
  let all: Card[] = [], timer = 0
  const show = () => { $('setup').hidden = key.now() !== ''; $('search').hidden = key.now() === '' }

  function list() {
    const found = q.value.trim() ? search(all, q.value) : []
    note.textContent = !all.length ? '相場を読んでいます…' : q.value.trim() ? `${found.length}件（押すと、メガネにその1枚を出します）` : `${all.length.toLocaleString()}枚から探せます`
    $('list').replaceChildren(...found.slice(0, SHOWN).map((x, i) => {
      const b = document.createElement('button'), price = document.createElement('small')
      b.type = 'button'
      price.textContent = `${x.no}  買取 ${x.buy === null ? 'なし' : yen(x.buy)}・売値 ${x.sell === null ? 'なし' : yen(x.sell)}`
      b.append(x.name, document.createElement('br'), price)
      b.onclick = () => { clearTimeout(timer); q.blur(); void app.openPrices(q.value, i) }
      return b
    }))
  }
  async function load() {
    try {
      all = await app.cards()
      list()
    } catch (e) { note.textContent = `相場を読めませんでした（${(e as Error).message}）` }
  }
  const send = () => { clearTimeout(timer); if (q.value.trim()) void app.openPrices(q.value) }
  q.addEventListener('input', () => { list(); clearTimeout(timer); timer = window.setTimeout(send, 800) })
  $('form').addEventListener('submit', (e) => { e.preventDefault(); q.blur(); send() })
  $('save').addEventListener('click', async () => {
    const k = keyFrom(paste.value)
    if (!k) return void ($('bad').textContent = 'リンクの形が違います。最後まで全部コピーして、貼り直してください。')
    paste.value = $('bad').textContent = ''
    await key.save(k)
    show()
    void app.newKey()
    await load()
    if (!all.length) $('setup').hidden = false // 鍵が違う時に、貼り直せるようにする
  })
  show()
  if (key.now()) void load()
}

export const phone = { key, start }

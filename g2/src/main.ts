// メガネとのつなぎ：画面を部品に直して送り、つるの操作を App に渡す
import {
  CreateStartUpPageContainer, OsEventTypeList, RebuildPageContainer, TextContainerProperty, TextContainerUpgrade, waitForEvenAppBridge,
} from '@evenrealities/even_hub_sdk'
import { version } from '../app.json'
import { App, BODY_WIDTH, ROWS, ROW_WIDTH, type Input, type Screen } from './app'
import { read } from './data'
import { phone } from './phone'
import { readCards } from './store'

const W = 576
const MARK_ID = 2
let nextId = 0
const text = (x: number, y: number, width: number, height: number, content: string, capture = false, textColor = 4) =>
  new TextContainerProperty({
    xPosition: x, yPosition: y, width, height, content, textColor, isEventCapture: capture ? 1 : 0,
    borderWidth: 0, borderColor: 0, paddingLength: 0, containerID: ++nextId, containerName: `t${nextId}`,
  })

type Grid = Extract<Screen, { kind: 'grid' }>
/** 印の列。印のある行だけ ▶、ほかは空白。 */
const marks = (g: Grid) => Array.from({ length: ROWS }, (_, i) => (i === g.cursor ? '▶' : ' ')).join('\n')

function containers(s: Screen) {
  nextId = 0
  if (s.kind === 'message') return [text(12, 40, W - 24, 240, s.text, true)]
  if (s.kind === 'grid') return [
    text(8, 0, W - 16, 30, s.title, true, 2), text(4, 34, 24, 254, marks(s)), // 印は MARK_ID と同じ番号になる順
    text(30, 34, ROW_WIDTH + 10, 254, s.items.join('\n'), false, 3),
  ]
  return [text(8, 0, W - 16, 30, s.title, false, 2), text(8, 36, BODY_WIDTH + 6, 220, s.body), text(8, 260, W - 16, 28, s.footer, true, 2)]
}

const bridge = await waitForEvenAppBridge()
document.getElementById('status')!.textContent = 'つながりました'

let created = false
let wanted: Screen | null = null
let sending = false
let shown: Screen | null = null

/** 印だけが違う時は、印だけを動かす（画面全体を描き直さないので、ちらつかない）。 */
async function moveMark(from: Screen | null, to: Screen) {
  if (from?.kind !== 'grid' || to.kind !== 'grid' || from.title !== to.title || from.items.join('\n') !== to.items.join('\n')) return false
  return bridge.textContainerUpgrade(new TextContainerUpgrade({
    containerID: MARK_ID, containerName: `t${MARK_ID}`, contentOffset: 0, contentLength: marks(from).length, content: marks(to),
  }))
}

/** 1つずつ送る。送っている間に画面が変わったら、最後のものだけを送る。 */
async function flush() {
  if (sending) return
  sending = true
  try {
    while (wanted) {
      const s = wanted
      wanted = null
      if (await moveMark(shown, s)) {
        shown = s
        continue
      }
      shown = null
      const textObject = containers(s)
      const body = { textObject, containerTotalNum: textObject.length }
      // ページが読み直された時は、メガネに前の画面が残っていて最初の画面を作れないので、描き直す
      const ok = (!created && (await bridge.createStartUpPageContainer(new CreateStartUpPageContainer(body))) === 0)
        || (await bridge.rebuildPageContainer(new RebuildPageContainer(body)))
      created ||= ok
      if (ok) shown = s
      else console.error('画面を出せませんでした')
    }
  } catch (e) {
    console.error('メガネへ送れませんでした', e)
  } finally {
    sending = false
  }
}

const key = await phone.key(bridge)
const app = new App({
  prices: () => readCards(key.now()), hasKey: () => key.now() !== '',
  read, version, now: Date.now, draw: (s) => { wanted = s; void flush() }, exit: () => void bridge.shutDownPageContainer(1),
})
phone.start(app, key)

// 1回なぞっただけで続けて届くことがあるので、少しの間は無視する
const SWIPE_GAP = 300
let swiped = 0
function swipe(type: Input) {
  if (Date.now() - swiped < SWIPE_GAP) return
  swiped = Date.now()
  app.input(type)
}

bridge.onEvenHubEvent((e) => {
  if (e.textEvent) {
    if (e.textEvent.eventType === OsEventTypeList.SCROLL_BOTTOM_EVENT) swipe('next')
    if (e.textEvent.eventType === OsEventTypeList.SCROLL_TOP_EVENT) swipe('prev')
    return
  }
  if (e.sysEvent) {
    const t = e.sysEvent.eventType ?? OsEventTypeList.CLICK_EVENT
    if (t === OsEventTypeList.CLICK_EVENT) app.input('press')
    if (t === OsEventTypeList.DOUBLE_CLICK_EVENT) app.input('back')
  }
})
await app.load()

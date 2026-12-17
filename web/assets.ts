import { Prec, type Extension } from '@codemirror/state'
import { EditorView, ViewPlugin, type ViewUpdate } from '@codemirror/view'

const limit = 8 * 1024 * 1024
const formats = /^image\/(?:png|jpeg|gif|webp|avif)$/i
type Pending = { id: string; file: File; from: number; to: number; cancelled: boolean }

function notice(text: string) {
  const status = document.querySelector('#status')
  if (!status) return
  status.textContent = text
  window.setTimeout(() => {
    if (status.textContent === text) status.textContent = ''
  }, 4000)
}

// 串行读取图片以限制内存峰值，并保持多文件拖放顺序。文件写入前不在 Markdown 里插入临时标记。
class Transfers {
  queue: Pending[] = []
  timer = 0
  reader?: FileReader
  constructor(readonly view: EditorView) {}

  update(u: ViewUpdate) {
    if (!this.queue.length) return
    const own = u.transactions.some((t) => t.isUserEvent('input.paste.image'))
    for (const pending of this.queue) {
      if (u.state.readOnly || u.transactions.some((t) => t.isUserEvent('sync'))) pending.cancelled = true
      if (!u.docChanged) continue
      if (pending.from !== pending.to && u.changes.touchesRange(pending.from, pending.to)) pending.cancelled = true
      pending.from = u.changes.mapPos(pending.from, own ? 1 : -1)
      pending.to = u.changes.mapPos(pending.to, own ? 1 : -1)
    }
  }

  start() {
    const pending = this.queue[0]
    if (!pending) return
    if (pending.cancelled || this.view.state.readOnly) {
      this.queue.length = 0
      notice('文档已更改，已取消图片插入')
      return
    }
    const reader = (this.reader = new FileReader())
    reader.onloadend = () => {
      if (this.reader === reader) this.reader = undefined
    }
    this.timer = window.setTimeout(() => this.finish(pending.id, ''), 30000)
    reader.onerror = () => this.finish(pending.id, '')
    reader.onload = () => {
      if (this.queue[0] !== pending) return
      if (pending.cancelled || !window.hostPost) return this.finish(pending.id, '')
      const data = String(reader.result).split(',')[1]
      window.hostPost({ type: 'attach', id: pending.id, data })
    }
    reader.readAsDataURL(pending.file)
  }

  finish(id: string, path: string) {
    const pending = this.queue[0]
    if (!pending || pending.id !== id) return
    window.clearTimeout(this.timer)
    const view = this.view
    if (view.composing) {
      this.timer = window.setTimeout(() => this.finish(id, path), 100)
      return
    }
    this.queue.shift()
    if (pending.cancelled || view.state.readOnly) notice('文档已更改，未插入图片链接')
    else if (!path) notice('图片保存失败，请检查文件格式和目录权限')
    else {
      const { from, to } = pending
      const changes = view.state.changes({ from, to, insert: '![](' + path + ')' })
      const selection = view.state.selection
      const here = selection.main.from === from && selection.main.to === to
      view.dispatch({
        changes,
        selection:
          here && selection.ranges.length === 1 ? { anchor: changes.mapPos(to, 1) } : selection.map(changes, 1),
        scrollIntoView: here,
        userEvent: 'input.paste.image'
      })
    }
    this.start()
  }

  destroy() {
    this.queue.length = 0
    this.reader?.abort()
    window.clearTimeout(this.timer)
  }
}

const transfers = ViewPlugin.fromClass(Transfers)

function receive(view: EditorView, data: DataTransfer | null, drop?: DragEvent) {
  if (!window.hostPost || !data?.files.length) return false
  if (view.state.readOnly || view.composing) return true
  const session = view.plugin(transfers)!
  const idle = !session.queue.length
  const anchor = drop ? view.posAtCoords({ x: drop.clientX, y: drop.clientY }) : null
  const { from, to } = anchor == null ? view.state.selection.main : { from: anchor, to: anchor }
  let first = true
  for (const file of data.files) {
    if (!formats.test(file.type) || file.size > limit || !file.size) {
      notice('仅支持 8 MiB 以内的 PNG、JPEG、GIF、WebP 和 AVIF 图片')
      continue
    }
    const id = crypto.getRandomValues(new Uint32Array(4)).join('-')
    session.queue.push({ file, id, from: first ? from : to, to, cancelled: false })
    first = false
  }
  if (idle) session.start()
  return true
}

export const assets: Extension = [
  transfers,
  Prec.highest(
    EditorView.domEventHandlers({
      paste: (event, view) => receive(view, event.clipboardData),
      drop: (event, view) => receive(view, event.dataTransfer, event)
    })
  )
]

export function attached(view: EditorView, id: string, path: string) {
  view.plugin(transfers)?.finish(id, path)
}

export function hasTransfers(view: EditorView) {
  return !!view.plugin(transfers)?.queue.length
}

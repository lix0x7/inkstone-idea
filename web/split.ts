import type { EditorView } from '@codemirror/view'

// 同一对源码行锚点间按相对位置滚动，表格、公式和图片不需要等高。
export function syncScroll(view: EditorView, article: HTMLElement) {
  const editor = view.scrollDOM
  let source: HTMLElement | null = null
  let release = 0,
    frame = 0
  const map = (left: boolean) => {
    const src = left ? editor : article,
      dest = left ? article : editor
    if (article.hidden || !editor.isConnected || (source && source !== src)) return
    source = src
    cancelAnimationFrame(frame)
    frame = requestAnimationFrame(() => {
      if (article.hidden || !editor.isConnected) return
      const x = src.scrollTop
      const max = src.scrollHeight - src.clientHeight
      const target = dest.scrollHeight - dest.clientHeight
      let a = 0,
        b = 0,
        c = max,
        d = target
      const top = article.getBoundingClientRect().top - article.scrollTop
      const doc = view.state.doc
      for (const el of article.querySelectorAll<HTMLElement>('[data-line]')) {
        const n = Number(el.dataset.line)
        if (!Number.isSafeInteger(n) || n < 1 || n > doc.lines) continue
        const y = el.getBoundingClientRect().top - top
        const z = view.lineBlockAt(doc.line(n).from).top + view.documentPadding.top
        const u = left ? z : y,
          v = left ? y : z
        if (u >= max || v >= target) break
        if (u <= x) {
          a = u
          b = v
        } else {
          c = u
          d = v
          break
        }
      }
      dest.scrollTop = x <= 0 ? 0 : x >= max - 1 ? target : b + ((x - a) * (d - b)) / Math.max(1, c - a)
      clearTimeout(release)
      release = window.setTimeout(() => (source = null), 70)
    })
  }
  article.onwheel = () => (source = article)
  editor.onwheel = () => (source = editor)
  article.onscroll = () => map(false)
  editor.onscroll = () => {
    const bar = document.getElementById('bar')!
    if (!bar.classList.contains('tableTools')) bar.hidden = true
    map(true)
  }
  article.ondblclick = (e) => {
    const el = (e.target as HTMLElement).closest<HTMLElement>('[data-line]')
    const n = Number(el?.dataset.line)
    if (!Number.isInteger(n) || n < 1 || n > view.state.doc.lines) return
    view.dispatch({ selection: { anchor: view.state.doc.line(n).from }, scrollIntoView: true })
    view.focus()
  }
}

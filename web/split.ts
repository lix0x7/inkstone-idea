import type { EditorView } from '@codemirror/view'
import type { Text } from '@codemirror/state'
import { enhance } from './live'
import { releaseMedia } from './media'
import { previewIndex, render } from './render'

interface Preview {
  doc: Text
  printing: boolean
  observer?: IntersectionObserver
  anchors?: { line: number; el: HTMLElement }[]
}
const preview = new WeakMap<HTMLElement, Preview>()
const blocks = new WeakMap<Element, { line: number; text: string }>()
const align = new WeakMap<HTMLElement, () => void>()
const pageSize = 32

export function clearPreview(article: HTMLElement) {
  preview.get(article)?.observer?.disconnect()
  preview.delete(article)
  article.onclick = null
  releaseMedia(article)
  article.replaceChildren()
}

export function updatePreview(view: EditorView, article: HTMLElement, printing = false) {
  const doc = view.state.doc
  const prior = preview.get(article)
  if (prior?.doc === doc && prior.printing === printing) return
  if (doc.length > 1500000) {
    clearPreview(article)
    article.textContent = '文档过大，请使用书写或源码模式。'
    return
  }
  if (prior?.printing !== printing) clearPreview(article)
  else prior.observer?.disconnect()
  const top = article.scrollTop
  const state: Preview = { doc, printing }
  const { lines, headings } = printing
    ? { lines: [1], headings: new Map<number, string>() }
    : previewIndex(doc.toString())

  // 同一行的内容不变就复用原节点。相邻段落修改不会重置折叠状态或重新加载图表。
  const show = (page: HTMLElement) => {
    state.anchors = undefined
    page.style.height = ''
    delete page.dataset.line
    const start = Number(page.dataset.start)
    const end = Math.min(start + pageSize, lines.length)
    for (let i = start; i < end; i++) {
      const line = lines[i]
      const text = doc.sliceString(doc.line(line).from, lines[i + 1] ? doc.line(lines[i + 1]).from : doc.length)
      const old = page.children[i - start] as HTMLElement | undefined
      const cached = old && blocks.get(old)
      let block = old
      if (!block || cached?.line !== line || cached.text !== text) {
        block = document.createElement('div')
        block.className = 'preview-block'
        block.innerHTML = render(text, true)
        if (line > 1) {
          for (const el of block.querySelectorAll<HTMLElement>('[data-line]'))
            el.dataset.line = String(Number(el.dataset.line) + line - 1)
        }
        if (old) {
          releaseMedia(old)
          old.replaceWith(block)
        } else page.append(block)
        blocks.set(block, { line, text })
        enhance(block, view, printing)
      }
      for (const el of block.querySelectorAll<HTMLElement>('h1,h2,h3,h4,h5,h6')) {
        const id = headings.get(Number(el.dataset.line))
        if (id && id !== el.id) el.id = id
      }
    }
    while (page.childElementCount > end - start) {
      const last = page.lastElementChild as HTMLElement
      releaseMedia(last)
      last.remove()
    }
  }

  // 离屏页只留源行和实测高度。未显示过的页按行数估算，滚动锚点仍能跨页定位。
  const observer =
    !printing && lines.length > pageSize && window.IntersectionObserver
      ? new IntersectionObserver(
          (entries) => {
            if (preview.get(article)?.observer !== observer) return
            const atEnd =
              article.scrollTop > 0 && article.scrollTop + article.clientHeight >= article.scrollHeight - 1
            let mounted = false
            for (const entry of entries) {
              const page = entry.target as HTMLElement
              if (entry.isIntersecting) {
                if (page.childElementCount) continue
                show(page)
                mounted = true
              } else if (page.childElementCount) {
                state.anchors = undefined
                page.style.height = page.getBoundingClientRect().height + 'px'
                page.dataset.line = String(lines[Number(page.dataset.start)])
                releaseMedia(page)
                page.replaceChildren()
              }
            }
            // 拖动滚动条跨过多页时，首轮基于占位高度定位，挂载后用真实行高校正。
            if (!mounted) return
            if (atEnd) article.scrollTop = article.scrollHeight
            align.get(article)?.()
          },
          { root: article, rootMargin: '900px 0px' }
        )
      : undefined
  state.observer = observer
  preview.set(article, state)
  const count = Math.ceil(lines.length / pageSize)
  for (let i = 0; i < count; i++) {
    let page = article.children[i] as HTMLElement
    const start = i * pageSize
    if (!page) {
      page = document.createElement('div')
      page.className = 'preview-page'
      page.dataset.start = String(start)
      article.append(page)
    }
    if (!observer || page.childElementCount || (!i && !top)) show(page)
    else {
      page.dataset.line = String(lines[start])
      if (!page.style.height)
        page.style.height = ((lines[start + pageSize] || doc.lines + 1) - lines[start]) * 25 + 'px'
    }
    observer?.observe(page)
  }
  while (article.childElementCount > count) {
    const last = article.lastElementChild as HTMLElement
    releaseMedia(last)
    last.remove()
  }
  article.scrollTop = top

  // 在文档级锚点处理之前挂载目标标题，重复标题仍使用全文顺序编号。
  article.onclick = (e) => {
    const href = (e.target as HTMLElement).closest('a')?.getAttribute('href')
    if (!href?.startsWith('#')) return
    let id
    try {
      id = decodeURIComponent(href.slice(1))
    } catch {
      return
    }
    for (const [line, slug] of headings) {
      if (slug !== id && slug !== 'ink-h-' + id) continue
      const page = article.children[
        Math.floor(lines.findLastIndex((start) => start <= line) / pageSize)
      ] as HTMLElement
      if (page && !page.childElementCount) show(page)
      break
    }
  }
}

// 同一对源码行锚点间按相对位置滚动，表格、公式和图片不需要等高。
export function syncScroll(view: EditorView, article: HTMLElement) {
  const editor = view.scrollDOM
  let source: HTMLElement | null = null
  let syncedTop = -1,
    frame = 0
  // 只忽略同步产生的回声。触控板换侧、滚动条拖动和键盘滚动无需等待锁超时。
  const map = (src: HTMLElement) => {
    if (article.hidden || !editor.isConnected) return
    if (source !== src && src.scrollTop === syncedTop) return
    if (source !== src) syncedTop = -1
    source = src
    if (frame) return
    frame = requestAnimationFrame(() => {
      frame = 0
      const state = preview.get(article)
      if (!state || article.hidden || !editor.isConnected || !source) return
      const left = source === editor
      const dest = left ? article : editor
      const x = source.scrollTop
      const max = source.scrollHeight - source.clientHeight
      const target = dest.scrollHeight - dest.clientHeight
      if (x <= 0 || x >= max - 1) {
        dest.scrollTop = x <= 0 ? 0 : target
        syncedTop = dest.scrollTop
        return
      }
      // 换页或编辑后才重建行索引。高度随折叠、图片加载而变，二分时读取实时坐标。
      if (!state.anchors) {
        state.anchors = []
        let last = 0
        for (const el of article.querySelectorAll<HTMLElement>('[data-line]')) {
          const line = Number(el.dataset.line)
          if (!Number.isSafeInteger(line) || line <= last || line > state.doc.lines) continue
          state.anchors.push({ line, el })
          last = line
        }
      }
      let a = 0,
        b = 0,
        c = max,
        d = target
      const top = article.getBoundingClientRect().top - article.scrollTop
      const doc = view.state.doc
      const padding = view.documentPadding.top
      let lo = 0,
        hi = state.anchors.length
      while (lo < hi) {
        const mid = (lo + hi) >>> 1
        const { el, line } = state.anchors[mid]
        if (line > doc.lines) {
          hi = mid
          continue
        }
        // 折叠内容的坐标为零，改用折叠标题，避免滑过时预览突然回到开头。
        const y = (el.closest('details:not([open])') ?? el).getBoundingClientRect().top - top
        const z = view.lineBlockAt(doc.line(line).from).top + padding
        const u = left ? z : y,
          v = left ? y : z
        if (u >= max || v >= target) hi = mid
        else if (u <= x) {
          a = u
          b = v
          lo = mid + 1
        } else {
          c = u
          d = v
          hi = mid
        }
      }
      dest.scrollTop = b + ((x - a) * (d - b)) / Math.max(1, c - a)
      syncedTop = dest.scrollTop
    })
  }
  align.set(article, () => {
    if (source) map(source)
  })
  article.onscroll = () => map(article)
  editor.onscroll = () => {
    const bar = document.getElementById('bar')!
    if (!bar.hidden && !bar.classList.contains('tableTools')) bar.hidden = true
    map(editor)
  }
  article.ondblclick = (e) => {
    const el = (e.target as HTMLElement).closest<HTMLElement>('[data-line]')
    const n = Number(el?.dataset.line)
    if (!Number.isInteger(n) || n < 1 || n > view.state.doc.lines) return
    view.dispatch({ selection: { anchor: view.state.doc.line(n).from }, scrollIntoView: true })
    view.focus()
  }
}

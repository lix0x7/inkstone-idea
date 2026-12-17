import { MapMode, type ChangeDesc } from '@codemirror/state'
import type { EditorView } from '@codemirror/view'
import { ArrowRightLeft, ChevronDown, ChevronUp, CodeXml, Copy, Download, Maximize2, createElement } from 'lucide'
import { renderGraph } from './graph-layout'
import { openGraph, closeGraph, type GraphViewState } from './graph-viewer'
import { exportGraph } from './graph-export'
import { observeMedia } from './media'

type Diagram = Awaited<ReturnType<typeof renderGraph>>
type SavedGraph = {
  viewer: GraphViewState
  expanded?: boolean
  left?: number
  rotated?: boolean
}
export type GraphPositions = [number, SavedGraph][]
type Reading = SavedGraph & { previous?: WeakRef<Diagram> }
// 按 UTF-16 上界计入源码和 SVG，不缓存超过预算的单图。
const budget = 2 * 1024 * 1024
const cache = new Map<string, Diagram>()
let positions = new Map<number, Reading>()
let queue = Promise.resolve()
let cacheBytes = 0
const frames = new WeakMap<
  HTMLElement,
  { draw: () => void; layout: () => void; hide: (dispose?: boolean) => void }
>()
let viewport: ResizeObserver | undefined

// 按围栏在文档中的实际位置保存状态，避免内容相同的两张图共享展开和缩放。
export function mapGraphs(changes: ChangeDesc) {
  if (!positions.size) return
  const next = new Map<number, Reading>()
  for (const [at, state] of positions) {
    const pos = changes.mapPos(at, 1, MapMode.TrackAfter)
    if (pos != null) next.set(pos, state)
  }
  positions = next
}

// 休眠时只带走主动调整过的图表状态，不序列化图像、源码或上一帧引用。
export function saveGraphPositions(): GraphPositions {
  closeGraph()
  const saved: GraphPositions = []
  for (const [at, { viewer, expanded, left, rotated }] of positions) {
    if (!expanded && !left && !rotated && viewer.zoom == null) continue
    saved.push([at, { viewer, expanded, left, rotated }])
    if (saved.length === 64) break
  }
  return saved
}

export function restoreGraphPositions(data: GraphPositions) {
  positions = new Map(data)
}

export function resetGraphs() {
  closeGraph()
  viewport?.disconnect()
  viewport = undefined
  positions.clear()
  cache.clear()
  cacheBytes = 0
}

export function graphsReady() {
  return queue
}

export function refreshGraphs() {
  for (const box of document.querySelectorAll<HTMLElement>('.ink-diagram')) {
    if (box.classList.contains('active')) frames.get(box)?.draw()
  }
}

// 小图保持自然尺寸。大图用完两侧空白后再缩小，低于正文可读下限时只在图内横向滚动。
export function graphSize(graph: Pick<Diagram, 'width' | 'height' | 'fontSize'>, available: number, text: number) {
  const target = Math.max(12, text - 1)
  const min = Math.max(12, text * 0.75) / graph.fontSize
  const ratio = Math.max(min, Math.min(1.1, target / graph.fontSize, available / graph.width))
  return { width: Math.round(graph.width * ratio), height: Math.round(graph.height * ratio) }
}

const direction = /^(\s*(?:(?:%%[^\n]*\n)\s*)*(?:flowchart|graph)\s+)(LR|RL|TB|TD|BT)\b/i
const alternate: Record<string, string> = { LR: 'TB', RL: 'BT', TB: 'LR', TD: 'LR', BT: 'RL' }

function tool(title: string, icon: typeof Copy, action: () => void) {
  const button = document.createElement('button')
  button.type = 'button'
  button.title = title
  button.setAttribute('aria-label', title)
  button.append(createElement(icon))
  button.onclick = action
  return button
}

// 图表滚动与文档滚动分开。按下后移动足够距离才开始拖动，避免松手时误开大图。
function gestures(image: HTMLImageElement, scroll: HTMLElement, open: (event?: MouseEvent) => void) {
  let drag: { id: number; x: number; left: number } | undefined
  let moved = false
  image.draggable = false
  image.tabIndex = 0
  image.setAttribute('role', 'button')
  image.setAttribute('aria-label', '查看大图')
  image.onpointerdown = (e) => {
    moved = false
    if (e.button || scroll.scrollWidth <= scroll.clientWidth || e.pointerType === 'touch') return
    drag = { id: e.pointerId, x: e.clientX, left: scroll.scrollLeft }
    image.setPointerCapture(e.pointerId)
  }
  image.onpointermove = (e) => {
    if (!drag || e.pointerId !== drag.id) return
    const dx = e.clientX - drag.x
    if (!moved && Math.abs(dx) < 4) return
    moved = true
    image.classList.add('panning')
    scroll.scrollLeft = drag.left - dx
  }
  image.onlostpointercapture = () => {
    drag = undefined
    image.classList.remove('panning')
  }
  image.onclick = (e) => {
    if (!moved) open(e)
  }
  image.onkeydown = (e) => {
    if (e.key === 'Enter' || e.key === ' ') open()
    else if (e.key === 'ArrowRight' || e.key === 'ArrowLeft')
      scroll.scrollBy({ left: (e.key === 'ArrowRight' ? 1 : -1) * scroll.clientWidth * 0.65 })
    else return
    e.preventDefault()
    e.stopPropagation()
  }
}

// 普通手势由浏览器滚动文档。仅在按住 Shift 时为超宽图接管纵向滚轮。
export function shiftGraphs(active: boolean) {
  for (const scroll of document.querySelectorAll<HTMLElement>('.graph-scroll')) {
    if (!active || !scroll.parentElement?.matches('.left-more,.right-more')) {
      scroll.onwheel = null
      continue
    }
    scroll.onwheel = (e) => {
      if (!e.shiftKey || e.deltaX || !e.deltaY) return
      e.preventDefault()
      scroll.scrollLeft += e.deltaY * (e.deltaMode === 1 ? 16 : 1)
    }
  }
}

function mount(box: HTMLElement, root: HTMLElement, draftLength: number, view?: EditorView) {
  const pre = box.firstElementChild as HTMLElement
  const source = pre.textContent!
  const split = root.closest('article')
  const position = () => {
    if (!view) return 0
    const doc = view.state.doc
    const line = Number(box.dataset.line) || 1
    const base = split ? 1 : doc.lineAt(view.posAtDOM(root) - draftLength).number
    return doc.line(Math.min(doc.lines, base + line - 1)).from
  }
  const at = position()
  const state: Reading = (view && positions.get(at)) || { viewer: {} }
  if (view) positions.set(at, state)

  box.innerHTML =
    '<div class="graph-panel"><div class="graph-scroll"></div><div class="graph-tools" role="group" aria-label="图表操作"></div><button class="graph-fold" hidden></button><button class="graph-message" hidden></button></div>'
  const panel = box.firstElementChild as HTMLElement
  const scroll = panel.querySelector<HTMLElement>('.graph-scroll')!
  const tools = panel.querySelector<HTMLElement>('.graph-tools')!
  const fold = panel.querySelector<HTMLButtonElement>('.graph-fold')!
  const message = panel.querySelector<HTMLElement>('.graph-message')!
  const image = document.createElement('img')
  image.className = 'ink-graph'
  image.alt = 'Mermaid 图表'
  const host = split || view?.scrollDOM
  let current: Diagram | undefined
  let ticket = 0,
    errorLine = 0,
    errorColumn = 0
  scroll.append(pre)
  box.onmousedown = (e) => {
    e.stopPropagation()
    if (e.target === image) e.preventDefault()
  }
  box.ondblclick = (e) => e.stopPropagation()

  // 只借用正文顶层的左右空白，不让嵌套的列表、引用和折叠区越过容器。
  const layout = () => {
    if (!host || !box.isConnected || !current || !box.clientWidth) return
    const col = box.getBoundingClientRect()
    const pane = host.getBoundingClientRect()
    const extra = (
      split
        ? box.parentElement === split || box.parentElement?.classList.contains('preview-block')
        : box.parentElement === root && (draftLength || root.classList.contains('FencedCode'))
    )
      ? Math.max(0, Math.floor(Math.min(col.left - pane.left, pane.left + host.clientWidth - col.right)) - 16)
      : 0
    const size = graphSize(current, col.width + 2 * extra, parseFloat(getComputedStyle(box).fontSize))
    const margin = Math.max(0, Math.min(extra, Math.ceil((size.width - col.width) / 2)))
    panel.style.marginInline = -margin + 'px'
    image.width = size.width
    image.height = size.height
    const limit = Math.floor(host.clientHeight * 0.65)
    const tall = size.height > limit
    const cut = tall && !state.expanded
    fold.hidden = !tall
    if (tall) {
      fold.setAttribute('aria-expanded', String(!cut))
      if (fold.dataset.cut !== String(cut)) {
        fold.dataset.cut = String(cut)
        fold.replaceChildren(createElement(cut ? ChevronDown : ChevronUp), cut ? '展开完整图表' : '收起图表')
      }
    }
    scroll.style.maxHeight = cut ? Math.max(64, limit - 30) + 'px' : ''
    panel.classList.toggle('cut', cut)
    scroll.scrollLeft = state.left || 0
    edges()
    view?.requestMeasure()
  }
  function edges() {
    panel.classList.toggle('left-more', scroll.scrollLeft > 1)
    panel.classList.toggle('right-more', scroll.scrollLeft + scroll.clientWidth < scroll.scrollWidth - 1)
  }
  scroll.onscroll = () => {
    if (!box.isConnected || !current) return
    state.left = scroll.scrollLeft
    edges()
  }
  fold.onclick = () => {
    state.expanded = !state.expanded
    layout()
    if (!state.expanded && box.getBoundingClientRect().top < (host?.getBoundingClientRect().top || 0))
      box.scrollIntoView({ block: 'start' })
  }
  const open = (event?: MouseEvent) => {
    if (!current) return
    // 极宽、极高图按点击处定位，避免进入查看器后字比正文更小。工具栏入口仍可直接看全图。
    if (
      event &&
      state.viewer.zoom == null &&
      (current.width * 0.75 > innerWidth - 32 || current.height * 0.75 > innerHeight - 124)
    ) {
      const rect = image.getBoundingClientRect()
      state.viewer = {
        zoom: 1,
        x: (event.clientX - rect.left) / rect.width,
        y: (event.clientY - rect.top) / rect.height
      }
    }
    openGraph(image, current.width, current.height, state.viewer)
  }
  gestures(image, scroll, open)
  const edit = tool('编辑源码', CodeXml, () => {
    if (!view) return
    const doc = view.state.doc
    const n = doc.lineAt(position()).number + Math.max(1, errorLine)
    const target = doc.line(Math.min(doc.lines, n))
    view.dispatch({
      selection: { anchor: target.from + Math.min(target.length, Math.max(0, errorColumn - 1)) },
      scrollIntoView: true
    })
    view.focus()
  })
  const copy = tool('复制源码', Copy, () => {
    const field = document.createElement('textarea')
    field.style.position = 'fixed'
    field.value = source
    document.body.append(field)
    field.select()
    const copied = document.execCommand('copy')
    field.remove()
    copy.focus({ preventScroll: true })
    report(copied ? '已复制源码' : '复制失败，请在源码中复制')
  })
  const rotate = tool('切换布局方向', ArrowRightLeft, () => {
    state.rotated = !state.rotated
    state.left = 0
    state.viewer = {}
    draw()
  })
  const save = tool('导出图片', Download, () => {
    formats.hidden = !formats.hidden
    save.setAttribute('aria-expanded', String(!formats.hidden))
  })
  const formats = document.createElement('div')
  formats.className = 'graph-formats'
  formats.hidden = true
  formats.onkeydown = (e) => {
    if (e.key === 'Escape') {
      formats.hidden = true
      save.focus()
    }
  }
  for (const format of ['svg', 'png'] as const) {
    const b = document.createElement('button')
    b.textContent = format.toUpperCase()
    b.onclick = async () => {
      formats.hidden = true
      save.setAttribute('aria-expanded', 'false')
      if (!current) return
      try {
        await exportGraph(image, current.width, current.height, format)
      } catch (error) {
        report('导出失败，' + String(error))
      }
    }
    formats.append(b)
  }
  message.onclick = () => edit.click()
  tools.append(
    tool('查看大图', Maximize2, () => open()),
    edit,
    copy,
    rotate,
    save,
    formats
  )
  tools.addEventListener('focusout', (e) => {
    if (!tools.contains(e.relatedTarget as Node)) {
      formats.hidden = true
      save.setAttribute('aria-expanded', 'false')
    }
  })
  function report(text: string) {
    const status = document.getElementById('status')
    if (!status) return
    status.textContent = text
    window.setTimeout(() => {
      if (status.textContent === text) status.textContent = ''
    }, 2500)
  }

  function show(graph: Diagram, key?: string) {
    if (key) state.previous = new WeakRef(graph)
    if (current === graph) return
    current = graph
    image.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(graph.svg)
    scroll.style.height = ''
    scroll.replaceChildren(image)
    panel.classList.add('ready')
    layout()
  }
  // 总是串行调用 Mermaid，避免不同图和主题的全局配置相互影响。复用渲染结果并限制缓存占用。
  let timer = 0
  function draw() {
    observer?.observe(box)
    window.clearTimeout(timer)
    const dark = document.body.classList.contains('dark')
    box.classList.toggle('is-dark', dark)
    const version = ++ticket
    const body = state.rotated
      ? source.replace(direction, (_, start: string, dir: string) => start + alternate[dir.toUpperCase()])
      : source
    const key = Number(dark) + body
    rotate.hidden = !direction.test(source)
    rotate.setAttribute('aria-pressed', String(!!state.rotated))
    message.hidden = true
    panel.classList.remove('failed')
    errorLine = errorColumn = 0
    const hit = cache.get(key)
    if (hit) {
      cache.delete(key)
      cache.set(key, hit)
      show(hit, key)
      return
    }
    const last = state.previous?.deref()
    if (last) show(last)
    const enqueue = () => {
      queue = queue
        .then(async () => {
          if (!box.isConnected || ticket !== version) return
          let graph = cache.get(key)
          if (!graph) {
            graph = await renderGraph(body, dark)
            if (!box.isConnected || ticket !== version) return
            const bytes = 2 * (key.length + graph.svg.length)
            if (bytes <= budget) {
              cache.set(key, graph)
              cacheBytes += bytes
              while (cache.size > 24 || cacheBytes > budget) {
                const oldest = cache.keys().next().value!
                cacheBytes -= 2 * (oldest.length + cache.get(oldest)!.svg.length)
                cache.delete(oldest)
              }
            }
          }
          show(graph, key)
        })
        .catch((error) => {
          if (!box.isConnected || ticket !== version) return
          const reason = String(error)
          errorLine = error.line || 0
          errorColumn = error.column || 0
          message.hidden = false
          message.textContent =
            'Mermaid ' +
            (errorLine ? '第 ' + errorLine + ' 行' + (errorColumn ? '第 ' + errorColumn + ' 列' : '') : '') +
            '解析失败' +
            (current ? '，显示上次成功结果' : '') +
            '。'
          message.title = reason.slice(0, 1000)
          panel.classList.add('failed')
          view?.requestMeasure()
        })
    }
    if (draftLength)
      timer = window.setTimeout(() => {
        if (box.isConnected) enqueue()
      }, 180)
    else enqueue()
  }
  // 离屏时撤销尚未执行的任务，卸载图像并保留滚动高度。再次进入时按原位置恢复。
  const observer = host && window.ResizeObserver ? new ResizeObserver(layout) : undefined
  function hide(dispose?: boolean) {
    observer?.disconnect()
    window.clearTimeout(timer)
    ticket++
    if (!current) return
    if (!dispose && box.isConnected) scroll.style.height = scroll.clientHeight + 'px'
    image.removeAttribute('src')
    image.remove()
    current = undefined
  }
  if (host && observer) {
    if (!viewport) {
      viewport = new ResizeObserver(() => {
        for (const el of document.querySelectorAll<HTMLElement>('.ink-diagram')) frames.get(el)?.layout()
      })
    }
    viewport.observe(host)
  }
  frames.set(box, { draw, layout, hide })
  draw()
}

export function hydrate(root: HTMLElement, view?: EditorView, draftLength = 0, printing = false) {
  const host = root.closest('article') || view?.scrollDOM
  for (const block of root.querySelectorAll<HTMLElement>('pre > code.language-mermaid')) {
    const source = block.textContent!
    if (block.closest('.ink-diagram') || source.length > 24000 || /%%\s*\{|^\s*---/.test(source)) continue
    const pre = block.parentElement!
    const box = document.createElement('div')
    box.className = 'ink-diagram'
    box.contentEditable = 'false'
    if (pre.dataset.line) box.dataset.line = pre.dataset.line
    pre.removeAttribute('data-line')
    pre.replaceWith(box)
    box.append(pre)
    observeMedia(box, host, printing, (active, dispose) => {
      box.classList.toggle('active', active)
      const frame = frames.get(box)
      if (!active) frame?.hide(dispose)
      else if (frame) frame.draw()
      else mount(box, root, draftLength, view)
    })
  }
}

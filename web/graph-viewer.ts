import { createElement, Map as MapIcon, Minus, Plus, X } from 'lucide'

export type GraphViewState = { zoom?: number; x?: number; y?: number }
let dismiss: (() => void) | undefined

export function closeGraph() {
  dismiss?.()
}

// 只展示已有的静态图片，图表内容不进入对话框 DOM。
export function openGraph(image: HTMLImageElement, width: number, height: number, state: GraphViewState) {
  closeGraph()
  const dialog = document.createElement('dialog')
  dialog.className = 'graph-viewer'
  dialog.setAttribute('aria-label', 'Mermaid 图表')
  dialog.innerHTML = `
    <div class="graph-title">Mermaid<button aria-label="关闭" title="关闭 (Esc)"></button></div>
    <div class="graph-canvas" tabindex="0" autofocus>
      <img alt="Mermaid 图表" draggable="false">
      <div class="graph-minimap" aria-hidden="true">
        <div><img alt="" draggable="false"><span></span></div>
      </div>
    </div>
    <div class="graph-controls">
      <button aria-label="缩小" title="缩小"></button>
      <output class="graph-scale"></output>
      <button aria-label="放大" title="放大"></button>
      <button>适应窗口</button>
      <button>原始大小</button>
      <button aria-label="缩略图" title="缩略图"></button>
    </div>`
  const canvas = dialog.querySelector<HTMLElement>('.graph-canvas')!
  const picture = canvas.querySelector('img')!
  const map = canvas.querySelector<HTMLElement>('.graph-minimap')!
  const miniature = map.querySelector('img')!
  const indicator = map.querySelector('span')!
  const output = dialog.querySelector('output')!
  const [close, minus, plus, fit, original, toggle] = dialog.querySelectorAll('button')
  close.append(createElement(X))
  minus.append(createElement(Minus))
  plus.append(createElement(Plus))
  toggle.append(createElement(MapIcon))
  picture.src = miniature.src = image.src
  document.body.append(dialog)
  dialog.showModal()

  // 以视口中心对应的图内坐标记录平移，窗口变化时仍能看到正在阅读的节点。
  let zoom = state.zoom ?? 1
  let fitting = state.zoom == null
  let cx = (state.x ?? 0.5) * width
  let cy = (state.y ?? 0.5) * height
  let showMap = true
  function draw() {
    const w = canvas.clientWidth
    const h = canvas.clientHeight
    if (!w || !h) return
    if (fitting) zoom = Math.min(1.1, Math.max(1, w - 32) / width, Math.max(1, h - 32) / height)
    const dx = Math.min(width, w / zoom) / 2
    const dy = Math.min(height, h / zoom) / 2
    cx = Math.min(width - dx, Math.max(dx, cx))
    cy = Math.min(height - dy, Math.max(dy, cy))
    picture.style.width = width * zoom + 'px'
    picture.style.height = height * zoom + 'px'
    picture.style.transform = `translate(${w / 2 - cx * zoom}px, ${h / 2 - cy * zoom}px)`
    const overflow = width * zoom > w || height * zoom > h
    canvas.classList.toggle('pannable', overflow)
    const label = Math.round(zoom * 100) + '%'
    if (output.value !== label) output.value = label
    minus.disabled = zoom <= 0.1
    plus.disabled = zoom >= 8
    toggle.hidden = !overflow
    toggle.setAttribute('aria-pressed', String(showMap))
    map.hidden = toggle.hidden || !showMap
    if (map.hidden) return
    const ratio = Math.min(160 / width, 112 / height, (w * 0.3) / width, (h * 0.3) / height)
    miniature.style.width = width * ratio + 'px'
    miniature.style.height = height * ratio + 'px'
    indicator.style.left = (cx - dx) * ratio + 'px'
    indicator.style.top = (cy - dy) * ratio + 'px'
    indicator.style.width = 2 * dx * ratio + 'px'
    indicator.style.height = 2 * dy * ratio + 'px'
  }

  // 缩放前后保持指针下方的图内坐标不变。
  function scale(next: number, event?: MouseEvent) {
    next = Math.min(8, Math.max(0.1, next))
    if (event) {
      const box = canvas.getBoundingClientRect()
      cx += (event.clientX - box.left - box.width / 2) * (1 / zoom - 1 / next)
      cy += (event.clientY - box.top - box.height / 2) * (1 / zoom - 1 / next)
    }
    zoom = next
    fitting = false
    draw()
  }
  minus.onclick = () => scale(zoom / 1.25)
  plus.onclick = () => scale(zoom * 1.25)
  original.onclick = () => scale(1)
  fit.onclick = () => {
    fitting = true
    draw()
  }
  toggle.onclick = () => {
    showMap = !showMap
    draw()
  }
  canvas.ondblclick = (e) => {
    if (map.contains(e.target as Node)) return
    if (!fitting && zoom === 1) fit.click()
    else scale(1, e)
  }

  // 画布拖拽移动整张图，缩略图拖拽移动视口，点击缩略图空白处直接定位。
  canvas.onpointerdown = (e) => {
    if (e.button || !e.isPrimary) return
    const navigating = map.contains(e.target as Node)
    const rect = miniature.getBoundingClientRect()
    if (navigating && e.target !== indicator) {
      cx = ((e.clientX - rect.left) * width) / rect.width
      cy = ((e.clientY - rect.top) * height) / rect.height
      draw()
    }
    const x = cx,
      y = cy
    ;(navigating ? map : canvas).setPointerCapture(e.pointerId)
    canvas.onpointermove = (move) => {
      if (move.pointerId !== e.pointerId) return
      cx = x + (move.clientX - e.clientX) * (navigating ? width / rect.width : -1 / zoom)
      cy = y + (move.clientY - e.clientY) * (navigating ? height / rect.height : -1 / zoom)
      draw()
    }
  }
  canvas.onlostpointercapture = () => (canvas.onpointermove = null)
  let lastPan = -Infinity
  canvas.onwheel = (e) => {
    e.preventDefault()
    // Chromium 把触控板捏合映射为 Ctrl+滚轮，连续的像素滚动用于平移。
    const wheel = e.deltaMode !== 0 || (!e.deltaX && e.timeStamp - lastPan > 160 && Math.abs(e.deltaY) >= 50)
    if (e.ctrlKey || e.metaKey || (!e.shiftKey && wheel)) {
      const factor = e.ctrlKey ? Math.exp(-e.deltaY / 100) : Math.pow(1.2, -Math.sign(e.deltaY))
      if (factor > 1 || zoom > 0.1) scale(zoom * factor, e)
      return
    }
    lastPan = e.timeStamp
    cx += (e.shiftKey && !e.deltaX ? e.deltaY : e.deltaX) / zoom
    if (!e.shiftKey) cy += e.deltaY / zoom
    draw()
  }
  dialog.onkeydown = (e) => {
    if (e.key === 'Escape') closeGraph()
    else if (e.key === '+' || e.key === '=') plus.click()
    else if (e.key === '-') minus.click()
    else if (e.key === '0') original.click()
    else if (e.key.startsWith('Arrow')) {
      const step = (e.shiftKey ? 200 : 50) / zoom
      if (e.key === 'ArrowLeft') cx -= step
      if (e.key === 'ArrowRight') cx += step
      if (e.key === 'ArrowUp') cy -= step
      if (e.key === 'ArrowDown') cy += step
      draw()
    } else return
    e.preventDefault()
    e.stopPropagation()
  }
  const resize = new ResizeObserver(draw)
  resize.observe(canvas)
  draw()
  close.onclick = dialog.oncancel = closeGraph
  dismiss = () => {
    state.zoom = fitting ? undefined : zoom
    state.x = cx / width
    state.y = cy / height
    resize.disconnect()
    dialog.close()
    dialog.remove()
    dismiss = undefined
  }
}

type Watch = { observer?: IntersectionObserver; visible: (active: boolean, dispose?: boolean) => void }
const observers = new Map<HTMLElement, IntersectionObserver>()
const watched = new Map<HTMLElement, Watch>()

// 编辑区、分屏各用一个观察器。预读临近内容，滚远后只保留占位大小。
export function observeMedia(
  el: HTMLElement,
  host: HTMLElement | undefined,
  printing: boolean,
  change: (active: boolean, dispose?: boolean) => void
) {
  if (watched.has(el)) return
  let active = false
  const watch: Watch = {
    visible(next, dispose) {
      if (next === active) return
      active = next
      change(next, dispose)
    }
  }
  watched.set(el, watch)
  if (!host || printing || !window.IntersectionObserver) {
    watch.visible(true)
    return
  }
  let observer = observers.get(host)
  if (!observer) {
    observer = new IntersectionObserver(
      (entries) => {
        for (const { target, isIntersecting } of entries) {
          const item = watched.get(target as HTMLElement)
          if (item && item.observer === observer) item.visible(isIntersecting && target.isConnected)
        }
      },
      { root: host, rootMargin: '480px 0px' }
    )
    observers.set(host, observer)
  }
  watch.observer = observer
  observer.observe(el)
}

export function releaseMedia(root: HTMLElement) {
  if (!watched.size) return
  for (const el of root.querySelectorAll<HTMLElement>('.ink-diagram, img[data-local], img[data-inline]')) {
    const item = watched.get(el)
    if (!item) continue
    item.observer?.unobserve(el)
    item.visible(false, true)
    watched.delete(el)
  }
}

// 图片不保留离屏副本。相同路径共享一次读取，同时最多有两份宿主响应在途。
const visible = new Map<string, Set<HTMLImageElement>>()
const pending = new Set<string>()
const reading = new Map<string, string>()
let serial = 0
const idle = new Set<() => void>()

function pump() {
  while (pending.size && reading.size < 2) {
    const path = pending.values().next().value!
    pending.delete(path)
    const id = 'image-' + ++serial
    reading.set(id, path)
    window.hostPost!({ type: 'image', id, path })
  }
  if (!reading.size) {
    for (const done of idle) done()
    idle.clear()
  }
}

export function loadedImage(id: string, data: string) {
  const path = reading.get(id)
  if (!path) return
  reading.delete(id)
  for (const img of visible.get(path) || []) {
    if (!img.isConnected) continue
    if (data) img.src = data
    else {
      img.removeAttribute('src')
      img.style.display = img.style.width = img.style.height = img.style.visibility = ''
    }
  }
  pump()
}

export function loadImages(root: HTMLElement, host: HTMLElement, printing: boolean) {
  for (const img of root.querySelectorAll<HTMLImageElement>('img[data-local], img[data-inline]')) {
    if (watched.has(img)) continue
    let path = ''
    if (img.dataset.local) {
      if (!window.hostPost) continue
      try {
        path = decodeURIComponent(img.dataset.local)
      } catch {
        img.title = '图片路径无效'
        continue
      }
    }
    img.decoding = 'async'
    img.onload = img.onerror = () => {
      if (img.hasAttribute('src'))
        img.style.display = img.style.width = img.style.height = img.style.visibility = ''
    }
    observeMedia(img, host, printing, (active, dispose) => {
      if (!active) {
        // 无 src 的图片会按 alt 文本排版，需保存行内盒的宽高才能避免滚动位置跳动。
        if (!dispose && img.naturalHeight) {
          const { width, height } = img.getBoundingClientRect()
          Object.assign(img.style, {
            display: 'inline-block',
            visibility: 'hidden',
            width: width + 'px',
            height: height + 'px'
          })
        }
        img.removeAttribute('src')
        const group = visible.get(path)
        group?.delete(img)
        if (!group?.size) {
          pending.delete(path)
          visible.delete(path)
        }
        return
      }
      if (!path) {
        img.src = img.dataset.inline!
        return
      }
      const group = visible.get(path) || new Set<HTMLImageElement>()
      const first = group.values().next().value
      group.add(img)
      visible.set(path, group)
      if (first?.src) img.src = first.src
      else if (!first && !Array.from(reading.values()).includes(path)) {
        pending.add(path)
        pump()
      }
    })
  }
}

export function imagesReady() {
  if (!reading.size) return Promise.resolve()
  return new Promise<void>((resolve) => idle.add(resolve))
}

export function resetImages() {
  for (const observer of observers.values()) observer.disconnect()
  observers.clear()
  for (const item of watched.values()) item.visible(false, true)
  watched.clear()
  visible.clear()
  pending.clear()
  reading.clear()
  pump()
}

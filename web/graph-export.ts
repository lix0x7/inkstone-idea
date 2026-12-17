const namespace = 'http://www.w3.org/2000/svg'
const prefix = 'data:image/svg+xml;charset=utf-8,'
const elements = new Set(
  'svg g path rect circle ellipse line polyline polygon text tspan title desc defs linearGradient stop'.split(' ')
)
const attributes = new Set(
  (
    'viewBox width height x y dx dy x1 y1 x2 y2 cx cy r rx ry d points transform ' +
    'fill fill-rule fill-opacity stroke stroke-width stroke-opacity stroke-linecap stroke-linejoin stroke-dasharray ' +
    'stroke-dashoffset font-family font-size font-weight font-style opacity text-anchor dominant-baseline xml:space ' +
    'id offset gradientUnits stop-color stop-opacity color stroke-miterlimit clip-rule letter-spacing text-decoration'
  ).split(' ')
)

// 独立打开的 SVG 没有图片沙箱。只保留静态图元，不复制样式表、链接、事件或外部资源。
function standalone(image: HTMLImageElement, width: number, height: number) {
  if (!image.src.startsWith(prefix)) throw new Error('图表尚未就绪')
  const source = decodeURIComponent(image.src.slice(prefix.length))
  if (/<!DOCTYPE|<\?/i.test(source)) throw new Error('无效的图表格式')
  const doc = new DOMParser().parseFromString(source, 'image/svg+xml')
  const root = doc.documentElement
  if (root.localName !== 'svg' || root.namespaceURI !== namespace) throw new Error('无效的图表格式')
  doc.querySelectorAll('animate,animateMotion,style').forEach((node) => node.remove())
  doc.querySelectorAll('a').forEach((link) => link.replaceWith(...link.childNodes))
  for (const node of doc.querySelectorAll('*')) {
    if (node.namespaceURI !== namespace || !elements.has(node.tagName)) throw new Error('图表包含不支持的元素')
    for (const attr of [...node.attributes]) {
      if (
        !attributes.has(attr.name) ||
        (/[\\;/]|url\s*\(/i.test(attr.value) && !/^url\(#[\w-]+\)$/.test(attr.value))
      )
        node.removeAttributeNode(attr)
    }
  }
  const [x, y] = root
    .getAttribute('viewBox')!
    .trim()
    .split(/[\s,]+/)
  root.setAttribute('width', String(width))
  root.setAttribute('height', String(height))
  // 保留负坐标视口和编辑器底色，深色主题导出的文字在白底上仍然清晰。
  const paper = doc.createElementNS(namespace, 'rect')
  paper.setAttribute('x', x)
  paper.setAttribute('y', y)
  paper.setAttribute('width', String(width))
  paper.setAttribute('height', String(height))
  paper.setAttribute('fill', getComputedStyle(document.body).backgroundColor)
  root.prepend(paper)
  return new XMLSerializer().serializeToString(root)
}

export async function exportGraph(image: HTMLImageElement, width: number, height: number, format: 'svg' | 'png') {
  if (![width, height].every((n) => n > 0 && Number.isFinite(n))) throw new Error('无效的图表尺寸')
  const svg = standalone(image, width, height)
  let url: string
  if (format === 'png') {
    // 按原图渲染，兼顾高分屏清晰度与超长图的显存占用。
    const scale = Math.min(2, 16384 / Math.max(width, height), Math.sqrt(16_000_000 / (width * height)))
    const canvas = document.createElement('canvas')
    canvas.width = Math.max(1, Math.floor(width * scale))
    canvas.height = Math.max(1, Math.floor(height * scale))
    const raster = new Image()
    raster.src = prefix + encodeURIComponent(svg)
    await raster.decode()
    const ctx = canvas.getContext('2d')
    if (!ctx) throw new Error('无法创建图片画布')
    ctx.drawImage(raster, 0, 0, canvas.width, canvas.height)
    url = canvas.toDataURL('image/png')
  } else {
    url = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader()
      reader.onload = () => resolve(String(reader.result))
      reader.onerror = () => reject(reader.error)
      reader.readAsDataURL(new Blob([svg], { type: 'image/svg+xml' }))
    })
  }
  const data = url.split(',')[1]
  if (!data || data.length > Math.ceil((16 * 1024 * 1024) / 3) * 4) throw new Error('导出图片超出 16 MiB')
  if (window.hostPost) {
    window.hostPost({ type: 'exportGraph', format, data })
    return
  }
  const link = document.createElement('a')
  link.download = 'mermaid.' + format
  link.href = url
  link.click()
}

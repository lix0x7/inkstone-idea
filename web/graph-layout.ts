import {
  amber,
  amberDark,
  blue,
  blueDark,
  pink,
  pinkDark,
  slate,
  slateDark,
  teal,
  tealDark,
  violet,
  violetDark
} from '@radix-ui/colors'

let diagramId = 0
const fontSize = 16
const radius = 13

// 在 Radix 的两档文字色之间取深蓝，导出 SVG 时仍使用通用的十六进制色值。
const blueInk =
  '#' +
  [1, 3, 5]
    .map((i) => {
      const a = parseInt(blue.blue11.slice(i, i + 2), 16)
      const b = parseInt(blue.blue12.slice(i, i + 2), 16)
      return Math.round(0.6 * a + 0.4 * b)
        .toString(16)
        .padStart(2, '0')
    })
    .join('')

// 图片和导出文件无法继承编辑器的 CSS 变量，直接把 Radix 色值交给 Mermaid。
function palette(dark: boolean) {
  const gray = dark ? slateDark : slate
  const accent = dark ? tealDark : teal
  const note = dark ? amberDark : amber
  const purple = dark ? violetDark : violet
  const sky = dark ? blueDark : blue
  const rose = dark ? pinkDark : pink
  // 覆盖全部十二个分组，避免深色主题下第七个扇区起使用接近黑色的推导色。
  const series = [
    accent.teal7,
    purple.violet7,
    note.amber7,
    sky.blue7,
    rose.pink7,
    gray.slate7,
    accent.teal4,
    purple.violet4,
    note.amber4,
    sky.blue4,
    rose.pink4,
    gray.slate4
  ]
  const ink = gray.slate12
  return {
    darkMode: dark,
    fontSize: fontSize + 'px',
    background: gray.slate1,
    primaryColor: sky.blue3,
    primaryBorderColor: dark ? sky.blue7 : gray.slate7,
    primaryTextColor: dark ? sky.blue12 : blueInk,
    nodeTextColor: dark ? sky.blue12 : blueInk,
    actorTextColor: dark ? sky.blue12 : blueInk,
    nodePaddingX: 24,
    nodePaddingY: 17,
    radius,
    arrowheadGap: 7,
    arrowheadLength: 4,
    arrowheadWidth: 8,
    strokeWidth: 0.5,
    secondaryColor: gray.slate2,
    secondaryBorderColor: gray.slate7,
    secondaryTextColor: ink,
    tertiaryColor: gray.slate3,
    tertiaryBorderColor: gray.slate8,
    tertiaryTextColor: ink,
    textColor: ink,
    lineColor: dark ? gray.slate10 : gray.slate9,
    edgeLabelBackground: gray.slate2,
    noteBkgColor: note.amber3,
    noteBorderColor: note.amber8,
    noteTextColor: note.amber12,
    pieStrokeColor: gray.slate1,
    pieOuterStrokeColor: gray.slate1,
    seriesColorArray: series,
    cScale: series,
    cScaleInv: series.map(() => gray.slate9),
    cScaleLabel: series.map(() => ink),
    git: series,
    gitBranchLabel: series.map(() => ink)
  }
}

// Mermaid 13 的普通矩形和实心箭头没有主题开关。只处理其标准图元，让预览、查看器和导出使用同一份 SVG。
function styleFlowchart(svg: string, lineColor: string) {
  const doc = new window.DOMParser().parseFromString(svg, 'image/svg+xml')
  doc.querySelector('g.nodes')?.setAttribute('font-weight', '500')
  for (const rect of doc.querySelectorAll('g.node > rect:only-of-type:not([rx]):not([ry])')) {
    rect.setAttribute('rx', String(radius))
  }
  doc.querySelector('g.edgePaths')?.setAttribute('stroke-width', '1')
  for (const mark of doc.querySelectorAll('g.flowchart-link.edge-thickness-normal > path.marker')) {
    if (mark.getAttribute('fill') !== lineColor) continue
    const parts = /^M([\d.,-]+)L([\d.,-]+)L([\d.,-]+)Z$/.exec(mark.getAttribute('d') || '')
    if (!parts) continue
    // 从三角形的两个底角画到尖端，并补齐 Mermaid 为箭头预留的线段。
    const [, tip, left, right] = parts
    const [x1, y1] = left.split(',').map(Number)
    const [x2, y2] = right.split(',').map(Number)
    mark.setAttribute('d', `M${left}L${tip}L${right}M${tip}L${(x1 + x2) / 2},${(y1 + y2) / 2}`)
    mark.setAttribute('fill', 'none')
    mark.setAttribute('stroke', lineColor)
    mark.setAttribute('stroke-linejoin', 'round')
  }
  return new window.XMLSerializer().serializeToString(doc.documentElement)
}

// 让布局引擎按实际字体测量节点。保留用户指定的方向，由外层视口处理超宽图。
export async function renderGraph(source: string, dark: boolean) {
  const { default: mermaid } = await import('mermaid')
  if (!diagramId) {
    mermaid.initialize({
      startOnLoad: false,
      securityLevel: 'stricter',
      suppressErrorRendering: true,
      maxEdges: 500,
      output: { cssVariables: false },
      theme: 'base',
      fontFamily: '-apple-system, PingFang SC, Microsoft YaHei, Arial, sans-serif',
      flowchart: { minNodeWidth: 24, padding: 9, rankSpacing: 40, nodeSpacing: 46, wrappingWidth: 160 },
      state: { minNodeWidth: 40 },
      sequence: { width: 90, height: 44, actorMargin: 36, diagramMarginX: 16 },
      gantt: { fontSize, sectionFontSize: fontSize, barHeight: 24 }
    })
  }
  const themeVariables = palette(dark)
  const { svg, width, height, diagramType } = await mermaid.render('inkGraph' + ++diagramId, source, {
    config: { darkMode: dark, themeVariables }
  })
  // Mermaid 13 直接返回 viewBox 的宽高，图的原点可能为负数。
  return {
    svg: diagramType.startsWith('flowchart') ? styleFlowchart(svg, themeVariables.lineColor) : svg,
    width,
    height,
    fontSize
  }
}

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
    primaryColor: accent.teal3,
    primaryBorderColor: accent.teal8,
    primaryTextColor: ink,
    secondaryColor: gray.slate2,
    secondaryBorderColor: gray.slate7,
    secondaryTextColor: ink,
    tertiaryColor: gray.slate3,
    tertiaryBorderColor: gray.slate8,
    tertiaryTextColor: ink,
    textColor: ink,
    lineColor: gray.slate11,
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
      flowchart: { minNodeWidth: 24, padding: 9, rankSpacing: 36, nodeSpacing: 28, wrappingWidth: 160 },
      state: { minNodeWidth: 40 },
      sequence: { width: 90, height: 44, actorMargin: 36, diagramMarginX: 16 },
      gantt: { fontSize, sectionFontSize: fontSize, barHeight: 24 }
    })
  }
  const { svg, width, height } = await mermaid.render('inkGraph' + ++diagramId, source, {
    config: { darkMode: dark, themeVariables: palette(dark) }
  })
  // Mermaid 13 直接返回 viewBox 的宽高，图的原点可能为负数。
  return { svg, width, height, fontSize }
}

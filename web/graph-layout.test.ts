import test from 'node:test'
import assert from 'node:assert/strict'
import { JSDOM } from 'jsdom'
import { blue, blueDark, slate, slateDark } from '@radix-ui/colors'
import { renderGraph } from './graph-layout'

Object.assign(globalThis, { window: new JSDOM('').window })

test('短标签不再占 180px，中文按内容分配宽度，长句换行且不丢字', async () => {
  const sentence = '接口测试过程中应确保任务状态变化及反馈记录的完整性'
  const { svg, fontSize } = await renderGraph('flowchart LR\nA --> B[生产环境] --> C[' + sentence + ']', false)
  const doc = new JSDOM(svg, { contentType: 'image/svg+xml' }).window.document
  const nodes = [...doc.querySelectorAll('g.node')]
  const widths = nodes.map((n) => Number(n.querySelector('rect')!.getAttribute('width')))
  assert.ok(widths[0] < 90 && widths[1] > widths[0])
  assert.ok(widths[1] > 4 * fontSize)
  const lines = [...nodes[2].querySelectorAll('tspan')].map((line) => line.textContent!)
  assert.ok(lines.length > 1 && lines.every((line) => line.length * fontSize < widths[2]))
  assert.equal(lines.join(''), sentence)
})

test('横竖方向和负坐标视口均保留，返回值与 SVG 实际尺寸一致', async () => {
  const lr = await renderGraph('graph LR\nA --> B --> C', false)
  const tb = await renderGraph('graph TB\nA --> B --> C', false)
  const seq = await renderGraph('sequenceDiagram\n张三->>李四: 你好', false)
  assert.ok(lr.width > lr.height && tb.height > tb.width)
  assert.match(seq.svg, /viewBox="-/)
  for (const { svg, width, height } of [lr, tb, seq]) {
    const box = svg
      .match(/viewBox="([^"]+)"/)![1]
      .split(' ')
      .map(Number)
    assert.deepEqual(box.slice(2), [width, height])
  }
})

test('亮暗主题并发渲染使用独立的颜色与图表 ID，用户显式设置的颜色有效', async () => {
  const source = 'flowchart LR\nA --> B\nstyle A fill:#1188cc'
  const [light, dark] = await Promise.all([renderGraph(source, false), renderGraph(source, true)])
  assert.ok(light.svg.includes(blue.blue3) && dark.svg.includes(blueDark.blue3))
  assert.ok(light.svg.includes(slate.slate9) && dark.svg.includes(slateDark.slate10))
  assert.notEqual(light.svg.match(/id="([^"]+)"/)![1], dark.svg.match(/id="([^"]+)"/)![1])
  assert.equal(light.width, dark.width)
  assert.equal(light.height, dark.height)
  for (const { svg } of [light, dark]) {
    assert.match(svg, /fill="#1188cc"/)
    assert.doesNotMatch(svg, /var\(|<foreignObject|<script/i)
  }
})

test('保持 Mermaid 边数上限', async () => {
  const chain = Array.from({ length: 502 }, (_, i) => 'n' + i).join('-->')
  await assert.rejects(renderGraph('flowchart LR\n' + chain, false), { code: 'LIMIT' })
})

test('流程图使用浅蓝圆角和开放箭头，保留其他形状、连线和显式配色', async () => {
  const { svg } = await renderGraph(
    [
      'flowchart TD',
      'A[输入] --> B{确认}',
      'B --> C[(存储)]',
      'B --x D[取消]',
      'D --- E[归档]',
      'style D fill:#ffeeaa,stroke:#663300,color:#221100,stroke-width:2px',
      'linkStyle 1 stroke:#be3434,stroke-width:2px'
    ].join('\n'),
    false
  )
  const doc = new window.DOMParser().parseFromString(svg, 'image/svg+xml')
  const box = doc.querySelector('g[data-id="A"] rect')!
  assert.equal(box.getAttribute('fill'), blue.blue3)
  assert.equal(box.getAttribute('stroke'), slate.slate7)
  assert.equal(box.getAttribute('stroke-width'), '0.5')
  assert.ok(Number(box.getAttribute('rx')) > 8)
  assert.ok(doc.querySelector('g[data-id="B"] polygon'))
  assert.ok(doc.querySelector('g[data-id="C"] path'))
  assert.equal(doc.querySelector('g[data-id="D"] rect')!.getAttribute('fill'), '#ffeeaa')
  assert.equal(doc.querySelector('g[data-id="D"] text')!.getAttribute('fill'), '#221100')
  const edges = doc.querySelectorAll('g.flowchart-link')
  const marker = edges[0].querySelector('path.marker')!
  assert.equal(marker.getAttribute('fill'), 'none')
  assert.equal(marker.getAttribute('stroke'), slate.slate9)
  assert.doesNotMatch(marker.getAttribute('d')!, /Z/)
  assert.equal(edges[1].querySelector('path')?.getAttribute('stroke'), '#be3434')
  assert.match(edges[2].querySelector('path.marker')!.getAttribute('d')!, /^M[^L]+L[^M]+M[^L]+L/)
  assert.equal(edges[3].querySelector('.marker'), null)
})

test('时序图参与者也使用默认蓝色，深色下文字足够明亮', async () => {
  const { svg } = await renderGraph('sequenceDiagram\n甲->>乙: 确认', true)
  const doc = new window.DOMParser().parseFromString(svg, 'image/svg+xml')
  assert.equal(doc.querySelector('rect.actor')!.getAttribute('fill'), blueDark.blue3)
  assert.equal(doc.querySelector('text.actor')!.getAttribute('fill'), blueDark.blue12)
})

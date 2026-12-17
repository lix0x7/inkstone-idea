// 用正式渲染入口和官方样例比对。运行 node scripts/spec.mjs，测试语料与报告留在 build。
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { JSDOM } from 'jsdom'
import { tsImport } from 'tsx/esm/api'

mkdirSync('build', { recursive: true })
const { window } = new JSDOM('<!doctype html>')
Object.assign(globalThis, { window, document: window.document })
const { render } = await tsImport('../web/render.ts', import.meta.url)

const suites = [
  {
    name: 'CommonMark 0.31.2',
    id: 'commonmark',
    count: 652,
    url: 'https://spec.commonmark.org/0.31.2/spec.json',
    sha: 'd431b29d97b6f73e69d547109cf5081578fac931e72afe95639ebe766c1b2a20'
  },
  {
    name: 'GFM 0.29',
    id: 'gfm',
    count: 677,
    url: 'https://github.github.com/gfm/',
    sha: 'b153d814fdfc8624bb6da7449162c1cd707a637f7d1c1b636eb44b9cf63fa220'
  }
]

// GFM 官网只提供 HTML，逐节提取输入和预期结果，按规范还原制表符。
function gfmCases(html) {
  const doc = new JSDOM(html).window.document
  const cases = []
  let section
  for (const el of doc.querySelectorAll('.definition:is(h1,h2,h3,h4), div.example')) {
    if (!el.matches('div')) {
      el.querySelector('.number')?.remove()
      section = el.textContent.trim()
      continue
    }
    const code = (lang) => el.querySelector('.language-' + lang).textContent.replaceAll('→', '\t')
    cases.push({ example: Number(el.id.slice(8)), section, markdown: code('markdown'), html: code('html') })
  }
  return cases
}

async function examples(suite) {
  const path = 'build/' + suite.id + '.json'
  if (!existsSync(path)) {
    const result = await fetch(suite.url, { signal: AbortSignal.timeout(30000) })
    if (!result.ok) throw new Error(suite.url + ' ' + result.status)
    const raw = await result.text()
    if (createHash('sha256').update(raw).digest('hex') !== suite.sha)
      throw new Error('请先核验官方语料变更 ' + suite.url)
    writeFileSync(path, suite.id === 'gfm' ? JSON.stringify(gfmCases(raw), null, 2) : raw)
  }
  const data = JSON.parse(readFileSync(path, 'utf8'))
  if (data.length !== suite.count || data.some((c, i) => c.example !== i + 1 || !c.section))
    throw new Error('样例缺失或顺序异常 ' + suite.name)
  return data
}

// 两边均在惰性文档解析 HTML，保留空白、元素、URL 和文字，仅剔除编辑器定位元数据。
function canonical(html) {
  const template = document.createElement('template')
  template.innerHTML = html
  for (const el of template.content.querySelectorAll('[data-line]')) el.removeAttribute('data-line')
  for (const el of template.content.querySelectorAll('[id^="ink-h-"]')) el.removeAttribute('id')
  return template.innerHTML
}

const report = [
  '# Markdown 规范样例实测',
  '',
  '使用仓库 web/render.ts 的 render()，包含默认扩展、代码高亮和 HTML 净化。' +
    '本次使用 Node.js ' +
    process.version +
    '、markdown-it ' +
    JSON.parse(readFileSync('node_modules/markdown-it/package.json')).version +
    ' 和 jsdom ' +
    JSON.parse(readFileSync('node_modules/jsdom/package.json')).version +
    '。',
  '',
  '逐字一致比较原始 HTML，因编辑器在几乎每个块上追加分屏滚动行号，这一项预期很低。DOM 一致比较两边经相同 HTML 解析器序列化的结果，仅忽略 data-line 和 ink-h- 开头的标题定位 ID。保留其余属性、文本、换行、标签和链接。两列均以全部官方样例为分母。',
  '',
  '| 规范 | 样例 | 逐字一致 | DOM 一致 | DOM 不同 | 运行异常 |',
  '|---|---:|---:|---:|---:|---:|'
]
const details = []
for (const suite of suites) {
  const cases = await examples(suite)
  const diffs = []
  const sections = new Map()
  let exact = 0,
    errors = 0
  for (const c of cases) {
    if (!sections.has(c.section)) sections.set(c.section, { count: 0, failures: [] })
    const section = sections.get(c.section)
    section.count++
    let actual, error
    try {
      actual = render(c.markdown)
      if (actual === c.html) exact++
      if (canonical(actual) === canonical(c.html)) continue
    } catch (e) {
      errors++
      error = String(e)
      process.exitCode = 1
    }
    section.failures.push(c.example)
    diffs.push({ ...c, actual, error })
  }
  writeFileSync('build/' + suite.id + '-diffs.json', JSON.stringify(diffs, null, 2))
  const passed = cases.length - diffs.length
  const row =
    '| [' +
    suite.name +
    '](' +
    suite.url +
    ') | ' +
    cases.length +
    ' | ' +
    exact +
    ' | ' +
    passed +
    ' (' +
    ((passed / cases.length) * 100).toFixed(1) +
    '%) | ' +
    (diffs.length - errors) +
    ' | ' +
    errors +
    ' |'
  console.log(row)
  report.push(row)
  details.push('', '## ' + suite.name, '', '| 章节 | DOM 一致 / 总数 | 差异样例编号 |', '|---|---:|---|')
  for (const [name, { count, failures }] of sections) {
    details.push(
      '| ' + name + ' | ' + (count - failures.length) + ' / ' + count + ' | ' + (failures.join(', ') || '—') + ' |'
    )
  }
}
report.push(
  '',
  '测试涵盖两份规范的全部编号样例。GFM 中的大部分基础语法与 CommonMark 重叠，不能将两者相加作为独立语法数量。',
  '',
  '## 如何解读差异',
  '',
  '- 输出标记不同。[GFM 199](https://github.github.com/gfm/#example-199) 的表格对齐使用 CSS 而非 align 属性。[GFM 279](https://github.github.com/gfm/#example-279) 和 280 的复选框及列表增加了样式类。代码高亮也会引入 span，这些均计为差异。',
  '- 安全与资源策略不同。HTML 白名单会过滤部分标签、属性和非许可协议。相对图片地址如 [CommonMark 517](https://spec.commonmark.org/0.31.2/#example-517) 转为 data-local 等待 IDE 加载，远程图片不会自动下载。',
  '- 存在语义差异。[GFM 491](https://github.github.com/gfm/#example-491) 的单波浪线被插件解释为下标，双波浪线输出 s 标签。部分自动链接的标点边界也不一致。Wiki 链接扩展会优先处理双层方括号。',
  '',
  '本测试不覆盖实时编辑视图、光标、文件保存、异步图表和视觉等价性。运行 node scripts/spec.mjs 可复测，首次运行从官方地址下载并校验语料，后续离线使用缓存。详细输入、预期和结果保存在 build/commonmark-diffs.json 与 build/gfm-diffs.json。',
  ...details
)
writeFileSync('build/spec.md', report.join('\n') + '\n')

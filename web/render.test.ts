import test from 'node:test'
import assert from 'node:assert/strict'
import { JSDOM, VirtualConsole } from 'jsdom'

const { window } = new JSDOM('<!doctype html><html lang="zh"><body></body></html>', {
  virtualConsole: new VirtualConsole()
})
Object.assign(globalThis, { window, document: window.document })
const { render, inline, hydrate } = await import('./render')

test('标题、重复标题、中文目录和链接', () => {
  document.body.innerHTML = render(
    '[toc]\n\n# 文档 A\n\n## 文档 A\n\n[[笔记#章节|阅读]]\n\n[外链](https://example.org)'
  )
  const headings = document.querySelectorAll('h1,h2')
  assert.equal(headings.length, 2)
  assert.notEqual(headings[0].id, headings[1].id)
  assert.equal(document.querySelector('.ink-toc a')!.getAttribute('href'), '#' + headings[0].id)
  assert.equal(document.querySelector('.ink-wiki')!.getAttribute('href'), '笔记.md#章节')
  assert.match(document.body.innerHTML, /href="https:\/\/example.org"/)
})

test('GFM 表格、任务、注释与扩展标记', () => {
  document.body.innerHTML = render(
    [
      '| A | B |',
      '| :--- | ---: |',
      '| 1 | 2 |',
      '',
      '- [x] done',
      '- [ ] later',
      '',
      'H~2~O 2^2^ ==mark== ~~del~~ :smile: footnote[^1]',
      '',
      '[^1]: reference',
      '',
      'Term',
      ':   Definition',
      '',
      '> [!WARNING]',
      '> text'
    ].join('\n')
  )
  assert.equal(document.querySelector<HTMLTableCellElement>('td:last-child')!.style.textAlign, 'right')
  assert.equal(document.querySelectorAll('input[disabled][checked]').length, 1)
  assert.equal(document.querySelectorAll('input[disabled]').length, 2)
  assert.equal(document.querySelectorAll('sub,sup:not(.footnote-ref),mark,s').length, 4)
  assert.match(document.body.innerHTML, /😄/)
  assert.match(document.querySelector('#fn1')!.textContent!, /reference/)
  assert.equal(document.querySelector('dd')!.textContent, 'Definition')
  assert.equal(document.querySelector('.ink-label')!.textContent, 'WARNING')
})

test('行内代码、代码围栏内不解释公式和 Wiki 链接', () => {
  const md = '`$x$ [[note]]`\n\n```ts\nconst item = "$x$"\n```'
  const html = render(md)
  assert.doesNotMatch(html, /ink-formula|ink-wiki/)
  assert.match(html, /class="hljs-keyword">const/)
  assert.doesNotMatch(inline('$10 and $15'), /katex/)
  assert.match(inline('$a^2 + b^2$'), /katex/)
  assert.match(render('$$\n\\frac{1}{2}\n$$'), /katex-display/)
  assert.doesNotMatch(inline('$\\href{javascript:alert(1)}{x}$'), /href="/)
})

test('Front Matter、未闭合内容与混排 HTML', () => {
  for (const marker of ['---', '+++']) {
    assert.match(render(marker + '\ntitle: 标题\n' + marker + '\n# 后续'), /class="ink-meta"/)
    assert.doesNotMatch(render(marker + '\nremaining'), /ink-meta/)
  }
  assert.match(render('$$\nnot closed'), /not closed/)
  const html = render(
    '<details open><summary>展开</summary>\n\n**说明** <kbd>⌘</kbd>\n\n<table><tr><td colspan=2 rowspan=3>表格</td></tr></table>\n\n</details>'
  )
  assert.match(html, /<details .*open/)
  assert.match(html, /<strong>说明<\/strong> <kbd>⌘<\/kbd>/)
  assert.match(html, /colspan="2" rowspan="3"/)
})

test('图片来源和路径受到约束，URL 保留为显式链接', () => {
  assert.match(render('![本地](files/photo.png)'), /data-local="files\/photo.png"/)
  assert.match(render('<img src="data:image/png;base64,AA==">'), /src="data:image\/png;/)
  for (const source of [
    'https://demo.invalid/p.png',
    '//demo.invalid/p.png',
    'file:///tmp/photo.png',
    '/etc/passwd',
    'javascript:alert(1)',
    'data:image/svg+xml;base64,AA==',
    'blob:x'
  ]) {
    assert.doesNotMatch(render('<img src="' + source + '">'), /data-local=| src=/)
  }
  assert.doesNotMatch(render('<img data-local="arbitrary">'), /data-local/)
})

test('HTML 与内联 SVG 不具备脚本、样式注入和远程请求能力', () => {
  const html = render(
    [
      '<form><input type="submit" formaction="javascript:1"></form>',
      '<script>alert(1)</script><iframe src="https://demo.invalid"></iframe>',
      '<img srcset="https://demo.invalid" onerror="alert(1)">',
      '<span style="position: fixed; text-align: center; color: #fff; background: url(https://demo.invalid)">text</span>',
      '<a href="java&#10;script:alert(1)">bad</a>',
      '<svg viewBox="0 0 20 20"><use href="https://demo.invalid"></use><circle r="2" fill="url(https://demo.invalid)" onload="alert(1)" /></svg>'
    ].join('\n\n')
  )
  assert.doesNotMatch(html, /script|iframe|form|alert|onload|onerror|position:|url\(|https:|srcset|demo.invalid/i)
  assert.match(html, /text-align: center/)
  assert.match(html, /color: #fff/)
  assert.match(html, /<circle r="2"/)
})

test('Mermaid 异步输出静态图，用户无法提供初始化指令', async () => {
  document.body.innerHTML = render(
    '```mermaid\ngraph LR\nA --> B\n```\n\n```mermaid\n%%{init: {}}%%\ngraph LR\nX --> Y\n```'
  )
  hydrate(document.body)
  for (let i = 0; !document.querySelector('.ink-graph') && i < 100; i++) {
    await new Promise((resolve) => setTimeout(resolve, 50))
  }
  assert.equal(document.querySelectorAll('.ink-graph').length, 1)
  assert.match(document.querySelector('img')!.src, /^data:image\/svg\+xml/)
  assert.match(document.querySelector('pre')!.textContent!, /init:/)
})

test('分屏滚动使用 1 起始的块级源行号，保留折叠提示和围栏公式', () => {
  document.body.innerHTML = render(
    [
      '# 文档',
      '',
      '正文',
      '',
      '- item',
      '- item2',
      '',
      '```js',
      'let i = 0',
      '```',
      '',
      '<table><tr><td>内容</td></tr></table>',
      '',
      '```math',
      'x^2',
      '```',
      '',
      '> [!tip]- 提示',
      '> 折叠内容',
      '',
      '> [!note]+',
      '> 展开内容'
    ].join('\n')
  )
  for (const [selector, line] of Object.entries({
    h1: 1,
    p: 3,
    'li:last-child': 6,
    pre: 8,
    table: 12,
    '.ink-formula': 14,
    'details:not([open])': 18,
    'details[open]': 21
  }))
    assert.equal(document.querySelector<HTMLElement>(selector)?.dataset.line, String(line), selector)
  assert.equal(document.querySelector('summary')?.textContent, '提示')
  assert.match(document.querySelector('details p')!.textContent!, /折叠内容/)
})

test('提示容器内可含 Markdown 块，未闭合的容器保留源码', () => {
  const html = render(
    '::: warning\n**注意**\n\n- 第一项\n- 第二项\n:::\n\n::: details 展开\n正文\n:::\n\n::: tip 未完成'
  )
  assert.match(html, /ink-warning/)
  assert.match(html, /<strong>注意<\/strong>/)
  assert.match(html, /<li [^>]*>第二项<\/li>/)
  assert.match(html, /<summary>展开<\/summary>/)
  assert.match(html, /::: tip 未完成/)
})

test('文首分隔线、Setext 标题与省略协议的 www 链接', () => {
  document.body.innerHTML = render('---\n正文\n---\n\nREADME.md main.py www.example.org/docs.\n')
  assert.equal(document.querySelector('h2')?.textContent, '正文')
  assert.equal(document.querySelectorAll('a').length, 1)
  assert.equal(document.querySelector('a')?.getAttribute('href'), 'http://www.example.org/docs')
})

test('HTML 容器中的 Markdown、公式与合并表格保留层次，不解释代码和转义标签', () => {
  document.body.innerHTML = render(
    '<details open><summary>**项目**</summary>\n- 一\n- 二\n</details>\n\n<table><tr><td colspan="2">**示例** $x$ <code>**x**</code> &lt;em&gt;</td></tr></table>'
  )
  assert.equal(document.querySelector('summary strong')?.textContent, '项目')
  assert.equal(document.querySelectorAll('details li').length, 2)
  assert.equal(document.querySelector('td[colspan="2"] strong')?.textContent, '示例')
  assert.ok(document.querySelector('td .katex'))
  assert.equal(document.querySelector('code')?.textContent, '**x**')
  assert.equal(document.querySelector('td em'), null)
})

test('分屏索引保留段落边界和重复标题，跨块语义交给完整渲染', async () => {
  const { previewIndex } = await import('./render')
  const source = [
    '# 标题',
    '',
    '## **标题**',
    '',
    '- 第一项',
    '  - 子项',
    '',
    '- 第二项',
    '',
    '```txt',
    '# 围栏中的标题',
    '```',
    '',
    '| 甲 | 乙 |',
    '| --- | --- |',
    '| 1 | 2 |'
  ].join('\n')
  const index = previewIndex(source)
  assert.deepEqual(index.lines, [1, 3, 5, 10, 14])
  document.body.innerHTML = render(source)
  assert.deepEqual(
    [...index.headings.values()],
    [...document.querySelectorAll('h1,h2')].map((h) => h.id)
  )
  for (const text of [
    '[toc]\n\n## 跨块标题',
    '[外链][地址]\n\n[地址]: https://example.org',
    '引用[^1]\n\n[^1]: 脚注',
    '<details><summary>示例</summary>\n\n**内容**\n\n</details>',
    '<div><div>未闭合</div>\n\n**仍在外层容器里**'
  ])
    assert.deepEqual(previewIndex(text).lines, [1])
})

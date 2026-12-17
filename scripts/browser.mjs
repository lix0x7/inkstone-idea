import { testPreview } from './preview.mjs'
import { testLazy } from './lazy.mjs'
import { testGraphs } from './graphs.mjs'
import { chromium } from 'playwright-core'
import assert from 'node:assert/strict'
import { pathToFileURL } from 'node:url'
import { readFileSync, writeFileSync } from 'node:fs'
const browser = await chromium.launch({
  executablePath: process.env.CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  headless: true
})
try {
  const page = await browser.newPage({ viewport: { width: 1024, height: 880 }, deviceScaleFactor: 1 })
  const errors = []
  page.on('pageerror', (e) => {
    errors.push(e.stack)
    console.log(e.stack?.slice(0, 500))
  })
  page.on('console', (m) => {
    if (m.type() === 'error') {
      errors.push(m.text())
      console.log(m.text().slice(0, 400))
    }
  })
  const requests = []
  page.on('request', (r) => {
    if (r.url().startsWith('http')) requests.push(r.url())
  })
  await page.goto(pathToFileURL('build/inkstone.html').href)
  const fixture = readFileSync('scripts/example.txt', 'utf8')
  async function init(text = fixture, dark = false) {
    return page.evaluate(
      ({ text, dark }) => {
        const start = performance.now()
        window.receive({ type: 'init', text, accepted: 0, generation: 0, dark, readonly: false })
        return performance.now() - start
      },
      { text, dark }
    )
  }
  const content = () => page.evaluate(() => window.inkView.state.doc.toString())
  const pos = () => page.evaluate(() => window.inkView.state.selection.main.head)
  const select = (anchor, head = anchor) =>
    page.evaluate(
      ({ anchor, head }) => window.inkView.dispatch({ selection: { anchor, head }, scrollIntoView: true }),
      { anchor, head }
    )
  const mode = (m) => page.locator('button[data-mode="' + m + '"]').click()
  const key = (k) => page.keyboard.press(k)
  const shot = async (name) => {
    await page.waitForTimeout(250)
    await page.screenshot({ path: 'build/' + name + '.png' })
  }
  console.log('init', await init())
  await select(fixture.indexOf('文档'))
  await shot('light')
  const position = await pos()
  for (const m of ['live', 'source', 'split', 'write']) {
    await mode(m)
    assert.equal(await pos(), position)
    assert.equal(await content(), fixture)
    if (m === 'split') await shot('split')
  }
  await page.locator('.widget.Table td').first().click({ timeout: 3000 })
  await shot('cell')
  console.log('table cursor', await pos(), fixture.indexOf('收集'))
  assert.equal(await pos(), fixture.indexOf('收集'))
  await key('Tab')
  await page.keyboard.insertText('更新')
  assert.match(await content(), /更新/)
  await key('Meta+z')
  assert.equal(await content(), fixture)
  await select(0)
  await page.locator('.cm-line input[type=checkbox]').last().click()
  assert.equal(await content(), fixture.replace('- [ ]', '- [x]'))
  await init(fixture, true)
  await select(fixture.indexOf('文档'))
  await shot('dark')
  // 书写区和分屏预览要有相同的正文节奏；代码块点击定位依赖实际行高。
  const lines = Array.from({ length: 10 }, (_, i) => 'value = ' + i)
  const note = ['# 记录', '正文 [链接](#记录)', '## 代码', '', '```python', ...lines, '```'].join('\n')
  for (const dark of [false, true]) {
    await init(note, dark)
    const styles = () =>
      page.evaluate(() => {
        const split = document.body.dataset.mode === 'split'
        const root = document.querySelector(split ? 'article' : '#editor')
        const css = (sel) => getComputedStyle(root.querySelector(sel))
        return {
          title: css(split ? 'h1' : '.h1').fontSize,
          section: css(split ? 'h2' : '.h2').fontSize,
          leading: css(split ? 'p' : '.h1 + .cm-line').lineHeight,
          link: css(split ? 'a' : '.link').color,
          blockHeight: css('pre').lineHeight,
          codeHeight: css('pre code').lineHeight
        }
      })
    const write = await styles()
    assert.equal(write.blockHeight, write.codeHeight)
    for (const next of ['live', 'split', 'write']) {
      await mode(next)
      assert.deepEqual(await styles(), write)
    }
    const y = await page.locator('#editor pre').evaluate((el) => {
      const style = getComputedStyle(el)
      return parseFloat(style.paddingTop) + 7.5 * parseFloat(style.lineHeight)
    })
    await page.locator('#editor pre').click({ position: { x: 30, y } })
    assert.equal(await pos(), note.indexOf(lines[7]))
    assert.equal(await content(), note)
  }
  await init('中文 **边界** 末尾\n\n保留  \n<kbd>X</kbd>')
  await select(5, 7)
  await key('Meta+b')
  assert.match(await content(), /^中文 边界 末尾/)
  await key('Meta+z')
  assert.match(await content(), /^中文 \*\*边界\*\* 末尾/)
  await select(9)
  await page.keyboard.insertText('正确')
  assert.match(await content(), /^中文 \*\*边界\*\*正确 末尾/)
  await init('')
  await key('/')
  await page.waitForSelector('#menu:not([hidden])', { timeout: 1000 })
  await key('Enter')
  assert.equal(await content(), '# ')
  await init('- [x] A')
  await select(7)
  await key('Enter')
  assert.equal(await content(), '- [x] A\n- [ ] ')
  await init('|甲|乙|')
  await select(5)
  await key('Enter')
  assert.ok((await content()).includes('---'))
  await init(
    '中文\n\n<img src="https://invalid.test/p.png" onerror="alert(1)">\n\n<script>window.hacked=true</script>'
  )
  await mode('split')
  assert.equal(await page.evaluate(() => window.hacked), undefined)
  assert.deepEqual(requests, [])
  await mode('write')
  await init('start\n\n<details open>\n<summary>备注</summary>\n\n**加粗**\n\n</details>\n\nEnd')
  assert.equal(await page.locator('#editor details strong').textContent({ timeout: 2000 }), '加粗')
  await init('example\n\n```python\nx=1\n```\n')
  await page.locator('.widget.FencedCode').hover({ timeout: 2000 })
  await page.locator('.widget.FencedCode select').selectOption('javascript', { timeout: 2000 })
  assert.equal(await content(), 'example\n\n```javascript\nx=1\n```\n')
  await select((await content()).indexOf('x=1'))
  await key('/')
  await page.waitForTimeout(70)
  assert.equal(await page.isVisible('#menu'), false)
  await init('a🙂甲**边界**乙\n\n\n')
  await select(10, 3)
  for (const m of ['live', 'source', 'split', 'write']) {
    await mode(m)
    assert.deepEqual(
      await page.evaluate(() => [inkView.state.selection.main.anchor, inkView.state.selection.main.head]),
      [10, 3]
    )
  }
  await page.keyboard.insertText('替换')
  assert.equal(await content(), 'a🙂替换乙\n\n\n')
  await key('Meta+z')
  assert.equal(await content(), 'a🙂甲**边界**乙\n\n\n')
  // 使用悬浮栏真实按钮叠加、取消格式，撤销和重做后只能选中原文，不能带上标记。
  const original = '前中文🙂后'
  await init(original)
  await select(1, 5)
  for (const [action, expected] of [
    ['strike', '前~~中文🙂~~后'],
    ['highlight', '前~~==中文🙂==~~后'],
    ['strike', '前==中文🙂==后'],
    ['highlight', original]
  ]) {
    await page.locator('#bar [data-act="' + action + '"]').click({ timeout: 3000 })
    assert.equal(await content(), expected)
    assert.equal(
      await page.evaluate(() =>
        inkView.state.sliceDoc(inkView.state.selection.main.from, inkView.state.selection.main.to)
      ),
      '中文🙂'
    )
  }
  await key('Meta+z')
  assert.equal(await content(), '前==中文🙂==后')
  await page.locator('button[data-mode=write]').focus()
  await page.locator('#bar').waitFor({ state: 'hidden', timeout: 2500 })
  await page.evaluate(() => inkView.focus())
  await page.locator('#bar').waitFor({ state: 'visible', timeout: 2500 })
  await key('Meta+Shift+z')
  assert.equal(await content(), original)
  // 外部修改没有格式历史，覆盖选区后仍须保持有效的边界和方向。
  await page.evaluate(() =>
    window.receive({ type: 'sync', generation: 1, accepted: 0, text: '前新文字后', readonly: false })
  )
  assert.deepEqual(await page.evaluate(() => inkView.state.selection.main.toJSON()), { anchor: 1, head: 4 })
  await page.keyboard.insertText('替换')
  assert.equal(await content(), '前替换后')
  // 固定种子回放跨块改写，用独立字符串模型核对每个 UTF-16 偏移。
  await init(fixture)
  const random = await page.evaluate(async () => {
    const v = window.inkView
    const original = v.state.doc.toString()
    let expected = original,
      seed = 314159
    const rand = (n) => {
      seed = (seed * 1664525 + 1013904223) >>> 0
      return seed % n
    }
    const tokens = ['', 'a', '\n', '📝', '测试', '  ', '<span>', '\n> ', '*', '|', '\\', '~', '[', '\\|', ']', '`']
    const safe = (i) => (/[\uDC00-\uDFFF]/.test(expected.charAt(i)) ? i - 1 : i)
    for (let i = 0; i < 500; i++) {
      const from = safe(rand(expected.length + 1))
      const to = safe(Math.min(expected.length, from + rand(4)))
      const insert = tokens[rand(tokens.length)]
      v.dispatch({
        changes: { from, to, insert },
        selection: { anchor: from + insert.length },
        userEvent: 'input.type'
      })
      expected = expected.slice(0, from) + insert + expected.slice(to)
      if (v.state.doc.toString() !== expected) throw new Error('随机写入不一致 ' + i)
      if (i % 25 === 0) {
        document
          .querySelector('button[data-mode="' + ['live', 'source', 'split', 'write'][(i / 25) % 4] + '"]')
          .click()
        await new Promise(requestAnimationFrame)
        if (v.state.doc.toString() !== expected) throw new Error('模式切换修改了内容 ' + i)
      }
    }
    return expected.length
  })
  console.log('500 edits / 20 mode switches', random)
  await mode('write')
  await page.evaluate(() => {
    window.receive({ type: 'init', text: 'Readonly', accepted: 0, generation: 0, dark: false, readonly: true })
    inkView.dispatch({ changes: { from: 0, insert: 'x' } })
  })
  await key('a')
  assert.equal(await content(), 'Readonly')
  await init('## Section\n\nbody\n\n'.repeat(80))
  await mode('split')
  await page.waitForTimeout(300)
  await page.evaluate(() => {
    window.inkView.scrollDOM.scrollTop = 900
  })
  await page.waitForTimeout(250)
  await page.waitForFunction(() => document.querySelector('article').scrollTop > 100, null, { timeout: 3000 })
  await page.waitForTimeout(150)
  await page.evaluate(() => (document.querySelector('article').scrollTop = 0))
  await page.waitForFunction(() => window.inkView.scrollDOM.scrollTop < 2, null, { timeout: 3000 })
  await page.locator('article h2').nth(2).dblclick()
  assert.equal(await pos(), 36)
  await mode('write')
  await testPreview(page, init, mode)
  await testLazy(page, init, mode)
  await testGraphs(page, init, mode)
  // 睡眠回执不带文档、DOM 或图片。恢复滚动需要等第一帧布局完成。
  await mode('source')
  const reading = await page.evaluate(async () => {
    const text = '正文与选区\n'.repeat(160)
    const start = { type: 'init', text, accepted: 0, generation: 0, dark: false, readonly: false }
    const frame = () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))
    let response
    window.hostPost = (m) => (response = m)
    window.receive(start)
    await frame()
    inkView.dispatch({ selection: { anchor: 150, head: 123 } })
    inkView.scrollDOM.scrollTop = 260
    await frame()
    window.receive({ type: 'sleep', ticket: 5 })
    const snapshot = JSON.parse(JSON.stringify(response))
    window.receive({ ...start, reading: snapshot.reading })
    await frame()
    delete window.hostPost
    const { anchor, head } = inkView.state.selection.main
    return { snapshot, anchor, head, y: inkView.scrollDOM.scrollTop }
  })
  assert.equal(reading.snapshot.ticket, 5)
  assert.ok(!JSON.stringify(reading.snapshot).includes('正文与选区'))
  assert.deepEqual([reading.anchor, reading.head, reading.y], [150, 123, 260])
  await mode('write')
  // 全局通知只改变侧栏，不能触发编辑或反向覆盖其他标签的偏好。
  const outline = await page.evaluate(async () => {
    const sent = []
    window.hostPost = (m) => sent.push(m)
    const text = '# 目录\n\n```md\n# 代码块\n```\n\n' + '## 标题\n'.repeat(20000) + '# 末尾'
    window.receive({
      type: 'init',
      text,
      accepted: 0,
      generation: 0,
      dark: false,
      readonly: true,
      outline: true,
      prefs: '01000'
    })
    const pane = document.querySelector('aside')
    const btn = document.querySelector('[data-act=outline]')
    const labels = () => [...pane.querySelectorAll('button')].map((b) => b.title)
    const first = labels()
    pane.scrollTop = pane.scrollHeight
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))
    const last = labels().at(-1)
    pane.querySelector('button:last-child').click()
    const offset = inkView.state.selection.main.head
    window.receive({ type: 'outline', visible: false })
    const hidden = pane.hidden && btn.getAttribute('aria-pressed') === 'false'
    btn.click()
    const on = !pane.hidden && btn.getAttribute('aria-pressed') === 'true'
    btn.click()
    delete window.hostPost
    document.body.classList.remove('serif')
    return {
      first,
      last,
      hidden,
      on,
      sent,
      unchanged: inkView.state.doc.toString() === text,
      jump: offset === text.lastIndexOf('# 末尾')
    }
  })
  assert.ok(outline.first.length < 150 && outline.first[0] === '目录' && !outline.first.includes('代码块'))
  assert.equal(outline.last, '末尾')
  assert.ok(outline.hidden && outline.on && outline.unchanged && outline.jump)
  assert.deepEqual(outline.sent, [
    { type: 'outline', visible: true },
    { type: 'outline', visible: false }
  ])
  await init('before\n')
  await page.evaluate(() => {
    window.hostPost = (m) => (window.sent ??= []).push(m)
    window.inkView.dispatch({ changes: { from: 0, insert: 'local' } })
    window.receive({ type: 'sync', generation: 1, accepted: 0, text: 'remote' })
  })
  assert.equal(await content(), 'localbefore\n')
  assert.ok(await page.isVisible('#conflict'))
  await page.evaluate(() => window.receive({ type: 'sleep', ticket: 6 }))
  assert.equal(await page.evaluate(() => window.sent.some((m) => m.type === 'sleep')), false)
  await page.click('[data-act=reload]')
  assert.equal(await content(), 'remote')
  await page.evaluate(() => delete window.hostPost)
  const bench = []
  for (const n of [102400, 1048576, 10485760]) {
    const text = '## Checkpoint\n\nThe quick brown fox **jumps** over the lazy dog.\n\n'
      .repeat(Math.ceil(n / 65))
      .slice(0, n)
    const open = await init(text)
    await page.waitForTimeout(400)
    const times = await page.evaluate(async () => {
      const v = window.inkView,
        t = []
      for (let i = 0; i < 40; i++) {
        const a = performance.now()
        v.dispatch({ changes: { from: i, insert: 'x' }, selection: { anchor: i + 1 }, userEvent: 'input.type' })
        t.push(performance.now() - a)
        await new Promise(requestAnimationFrame)
      }
      return t.sort((a, b) => a - b)
    })
    bench.push({ bytes: text.length, initMs: open, p50: times[19], p95: times[37], max: times[39] })
  }
  console.log(bench)
  writeFileSync('build/bench.json', JSON.stringify({ browser: browser.version(), bench }, null, 2))
  assert.deepEqual(errors, [])
  console.log('PASS')
} finally {
  await browser.close()
}

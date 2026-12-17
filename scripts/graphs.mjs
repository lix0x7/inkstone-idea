import assert from 'node:assert/strict'

// 用编辑器实际产生的图像、源文档和视口检查尺寸，像素位置随平台字体而变化。
export async function testGraphs(page, init, mode) {
  const chain = (count, direction) =>
    'flowchart ' +
    direction +
    '\n' +
    Array.from({ length: count }, (_, i) => 'n' + i + '[处理步骤' + (i + 1) + ']').join(' --> ')
  const sample = (...graphs) =>
    '# 处理流程\n\n' + graphs.map((source) => '```mermaid\n' + source + '\n```').join('\n\n') + '\n\n结束'
  const text = () => page.evaluate(() => inkView.state.doc.toString())
  const dims = async (selector = '#editor .ink-graph') =>
    page
      .locator(selector)
      .first()
      .evaluate(
        async (img) => {
          await img.decode()
          const [, , w, h] = new DOMParser()
            .parseFromString(decodeURIComponent(img.src.split(',')[1]), 'image/svg+xml')
            .documentElement.getAttribute('viewBox')
            .split(/[, ]+/)
            .map(Number)
          const area = img.closest('.graph-scroll')
          const host = area.closest('.cm-scroller, article')
          return {
            w,
            h,
            width: img.width,
            height: img.height,
            font: (img.width / w) * 16,
            container: area.clientWidth,
            visible: area.clientHeight,
            pane: host.clientHeight,
            overflow: host.scrollWidth - host.clientWidth
          }
        },
        undefined,
        { timeout: 4000 }
      )
  const diagram = page.locator('#editor .ink-diagram').first()
  const control = async (title) => {
    await diagram.hover()
    await diagram.locator('button[title="' + title + '"]').click({ timeout: 2500 })
  }
  const original = page.viewportSize()
  await page.setViewportSize({ width: 1200, height: 820 })
  await mode('write')
  await init(sample('graph LR\nA --> B'))
  const small = await dims()
  assert.ok(small.font > 14 && small.font <= 16 && small.width < 300)
  const wide = sample(chain(16, 'LR'))
  await init(wide)
  const full = await dims()
  assert.ok(full.font >= 11.95 && full.container > 810 && full.overflow <= 1 && full.width > full.container)
  const area = diagram.locator('.graph-scroll')
  const r = await area.boundingBox()
  await page.mouse.move(r.x + 310, r.y + 25)
  await page.keyboard.down('Shift')
  await page.mouse.wheel(0, 48)
  await page.keyboard.up('Shift')
  await page.waitForFunction(() => document.querySelector('.graph-scroll').scrollLeft > 0)
  assert.ok(await area.evaluate((el) => !el.onwheel))
  await page.mouse.down()
  await page.mouse.move(r.x + 110, r.y + 25, { steps: 6 })
  await page.mouse.up()
  assert.ok(await area.evaluate((el) => el.scrollLeft > 150))
  assert.equal(await page.locator('dialog[open]').count(), 0)
  await page.mouse.click(r.x + 220, r.y + 25)
  const viewer = page.locator('dialog.graph-viewer[open]')
  await viewer.waitFor({ timeout: 2500 })
  assert.equal(await viewer.locator('output').textContent(), '100%')
  await viewer.locator('.graph-canvas').dblclick()
  assert.ok(parseInt(await viewer.locator('output').textContent()) < 75)
  await page.keyboard.press('Meta+0')
  assert.equal(await viewer.locator('output').textContent(), '100%')
  await viewer.locator('button[aria-label="放大"]').click()
  assert.equal(await viewer.locator('output').textContent(), '125%')
  assert.ok(await viewer.locator('.graph-minimap').isVisible())
  await page.keyboard.press('Escape')
  assert.equal(await viewer.count(), 0)
  await control('查看大图')
  assert.equal(await viewer.locator('output').textContent(), '125%')
  await page.keyboard.press('Escape')
  await control('切换布局方向')
  await diagram.locator('.graph-fold').waitFor({ timeout: 3000 })
  assert.equal(await text(), wide)
  await control('切换布局方向')
  await page.setViewportSize({ width: 640, height: 720 })
  await mode('split')
  const split = await dims('article .ink-graph')
  assert.ok(split.font >= 11.95 && split.overflow <= 1 && split.width > split.container)
  assert.equal(await text(), wide)
  await mode('write')
  await page.setViewportSize({ width: 1200, height: 820 })
  const tallSource = chain(12, 'TB')
  const tall = sample(tallSource, tallSource)
  await init(tall)
  const long = await dims()
  assert.ok(long.height > long.visible && long.visible <= long.pane * 0.65 && long.font > 14 && long.font < 16)
  // 在高图上滑动应滚动正文，在大图中快速滑动应平移，不能触发缩放。
  await area.hover()
  await page.mouse.wheel(0, 84)
  await page.waitForFunction(() => inkView.scrollDOM.scrollTop > 0)
  await area.click()
  const picture = viewer.locator('.graph-canvas > img')
  const before = await picture.boundingBox()
  await viewer.locator('.graph-canvas').hover()
  await page.mouse.wheel(0, 96)
  await page.waitForFunction(
    (y) => document.querySelector('.graph-canvas > img').getBoundingClientRect().y < y,
    before.y
  )
  assert.equal(await viewer.locator('output').textContent(), '100%')
  await page.keyboard.press('Escape')
  const button = diagram.locator('.graph-fold')
  await button.click()
  assert.equal(await button.getAttribute('aria-expanded'), 'true')
  assert.equal(await page.locator('#editor .graph-fold').nth(1).getAttribute('aria-expanded'), 'false')
  await mode('split')
  assert.equal(await page.locator('article .graph-fold').first().getAttribute('aria-expanded'), 'true')
  await mode('write')
  await button.click()
  assert.equal(await button.getAttribute('aria-expanded'), 'false')
  assert.equal(await text(), tall)
  await init(sample(chain(3, 'LR')))
  await dims()
  await control('编辑源码')
  assert.equal(await page.evaluate(() => inkView.state.doc.lineAt(inkView.state.selection.main.head).number), 4)
  await dims('#editor .graph-draft .ink-graph')
  await page.evaluate(() => {
    const doc = inkView.state.doc
    inkView.dispatch({ changes: { from: doc.line(5).from, to: doc.line(5).to, insert: 'A --> B[未结束' } })
  })
  const problem = page.locator('.graph-draft .graph-message:not([hidden])')
  await problem.waitFor({ timeout: 3000 })
  assert.equal(await page.locator('.graph-draft .ink-graph').count(), 1)
  await problem.click()
  assert.equal(await page.evaluate(() => inkView.state.selection.main.head - inkView.state.doc.line(5).from), 7)
  await mode('split')
  await page.locator('article .graph-message:not([hidden])').waitFor({ timeout: 3000 })
  assert.equal(await page.locator('article .ink-graph').count(), 1)
  await page.evaluate(() => {
    const doc = inkView.state.doc
    inkView.dispatch({ changes: { from: doc.line(5).from, to: doc.line(5).to, insert: 'A --> B[结束]' } })
  })
  await page.waitForFunction(
    () =>
      !document.querySelector('article .graph-message:not([hidden])') &&
      decodeURIComponent(document.querySelector('article .ink-graph')?.src || '').includes('结束'),
    null,
    { timeout: 3000 }
  )
  await mode('write')
  await init(sample(chain(4, 'LR')))
  await dims()
  for (const type of ['svg', 'png']) {
    await control('导出图片')
    const pending = page.waitForEvent('download', { timeout: 3000 })
    await diagram.locator('.graph-formats button').getByText(type.toUpperCase()).click({ timeout: 2000 })
    const download = await pending
    assert.equal(download.suggestedFilename(), 'mermaid.' + type)
    await download.saveAs('build/diagram.' + type)
  }
  await page.setViewportSize(original)
  console.log('Mermaid', { small, full, split, long })
}

import assert from 'node:assert/strict'

// 模拟宿主延迟回执，检查同一路径合并、并发上限和切换文档后的旧响应。
export async function testLazy(page, init, mode) {
  await init('')
  const uri = await page.evaluate(() => {
    const canvas = document.createElement('canvas')
    canvas.width = canvas.height = 24
    window.requests = []
    window.hostPost = (msg) => {
      if (msg.type === 'image') window.requests.push(msg)
    }
    return canvas.toDataURL()
  })
  const reply = (id, data) =>
    page.evaluate(({ id, data }) => window.receive({ type: 'image', id, data }), { id, data })
  const requests = () => page.evaluate(() => window.requests)
  try {
    await mode('split')
    const samples = [
      '# 预览',
      '![一](a.png) ![二](a.png) ![三](b.png) ![四](c.png)',
      ('中间内容'.repeat(30) + '\n\n').repeat(22),
      '![五](d.png) ![内嵌](' + uri + ')',
      '```mermaid\nflowchart LR\nA-->B\n```'
    ].join('\n\n')
    await init(samples)
    await page.waitForFunction(() => window.requests.length >= 2)
    const [a, b] = await requests()
    assert.deepEqual(
      (await requests()).map(({ path }) => path),
      ['a.png', 'b.png']
    )
    assert.equal(await page.locator('article .ink-graph, article img[data-inline][src]').count(), 0)
    await reply(a.id, uri)
    const images = page.locator('article img[data-local="a.png"]')
    assert.equal(await images.count(), 2)
    await images.evaluateAll((els) => Promise.all(els.map((img) => img.decode())))
    assert.equal((await requests())[2].path, 'c.png')
    await reply(b.id, '')
    await page.locator('article').evaluate((el) => (el.scrollTop = el.scrollHeight))
    await page.waitForFunction(() => window.requests.some((r) => r.path === 'd.png'))
    await page.locator('article .ink-graph').waitFor()
    await page.locator('article img[data-inline]').evaluate((img) => img.decode())
    assert.equal(await page.locator('article img[data-local="a.png"][src]').count(), 0)
    assert.equal(await images.first().evaluate((img) => img.height), 24)
    const late = (await requests()).find((r) => r.path === 'd.png')
    await init('![五](d.png)')
    await page.waitForFunction(() => window.requests.filter((r) => r.path === 'd.png').length === 2)
    await reply(late.id, uri)
    assert.equal(await page.locator('article img[src]').count(), 0)
    await reply((await requests()).at(-1).id, uri)
    await page.locator('article img').evaluate((img) => img.decode())
  } finally {
    await page.evaluate(() => {
      delete window.hostPost
      delete window.requests
    })
    await mode('write')
    await init('')
  }
}

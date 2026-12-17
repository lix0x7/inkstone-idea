import assert from 'node:assert/strict'

export async function testPreview(page, init, mode) {
  const middle = '## 小节\n\n段落内容\n\n'.repeat(1200)
  const source = '[末页](#末页)\n\n::: details 备注\n展开后保留\n:::\n\n' + middle + '## 末页\n\n完成'
  await init(source)
  await mode('split')
  const preview = page.locator('article')
  await preview.locator('summary').click()
  assert.equal(await preview.locator('details[open]').count(), 1)
  assert.ok((await preview.locator('h2').count()) < 100)

  // 修改另一个段落不能折叠现有详情，也不能把离屏正文加载回来。
  await page.evaluate(() => {
    const from = inkView.state.doc.toString().indexOf('段落内容')
    inkView.dispatch({ changes: { from, to: from + 4, insert: '更新内容' } })
  })
  await preview.getByText('更新内容').waitFor({ timeout: 3000 })
  assert.equal(await preview.locator('details[open]').count(), 1)
  assert.equal(await preview.getByText('完成').count(), 0)

  // 源码滚动后立即换到预览反向滚动，下一次输入不能被上一次同步吞掉。
  const [forward, back] = await preview.evaluate(async (article) => {
    const editor = inkView.scrollDOM
    const frame = () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))
    editor.scrollTop = 480
    await frame()
    const forward = article.scrollTop
    article.scrollTop = 0
    await frame()
    return [forward, editor.scrollTop]
  })
  assert.ok(forward > 100)
  assert.ok(back < 2)

  // 跳转到离屏标题后，核对实际行号和双击回到源码的位置。
  await preview.getByRole('link', { name: '末页' }).click()
  await page.waitForFunction(() => document.querySelector('article').scrollTop > 5000, null, { timeout: 3000 })
  await page.waitForFunction(() => !document.querySelector('article details'), null, { timeout: 3000 })
  const last = preview.locator('h2').last()
  assert.equal(await last.textContent(), '末页')
  assert.equal(await last.getAttribute('data-line'), String(source.split('\n').length - 2))
  await last.dblclick()
  assert.equal(await page.evaluate(() => inkView.state.selection.main.head), source.indexOf('## 末页'))

  // 相比占位高度，中文长行会产生更多折行。拖到底后仍须跟随实际末尾。
  await init(('测试长段落'.repeat(32) + '\n\n').repeat(300) + '尾段')
  await preview.evaluate((el) => (el.scrollTop = el.scrollHeight))
  await preview.getByText('尾段').waitFor({ timeout: 3000 })
  await page.waitForFunction(
    () => {
      const el = document.querySelector('article')
      return el.scrollHeight - el.scrollTop - el.clientHeight < 2
    },
    null,
    { timeout: 3000 }
  )
  await mode('write')
  assert.equal(await preview.locator('*').count(), 0)
}

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { JSDOM } from 'jsdom'
import { Compartment, EditorState } from '@codemirror/state'
import { EditorView } from '@codemirror/view'
import { assets, attached } from './assets'

const dom = new JSDOM('<span id="status"></span>', { pretendToBeVisual: true })
Object.assign(globalThis, {
  window: dom.window,
  document: dom.window.document,
  FileReader: dom.window.FileReader,
  MutationObserver: dom.window.MutationObserver,
  Window: dom.window.Window
})

function paste(view: EditorView, n = 1) {
  const files = Array.from({ length: n }, () => new window.File(['image'], 'clipboard.png', { type: 'image/png' }))
  const event = new window.Event('paste', { bubbles: true, cancelable: true })
  Object.defineProperty(event, 'clipboardData', { value: { files } })
  view.contentDOM.dispatchEvent(event)
  assert.equal(event.defaultPrevented, true)
}

function nextRequest() {
  return new Promise<string>((resolve) => {
    window.hostPost = (payload) => {
      assert.equal(payload.type, 'attach')
      assert.equal(payload.data, 'aW1hZ2U=')
      resolve(String(payload.id))
    }
  })
}

test('图片回执在新输入之前插入，光标跟随原位置，重复回执无效', async (t) => {
  const view = new EditorView({
    doc: '中文',
    selection: { anchor: 1 },
    extensions: [assets],
    parent: document.body
  })
  t.after(() => view.destroy())
  const request = nextRequest()
  paste(view)
  view.dispatch({ changes: { from: 1, insert: '输入' }, selection: { anchor: 3 } })
  const id = await request
  attached(view, id, 'assets/image.png')
  attached(view, id, 'assets/duplicate.png')
  assert.equal(view.state.sliceDoc(), '中![](assets/image.png)输入文')
  assert.equal(view.state.selection.main.head, view.state.doc.length - 1)
})

test('多图保持顺序且只替换一次选区', async (t) => {
  const view = new EditorView({
    doc: 'abcd',
    selection: { anchor: 1, head: 3 },
    extensions: [assets],
    parent: document.body
  })
  t.after(() => view.destroy())
  const first = nextRequest()
  paste(view, 2)
  const id = await first
  const second = nextRequest()
  attached(view, id, 'assets/a.png')
  attached(view, await second, 'assets/b.png')
  assert.equal(view.state.sliceDoc(), 'a![](assets/a.png)![](assets/b.png)d')
})

test('只读切换后不修改文档', async (t) => {
  const readOnly = new Compartment()
  const view = new EditorView({ doc: '私有', extensions: [assets, readOnly.of([])], parent: document.body })
  t.after(() => view.destroy())
  const request = nextRequest()
  paste(view)
  const id = await request
  view.dispatch({ effects: readOnly.reconfigure(EditorState.readOnly.of(true)) })
  attached(view, id, 'assets/image.png')
  assert.equal(view.state.sliceDoc(), '私有')
  assert.match(document.querySelector('#status')!.textContent!, /未插入/)
})

test('拖放图片使用落点，保留原有文本选区', async (t) => {
  const view = new EditorView({
    doc: 'abcde',
    selection: { anchor: 3, head: 5 },
    extensions: [assets],
    parent: document.body
  })
  t.after(() => view.destroy())
  Object.defineProperty(view, 'posAtCoords', { value: () => 1 })
  const request = nextRequest()
  const event = new window.MouseEvent('drop', { clientX: 7, clientY: 5, bubbles: true, cancelable: true })
  const files = [new window.File(['image'], 'drop.png', { type: 'image/png' })]
  Object.defineProperty(event, 'dataTransfer', { value: { files } })
  view.contentDOM.dispatchEvent(event)
  assert.equal(event.defaultPrevented, true)
  attached(view, await request, 'assets/drop.png')
  assert.equal(view.state.sliceDoc(), 'a![](assets/drop.png)bcde')
  const { from, to } = view.state.selection.main
  assert.equal(view.state.sliceDoc(from, to), 'de')
})

test('保存失败与选区在等待过程中被重新编辑均不覆盖正文', async (t) => {
  const view = new EditorView({
    doc: 'abcd',
    selection: { anchor: 1, head: 3 },
    extensions: [assets],
    parent: document.body
  })
  t.after(() => view.destroy())
  const first = nextRequest()
  paste(view)
  attached(view, await first, '')
  assert.equal(view.state.sliceDoc(), 'abcd')
  const second = nextRequest()
  paste(view)
  const id = await second
  view.dispatch({ changes: { from: 1, to: 3, insert: '更新' } })
  attached(view, id, 'assets/image.png')
  assert.equal(view.state.sliceDoc(), 'a更新d')
})
test.after(() => dom.window.close())

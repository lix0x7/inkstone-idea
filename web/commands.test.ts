import test from 'node:test'
import assert from 'node:assert/strict'
import { JSDOM } from 'jsdom'
import { EditorState, EditorSelection, Transaction, type TransactionSpec } from '@codemirror/state'
import { EditorView } from '@codemirror/view'
import { markdown, markdownLanguage } from '@codemirror/lang-markdown'
import { history, undo, redo } from '@codemirror/commands'
import { editing, format, fromClipboard, tableAt } from './commands'

const dom = new JSDOM('', { pretendToBeVisual: true })
Object.assign(globalThis, {
  window: dom.window,
  document: dom.window.document,
  MutationObserver: dom.window.MutationObserver
})

function editor(doc: string, anchor = doc.length, head = anchor) {
  const view = {
    composing: false,
    state: EditorState.create({
      doc,
      selection: { anchor, head },
      extensions: [
        EditorState.allowMultipleSelections.of(true),
        markdown({ base: markdownLanguage }),
        editing,
        history()
      ]
    }),
    dispatch: (tr: Transaction | TransactionSpec) => {
      view.state = tr instanceof Transaction ? tr.state : view.state.update(tr).state
    }
  }
  return view as unknown as EditorView
}

test('行内格式保留中文、emoji、方向和相邻的原生 HTML', () => {
  const doc = '<i>1</i>中文🧩<!--end-->  '
  for (const action of ['bold', 'italic', 'strike', 'highlight', 'underline', 'code']) {
    const v = editor(doc, 12, 8)
    assert.ok(format(v, action))
    assert.ok(v.state.selection.main.anchor > v.state.selection.main.head)
    assert.equal(v.state.sliceDoc(v.state.selection.main.from, v.state.selection.main.to), '中文🧩')
    assert.ok(format(v, action))
    assert.equal(v.state.sliceDoc(), doc)
  }
})

test('再次点格式可跨选区两端的隐藏标记取消格式，保留反向选区', () => {
  for (const [action, mark] of [
    ['strike', '~~'],
    ['highlight', '=='],
    ['bold', '**'],
    ['italic', '*'],
    ['code', '`']
  ]) {
    const doc = '前' + mark + '中文🧩' + mark + '后'
    for (const start of [1, 1 + mark.length]) {
      for (const end of [doc.length - 1 - mark.length, doc.length - 1]) {
        const v = editor(doc, end, start)
        format(v, action)
        assert.equal(v.state.sliceDoc(), '前中文🧩后')
        assert.deepEqual(v.state.selection.main.toJSON(), { anchor: 5, head: 1 })
        assert.ok(undo(v))
        assert.equal(v.state.sliceDoc(), doc)
        assert.deepEqual(v.state.selection.main.toJSON(), { anchor: end, head: start })
        assert.ok(redo(v))
        assert.equal(v.state.sliceDoc(), '前中文🧩后')
      }
    }
  }
})

test('任意顺序取消互相嵌套的删除线、高亮和加粗只删对应标记', () => {
  const v = editor('甲乙', 2, 0)
  for (const action of ['strike', 'highlight', 'bold']) format(v, action)
  assert.equal(v.state.sliceDoc(), '~~==**甲乙**==~~')
  format(v, 'highlight')
  assert.equal(v.state.sliceDoc(), '~~**甲乙**~~')
  format(v, 'strike')
  assert.equal(v.state.sliceDoc(), '**甲乙**')
  format(v, 'bold')
  assert.equal(v.state.sliceDoc(), '甲乙')
  assert.deepEqual(v.state.selection.main.toJSON(), { anchor: 2, head: 0 })
})

test('代码标记的宽度和补空格不会改变原文的反引号', () => {
  for (const text of ['`开头', '结尾`', '一``二']) {
    const v = editor(text, text.length, 0)
    format(v, 'code')
    format(v, 'code')
    assert.equal(v.state.sliceDoc(), text)
    assert.deepEqual(v.state.selection.main.toJSON(), { anchor: text.length, head: 0 })
  }
})

test('格式命令后的继续输入可单独撤销，空选区也能切回原文', () => {
  for (const action of ['strike', 'highlight']) {
    const v = editor('甲乙', 1)
    format(v, action)
    const marked = v.state.sliceDoc()
    v.dispatch({ ...v.state.replaceSelection('字'), userEvent: 'input.type' })
    assert.ok(undo(v))
    assert.equal(v.state.sliceDoc(), marked)
    format(v, action)
    assert.equal(v.state.sliceDoc(), '甲乙')
    assert.equal(v.state.selection.main.head, 1)
  }
})

test('多选区格式一次撤销和重做', () => {
  const v = editor('a b')
  v.dispatch({ selection: EditorSelection.create([EditorSelection.range(0, 1), EditorSelection.range(2, 3)]) })
  format(v, 'bold')
  assert.equal(v.state.sliceDoc(), '**a** **b**')
  assert.ok(undo(v))
  assert.equal(v.state.sliceDoc(), 'a b')
  assert.ok(redo(v))
  assert.equal(v.state.sliceDoc(), '**a** **b**')
})

test('输入法组合期间和只读时不响应命令', () => {
  const v = editor('中文')
  Object.defineProperty(v, 'composing', { value: true })
  for (const action of ['enter', 'tab', 'backspace', 'bold', 'table']) assert.equal(format(v, action), false)
  const readonly = { state: EditorState.create({ extensions: [EditorState.readOnly.of(true)] }) } as EditorView
  assert.equal(format(readonly, 'bold'), false)
  assert.equal(v.state.sliceDoc(), '中文')
})

test('任务列表续行和退出、引用、序号', () => {
  const v = editor('- [x] 完成')
  format(v, 'enter')
  assert.equal(v.state.sliceDoc(), '- [x] 完成\n- [ ] ')
  format(v, 'enter')
  assert.equal(v.state.sliceDoc(), '- [x] 完成\n')
  const q = editor('> 内容')
  format(q, 'enter')
  assert.equal(q.state.sliceDoc(), '> 内容\n> ')
  format(q, 'enter')
  assert.equal(q.state.sliceDoc(), '> 内容\n')
  const o = editor('1. one\n2. two', 6)
  format(o, 'enter')
  assert.equal(o.state.sliceDoc(), '1. one\n2. \n3. two')
})

test('行格式和任务状态', () => {
  const v = editor('一\n二\n三', 0, 4)
  format(v, 'task')
  assert.equal(v.state.sliceDoc(), '- [ ] 一\n- [ ] 二\n三')
  format(v, 'toggleTask')
  assert.equal(v.state.sliceDoc(), '- [x] 一\n- [x] 二\n三')
  format(v, 'task')
  assert.equal(v.state.sliceDoc(), '一\n二\n三')
})

test('代码块智能补全，仅对未闭合的起始围栏生效', () => {
  const v = editor('```go')
  format(v, 'enter')
  assert.equal(v.state.sliceDoc(), '```go\n\n```')
  assert.equal(v.state.selection.main.head, 6)
  const closed = editor('~~~js\nconst x = 2\n~~~')
  format(closed, 'enter')
  assert.equal(closed.state.sliceDoc(), '~~~js\nconst x = 2\n~~~\n')
  const code = editor('```\n| a | b |\n| --- | --- |\n| c | d |\n```', 6)
  assert.equal(tableAt(code.state), undefined)
})

const doc = '前言  \n\n| 中文 | b\\|c |\n| :--- | ---: |\n| A | B |\n\n尾注'
test('表格 Tab 跳过分隔行，Shift-Tab 返回，末格 Tab 新增一行', () => {
  const v = editor(doc, doc.indexOf('中文'))
  for (const value of ['b\\|c', 'A', 'B']) {
    format(v, 'tab')
    const { from, to } = v.state.selection.main
    assert.equal(v.state.sliceDoc(from, to), value)
  }
  assert.equal(v.state.sliceDoc(), doc)
  format(v, 'tab')
  assert.equal(v.state.sliceDoc(), doc.replace('\n\n尾注', '\n|  |  |\n\n尾注'))
  assert.equal(tableAt(v.state)?.col, 0)
  format(v, 'backtab')
  assert.equal(tableAt(v.state)?.col, 1)
  assert.equal(tableAt(v.state)?.row, 2)
})

test('表格行列操作保持原始字符', () => {
  const v = editor(doc, doc.indexOf('A'))
  for (const action of ['addRow', 'deleteRow', 'addColumn', 'deleteColumn', 'moveColumnRight', 'moveColumnLeft']) {
    assert.ok(format(v, action), action)
  }
  assert.equal(v.state.sliceDoc(), doc)
  format(v, 'alignCenter')
  assert.equal(v.state.sliceDoc(), doc.replace(':---', ':---:'))
})

test('无首尾竖线表格，新增最后一列和删除至单列', () => {
  const v = editor('a | b\n---|---\n1|2')
  assert.ok(format(v, 'addColumn'))
  assert.equal(tableAt(v.state)?.rows[0].length, 3)
  assert.ok(format(v, 'deleteColumn'))
  assert.ok(format(v, 'deleteColumn'))
  assert.equal(tableAt(v.state)?.rows[0].length, 1)
})

test('剪贴板转换，保留 TSV 引号内的换行，跳过纯文本和危险资源', () => {
  assert.equal(fromClipboard('甲\t乙\r\n"A\nB"\t|C|\r\n', ''), '| 甲 | 乙 |\n| --- | --- |\n| A<br>B | \\|C\\| |')
  assert.equal(fromClipboard('甲', '<b>甲</b><script>bad()</script>'), '**甲**')
  assert.equal(fromClipboard('内容', '<span>内容</span>'), undefined)
  assert.doesNotMatch(fromClipboard('甲', "<a href='javascript:bad()'>甲</a>") || '', /javascript:/)
})

test('粗体内部叠加斜体并还原', () => {
  const v = editor('**粗体**', 2, 4)
  format(v, 'italic')
  assert.equal(v.state.sliceDoc(), '***粗体***')
  format(v, 'italic')
  assert.equal(v.state.sliceDoc(), '**粗体**')
})

test('表格粘贴跨行跨列，仅改动目标区域，撤销精确还原', () => {
  const v = editor(doc, doc.indexOf('B'))
  assert.equal(fromClipboard('新\t增\n跨\t行', '', v), true)
  assert.equal(
    v.state.sliceDoc(),
    '前言  \n\n| 中文 | b\\|c |  |\n| :--- | ---: | --- |\n| A | 新 | 增 |\n|  | 跨 | 行 |\n\n尾注'
  )
  assert.ok(undo(v))
  assert.equal(v.state.sliceDoc(), doc)
})

test('HTML 表格粘贴遵循单元格边界，含合并单元格时保留 HTML', () => {
  assert.equal(
    fromClipboard('', '<table><tr><td>甲|乙</td><td><b>丙</b></td></tr></table>'),
    '| 甲\\|乙 | **丙** |\n| --- | --- |'
  )
  const complex = fromClipboard('', "<table><tr><td colspan='2' onload='bad()'>甲</td></tr></table>")!
  assert.match(complex, /colspan="2"/)
  assert.doesNotMatch(complex, /onload/)
})

test('单行表头 Enter 自动建立两列，连续 Tab 开新行，空末行 Enter 退出', () => {
  const source = '|编号|姓名\\|别名|'
  const v = editor(source)
  format(v, 'enter')
  assert.equal(v.state.sliceDoc(), source + '\n| --- | --- |\n|  |  |')
  assert.equal(tableAt(v.state)?.row, 2)
  assert.equal(tableAt(v.state)?.col, 0)
  format(v, 'tab')
  assert.equal(tableAt(v.state)?.col, 1)
  format(v, 'tab')
  assert.equal(tableAt(v.state)?.row, 3)
  assert.equal(tableAt(v.state)?.col, 0)
  format(v, 'enter')
  assert.equal(v.state.sliceDoc(), source + '\n| --- | --- |\n|  |  |\n\n')
  assert.equal(tableAt(v.state), undefined)
})

test('代码中的竖线、分隔线、空表头不会触发建表', () => {
  for (const txt of ['~~~\n|姓名|编号|', '|---|:---:|', '|||', '文本|文本|']) {
    const v = editor(txt)
    format(v, 'enter')
    assert.equal(v.state.sliceDoc(), txt + '\n')
  }
})

test('常见列数与空值组合，列操作一次撤销完整还原', () => {
  for (const width of [2, 3, 8, 24]) {
    const content = Array.from({ length: width }, (_, i) => ['文本', '🧩', 'a\\|b', '', '`foo`'][i % 5])
    const row = '| ' + content.join(' | ') + ' |'
    const source = '开头  \n\n' + row + '\n|' + ':---|'.repeat(width) + '\n' + row + '\n\n结尾\n'
    for (const action of ['addColumn', 'deleteColumn', 'moveColumnLeft', 'alignRight', 'deleteRow']) {
      const v = editor(source, source.lastIndexOf('🧩'))
      assert.ok(format(v, action))
      assert.ok(undo(v))
      assert.equal(v.state.sliceDoc(), source)
    }
  }
})

test('Mod-Enter 切换任务，在代码围栏内跳到块后', () => {
  const task = editor('- [ ] 完成')
  format(task, 'confirm')
  assert.equal(task.state.sliceDoc(), '- [x] 完成')
  const code = editor('~~~txt\n- [ ] 完成\n~~~', 12)
  format(code, 'confirm')
  assert.equal(code.state.sliceDoc(), '~~~txt\n- [ ] 完成\n~~~\n')
  assert.equal(code.state.selection.main.head, code.state.doc.length)
})

test('混合选区转为任务列表时已有完成状态保留', () => {
  const v = editor('- [x] 第一\n第二', 0, 11)
  format(v, 'task')
  assert.equal(v.state.sliceDoc(), '- [x] 第一\n- [ ] 第二')
})

test('Shift-Enter 在段落、表格及围栏中应用相应换行语法', () => {
  for (const [source, breaks] of [
    ['第一行', '  \n'],
    ['| a | b |\n|-|-|\n| 文本 | 说明 |', '<br>'],
    ['~~~\n代码', '\n']
  ]) {
    const pos = source.includes('文本') ? source.indexOf('文本') + 2 : source.length
    const v = editor(source, pos)
    format(v, 'break')
    assert.equal(v.state.sliceDoc(), source.slice(0, pos) + breaks + source.slice(pos))
  }
})

test('真实 CodeMirror 键盘事件可连续建表、导航和退出', () => {
  const v = new EditorView({
    doc: '|A|B|',
    selection: { anchor: 5 },
    parent: document.body,
    extensions: [editing, markdown({ base: markdownLanguage, addKeymap: false })]
  })
  try {
    v.focus()
    for (const key of ['Enter', 'Tab', 'Tab', 'Enter']) {
      const event = new window.KeyboardEvent('keydown', {
        key,
        keyCode: key === 'Enter' ? 13 : 9,
        bubbles: true,
        cancelable: true
      })
      v.contentDOM.dispatchEvent(event)
      assert.equal(event.defaultPrevented, true)
    }
    assert.equal(v.state.sliceDoc(), '|A|B|\n| --- | --- |\n|  |  |\n\n')
    assert.equal(v.state.selection.main.head, v.state.doc.length)
  } finally {
    v.destroy()
  }
})

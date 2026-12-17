import { acceptCompletion, completionStatus } from '@codemirror/autocomplete'
import {
  EditorSelection,
  Prec,
  type ChangeSpec,
  type EditorState,
  type Extension,
  type Line
} from '@codemirror/state'
import { EditorView, keymap } from '@codemirror/view'
import {
  copyLineDown,
  indentLess,
  indentMore,
  insertNewlineAndIndent,
  isolateHistory,
  moveLineDown,
  moveLineUp
} from '@codemirror/commands'
import { indentUnit, syntaxTree } from '@codemirror/language'
import { deleteMarkupBackward, insertNewlineContinueMarkupCommand } from '@codemirror/lang-markdown'
import TurndownService from 'turndown'
// @ts-ignore upstream has no declarations
import { gfm } from 'turndown-plugin-gfm'

const marks: Record<string, string> = {
  bold: '**',
  italic: '*',
  strike: '~~',
  highlight: '==',
  underline: '<u>',
  code: '`'
}
const wrappers = Object.entries(marks).map(([action, left]) => ({
  action,
  left,
  right: action === 'underline' ? '</u>' : left
}))
const prefixes: Record<string, string> = {
  quote: '> ',
  h1: '# ',
  h2: '## ',
  h3: '### ',
  h4: '#### ',
  h5: '##### ',
  h6: '###### ',
  bullet: '- ',
  ordered: '1. ',
  task: '- [ ] '
}
const task = /^(\s*(?:>\s*)*(?:[-*+]|\d+[.)])\s+\[)([xX ])(\](?:\s|$))/
const list = /^(\s*(?:>\s*)*)(?:[-*+]|\d+[.)])\s+(?:\[[ xX]\]\s+)?/
const newline = insertNewlineContinueMarkupCommand({ nonTightLists: false })

function inCode(state: EditorState, blockOnly = false) {
  const cursor = syntaxTree(state).cursorAt(state.selection.main.head, -1)
  do {
    if (
      (!blockOnly && cursor.name === 'InlineCode') ||
      ['CodeBlock', 'FencedCode', 'HTMLBlock'].includes(cursor.name)
    )
      return true
  } while (cursor.parent())
  return false
}

// 针对每个选区单独修改边界，原有文本不经序列化。
function decorate(view: EditorView, action: string) {
  const { state } = view
  const edit = state.changeByRange((range) => {
    const { from, to, anchor, head } = range
    const selected = state.sliceDoc(from, to)
    let left = marks[action],
      right = action === 'underline' ? '</u>' : left
    if (left) {
      // 只删目标格式的两个边界，让 CodeMirror 映射原始选区（包括反向选择）。
      const strip = (a: number, open: number, b: number, close: number) => {
        const changes = state.changes([
          { from: a, to: a + open },
          { from: b - close, to: b }
        ])
        return { changes, range: range.map(changes) }
      }
      if (action === 'code') {
        const at = syntaxTree(state).resolve(from, 1)
        const code = at.name === 'CodeMark' ? at.parent : at
        if (code?.name === 'InlineCode') {
          const [open, close] = code.getChildren('CodeMark')
          const pad = /^ (?:`.*|.*`) $/s.test(state.sliceDoc(open.to, close.from)) ? 1 : 0
          if ((from === open.from || from === open.to + pad) && (to === close.to || to === close.from - pad)) {
            return strip(open.from, open.to - open.from + pad, close.to, close.to - close.from + pad)
          }
        }
        const ticks = '`'.repeat((selected.match(/`+/g) || []).reduce((n, s) => Math.max(n, s.length), 0) + 1)
        const pad = /^`|`$/.test(selected) ? ' ' : ''
        left = ticks + pad
        right = pad + ticks
      }
      // 从正文向外匹配相邻标记，允许先取消外层格式。双星号优先于单星号。
      let a = from,
        b = to
      while (a > 0 && b < state.doc.length) {
        const before = state.sliceDoc(Math.max(0, a - 3), a)
        const after = state.sliceDoc(b, b + 4)
        const pair = wrappers.find((m) => before.endsWith(m.left) && after.startsWith(m.right))
        if (!pair) break
        a -= pair.left.length
        b += pair.right.length
        if (pair.action === action) return strip(a, pair.left.length, b, pair.right.length)
      }
      // 拖选经过隐藏标记时，左右任一端都可能落在标记外侧。
      const start = selected.startsWith(left) ? from : from - left.length
      const end = selected.endsWith(right) ? to : to + right.length
      if (
        (start === from || end === to) &&
        start >= 0 &&
        end <= state.doc.length &&
        end - start >= left.length + right.length &&
        state.sliceDoc(start, start + left.length) === left &&
        state.sliceDoc(end - right.length, end) === right &&
        !state.sliceDoc(start + left.length, end - right.length).includes(left)
      )
        return strip(start, left.length, end, right.length)
    } else if (action === 'link' || action === 'image') {
      const start = action === 'image' ? '![' : '['
      const url = /^https?:\/\/\S+$/.test(selected)
      const insert = url ? start + '](' + selected + ')' : start + selected + ']()'
      return {
        changes: { from, to, insert },
        range: EditorSelection.cursor(from + (url || !selected ? start.length : insert.length - 1))
      }
    } else {
      const fence =
        action === 'fence'
          ? '`'.repeat((selected.match(/^`+/gm) || []).reduce((n, s) => Math.max(n, s.length), 2) + 1)
          : '$$'
      left = (from === state.doc.lineAt(from).from ? '' : '\n') + fence + '\n'
      right = '\n' + fence + (to === state.doc.lineAt(to).to ? '' : '\n')
    }
    return {
      changes: { from, to, insert: left + selected + right },
      range: EditorSelection.range(anchor + left.length, head + left.length)
    }
  })
  view.dispatch({
    ...edit,
    userEvent: 'input.format',
    annotations: isolateHistory.of('full'),
    scrollIntoView: true
  })
  return true
}

function prefixLines(view: EditorView, action: string) {
  const { doc, selection } = view.state
  const changes: ChangeSpec[] = []
  let previous = 0
  for (const { from, to } of selection.ranges) {
    const first = doc.lineAt(from).number
    const last = doc.lineAt(to > from && doc.lineAt(to).from === to ? to - 1 : to).number
    const pattern = action === 'quote' ? /^(\s*)> ?/ : action.startsWith('h') ? /^(\s*(?:>\s*)*)#{1,6}\s+/ : list
    const lines = []
    for (let i = Math.max(first, previous + 1); i <= last; i++) lines.push(doc.line(i))
    previous = last
    const strip =
      action !== 'toggleTask' &&
      lines.every((line) => {
        const match = line.text.match(pattern)
        if (!match) return false
        const old = match[0].slice(match[1].length)
        return (
          action === 'quote' ||
          (action === 'ordered'
            ? /^\d/.test(old)
            : action === 'bullet'
              ? /^[-*+]\s+$/.test(old)
              : action === 'task'
                ? task.test(line.text)
                : old.trim() === prefixes[action].trim())
        )
      })
    for (const line of lines) {
      if (!line.text.trim() && last !== first) continue
      if (action === 'task' && !strip && task.test(line.text)) continue
      if (action === 'toggleTask' && task.test(line.text)) {
        const pos = line.from + line.text.match(task)![1].length
        changes.push({ from: pos, to: pos + 1, insert: doc.sliceString(pos, pos + 1) === ' ' ? 'x' : ' ' })
        continue
      }
      const match = line.text.match(pattern)
      const pos = line.from + (match?.[1] ?? line.text.match(/^\s*/)![0]).length
      const insert = action === 'ordered' ? line.number - first + 1 + '. ' : (prefixes[action] ?? prefixes.task)
      changes.push({ from: pos, to: match ? line.from + match[0].length : pos, insert: strip ? '' : insert })
    }
  }
  const edit = view.state.changes(changes)
  view.dispatch({
    changes: edit,
    selection: selection.map(edit, 1),
    userEvent: 'input.format',
    scrollIntoView: true
  })
  return true
}

// 按原始偏移识别单元格。跳过转义竖线，保留首尾竖线、空白和对齐方式。
export function cells(line: Line) {
  const stops: number[] = []
  for (let i = 0; i < line.length; i++) {
    if (line.text[i] === '\\') i++
    else if (line.text[i] === '|') stops.push(i)
  }
  if (!stops.length) return []
  if (line.text.slice(0, stops[0]).trim()) stops.unshift(-1)
  if (line.text.slice(stops.at(-1)! + 1).trim()) stops.push(line.length)
  return stops.slice(1).map((end, i) => {
    const start = stops[i] + 1
    const raw = line.text.slice(start, end)
    const value = raw.trim()
    const pos = line.from + start + (value ? raw.indexOf(value) : Math.floor(raw.length / 2))
    return { from: line.from + start, to: line.from + end, pos, value }
  })
}

export function tableAt(state: EditorState) {
  const { doc, selection } = state
  const current = doc.lineAt(selection.main.head)
  if (
    !current.text.includes('|') ||
    selection.ranges.length > 1 ||
    selection.main.from < current.from ||
    selection.main.to > current.to ||
    inCode(state, true)
  )
    return
  const here = cells(current)
  if (!here.length) return
  let top = current.number
  while (top > 1 && cells(doc.line(top - 1)).length === here.length) top--
  if (top === doc.lines) return
  const divider = cells(doc.line(top + 1))
  if (divider.length !== here.length || divider.some((c) => !/^:?-+:?$/.test(c.value))) return
  const rows = [cells(doc.line(top)), divider]
  while (top + rows.length <= doc.lines) {
    const next = cells(doc.line(top + rows.length))
    if (next.length !== here.length) break
    rows.push(next)
  }
  const col = here.findIndex((c) => c.to >= selection.main.head)
  return { top, rows, row: current.number - top, col: col < 0 ? here.length - 1 : col }
}

const align: Record<string, string> = { alignLeft: ':---', alignCenter: ':---:', alignRight: '---:' }
function editTable(view: EditorView, action: string, table = tableAt(view.state)) {
  if (!table) return false
  const { top, row, col, rows } = table
  const { doc } = view.state
  const width = rows[0].length
  let r = row,
    c = col
  const changes: ChangeSpec[] = []
  if (action === 'next' || action === 'prev' || action === 'down' || action === 'up' || action === 'addRow') {
    if (action === 'next') c++
    if (action === 'prev') c--
    if (action === 'down' || action === 'addRow') r++
    if (action === 'up') r--
    if (c === width) {
      c = 0
      r++
    }
    if (c < 0) {
      c = width - 1
      r--
    }
    if (r === 1) r = row === 0 ? 2 : 0
    if (r < 0) return action === 'prev'
    if (r === rows.length || action === 'addRow') {
      if (action === 'up' || action === 'down') return false
      if (action === 'addRow') c = 0
      const line = doc.line(top + r - 1)
      const insert = '\n' + line.text.match(/^\s*/)![0] + '|' + '  |'.repeat(width)
      view.dispatch({
        changes: { from: line.to, insert },
        selection: { anchor: line.to + insert.length - width * 3 + c * 3 + 1 },
        userEvent: 'input',
        scrollIntoView: true
      })
      return true
    }
  } else if (action === 'deleteRow') {
    if (row < 2) return false
    const line = doc.line(top + row)
    changes.push({ from: line.from - 1, to: line.to })
    r = row === 2 ? 0 : row - 1
  } else if (Object.hasOwn(align, action)) {
    const cell = rows[1][col]
    changes.push({ from: cell.pos, to: cell.pos + cell.value.length, insert: align[action] })
  } else if (action === 'addColumn' || action === 'deleteColumn') {
    if (action === 'deleteColumn' && width === 1) return false
    rows.forEach((parts, index) => {
      const cell = parts[col]
      if (action === 'addColumn') {
        const close = cell.to === doc.line(top + index).to ? '|' : ''
        changes.push({ from: cell.to, insert: (index === 1 ? '| --- ' : '|  ') + close })
      } else if (width === 2) {
        const line = doc.line(top + index),
          keep = parts[1 - col]
        const start = parts[0].from === line.from ? '|' : ''
        const end = parts[1].to === line.to ? '|' : ''
        changes.push({
          from: parts[0].from,
          to: parts[1].to,
          insert: start + doc.sliceString(keep.from, keep.to) + end
        })
      } else if (col) changes.push({ from: cell.from - 1, to: cell.to })
      else changes.push({ from: cell.from, to: cell.to + 1 })
    })
    if (action === 'addColumn') c++
    else c = Math.max(col - 1, 0)
  } else if (action === 'moveColumnLeft' || action === 'moveColumnRight') {
    c += action === 'moveColumnLeft' ? -1 : 1
    if (c < 0 || c >= width) return false
    for (const parts of rows) {
      const a = parts[col],
        b = parts[c]
      changes.push(
        { from: a.from, to: a.to, insert: doc.sliceString(b.from, b.to) },
        { from: b.from, to: b.to, insert: doc.sliceString(a.from, a.to) }
      )
    }
  } else return false
  const edit = view.state.changes(changes)
  const target = changes.length ? cells(edit.apply(doc).line(top + r))[c] : rows[r][c]
  if (!target) return false
  const select = action === 'next' || action === 'prev'
  view.dispatch({
    changes: edit,
    selection: { anchor: target.pos, head: target.pos + (select ? target.value.length : 0) },
    userEvent: changes.length ? 'input.table' : 'select',
    scrollIntoView: true
  })
  return true
}

// 表格剪贴板保留引号内的换行和制表符，转义会改变列结构的字符。
function parseGrid(text: string) {
  const rows = [['']]
  let quoted = false,
    row = rows[0]
  for (let i = 0; i < text.length; i++) {
    const ch = text[i],
      col = row.length - 1
    if (quoted && ch === '"' && text[i + 1] === '"') {
      row[col] += '"'
      i++
    } else if (ch === '"' && (quoted || !row[col])) quoted = !quoted
    else if (!quoted && ch === '\t') row.push('')
    else if (!quoted && ch === '\n') rows.push((row = ['']))
    else row[col] += ch
  }
  if (quoted || row.length < 2 || rows.some((r) => r.length !== row.length)) return
  return rows
}

function escapeCell(s: string) {
  return s.replace(/([\\|])/g, '\\$1').replace(/\n/g, '<br>')
}

function gridMarkdown(rows: string[][]) {
  const lines = rows.map((row) => '| ' + row.map(escapeCell).join(' | ') + ' |')
  lines.splice(1, 0, '| ' + Array(rows[0].length).fill('---').join(' | ') + ' |')
  return lines.join('\n')
}

// 粘贴矩形区域时只替换目标单元格，按需扩充表格，原有分隔行和未选中区域保持不变。
export function pasteGrid(view: EditorView, grid: string[][]) {
  const table = tableAt(view.state)
  if (!table || view.composing || view.state.readOnly) return false
  const { top, rows, row, col } = table
  const width = rows[0].length,
    extra = Math.max(0, col + grid[0].length - width)
  const start = Math.max(0, row - 1)
  const changes: ChangeSpec[] = []
  const { doc } = view.state
  for (let r = 0; r < rows.length; r++) {
    const source = r === 1 ? undefined : grid[(r === 0 ? 0 : r - 1) - start]
    if (source) {
      for (let c = col; c < Math.min(width, col + source.length); c++) {
        const cell = rows[r][c]
        changes.push({ from: cell.pos, to: cell.pos + cell.value.length, insert: escapeCell(source[c - col]) })
      }
    }
    if (extra) {
      const end = rows[r][width - 1].to
      let insert = ''
      for (let c = 0; c < extra; c++) {
        insert += '| ' + (r === 1 ? '---' : source ? escapeCell(source[width + c - col]) : '') + ' '
      }
      changes.push({ from: end, insert: insert + (doc.line(top + r).to === end ? '|' : '') })
    }
  }
  if (start + grid.length >= rows.length) {
    const blank = Array(col).fill('')
    const tail = Array(Math.max(0, width - col - grid[0].length)).fill('')
    const lines = grid
      .slice(rows.length - 1 - start)
      .map((line) => '\n| ' + [...blank, ...line.map(escapeCell), ...tail].join(' | ') + ' |')
    changes.push({ from: doc.line(top + rows.length - 1).to, insert: lines.join('') })
  }
  view.dispatch({ changes, userEvent: 'input.paste', scrollIntoView: true })
  return true
}

const converter = new TurndownService({
  headingStyle: 'atx',
  codeBlockStyle: 'fenced',
  bulletListMarker: '-',
  emDelimiter: '*'
})
converter.use(gfm)
converter.addRule('strike', {
  filter: (el) => /^(DEL|S|STRIKE)$/.test(el.nodeName),
  replacement: (s) => '~~' + s + '~~'
})

// 在惰性模板中转换富文本，不将剪贴板 HTML 挂载到页面。
export function fromClipboard(text: string, html: string): string | undefined
export function fromClipboard(text: string, html: string, view: EditorView): string | true | undefined
export function fromClipboard(text: string, html: string, view?: EditorView) {
  if (text.includes('\t') && !/<(?:pre|code)\b/i.test(html)) {
    const rows = parseGrid(text.replace(/\r\n?/g, '\n').replace(/\n$/, ''))
    if (rows && view && pasteGrid(view, rows)) return true
    if (rows && ((rows.length > 1 && rows.some((row) => row[0].trim())) || html.includes('<table')))
      return gridMarkdown(rows)
  }
  if (!html || /^https?:\/\/\S+$/.test(text)) return
  const template = document.createElement('template')
  template.innerHTML = html
  const root = template.content
  if (
    !root.querySelector(
      'h1,h2,h3,h4,h5,h6,strong,b,em,i,u,s,del,strike,ol,ul,blockquote,pre,code,a[href],table,img'
    )
  )
    return
  if (root.querySelector('.cm-editor,.cm-line,[data-vscode-editor]')) return
  root
    .querySelectorAll('style,script,iframe,object,embed,svg,math,link,meta,base,form')
    .forEach((el) => el.remove())
  for (const el of root.querySelectorAll('*')) {
    for (const attr of Array.from(el.attributes)) {
      const safe = /^(href|src|title|alt|rowspan|colspan|align|type|checked)$/.test(attr.name)
      const url = attr.value.replace(/[\x00-\x20]/g, '')
      if (
        !safe ||
        (/^(href|src)$/.test(attr.name) && /^[a-z][a-z0-9+.-]*:/i.test(url) && !/^(https?|mailto):/i.test(url))
      ) {
        el.removeAttribute(attr.name)
      }
    }
  }
  for (const table of root.querySelectorAll('table')) {
    if (!table.rows.length) table.remove()
    else if (table.querySelector('[rowspan],[colspan]'))
      table.replaceWith(document.createTextNode('\n\n' + table.outerHTML + '\n\n'))
    else if (
      root.querySelectorAll('table').length === 1 &&
      root.textContent?.trim() === table.textContent?.trim()
    ) {
      const rows = Array.from(table.rows, (row) => Array.from(row.cells, (cell) => converter.turndown(cell)))
      if (rows[0].length && rows.every((row) => row.length === rows[0].length)) {
        if (view && pasteGrid(view, rows)) return true
        return gridMarkdown(rows)
      }
    }
  }
  const markdown = converter.turndown(root)
  return markdown && markdown !== text ? markdown : undefined
}

function paste(event: ClipboardEvent, view: EditorView) {
  const clip = event.clipboardData
  if (!clip || clip.files.length || view.composing || view.state.readOnly || inCode(view.state)) return false
  const text = clip.getData('text/plain')
  const md = fromClipboard(text, clip.getData('text/html'), view)
  if (md === true) return true
  const insert = !md && /[|\n]/.test(text) && tableAt(view.state) ? escapeCell(text.replace(/\r\n?/g, '\n')) : md
  if (!insert) return false
  view.dispatch({ ...view.state.replaceSelection(insert), userEvent: 'input.paste', scrollIntoView: true })
  return true
}

function enter(view: EditorView) {
  const table = tableAt(view.state)
  if (
    table &&
    table.row > 1 &&
    table.row === table.rows.length - 1 &&
    table.rows[table.row].every((cell) => !cell.value)
  ) {
    const line = view.state.doc.line(table.top + table.row)
    view.dispatch({
      changes: { from: line.from, to: line.to, insert: '\n' },
      selection: { anchor: line.from + 1 },
      userEvent: 'input',
      scrollIntoView: true
    })
    return true
  }
  if (table) return editTable(view, 'addRow', table)
  const { state } = view
  const { head, empty } = state.selection.main
  const line = state.doc.lineAt(head)
  if (empty && head === line.to && state.selection.ranges.length === 1) {
    // 单行表头按回车直接建表，转义的竖线留在单元格内。
    const header = line.text.match(/^( {0,3})\|.*\|\s*$/)
    if (header && !inCode(state)) {
      const cols = cells(line)
      if (cols.length >= 2 && cols.some((cell) => cell.value && !/^:?-+:?$/.test(cell.value))) {
        const lead = '\n' + header[1] + '|'
        const divider = lead + ' --- |'.repeat(cols.length)
        const insert = divider + lead + '  |'.repeat(cols.length)
        view.dispatch({
          changes: { from: head, insert },
          selection: { anchor: head + divider.length + lead.length + 1 },
          userEvent: 'input',
          scrollIntoView: true
        })
        return true
      }
    }
    const fence = line.text.match(/^( {0,3})(`{3,}|~{3,})[^`]*$/)
    const block = fence && syntaxTree(state).resolve(line.from + fence[1].length, 1)
    if (
      fence &&
      block?.name === 'CodeMark' &&
      block.parent?.firstChild?.from === block.from &&
      block.parent.getChildren('CodeMark').length === 1
    ) {
      const insert = '\n' + fence[1] + '\n' + fence[1] + fence[2]
      view.dispatch({
        changes: { from: head, insert },
        selection: { anchor: head + 1 + fence[1].length },
        userEvent: 'input',
        scrollIntoView: true
      })
      return true
    }
    const quote = line.text.match(/^[\s>]*>[\s>]*$/)
    if (quote && !inCode(state)) {
      view.dispatch({ changes: { from: line.from + line.text.lastIndexOf('>'), to: head }, userEvent: 'delete' })
      return true
    }
  }
  return newline(view) || insertNewlineAndIndent(view)
}

export function format(view: EditorView, action: string): boolean {
  const { state } = view
  if (view.composing || state.readOnly) return false
  if (Object.hasOwn(marks, action) || ['link', 'image', 'fence', 'math'].includes(action))
    return decorate(view, action)
  if (Object.hasOwn(prefixes, action) || action === 'toggleTask') return prefixLines(view, action)
  switch (action) {
    case 'moveUp':
      return moveLineUp(view)
    case 'moveDown':
      return moveLineDown(view)
    case 'duplicate':
      return copyLineDown(view)
    case 'indent':
      return indentMore(view)
    case 'outdent':
      return indentLess(view)
    case 'enter':
      return enter(view)
    case 'break': {
      const insert = tableAt(state) ? '<br>' : inCode(state) ? '\n' : '  \n'
      view.dispatch({ ...state.replaceSelection(insert), userEvent: 'input', scrollIntoView: true })
      return true
    }
    case 'confirm': {
      const line = state.doc.lineAt(state.selection.main.head)
      if (task.test(line.text) && !inCode(state, true)) return prefixLines(view, 'toggleTask')
      const table = tableAt(state)
      const cursor = syntaxTree(state).cursorAt(state.selection.main.head, -1)
      while (cursor.name !== 'FencedCode' && cursor.parent()) {}
      const end = table
        ? state.doc.line(table.top + table.rows.length - 1).to
        : cursor.name === 'FencedCode'
          ? cursor.to
          : line.to
      view.dispatch({
        changes: { from: end, insert: '\n' },
        selection: { anchor: end + 1 },
        userEvent: 'input',
        scrollIntoView: true
      })
      return true
    }
    case 'backspace':
      return deleteMarkupBackward(view)
    case 'tab':
      if (editTable(view, 'next')) return true
      if (state.selection.ranges.some((r) => !r.empty || list.test(state.doc.lineAt(r.head).text)))
        return indentMore(view)
      view.dispatch({ ...state.replaceSelection(state.facet(indentUnit)), userEvent: 'input' })
      return true
    case 'backtab':
      return editTable(view, 'prev') || indentLess(view)
    case 'rule':
    case 'table': {
      const { from, to } = state.selection.main
      const line = state.doc.lineAt(from)
      const before = line.from === from ? '' : '\n\n'
      const after = state.doc.lineAt(to).to === to ? '\n' : '\n\n'
      const selected = state.sliceDoc(from, to)
      const content =
        action === 'rule'
          ? (selected ? selected + '\n\n' : '') + '---'
          : gridMarkdown(
              parseGrid(selected) || [
                [selected || '列 1', '列 2', '列 3'],
                ['', '', '']
              ]
            )
      const insert = before + content + after
      const anchor = action === 'rule' ? from + insert.length : from + before.length + 2
      view.dispatch({
        changes: { from, to, insert },
        selection: { anchor, head: anchor + (action === 'table' && !selected ? 3 : 0) },
        userEvent: 'input',
        scrollIntoView: true
      })
      return true
    }
    default:
      return editTable(view, action)
  }
}

const keys = {
  'Mod-b': 'bold',
  'Mod-i': 'italic',
  'Mod-k': 'link',
  'Mod-Shift-x': 'strike',
  'Mod-`': 'code',
  'Mod-Shift-7': 'ordered',
  'Mod-Shift-8': 'bullet',
  'Mod-Shift-9': 'task',
  'Mod-Enter': 'confirm',
  'Alt-ArrowUp': 'moveUp',
  'Alt-ArrowDown': 'moveDown',
  'Shift-Alt-ArrowDown': 'duplicate',
  ArrowUp: 'up',
  ArrowDown: 'down',
  Enter: 'enter',
  'Shift-Enter': 'break',
  Backspace: 'backspace',
  Tab: 'tab',
  'Shift-Tab': 'backtab'
}
export const editing: Extension = Prec.high([
  keymap.of(
    Object.entries(keys).map(([key, action]) => ({
      key,
      run(view: EditorView) {
        if (view.composing) return false
        if (['Enter', 'Tab', 'ArrowUp', 'ArrowDown'].includes(key) && completionStatus(view.state) === 'active') {
          return key === 'Tab' ? acceptCompletion(view) : false
        }
        return format(view, action)
      }
    }))
  ),
  EditorView.domEventHandlers({ paste })
])

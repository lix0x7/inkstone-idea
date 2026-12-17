import { EditorSelection, EditorState, Compartment, Transaction, Prec } from '@codemirror/state'
import {
  EditorView,
  keymap,
  drawSelection,
  dropCursor,
  rectangularSelection,
  lineNumbers,
  highlightActiveLine,
  placeholder
} from '@codemirror/view'
import { markdown, markdownLanguage } from '@codemirror/lang-markdown'
import { languages } from '@codemirror/language-data'
import {
  syntaxTree,
  foldGutter,
  foldKeymap,
  syntaxHighlighting,
  HighlightStyle,
  indentOnInput,
  bracketMatching
} from '@codemirror/language'
import { tags } from '@lezer/highlight'
import { defaultKeymap, history, historyKeymap } from '@codemirror/commands'
import { openSearchPanel, searchKeymap, search } from '@codemirror/search'
import { autocompletion, completionKeymap } from '@codemirror/autocomplete'
import {
  createElement,
  ListTree,
  Search,
  Plus,
  Settings2,
  Bold,
  Italic,
  Code,
  Strikethrough,
  Link,
  Highlighter,
  Heading1,
  Heading2,
  Heading3,
  List,
  ListOrdered,
  ListChecks,
  Quote,
  SquareCode,
  Table,
  Minus,
  Sigma,
  Image,
  Focus,
  Type,
  Moon,
  AlignCenter,
  AlignLeft,
  AlignRight,
  Columns2,
  Rows2,
  Trash2,
  Copy,
  ArrowLeft,
  ArrowRight,
  FileCode2,
  ScanLine,
  BookOpen,
  Printer
} from 'lucide'
import { assets, attached, hasTransfers } from './assets'
import { syncScroll, clearPreview, updatePreview } from './split'
import { editing, format, tableAt } from './commands'
import { liveMode, resetMedia, loadedImage, mediaReady } from './live'
import { render } from './render'
import {
  mapGraphs,
  refreshGraphs,
  saveGraphPositions,
  restoreGraphPositions,
  shiftGraphs,
  type GraphPositions
} from './graphs'
import 'katex/dist/katex.min.css'
import '@radix-ui/colors/slate.css'
import '@radix-ui/colors/slate-dark.css'
import '@radix-ui/colors/blue.css'
import '@radix-ui/colors/blue-dark.css'
import '@radix-ui/colors/red.css'
import '@radix-ui/colors/red-dark.css'
import '@radix-ui/colors/grass.css'
import '@radix-ui/colors/grass-dark.css'
import '@radix-ui/colors/teal.css'
import '@radix-ui/colors/teal-dark.css'
import '@radix-ui/colors/amber.css'
import '@radix-ui/colors/amber-dark.css'
import '@radix-ui/colors/violet.css'
import '@radix-ui/colors/violet-dark.css'
import './render.css'
import './style.css'
import './graphs.css'
import './graph-viewer.css'

type Reading = {
  graphs: GraphPositions
  mode: string
  selection: ReturnType<EditorSelection['toJSON']>
  scroll: number
  outline: number
  preview: number
}

type Message = {
  ticket: number
  reading?: Reading
  selection?: Reading['selection']
  id: string
  prefs?: string
  outline?: boolean
  visible: boolean
  type: string
  text: string
  generation: number
  accepted: number
  dark: boolean
  readonly: boolean
  path: string
  data: string
  name: string
}
declare global {
  interface Window {
    inkView: EditorView
    hostPost?: (event: Record<string, unknown>) => void
    receive: (message: Message) => void
  }
}
const $ = (s: string) => document.querySelector<HTMLElement>(s)!
const article = $('article'),
  outline = $('aside'),
  menu = $('#menu'),
  bar = $('#bar'),
  status = $('#status')
let view: EditorView,
  mode = 'write',
  seq = 0,
  generation = 0,
  pending: Message | undefined
let slash = -1,
  menuIndex = 0,
  timer = 0,
  paint = 0,
  dismiss = 0,
  large = false
const layout = new Compartment(),
  writable = new Compartment(),
  parser = new Compartment()
const syntax = [
  markdown({ base: markdownLanguage, codeLanguages: languages, addKeymap: false }),
  bracketMatching(),
  indentOnInput(),
  autocompletion()
]
const highlighting = HighlightStyle.define([
  { tag: [tags.keyword, tags.tagName], color: 'var(--red-11)' },
  { tag: [tags.string, tags.special(tags.string)], color: 'var(--blue-12)' },
  { tag: [tags.number, tags.url, tags.bool, tags.attributeName], color: 'var(--blue-11)' },
  { tag: [tags.typeName, tags.function(tags.variableName)], color: 'var(--violet-11)' },
  { tag: [tags.comment, tags.processingInstruction, tags.meta], color: 'var(--muted)' },
  { tag: [tags.heading, tags.strong], fontWeight: '600' },
  { tag: tags.emphasis, fontStyle: 'italic' }
])
const icons: Record<string, typeof Bold> = {
  outline: ListTree,
  search: Search,
  insert: Plus,
  options: Settings2,
  bold: Bold,
  italic: Italic,
  code: Code,
  strike: Strikethrough,
  link: Link,
  highlight: Highlighter,
  h1: Heading1,
  h2: Heading2,
  h3: Heading3,
  bullet: List,
  ordered: ListOrdered,
  task: ListChecks,
  quote: Quote,
  fence: SquareCode,
  table: Table,
  rule: Minus,
  math: Sigma,
  image: Image,
  focus: Focus,
  serif: Type,
  dark: Moon,
  alignLeft: AlignLeft,
  alignCenter: AlignCenter,
  alignRight: AlignRight,
  addRow: Rows2,
  addColumn: Columns2,
  deleteRow: Trash2,
  deleteColumn: Trash2,
  duplicate: Copy,
  moveColumnLeft: ArrowLeft,
  moveColumnRight: ArrowRight,
  native: SquareCode,
  html: FileCode2,
  typewriter: ScanLine,
  wide: BookOpen,
  print: Printer
}
const labels: Record<string, string> = {
  bold: '加粗',
  italic: '斜体',
  code: '行内代码',
  strike: '删除线',
  link: '链接',
  highlight: '高亮',
  h1: '一级标题',
  h2: '二级标题',
  h3: '三级标题',
  bullet: '无序列表',
  ordered: '有序列表',
  task: '任务列表',
  quote: '引用',
  fence: '代码块',
  table: '表格',
  rule: '分隔线',
  math: '公式',
  image: '图片',
  focus: '专注模式',
  serif: '衬线字体',
  dark: '深色模式',
  alignLeft: '左对齐',
  alignCenter: '居中',
  alignRight: '右对齐',
  addRow: '插入行',
  addColumn: '插入列',
  deleteRow: '删除行',
  deleteColumn: '删除列',
  duplicate: '复制当前行',
  moveColumnLeft: '左移列',
  moveColumnRight: '右移列',
  native: '在 IDE 中编辑',
  html: '复制为 HTML',
  typewriter: '打字机模式',
  wide: '宽版',
  print: '打印'
}
const inserts = 'h1 h2 h3 bullet ordered task quote fence table math image rule link'.split(' ')
const options = 'dark serif wide focus typewriter native html print'.split(' ')
const tableActions =
  'addRow addColumn alignLeft alignCenter alignRight moveColumnLeft moveColumnRight deleteRow deleteColumn'.split(
    ' '
  )
for (const btn of document.querySelectorAll<HTMLButtonElement>('header [data-act]')) {
  btn.append(createElement(icons[btn.dataset.act!]))
  btn.setAttribute('aria-label', btn.title)
}
function buttons(target: HTMLElement, list: string[]) {
  target.replaceChildren()
  for (const key of list) {
    const b = document.createElement('button')
    b.dataset.act = key
    b.title = labels[key]
    b.setAttribute('aria-label', labels[key])
    b.append(createElement(icons[key]))
    if (target === menu) {
      b.append(labels[key])
      if (document.body.classList.contains(key)) b.classList.add('checked')
    }
    target.append(b)
  }
}
function notice(text: string) {
  status.textContent = text
  clearTimeout(dismiss)
  dismiss = window.setTimeout(() => {
    status.textContent = ''
  }, 2400)
}
function place(el: HTMLElement, x: number, y: number, above = false) {
  el.hidden = false
  el.style.left = Math.max(6, Math.min(innerWidth - el.offsetWidth - 6, x)) + 'px'
  const top = above && y > el.offsetHeight + 10 ? y - el.offsetHeight - 6 : y + 6
  el.style.top = Math.max(4, Math.min(innerHeight - el.offsetHeight - 6, top)) + 'px'
}
function showMenu(kind: string, start = -1) {
  bar.hidden = true
  slash = start
  buttons(menu, kind === 'options' ? options : inserts)
  const b = $('[data-act="' + kind + '"]').getBoundingClientRect()
  const pos = start < 0 ? b : view.coordsAtPos(start) || b
  place(menu, start < 0 ? pos.right - 180 : pos.left, pos.bottom)
  menuIndex = 0
  menu.firstElementChild?.classList.add('selected')
  menu.scrollTop = 0
}
function refreshBar() {
  bar.hidden = true
  if (!view.hasFocus || !menu.hidden || view.composing || view.state.readOnly || large) return
  const { head, empty } = view.state.selection.main
  const table = tableAt(view.state)
  if (empty && !table) return
  const p = view.coordsAtPos(head)
  if (!p || p.top < 40 || p.top > innerHeight - 24) return
  buttons(bar, table ? tableActions : ['bold', 'italic', 'strike', 'code', 'highlight', 'link'])
  bar.classList.toggle('tableTools', !!table)
  if (table) bar.hidden = false
  else place(bar, p.left - bar.childElementCount * 15, p.top, true)
}

function setMode(next: string, initial = false, printing = false) {
  if (view.composing) return
  bar.hidden = true
  mode = next
  document.body.dataset.mode = mode
  document
    .querySelectorAll<HTMLElement>('nav [data-mode]')
    .forEach((el) => el.setAttribute('aria-pressed', String(el.dataset.mode === mode)))
  const raw = mode === 'source' || mode === 'split'
  article.hidden = mode !== 'split'
  view.dispatch({
    effects: [
      parser.reconfigure(large && raw ? [] : syntax),
      layout.reconfigure(raw ? [lineNumbers(), foldGutter()] : liveMode(mode === 'live')),
      ...(initial ? [] : [view.scrollSnapshot()])
    ]
  })
  if (mode === 'split') updatePreview(view, article, printing)
  else clearPreview(article)
  view.requestMeasure()
}
function jump(anchor: number) {
  view.dispatch({ selection: { anchor }, effects: EditorView.scrollIntoView(anchor, { y: 'center' }) })
  view.focus()
}
// 只有用户点击才向宿主写入偏好。初始化和跨标签通知都只更新当前视图。
function toc(visible = !outline.hidden) {
  if (outline.hidden === visible) {
    outline.hidden = !visible
    view.requestMeasure()
  }
  $('[data-act="outline"]').setAttribute('aria-pressed', String(visible))
  outline.onscroll = null
  if (!visible) {
    outline.replaceChildren()
    return
  }
  const doc = view.state.doc
  const headings: number[] = []
  const heading = /^ {0,3}(#{1,6})\s+(.+)/
  let fence = '',
    line = 0
  for (const text of doc.iterLines()) {
    line++
    const marker = text.match(/^ {0,3}(`{3,}|~{3,})/)
    if (marker) fence = fence ? (marker[1].startsWith(fence) ? '' : fence) : marker[1]
    if (!fence && heading.test(text)) headings.push(line)
  }
  if (!headings.length) {
    outline.textContent = '暂无标题'
    return
  }
  // 全局开启后，超长文档也只为当前视口附近的标题创建按钮。
  const list = document.createElement('div')
  const virtual = headings.length > 500
  const height = 32
  const count = virtual ? Math.ceil(outline.clientHeight / height) + 64 : headings.length
  let start = -1
  const draw = () => {
    const page = Math.floor(outline.scrollTop / (32 * height))
    const first = Math.max(0, Math.min(headings.length - count, (page - 1) * 32))
    if (start === first) return
    start = first
    const end = Math.min(headings.length, first + count)
    list.style.paddingBlock = first * height + 'px ' + (headings.length - end) * height + 'px'
    list.replaceChildren()
    for (let i = first; i < end; i++) {
      const row = doc.line(headings[i])
      const m = row.text.match(heading)!
      const b = document.createElement('button')
      b.textContent = m[2].replace(/\s+#+$/, '')
      b.style.paddingLeft = m[1].length * 12 + 'px'
      if (virtual) b.style.height = height + 'px'
      b.title = b.textContent
      b.onclick = () => jump(Math.min(row.from, view.state.doc.length))
      list.append(b)
    }
  }
  draw()
  outline.replaceChildren(list)
  if (virtual) outline.onscroll = draw
}
function details(visible = !outline.hidden) {
  if (!large) {
    const count =
      view.state.doc
        .toString()
        .match(/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]|[\p{Script=Latin}\p{N}]+/gu)?.length || 0
    $('#counter').textContent = count.toLocaleString() + ' 字　' + Math.max(1, Math.ceil(count / 400)) + ' 分钟'
  } else $('#counter').textContent = view.state.doc.lines.toLocaleString() + ' 行'
  toc(visible)
  if (mode === 'split') updatePreview(view, article)
}

async function action(key: string) {
  const start = slash
  slash = -1
  menu.hidden = bar.hidden = true
  if (key === 'insert' && view.state.readOnly) {
    notice('此文档为只读')
    return
  }
  if (key === 'insert' || key === 'options') {
    showMenu(key)
    return
  }
  if (key === 'search') {
    openSearchPanel(view)
    return
  }
  if (key === 'outline') {
    const visible = Boolean(outline.hidden)
    window.hostPost?.({ type: 'outline', visible })
    toc(visible)
  } else if (key === 'reload' && pending) {
    const snapshot = pending
    pending = undefined
    $('#conflict').hidden = true
    init(snapshot)
    return
  } else if (key === 'copyDraft' || key === 'html') {
    const text = view.state.doc.toString()
    const value = key === 'html' ? render(text) : text
    const ta = document.createElement('textarea')
    ta.value = value
    document.body.append(ta)
    ta.select()
    notice(document.execCommand('copy') ? '已复制' : '复制失败，请手动选择文本')
    ta.remove()
  } else if (key === 'native') {
    window.hostPost?.({ type: 'native', offset: view.state.selection.main.head })
    return
  } else if (key === 'print') {
    const previous = mode
    setMode('split', false, true)
    const target = view
    await mediaReady()
    if (view !== target || mode !== 'split') return
    window.print()
    setMode(previous)
  } else if (options.includes(key)) {
    document.body.classList.toggle(key)
    if (key === 'dark') refreshGraphs()
    window.hostPost?.({
      type: 'prefs',
      value: options
        .slice(0, 5)
        .map((k) => (document.body.classList.contains(k) ? '1' : '0'))
        .join('')
    })
    view.requestMeasure()
  } else {
    if (start >= 0 && view.state.sliceDoc(start, start + 1) === '/')
      view.dispatch({ changes: { from: start, to: start + 1 } })
    format(view, key)
  }
  view.focus()
}

document.addEventListener('mousedown', (e) => {
  const t = e.target as HTMLElement
  if (t.closest('button[data-act],button[data-mode]')) e.preventDefault()
  if (!t.closest('#menu')) {
    menu.hidden = true
    slash = -1
  }
})
document.addEventListener('click', (e) => {
  const t = e.target as HTMLElement
  const btn = t.closest<HTMLElement>('button')
  if (btn?.dataset.mode) {
    setMode(btn.dataset.mode)
    view.focus()
  }
  if (btn?.dataset.act) action(btn.dataset.act)
  const link = t.closest<HTMLElement>('a,[data-link]')
  if (!link || (link.dataset.link && !e.ctrlKey && !e.metaKey)) return
  e.preventDefault()
  const href = link.dataset.link || link.getAttribute('href')
  if (!href) return
  try {
    if (href.startsWith('#')) {
      const id = decodeURIComponent(href.slice(1))
      const section = document.getElementById(id) || document.getElementById('ink-h-' + id)
      if (section) section.scrollIntoView()
      else
        for (let n = 1; n <= view.state.doc.lines; n++) {
          const row = view.state.doc.line(n)
          const heading = row.text.match(/^#{1,6}\s+(.+)/)?.[1]
          if (
            heading &&
            heading
              .trim()
              .toLowerCase()
              .replace(/[^\p{L}\p{N}_\s-]/gu, '')
              .replace(/\s+/g, '-') === id.toLowerCase()
          ) {
            jump(row.from)
            break
          }
        }
    } else if (e.isTrusted)
      window.hostPost?.({
        type: 'open',
        href: /^https?:/i.test(href) ? href : decodeURIComponent(href.split('#')[0])
      })
  } catch {
    notice('链接格式无效')
  }
})
window.addEventListener('blur', () => shiftGraphs(false))
document.addEventListener(
  'keyup',
  (e) => {
    if (e.key === 'Shift' && !e.shiftKey) shiftGraphs(false)
  },
  true
)
document.addEventListener(
  'keydown',
  (e) => {
    if (e.key === 'Shift' && !e.repeat) shiftGraphs(true)
    if (e.isComposing || view?.composing) return
    if (e.key === 'Escape') {
      menu.hidden = bar.hidden = true
      slash = -1
      return
    }
    if (menu.hidden) return
    const items = Array.from(menu.querySelectorAll('button'))
    if (['ArrowDown', 'ArrowUp', 'Enter'].includes(e.key)) {
      e.preventDefault()
      e.stopPropagation()
      if (e.key === 'Enter') {
        action(items[menuIndex].dataset.act!)
        return
      }
      items[menuIndex].classList.remove('selected')
      menuIndex = (menuIndex + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length
      items[menuIndex].classList.add('selected')
      items[menuIndex].scrollIntoView({ block: 'nearest' })
    } else {
      menu.hidden = true
      slash = -1
    }
  },
  true
)

// IDE 模式只有一份撤销历史。独立浏览器回归测试使用 CodeMirror 的历史记录。
function init(m: Message) {
  clearPreview(article)
  resetMedia()
  if (view) view.destroy()
  clearTimeout(timer)
  cancelAnimationFrame(paint)
  seq = m.accepted
  generation = m.generation
  large = m.text.length > 500000
  document.body.classList.toggle('dark', m.dark)
  if (m.prefs) options.slice(0, 5).forEach((k, i) => document.body.classList.toggle(k, m.prefs![i] === '1'))
  if (m.reading) {
    mode = m.reading.mode
    restoreGraphPositions(m.reading.graphs)
  } else if (large) mode = 'source'
  const hostKeys = ['Mod-z', 'Mod-Shift-z', 'Mod-y', 'Mod-s'].map((key, i) => ({
    key,
    run: () => {
      window.hostPost?.({ type: ['undo', 'redo', 'redo', 'save'][i] })
      return true
    }
  }))
  view = window.inkView = new EditorView({
    parent: $('#editor'),
    state: EditorState.create({
      doc: m.text,
      extensions: [
        writable.of(EditorState.readOnly.of(m.readonly)),
        EditorState.allowMultipleSelections.of(true),
        EditorState.changeFilter.of((tr) => !tr.startState.readOnly || tr.isUserEvent('sync')),
        EditorState.phrases.of({
          Find: '查找',
          Replace: '替换',
          next: '下一处',
          previous: '上一处',
          all: '全部',
          'match case': '区分大小写',
          regexp: '正则',
          'by word': '全词',
          replace: '替换',
          'replace all': '全部替换',
          close: '关闭'
        }),
        EditorView.lineWrapping,
        highlightActiveLine(),
        drawSelection(),
        dropCursor(),
        rectangularSelection(),
        placeholder('开始书写…'),
        assets,
        editing,
        layout.of([]),
        parser.of(large ? [] : syntax),
        syntaxHighlighting(highlighting),
        search({ top: true }),
        window.hostPost ? Prec.highest(keymap.of(hostKeys)) : [history(), keymap.of(historyKeymap)],
        keymap.of([...completionKeymap, ...defaultKeymap, ...searchKeymap, ...foldKeymap]),
        EditorView.updateListener.of((u) => {
          if (u.docChanged) {
            mapGraphs(u.changes)
            if (window.hostPost && !pending && !u.transactions.some((t) => t.isUserEvent('sync'))) {
              const changes: [number, number, string][] = []
              u.changes.iterChanges((a, b, _c, _d, insert) => changes.push([a, b, insert.toString()]))
              window.hostPost({
                type: 'edit',
                seq: ++seq,
                generation,
                length: u.startState.doc.length,
                changes,
                format: u.transactions.some((t) => t.isUserEvent('input.format'))
                  ? { before: u.startState.selection.toJSON(), after: u.state.selection.toJSON() }
                  : undefined,
                typing: u.transactions.every((t) => t.isUserEvent('input.type') || t.isUserEvent('delete.backward'))
              })
            }
            large = u.state.doc.length > 500000
            clearTimeout(timer)
            timer = window.setTimeout(details, 180)
            const line = u.state.doc.lineAt(u.state.selection.main.head)
            if (!u.view.composing && line.text === '/' && u.transactions.some((t) => t.isUserEvent('input.type'))) {
              let node = syntaxTree(u.state).resolve(line.from, 1)
              while (node.parent && !['FencedCode', 'CodeBlock', 'HTMLBlock'].includes(node.name))
                node = node.parent
              if (!node.parent)
                requestAnimationFrame(() => {
                  if (
                    view.state.doc.lineAt(view.state.selection.main.head).text === '/' &&
                    view.state.selection.main.head === line.to
                  )
                    showMenu('insert', line.from)
                })
            }
          }
          if (!u.docChanged && !u.selectionSet) {
            // IDE 菜单撤销时焦点可能暂时离开正文，回到原选区后重新显示格式栏。
            if (u.focusChanged) requestAnimationFrame(refreshBar)
            return
          }
          cancelAnimationFrame(paint)
          paint = requestAnimationFrame(() => {
            const sel = view.state.selection.main
            const line = view.state.doc.lineAt(sel.head)
            $('#position').textContent =
              (view.state.readOnly ? '只读　' : '') + '行 ' + line.number + '　列 ' + (sel.head - line.from + 1)
            if (document.body.classList.contains('typewriter') && !view.composing)
              view.dispatch({ effects: EditorView.scrollIntoView(sel.head, { y: 'center' }) })
            refreshBar()
          })
        })
      ]
    })
  })
  setMode(mode, true)
  details(m.type === 'init' ? (m.outline ?? false) : !outline.hidden)
  const title = mode === 'write' && m.text.match(/^#{1,6} /)
  const reading = m.reading
  const selection = reading && EditorSelection.fromJSON(reading.selection)
  view.dispatch({
    selection:
      selection && selection.ranges.every((r) => r.to <= m.text.length)
        ? selection
        : { anchor: title ? title[0].length : 0 }
  })
  view.focus()
  syncScroll(view, article)
  if (reading) {
    const target = view
    requestAnimationFrame(() => {
      if (view !== target) return
      target.scrollDOM.scrollTop = reading.scroll
      outline.scrollTop = reading.outline
      article.scrollTop = reading.preview
    })
  }
}

// 休眠只回传轻量阅读状态，输入法、图片写入和冲突草稿尚未完成时保留原页面。
function sleep(m: Message) {
  if (pending) return
  if (view.composing || hasTransfers(view)) {
    window.setTimeout(() => sleep(m), 250)
    return
  }
  const reading: Reading = {
    graphs: saveGraphPositions(),
    mode,
    selection: view.state.selection.toJSON(),
    scroll: view.scrollDOM.scrollTop,
    outline: outline.scrollTop,
    preview: article.scrollTop
  }
  window.hostPost?.({ type: 'sleep', ticket: m.ticket, seq, reading })
}

window.receive = (m) => {
  if (m.type === 'sleep') return sleep(m)
  if (m.type === 'init') {
    init(m)
    return
  }
  if (m.type === 'outline') {
    if (outline.hidden === m.visible) toc(m.visible)
    return
  }
  if (m.type === 'attached') {
    attached(view, m.id, m.path)
    return
  }
  if (m.type === 'image') return loadedImage(m.id, m.data)
  if (m.type !== 'sync') return
  // 在尚未确认的本地输入与宿主版本冲突时保留草稿，禁止旧补丁覆盖新文件。
  if (pending || m.accepted !== seq) {
    pending = m
    $('#conflict').hidden = false
    view.dispatch({ effects: writable.reconfigure(EditorState.readOnly.of(true)) })
    return
  }
  generation = m.generation
  const old = view.state.doc.toString()
  let from = 0,
    end = old.length,
    next = m.text.length
  while (from < end && from < next && old[from] === m.text[from]) from++
  while (end > from && next > from && old[end - 1] === m.text[next - 1]) {
    end--
    next--
  }
  const changes = view.state.changes({ from, to: end, insert: m.text.slice(from, next) })
  // 格式撤销需要精确还原正文边界。普通外部替换覆盖整个选区时，两端向内映射会交叉。
  const current = view.state.selection
  const selection = m.selection
    ? EditorSelection.fromJSON(m.selection)
    : EditorSelection.create(
        current.ranges.map((range) => {
          const mapped = range.map(changes, 1)
          return mapped.from <= mapped.to ? mapped : EditorSelection.range(mapped.head, mapped.anchor)
        }),
        current.mainIndex
      )
  view.dispatch({
    changes,
    selection,
    scrollIntoView: !!m.selection,
    annotations: Transaction.userEvent.of('sync'),
    effects: writable.reconfigure(EditorState.readOnly.of(m.readonly))
  })
}
window.addEventListener('pagehide', () => {
  clearPreview(article)
  resetMedia()
})

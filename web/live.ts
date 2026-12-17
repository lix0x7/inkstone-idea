import { cells, tableAt } from './commands'
import { Decoration, EditorView, WidgetType, ViewPlugin, type DecorationSet } from '@codemirror/view'
import { StateField, type EditorState, type Range } from '@codemirror/state'
import { syntaxTree } from '@codemirror/language'
import { render, inline, hydrate } from './render'
import { graphsReady, resetGraphs } from './graphs'
import { imagesReady, loadImages, releaseMedia, resetImages } from './media'
export { loadedImage } from './media'

export function enhance(root: HTMLElement, view: EditorView, printing = false) {
  hydrate(root, view, 0, printing)
  loadImages(root, root.closest('article') || view.scrollDOM, printing)
}

export function resetMedia() {
  resetImages()
  resetGraphs()
}

export async function mediaReady() {
  const article = document.querySelector('article')!
  await Promise.all([graphsReady(), imagesReady()])
  await Promise.allSettled(
    Array.from(article.querySelectorAll<HTMLImageElement>('img[src]'), (img) => img.decode())
  )
}

class Preview extends WidgetType {
  constructor(
    readonly source: string,
    readonly block: boolean,
    readonly kind = ''
  ) {
    super()
  }
  eq(other: Preview) {
    return other.source === this.source && this.block === other.block && this.kind === other.kind
  }
  destroy(el: HTMLElement) {
    releaseMedia(el)
  }
  toDOM(view: EditorView) {
    const el = document.createElement(this.block ? 'div' : 'span')
    el.className = 'prose widget ' + this.kind
    const html = (this.block ? render : inline)(this.source, true)
    if (html.trim()) el.innerHTML = html
    else el.textContent = this.source
    if (this.kind === 'graph-draft') {
      requestAnimationFrame(() => {
        if (el.isConnected) hydrate(el, view, this.source.length)
      })
      return el
    }
    if (this.kind === 'FencedCode' && el.querySelector('pre code')) {
      const info = this.source.match(/^(?:`{3,}|~{3,})[ \t]*([^\s]*)/)!
      const language = document.createElement('select')
      language.title = '代码语言'
      language.disabled = view.state.readOnly
      for (const lang of new Set([
        info[1],
        '',
        'bash',
        'c',
        'cpp',
        'css',
        'go',
        'html',
        'java',
        'javascript',
        'json',
        'kotlin',
        'markdown',
        'mermaid',
        'python',
        'rust',
        'sql',
        'typescript',
        'xml',
        'yaml'
      ]))
        language.add(new Option(lang || '纯文本', lang))
      language.onchange = () => {
        const to = view.posAtDOM(el) + info[0].length
        view.dispatch({
          changes: { from: to - info[1].length, to, insert: language.value },
          userEvent: 'input.format'
        })
      }
      el.append(language)
      const copy = document.createElement('button')
      copy.className = 'copy-code'
      copy.textContent = '复制'
      copy.onclick = () => {
        const area = document.createElement('textarea')
        area.value = el.querySelector('code')?.textContent ?? ''
        el.append(area)
        area.select()
        copy.textContent = document.execCommand('copy') ? '已复制' : '复制失败'
        area.remove()
        setTimeout(() => (copy.textContent = '复制'), 1500)
        view.focus()
      }
      el.append(copy)
    }
    el.onmousedown = (e) => {
      const target = e.target as HTMLElement
      if (target.closest('summary,a,button,input,select') || e.button !== 0) return
      e.preventDefault()
      const start = view.posAtDOM(el)
      let anchor = start
      if (this.kind === 'FencedCode' && target.closest('pre')) {
        const pre = target.closest('pre')!
        const style = getComputedStyle(pre)
        const y = e.clientY - pre.getBoundingClientRect().top - parseFloat(style.paddingTop)
        const offset = Math.max(0, Math.floor(y / parseFloat(style.lineHeight)))
        const doc = view.state.doc
        anchor = doc.line(
          Math.min(doc.lineAt(start).number + 1 + offset, doc.lineAt(start + this.source.length).number)
        ).from
      }
      // 使用表格行列定位源码，保留转义的竖线和单元格空白。
      const cell = target.closest('td,th') as HTMLTableCellElement | null
      if (cell && this.kind === 'Table') {
        const row = (cell.parentElement as HTMLTableRowElement).rowIndex
        const line = view.state.doc.line(view.state.doc.lineAt(start).number + row + (row ? 1 : 0))
        anchor = cells(line)[cell.cellIndex]?.pos ?? line.from
      }
      view.dispatch({ selection: { anchor }, scrollIntoView: true })
      view.focus()
    }
    requestAnimationFrame(() => {
      if (el.isConnected) enhance(el, view)
    })
    return el
  }
}

class Task extends WidgetType {
  constructor(readonly done: boolean) {
    super()
  }
  eq(other: Task) {
    return this.done === other.done
  }
  toDOM(view: EditorView) {
    const el = document.createElement('input')
    el.type = 'checkbox'
    el.checked = this.done
    el.disabled = view.state.readOnly
    el.setAttribute('aria-label', '完成任务')
    el.onmousedown = (e) => e.preventDefault()
    el.onclick = () => {
      const from = view.posAtDOM(el) + 1
      view.dispatch({ changes: { from, to: from + 1, insert: this.done ? ' ' : 'x' }, userEvent: 'input' })
    }
    return el
  }
}

const touches = (s: EditorState, a: number, b: number) => s.selection.ranges.some((r) => r.from <= b && r.to >= a)
function blocks(state: EditorState) {
  const out: Range<Decoration>[] = []
  if (state.doc.length > 500000) return Decoration.none
  let covered = -1
  syntaxTree(state).iterate({
    enter(node) {
      const { from, to, name } = node
      if (from <= covered) return false
      // 包含空行的 details、div 和表格会被解析器拆开。仅合并闭合且范围明确的容器。
      if (name === 'HTMLBlock' && node.node.parent?.name === 'Document') {
        const head = state.doc.lineAt(from)
        const tag = head.text.match(/^<(details|div|section|table)(?:[ >]|$)/i)?.[1]
        if (tag && head.from === from && !head.text.toLowerCase().includes('</' + tag.toLowerCase() + '>')) {
          let depth = 0
          const marks = new RegExp('<(/?)' + tag + '(?=[ >])', 'gi')
          for (let i = head.number; i <= Math.min(head.number + 500, state.doc.lines); i++) {
            const row = state.doc.line(i)
            if (row.to - from > 80000) break
            for (const m of row.text.matchAll(marks)) depth += m[1] ? -1 : 1
            if (
              depth === 0 &&
              row.text
                .trimEnd()
                .toLowerCase()
                .endsWith('</' + tag.toLowerCase() + '>')
            ) {
              covered = row.to
              if (!touches(state, from, covered))
                out.push(
                  Decoration.replace({
                    block: true,
                    widget: new Preview(state.sliceDoc(from, covered), true, name)
                  }).range(from, covered)
                )
              return false
            }
          }
        }
      }
      if (
        name === 'FencedCode' ||
        name === 'HTMLBlock' ||
        name === 'Table' ||
        name === 'HorizontalRule' ||
        name === 'Blockquote' ||
        name === 'Paragraph'
      ) {
        // 普通段落的行内节点不可能生成块预览，增量解析长文时跳过整棵子树。
        if (name === 'Paragraph' && state.sliceDoc(from, from + 2) !== '$$') return false
        if (to - from > 80000) return
        if (touches(state, from, to)) {
          // 只在正在编辑的 Mermaid 围栏下方保留预览，源码光标仍由 CodeMirror 管理。
          if (
            name === 'FencedCode' &&
            state.selection.main.empty &&
            to - from <= 24000 &&
            /^(?:`{3,}|~{3,})[ \t]*mermaid\s*$/.test(state.doc.lineAt(from).text) &&
            /^(?:`{3,}|~{3,})\s*$/.test(state.doc.lineAt(to).text)
          ) {
            const source = state.sliceDoc(from, to)
            const widget = new Preview(source, true, 'graph-draft')
            out.push(Decoration.widget({ block: true, side: 1, widget }).range(to))
            return false
          }
          return
        }
        const start = state.doc.lineAt(from)
        if (start.from !== from || state.doc.lineAt(to).to !== to) return
        if (name === 'Blockquote' && !/^>\s*\[!/.test(start.text)) return
        const source = state.sliceDoc(from, to)
        if (name === 'Paragraph' && !source.endsWith('$$')) return
        if (name === 'FencedCode' && (!/^(?:`{3,}|~{3,})/.test(source) || !/(?:```|~~~)\s*$/.test(source))) return
        out.push(Decoration.replace({ block: true, widget: new Preview(source, true, name) }).range(from, to))
        return false
      }
    }
  })
  return Decoration.set(out, true)
}
// 改变行高的块组件必须在布局开始前提供。只跨行或切换语法树时重新计算。
const blockField = StateField.define<DecorationSet>({
  create: blocks,
  update(prev, tr) {
    if (
      !tr.docChanged &&
      syntaxTree(tr.startState) === syntaxTree(tr.state) &&
      (!tr.selection ||
        (tr.selection.ranges.length === 1 &&
          tr.startState.selection.ranges.length === 1 &&
          tr.selection.main.empty &&
          tr.startState.selection.main.empty &&
          tr.state.doc.lineAt(tr.selection.main.head).from ===
            tr.state.doc.lineAt(tr.startState.selection.main.head).from))
    )
      return prev
    return blocks(tr.state)
  },
  provide: (f) => EditorView.decorations.from(f)
})

function decorate(view: EditorView, live: boolean) {
  const state = view.state,
    doc = state.doc
  const out: Range<Decoration>[] = []
  const line = (pos: number, cls: string) => out.push(Decoration.line({ class: cls }).range(doc.lineAt(pos).from))
  const hide = (from: number, to: number) => {
    if (to > from) out.push(Decoration.replace({}).range(from, to))
  }
  const mark = (a: number, b: number, cls: string) => {
    if (b > a) out.push(Decoration.mark({ class: cls }).range(a, b))
  }
  const rendered = state.field(blockField)
  for (const { from: lo, to: hi } of view.visibleRanges) {
    let skipTo = -1
    rendered.between(lo, hi, (a, b) => {
      if (a <= lo && b >= lo) skipTo = b
    })
    syntaxTree(state).iterate({
      from: lo,
      to: hi,
      enter(n) {
        const { from, to, name } = n
        if (to <= skipTo || (from < skipTo && from >= lo)) return false
        if (name === 'Document') return
        let replaced = false
        rendered.between(from, from, (a, b) => {
          if (a <= from && from < b) replaced = true
        })
        if (replaced) return false
        const row = doc.lineAt(from)
        const active = live ? touches(state, row.from, row.to) : touches(state, from, to)
        if (/^(ATX|Setext)Heading/.test(name)) line(from, 'heading h' + name.at(-1))
        if (name === 'Table' && !live && to - from < 32000) {
          const table = tableAt(state)
          if (
            !table ||
            table.top !== row.number ||
            table.row === 1 ||
            table.rows[0].length > 8 ||
            table.rows.some((cells) => cells.some((c) => c.from === c.to))
          )
            return false
          for (let i = 0; i < table.rows.length; i++) {
            const current = doc.line(table.top + i)
            if (current.to < lo || current.from > hi) continue
            if (i === 1) {
              line(current.from, 'divider')
              continue
            }
            const parts = table.rows[i]
            line(current.from, 'gridrow' + (i === 0 ? ' gridhead' : i % 2 ? ' even' : ''))
            let last = current.from
            parts.forEach((c, j) => {
              const spec = table.rows[1][j].value
              const align = spec.endsWith(':') ? (spec.startsWith(':') ? 'center' : 'right') : 'left'
              mark(last, c.from, 'pipe')
              const selected = i === table.row && j === table.col
              out.push(
                Decoration.mark({
                  class: 'cell' + (selected ? ' active' : ''),
                  attributes: { style: 'width:' + 100 / parts.length + '%;text-align:' + align }
                }).range(c.from, c.to)
              )
              last = c.to
            })
            mark(last, current.to, 'pipe')
          }
          return false
        }
        if (name === 'FencedCode' || name === 'CodeBlock') {
          const last = doc.lineAt(Math.min(to, hi)).number
          for (let i = doc.lineAt(Math.max(lo, from)).number; i <= last; i++) line(doc.line(i).from, 'fenced')
          return false
        }
        if (name === 'HeaderMark' || name === 'QuoteMark') {
          if (name === 'QuoteMark') line(from, 'quoted')
          if (
            !active ||
            (!live && name === 'HeaderMark' && state.selection.main.empty && state.selection.main.head === to + 1)
          )
            hide(from, to + (doc.sliceString(to, to + 1) === ' ' ? 1 : 0))
          else mark(from, to, 'punct')
        }
        if (name === 'TaskMarker' && !active)
          out.push(
            Decoration.replace({ widget: new Task(doc.sliceString(from + 1, from + 2) !== ' ') }).range(from, to)
          )
        if (name === 'ListMark') {
          line(from, 'list-item')
          if (active || to - from !== 1) return
          const task = /^\s+\[[xX ]\]/.test(doc.sliceString(to, Math.min(to + 5, row.to)))
          if (task) hide(from, to + 1)
          else mark(from, to, 'bullet')
        }
        if (name === 'StrongEmphasis') mark(from, to, 'strong')
        if (name === 'Emphasis') mark(from, to, 'em')
        if (name === 'Strikethrough') mark(from, to, 'del')
        if (name === 'InlineCode') mark(from, to, 'inlineCode')
        if (['EmphasisMark', 'StrikethroughMark', 'CodeMark'].includes(name)) {
          const p = n.node.parent!
          if (!active && !touches(state, p.from, p.to)) hide(from, to)
          else mark(from, to, 'punct')
        }
        if (name === 'Link') {
          const url = n.node.getChild('URL')
          const href = url ? state.sliceDoc(url.from, url.to) : ''
          if (href && /^(?:https?:\/\/|#|[^:]+$)/i.test(href))
            out.push(
              Decoration.mark({ class: 'link', attributes: { 'data-link': href, title: href } }).range(from, to)
            )
          else mark(from, to, 'link')
          if (!active) {
            const close = n.node.getChildren('LinkMark')[1]
            if (close) {
              hide(from, from + 1)
              hide(close.from, to)
              return false
            }
          }
        }
        if (name === 'Image' && !active && from < to && row.to >= to) {
          out.push(Decoration.replace({ widget: new Preview(state.sliceDoc(from, to), false) }).range(from, to))
          return false
        }
        if (name === 'Paragraph' && to - from < 16000) {
          const re = /\$[^$\n]+\$|==[^=\n]+==|\[\[[^\]\n]+\]\]|<([a-z]+)(?:\s[^>\n]*)?>[^<\n]+<\/\1>/gi
          for (const m of state.sliceDoc(from, to).matchAll(re)) {
            const start = from + m.index!,
              end = start + m[0].length
            const parent = syntaxTree(state).resolve(start, 1)
            if (
              (parent.name !== 'Paragraph' && parent.name !== 'HTMLTag' && parent.name !== 'LinkMark') ||
              touches(state, start, end) ||
              (live && touches(state, doc.lineAt(start).from, doc.lineAt(end).to)) ||
              doc.sliceString(Math.max(0, start - 1), start) === '\\'
            )
              continue
            out.push(Decoration.replace({ widget: new Preview(m[0], false) }).range(start, end))
          }
        }
      }
    })
  }
  return Decoration.set(out, true)
}

export function liveMode(live: boolean) {
  return [
    blockField,
    ViewPlugin.fromClass(
      class {
        decorations: DecorationSet
        constructor(view: EditorView) {
          this.decorations = decorate(view, live)
        }
        update(u: import('@codemirror/view').ViewUpdate) {
          if (
            u.docChanged ||
            u.viewportChanged ||
            u.selectionSet ||
            syntaxTree(u.startState) !== syntaxTree(u.state)
          )
            this.decorations = decorate(u.view, live)
        }
      },
      { decorations: (v) => v.decorations }
    )
  ]
}

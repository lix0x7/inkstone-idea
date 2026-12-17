import MarkdownIt, { type Env } from 'markdown-it'
import footnote from 'markdown-it-footnote'
import tasks from 'markdown-it-task-lists'
import deflist from 'markdown-it-deflist'
import mark from 'markdown-it-mark'
import sub from 'markdown-it-sub'
import sup from 'markdown-it-sup'
import { full as emoji } from 'markdown-it-emoji'
import hljs from 'highlight.js/lib/common'
import katex from 'katex'
import createPurify from 'dompurify'

const md = new MarkdownIt({
  html: true,
  linkify: true,
  highlight(source, lang) {
    if (!lang || source.length > 60000 || !hljs.getLanguage(lang)) return ''
    return hljs.highlight(source, { language: lang, ignoreIllegals: true }).value
  }
})
  .use(footnote)
  .use(tasks)
  .use(deflist)
  .use(mark)
  .use(sub)
  .use(sup)
  .use(emoji, { shortcuts: {} })
const escape = md.utils.escapeHtml

// 只为 www 域名补充协议，避免将 README.md 和 main.py 自动识别为站点。
md.linkify.add('www.', {
  validate(text, pos, parser) {
    if (pos > 4 && !/[\s(*_~]/.test(text[pos - 5])) return 0
    const prefix = 'http://www.'
    const match = parser.matchAtStart(prefix + text.slice(pos, pos + 10000))
    return match ? match.lastIndex - prefix.length : 0
  },
  normalize(match) {
    match.url = 'http://' + match.raw
  }
})

// 分屏同步使用块级元素的源行号，嵌套列表、表格行也可单独定位。
md.core.ruler.push('ink_lines', ({ tokens }) => {
  for (const t of tokens) {
    if (t.map && !t.hidden && t.nesting >= 0 && t.type !== 'inline' && t.type !== 'fence') {
      t.attrSet('data-line', String(t.map[0] + 1))
    }
  }
})
const fence = md.renderer.rules.fence!
md.renderer.rules.fence = (tokens, i, options, env, renderer) => {
  const token = tokens[i]
  const line = token.map![0] + 1
  if (/^(?:math|katex|latex)$/i.test(token.info.trim())) {
    return `<div class="ink-formula" data-line="${line}">${escape(token.content)}</div>`
  }
  return fence(tokens, i, options, env, renderer).replace('<pre>', `<pre data-line="${line}">`)
}
// 在完整 HTML 容器的文本节点中解释 Markdown，代码、脚本和属性保持原样，最终统一净化。
md.renderer.rules.html_block = (tokens, i, _options, _env, renderer) => {
  const html = tokens[i].content.replace(/^(\s*<[a-z][\w-]*)(?=\s|>)/i, '$1' + renderer.renderAttrs(tokens[i]))
  if (
    !/^\s*<(div|section|details|table|p|blockquote|figure)\b[\s\S]*<\/\1>\s*$/i.test(html) ||
    !/(?:\*\*|__|~~|==|\]\(|\[\[|\$[^$]+\$|^\s*(?:#{1,6}|[-*+])\s)/m.test(html)
  )
    return html
  const template = document.createElement('template')
  template.innerHTML = html
  const walker = document.createTreeWalker(template.content, 4)
  const parts: Text[] = []
  while (walker.nextNode()) {
    const piece = walker.currentNode as Text
    if (!piece.parentElement?.closest('pre,code,kbd,script,style,textarea,svg,math,a') && piece.data.trim())
      parts.push(piece)
  }
  for (const piece of parts) {
    const value = piece.data
    const parsed = document.createElement('template')
    const block =
      /^\s*(?:#{1,6}|[-*+]|\d+\.)\s/m.test(value) &&
      piece.parentElement?.matches('div,section,details,td,blockquote')
    if (block && !/[<>]/.test(value)) {
      parsed.innerHTML = md.render(value)
      parsed.content.querySelectorAll('[data-line]').forEach((el) => el.removeAttribute('data-line'))
    } else parsed.innerHTML = md.renderInline(escape(value))
    piece.replaceWith(parsed.content)
  }
  return template.innerHTML
}

// 在行内解析阶段处理扩展语法，避开代码、转义字符和已有链接。
md.inline.ruler.before('link', 'wiki', (s, silent) => {
  if (s.linkLevel || s.src.slice(s.pos, s.pos + 2) !== '[[') return false
  const match = /^\[\[([^|[\]\n]+)(?:\|([^\]\n]+))?\]\]/.exec(s.src.slice(s.pos))
  if (!match) return false
  if (!silent) {
    const [path, anchor] = match[1].trim().split('#')
    const target = (path && !/\.[a-z\d]+$/i.test(path) ? path + '.md' : path) + (anchor ? '#' + anchor : '')
    const token = s.push('link_open', 'a', 1)
    token.attrSet('href', target)
    token.attrSet('class', 'ink-wiki')
    s.push('text', '', 0).content = match[2] || match[1]
    s.push('link_close', 'a', -1)
  }
  s.pos += match[0].length
  return true
})

md.inline.ruler.before('escape', 'formula', (s, silent) => {
  if (s.src[s.pos] !== '$') return false
  const delimiter = s.src[s.pos + 1] === '$' ? '$$' : '$'
  const start = s.pos + delimiter.length
  if (delimiter === '$' && /\s/.test(s.src[start])) return false
  let end = s.src.indexOf(delimiter, start)
  while (end > 0 && s.src[end - 1] === '\\') end = s.src.indexOf(delimiter, end + delimiter.length)
  if (end <= start || end >= s.posMax) return false
  if (delimiter === '$' && (/\s/.test(s.src[end - 1]) || /\d/.test(s.src[end + 1]))) return false
  if (!silent) {
    const token = s.push('formula', '', 0)
    token.content = s.src.slice(start, end)
    token.block = delimiter === '$$'
  }
  s.pos = end + delimiter.length
  return true
})

// 容器内继续按 Markdown 块解析，提示容器和引用提示共用样式。
md.block.ruler.before(
  'fence',
  'admonition',
  (s, start, end, silent) => {
    const line = (i: number) => s.src.slice(s.bMarks[i] + s.tShift[i], s.eMarks[i]).trimEnd()
    const match = /^(:{3,})\s*(note|warning|info|tip|danger|important|caution|details)(?:\s+(.+))?$/i.exec(
      line(start)
    )
    if (!match) return false
    let last = start + 1
    while (last < end && line(last) !== match[1]) last++
    if (last >= end) return false
    if (silent) return true
    const kind = match[2].toLowerCase()
    const details = kind === 'details'
    const tag = details ? 'details' : 'blockquote'
    const opening = s.push('admonition_open', tag, 1)
    opening.map = [start, last + 1]
    const title = s.push('admonition_label', details ? 'summary' : 'p', 0)
    title.content = details ? match[3] || 'Details' : `[!${kind}] ${match[3] || ''}`
    const previous = s.lineMax
    s.lineMax = last
    s.md.block.tokenize(s, start + 1, last)
    s.lineMax = previous
    s.push('admonition_close', tag, -1)
    s.line = last + 1
    return true
  },
  { alt: ['paragraph'] }
)
md.renderer.rules.admonition_label = (tokens, i) =>
  `<${tokens[i].tag}>${escape(tokens[i].content)}</${tokens[i].tag}>`

// 多行公式、元数据与目录均保留源行号，未闭合时交还给常规解析器。
md.block.ruler.before(
  'hr',
  'ink_block',
  (s, start, end, silent) => {
    const line = (i: number) => s.src.slice(s.bMarks[i] + s.tShift[i], s.eMarks[i]).trimEnd()
    const head = line(start)
    const toc = /^\[toc\]$/i.test(head)
    const math = head.startsWith('$$')
    if (!toc && !math && (start || !['---', '+++'].includes(head))) return false
    let last = start
    if (math && !(head.length > 4 && head.endsWith('$$'))) {
      do {
        last++
      } while (last < end && !line(last).endsWith('$$'))
    } else if (!math && !toc) {
      do {
        last++
      } while (last < end && line(last) !== head)
      // 避免把文首的分隔线和 Setext 标题误判为元数据。
      if (!/[:=]/.test(s.src.slice(s.bMarks[start + 1], s.bMarks[last]))) return false
    }
    if (last >= end) return false
    if (silent) return true
    const token = s.push(toc ? 'contents' : math ? 'formula' : 'metadata', '', 0)
    token.map = [start, last + 1]
    if (!toc) {
      const size = math ? 2 : 3
      token.content = s
        .getLines(start, last + 1, s.blkIndent, false)
        .trim()
        .slice(size, -size)
        .trim()
    }
    s.line = last + 1
    return true
  },
  { alt: ['paragraph', 'reference', 'blockquote'] }
)
md.renderer.rules.formula = (tokens, i, _options, _env, renderer) => {
  const tag = tokens[i].block ? 'div' : 'span'
  return `<${tag} class="ink-formula"${renderer.renderAttrs(tokens[i])}>${escape(tokens[i].content)}</${tag}>`
}
md.renderer.rules.contents = (tokens, i, _options, _env, renderer) =>
  `<div class="ink-toc"${renderer.renderAttrs(tokens[i])}></div>`
md.renderer.rules.metadata = (tokens, i, _options, _env, renderer) =>
  `<pre class="ink-meta"${renderer.renderAttrs(tokens[i])}><code>${escape(tokens[i].content)}</code></pre>`

const classes =
  /^(?:ink-(?:wiki|meta|formula|toc)|language-[\p{L}\d_+#.-]+|hljs-[\w-]+|footnote[\w-]*|contains-task-list|task-list-item(?:-checkbox)?)$/u
const allowedStyles =
  /^(?:color|background-color|font-weight|font-style|text-align|text-decoration|vertical-align|white-space|font-variant|direction)$/i
const raster = /^data:image\/(?:png|gif|jpeg|webp|avif);base64,[a-z\d+/=\s]+$/i
const purify = createPurify(window)

// 用户 HTML 与解析器输出统一净化。所有本地图片经宿主校验路径后读取。
purify.addHook('uponSanitizeAttribute', (node, attr) => {
  const value = attr.attrValue.trim()
  switch (attr.attrName) {
    case 'style':
      attr.attrValue = value
        .split(';')
        .filter((decl) => {
          const [key, body, extra] = decl.split(':')
          return body && extra === undefined && allowedStyles.test(key.trim()) && /^[\w\s#%.,-]+$/.test(body)
        })
        .join(';')
      break
    case 'fill':
    case 'stroke':
      attr.keepAttr = /^(?:#[a-f0-9]{3,8}|[a-z]+)$/i.test(value)
      break
    case 'class':
      attr.attrValue = value
        .split(/\s+/)
        .filter((name) => classes.test(name))
        .join(' ')
      break
    case 'id':
      attr.keepAttr = /^fn(?:ref)?\d+(?::\d+)?$/.test(value)
      break
    case 'data-line':
      attr.keepAttr = /^[1-9]\d{0,7}$/.test(value)
      break
    case 'href':
      attr.keepAttr =
        node.nodeName === 'A' &&
        !/[\u0000-\u001f\\]/.test(value) &&
        /^(?:https?:\/\/|mailto:|#|(?!\/\/)[^:]+$)/i.test(value)
      break
    case 'src':
      attr.keepAttr = node.nodeName === 'IMG' && raster.test(value)
      if (!attr.keepAttr && node.nodeName === 'IMG' && /^[^/:\\\u0000-\u001f][^:\\\u0000-\u001f]*$/.test(value)) {
        node.setAttribute('data-local', value)
      }
      break
    case 'width':
    case 'height':
    case 'colspan':
    case 'rowspan':
      attr.keepAttr = /^\d{1,4}%?$/.test(value)
      break
  }
})
purify.addHook('afterSanitizeAttributes', (node) => {
  if (node.nodeName === 'INPUT') {
    node.setAttribute('type', 'checkbox')
    node.setAttribute('disabled', '')
  }
})

const tags = `a abbr b bdi bdo blockquote br caption cite code col colgroup dd del details dfn div dl dt em
  figcaption figure h1 h2 h3 h4 h5 h6 hr i img input ins kbd li mark ol p pre q rp rt ruby
  s samp section small span strong sub summary sup table tbody td tfoot th thead time tr u ul var wbr
  svg g path line polygon polyline rect circle ellipse text tspan desc`.split(/\s+/)
const attrs =
  `class style id data-line title align colspan rowspan scope start reversed open checked disabled href src alt
  width height dir lang x y viewbox d x1 x2 y1 y2 cx cy r rx ry points fill stroke stroke-width transform`.split(
    /\s+/
  )

// 利用惰性模板阻止净化前的远程图片请求。公式在净化后由受限 KaTeX 输出。
function clean(html: string, lazy: boolean): string {
  if (!html.includes('<')) return html
  const template = document.createElement('template')
  template.innerHTML = html
  const fragment = purify.sanitize(template.content, {
    ALLOWED_TAGS: tags,
    ALLOWED_ATTR: attrs,
    ALLOW_DATA_ATTR: false,
    ALLOW_ARIA_ATTR: false,
    RETURN_DOM_FRAGMENT: true
  })
  if (!fragment) return escape(html)
  // 复制 HTML 时保留 data URI，插入编辑器时延迟到进入视口再解码。
  if (lazy) {
    for (const img of fragment.querySelectorAll('img[src]')) {
      img.setAttribute('data-inline', img.getAttribute('src')!)
      img.removeAttribute('src')
    }
  }
  for (const formula of fragment.querySelectorAll<HTMLElement>('.ink-formula')) {
    const tex = formula.textContent || ''
    if (tex.length <= 12000) {
      katex.render(tex, formula, {
        displayMode: formula.tagName === 'DIV',
        trust: false,
        throwOnError: false,
        strict: 'ignore',
        maxExpand: 500,
        maxSize: 20,
        errorColor: '#ce2c31'
      })
    }
  }
  for (const quote of fragment.querySelectorAll('blockquote > p:first-child')) {
    const first = quote.firstChild
    if (!first || first.nodeType !== 3) continue
    const alert = /^\[!([\w-]+)\]([+-]?)[ \t]*/.exec(first.textContent!)
    if (!alert) continue
    const type = alert[1].toLowerCase()
    const box = quote.parentElement!
    box.className = 'ink-callout ink-' + type
    const badge = document.createElement(alert[2] ? 'summary' : 'strong')
    badge.className = 'ink-label'
    badge.textContent = type.toUpperCase()
    first.textContent = first.textContent!.slice(alert[0].length)
    if (alert[2]) {
      const details = document.createElement('details')
      details.className = box.className
      if (box.dataset.line) details.dataset.line = box.dataset.line
      details.open = alert[2] === '+'
      const [name, ...body] = first.textContent.split('\n')
      if (name) badge.textContent = name
      first.textContent = body.join('\n')
      details.append(badge)
      while (box.firstChild) details.append(box.firstChild)
      box.replaceWith(details)
    } else {
      quote.prepend(badge)
    }
  }
  const outline = fragment.querySelector('div.ink-toc:empty')
  const counts = new Map<string, number>()
  for (const heading of fragment.querySelectorAll('h1,h2,h3,h4,h5,h6')) {
    const title = heading.textContent || ''
    const id = headingId(title, counts)
    heading.id = id
    if (outline) {
      const item = document.createElement('a')
      item.textContent = title
      item.href = '#' + id
      item.style.marginInlineStart = (+heading.tagName[1] - 1) * 1.2 + 'em'
      outline.appendChild(item)
    }
  }
  template.content.replaceChildren(fragment)
  return template.innerHTML
}

function headingId(title: string, counts: Map<string, number>) {
  const slug = title
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{N}_\s-]/gu, '')
    .replace(/\s+/g, '-')
  const base = 'ink-h-' + slug
  let id = base
  let i = counts.get(base) || 0
  while (counts.has(id)) id = base + '-' + ++i
  counts.set(base, i)
  counts.set(id, 0)
  return id
}

// 分屏只记录顶层块的行号，不长期保存语法树。跨块的引用、脚注和未闭合 HTML 需一起净化。
export function previewIndex(source: string) {
  const whole = { lines: [1], headings: new Map<number, string>() }
  if (/\[\^|\^\[/.test(source)) return whole
  const tokens: ReturnType<typeof md.parse> = []
  const env: Env = {}
  md.block.parse(source, md, env, tokens)
  if (env.references) return whole
  const lines: number[] = []
  const headings = new Map<number, string>()
  const counts = new Map<string, number>()
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i]
    if (t.type === 'contents') return whole
    if (t.type === 'html_block') {
      const closed = /^\s*<(\w+)\b[^>]*>([\s\S]*)<\/\1>\s*$/i.exec(t.content)
      if (!closed || new RegExp('<' + closed[1] + '\\b', 'i').test(closed[2])) return whole
    }
    if (!t.map || t.nesting < 0 || t.type === 'inline') continue
    const line = t.map[0] + 1
    if (!t.level) lines.push(line)
    if (t.type === 'heading_open') {
      let title = tokens[i + 1].content
      if (/[\\`*_~$&<>[\]^=]|:[\w+-]+:/.test(title)) {
        const template = document.createElement('template')
        template.innerHTML = inline(title, true)
        title = template.content.textContent || ''
      }
      headings.set(line, headingId(title, counts))
    }
  }
  return { lines, headings }
}

export function render(source: string, lazy = false): string {
  return clean(md.render(source), lazy)
}

export function inline(source: string, lazy = false): string {
  return clean(md.renderInline(source), lazy)
}

export { hydrate } from './graphs'

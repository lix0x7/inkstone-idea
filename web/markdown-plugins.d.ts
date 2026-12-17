declare module 'markdown-it-*' {
  import type MarkdownIt from 'markdown-it'
  const extension: MarkdownIt.PluginSimple
  export default extension
}
declare module 'markdown-it-emoji' {
  import type MarkdownIt from 'markdown-it'
  export const full: MarkdownIt.PluginWithOptions<{ shortcuts: Record<string, string[]> }>
}

import { build } from 'esbuild'
import { readFileSync, writeFileSync, existsSync, mkdirSync, readdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
const read = (p) => readFileSync(p, 'utf8')
mkdirSync('build', { recursive: true })
const result = await build({
  entryPoints: ['web/main.ts'],
  bundle: true,
  minify: true,
  target: 'chrome120',
  platform: 'browser',
  metafile: true,
  outfile: 'build/inkstone.js',
  legalComments: 'eof',
  loader: { '.woff': 'dataurl', '.woff2': 'dataurl', '.ttf': 'dataurl' }
})
// 仅打包本地资源，用随机 nonce 隔离文档 HTML 和编辑器脚本。
const template = read('web/page.html')
const page = template
  .replace('/*STYLE*/', () => read('build/inkstone.css'))
  .replace('/*APP*/', () => read('build/inkstone.js').replace(/<\/script/gi, '<\\/script'))
writeFileSync('build/inkstone.html', page)
const libs = new Set()
for (const input of Object.keys(result.metafile.inputs)) {
  if (!input.includes('node_modules/')) continue
  let dir = dirname(input)
  while (dir !== '.' && !existsSync(join(dir, 'package.json'))) dir = dirname(dir)
  while (dir !== '.' && !JSON.parse(read(join(dir, 'package.json'))).name) {
    dir = dirname(dir)
    while (dir !== '.' && !existsSync(join(dir, 'package.json'))) dir = dirname(dir)
  }
  if (dir !== '.') libs.add(dir)
}
let notices = ''
for (let dir of [...libs].sort()) {
  const pkg = JSON.parse(read(join(dir, 'package.json')))
  notices += pkg.name + ' ' + pkg.version + ' ' + pkg.license + '\n'
  for (const file of readdirSync(dir).filter((f) => /^(?:licen[cs]e|copying|notice|third[_-]?party[_-]?notices?)(?:[._-].+)?$/i.test(f)))
    notices += read(join(dir, file)) + '\n'
}
writeFileSync('build/NOTICE.txt', notices)

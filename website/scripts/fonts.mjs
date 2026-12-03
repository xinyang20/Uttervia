import { execFileSync } from 'node:child_process'
import { mkdir, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'

const commit = '985fa52c81c1d6692ccdd82bc3656e8fb932fd89'
const sourceUrl = `https://raw.githubusercontent.com/notofonts/noto-cjk/${commit}/google-fonts/NotoSerifSC%5Bwght%5D.ttf`
const cache = new URL('../../work/fonts/', import.meta.url)
const source = new URL('NotoSerifSC[wght].ttf', cache)
const publicDir = new URL('../public/', import.meta.url)
const output = new URL('fonts/noto-serif-sc.woff2', publicDir)
const tool = ['tool', 'run', '--from', 'fonttools[woff]==4.69.1', '--with', 'brotli==1.2.1']

await mkdir(cache, { recursive: true })
if (!(await stat(source).catch(() => null))) {
  const response = await fetch(sourceUrl)
  if (!response.ok) throw new Error('字体下载失败：' + response.status)
  await writeFile(source, Buffer.from(await response.arrayBuffer()))
}

// 动态写入的日期和常用标点不一定出现在源码里，需要一并保留。
let text = '年月日 “”‘’…—·，。、；：？！（）《》「」【】'
for (let code = 0x20; code < 0x7f; code += 1) text += String.fromCharCode(code)
const pages = await readdir(publicDir, { recursive: true })
for (const file of pages.filter((name) => /\.(?:html|js)$/.test(name))) text += await readFile(new URL(file, publicDir), 'utf8')
const chars = [...new Set(text.replace(/\s/g, ''))].join('') + ' '

const textFile = new URL('subset-text.txt', cache)
const instanced = new URL('subset-instanced.ttf', cache)
await writeFile(textFile, chars)
await mkdir(new URL('fonts/', publicDir), { recursive: true })
const run = (...args) => execFileSync('uv', [...tool, ...args], { stdio: 'inherit' })
run('fonttools', 'varLib.instancer', fileURLToPath(source), 'wght=400:700', '-o', fileURLToPath(instanced))
run(
  'pyftsubset',
  fileURLToPath(instanced),
  '--text-file=' + fileURLToPath(textFile),
  '--layout-features=*',
  '--name-IDs=*',
  '--no-hinting',
  '--flavor=woff2',
  '--output-file=' + fileURLToPath(output),
)
await rm(instanced)
const { size } = await stat(output)
console.log(`已生成 website/public/fonts/noto-serif-sc.woff2（${chars.length} 个字符，${Math.round(size / 1024)} KB）`)

import { readFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { extname } from 'node:path'

const directory = process.argv[2]
if (!['public', 'dist'].includes(directory)) throw new Error('请选择 public 或 dist 目录')
const root = new URL('../' + directory + '/', import.meta.url)
await readFile(new URL('index.html', root))
const types = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
}

const server = createServer(async (request, response) => {
  const pathname = (request.url ?? '/').split('?')[0]
  const asset = pathname === '/' ? '/index.html' : pathname
  if (!/^\/(?:assets\/)?[\w-]+\.[\w]+$/.test(asset) || !['GET', 'HEAD'].includes(request.method)) {
    response.writeHead(404).end()
    return
  }
  try {
    const body = await readFile(new URL(asset.slice(1), root))
    response.writeHead(200, { 'Content-Type': types[extname(asset)], 'Cache-Control': 'no-store' })
    response.end(request.method === 'HEAD' ? undefined : body)
  } catch {
    response.writeHead(404).end()
  }
})
server.listen(Number(process.env.PORT ?? 4173), '127.0.0.1', () => {
  console.log('Uttervia 官网预览 http://127.0.0.1:' + server.address().port)
})

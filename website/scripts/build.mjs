import { cp, rm } from 'node:fs/promises'

const source = new URL('../public/', import.meta.url)
const output = new URL('../dist/', import.meta.url)
await rm(output, { recursive: true, force: true })
await cp(source, output, { recursive: true })
console.log('静态官网已导出至 website/dist/')

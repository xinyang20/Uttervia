// Collect installed license texts without changing package environments.
// Run cargo metadata into work/model-audit/cargo-metadata.json first.
import fs from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'
const root = process.cwd()
const entries = []
const seen = new Set()
function texts(dir, depth = 0) {
  const result = []
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.isFile() && /^(licen[cs]e|copying|copyright|notice|authors)([.\-_]|$)/i.test(entry.name)) {
      const file = path.join(dir, entry.name)
      result.push({ file: entry.name, text: fs.readFileSync(file, 'utf8') })
    } else if (entry.isDirectory() && depth < 2 && /^(licenses?|legal|license-files)$/i.test(entry.name)) {
      for (const text of texts(path.join(dir, entry.name), depth + 1)) result.push({ ...text, file: `${entry.name}/${text.file}` })
    }
  }
  return result
}
function nodePackage(dir, ecosystem = 'Node production') {
  dir = fs.realpathSync(dir)
  if (seen.has(dir)) return
  seen.add(dir)
  const pkg = JSON.parse(fs.readFileSync(path.join(dir, 'package.json')))
  entries.push({ ecosystem, name: pkg.name, version: pkg.version, license: typeof pkg.license === 'object' ? pkg.license.type : pkg.license ?? 'UNDECLARED', source: typeof pkg.repository === 'object' ? pkg.repository.url : pkg.repository ?? '', texts: texts(dir) })
  for (const name of Object.keys({ ...pkg.dependencies, ...pkg.optionalDependencies })) {
    let found
    for (const base of [path.join(dir, 'node_modules'), path.dirname(dir), ...(createRequire(path.join(dir, 'package.json')).resolve.paths(name) ?? [])]) {
      if (fs.existsSync(path.join(base, name, 'package.json'))) { found = path.join(base, name); break }
    }
    if (found) nodePackage(found, ecosystem)
    else if (!pkg.optionalDependencies?.[name]) throw new Error(`Missing installed dependency ${pkg.name} -> ${name}`)
  }
}
const pkg = JSON.parse(fs.readFileSync('package.json'))
for (const name of Object.keys(pkg.dependencies)) nodePackage(path.join(root, 'node_modules', name))
for (const name of Object.keys(pkg.devDependencies)) nodePackage(path.join(root, 'node_modules', name), 'Node development')
const cargo = JSON.parse(fs.readFileSync('work/model-audit/cargo-metadata.json'))
for (const item of cargo.packages.filter((p) => p.source)) {
  entries.push({ ecosystem: 'Rust resolved (all targets / build / test)', name: item.name, version: item.version, license: item.license ?? 'UNDECLARED', source: item.repository ?? `https://crates.io/crates/${item.name}/${item.version}`, texts: texts(path.dirname(item.manifest_path)) })
}
const site = 'runtime/.venv/lib/python3.12/site-packages'
for (const name of fs.readdirSync(site).filter((name) => name.endsWith('.dist-info'))) {
  const dir = path.join(site, name), meta = fs.readFileSync(path.join(dir, 'METADATA'), 'utf8')
  const field = (key) => meta.match(new RegExp(`^${key}: (.*)$`, 'm'))?.[1]
  const classifiers = [...meta.matchAll(/^Classifier: License :: (.*)$/gm)].map((m) => m[1]).join('; ')
  entries.push({ ecosystem: 'Python optional local runtime', name: field('Name'), version: field('Version'), license: field('License-Expression') ?? (classifiers || field('License') || 'UNDECLARED'), source: field('Home-page') ?? field('Project-URL') ?? '', texts: texts(dir) })
}
for (const engine of ['llama', 'audio']) {
  const dir = `work/runtime/${engine}`
  if (fs.existsSync(dir)) entries.push({ ecosystem: 'Optional engine', name: engine, version: engine === 'llama' ? 'b11887' : 'v0.9.2-drama3-base-small', license: engine === 'llama' ? 'MIT' : 'Apache-2.0', source: engine === 'llama' ? 'https://github.com/ggml-org/llama.cpp' : 'https://github.com/0xShug0/audio.cpp', texts: texts(dir) })
}
const supplements = JSON.parse(fs.readFileSync('licenses/upstream/sources.json'))
for (const entry of entries) {
  const supplement = supplements.find((item) => item.ecosystem === entry.ecosystem && item.name === entry.name && item.version === entry.version)
  if (!entry.texts.length && supplement) entry.texts.push({ file: 'upstream/' + supplement.file, text: fs.readFileSync('licenses/upstream/' + supplement.file, 'utf8') })
}
entries.sort((a,b)=>a.ecosystem.localeCompare(b.ecosystem)||a.name.localeCompare(b.name)||a.version.localeCompare(b.version))
fs.mkdirSync('licenses', { recursive: true })
fs.writeFileSync('licenses/dependency-inventory.json', JSON.stringify(entries.map(({texts,...rest})=>({...rest,licenseFiles:texts.map((t)=>t.file)})),null,2)+'\n')
fs.writeFileSync('licenses/DEPENDENCIES.txt', 'Uttervia 0.0.1 — installed third-party license texts\nGenerated from the locked, installed development checkout. Includes all resolved Rust targets, build and test dependencies; not all are linked into the macOS app. The speech engines ship with the app. Local text processing dependencies are installed on first use.\n\n'+entries.map((e)=>`========== ${e.ecosystem}: ${e.name} ${e.version} ==========\nDeclared license: ${e.license}\nSource: ${e.source}\n\n`+(e.texts.length?e.texts.map(t=>`--- ${t.file} ---\n${t.text}\n`).join('\n'):'No standalone license text shipped in the installed package. See source and audit report.\n')).join('\n'))
console.log(JSON.stringify({counts:Object.fromEntries([...new Set(entries.map(e=>e.ecosystem))].map(kind=>[kind,entries.filter(e=>e.ecosystem===kind).length])),missing:entries.filter(e=>!e.texts.length||e.license==='UNDECLARED').map(({texts,...e})=>e)},null,2))

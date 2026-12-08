#!/usr/bin/env node
// Static scanner for Vue SFCs. Zero dependencies, regex-based heuristics.
// Usage: node scan.mjs [dir-or-file ...]   (default: client/src)
// Output: JSON report on stdout. Findings are *candidates* - verify before reporting.

import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join, relative, extname } from 'node:path'

const roots = process.argv.slice(2).length ? process.argv.slice(2) : ['client/src']
const cwd = process.cwd()

function walk(p, out = []) {
  const s = statSync(p)
  if (s.isFile()) {
    if (['.vue', '.js'].includes(extname(p))) out.push(p)
    return out
  }
  for (const name of readdirSync(p)) {
    if (name === 'node_modules' || name.startsWith('.')) continue
    walk(join(p, name), out)
  }
  return out
}

const block = (src, tag) => {
  const m = src.match(new RegExp(`<${tag}[^>]*>([\\s\\S]*)</${tag}>`))
  return m ? m[1] : ''
}
const lineOf = (src, idx) => src.slice(0, idx).split('\n').length
const allMatches = (text, re) => [...text.matchAll(re)]

const files = roots.flatMap(r => walk(r))
const components = []
const functionIndex = new Map() // name -> [{file, line}]
const selectorIndex = new Map() // normalized rule body -> [{file, selector}]
const importIndex = new Map()   // module -> [file]

for (const file of files) {
  const src = readFileSync(file, 'utf8')
  const rel = relative(cwd, file)
  const isVue = file.endsWith('.vue')
  const template = isVue ? block(src, 'template') : ''
  const script = isVue ? block(src, 'script') : src
  const style = isVue ? block(src, 'style') : ''
  const findings = []
  const add = (rule, idx, detail) => findings.push({ rule, line: idx == null ? null : lineOf(src, idx), detail })
  const tOff = src.indexOf(template)
  const sOff = src.indexOf(script)

  // --- Template checks ---
  for (const m of allMatches(template, /<[^>]*\bv-for="([^"]+)"[^>]*>/g)) {
    const tag = m[0]
    const keyM = tag.match(/:key="([^"]+)"/)
    if (!keyM) add('vfor-missing-key', tOff + m.index, m[1])
    else if (/^(index|i|idx)$/.test(keyM[1].trim())) add('vfor-index-key', tOff + m.index, `${m[1]} :key="${keyM[1]}"`)
    if (/\bv-if=/.test(tag)) add('vfor-with-vif', tOff + m.index, m[1])
    const iter = m[1].split(/\s+in\s+|\s+of\s+/)[1] || ''
    if (/\(|\.filter\(|\.map\(|\.sort\(|\.slice\(/.test(iter)) add('vfor-inline-computation', tOff + m.index, iter.trim())
  }
  const CHEAP_CALLS = /^(\$?t|translate[A-Z]\w*|\$tc|\$te|\$d|\$n)$/ // i18n lookups: cheap, ignore
  for (const m of allMatches(template, /\{\{\s*([a-zA-Z_$][\w$]*)\(([^}]*)\)\s*\}\}/g)) {
    if (CHEAP_CALLS.test(m[1])) continue
    add('method-call-in-interpolation', tOff + m.index, `${m[1]}(${m[2]})`)
  }
  for (const m of allMatches(template, /(?:^|\s):(?:class|style)="[^"]*\b([a-zA-Z_$][\w$]*)\(/g)) {
    if (CHEAP_CALLS.test(m[1])) continue
    add('method-call-in-binding', tOff + m.index, m[1])
  }
  const inlineSvgs = allMatches(template, /<svg\b/g).length
  if (inlineSvgs >= 4) add('many-inline-svgs', null, `${inlineSvgs} inline <svg> elements (icon component candidate)`)

  // --- Script checks ---
  for (const m of allMatches(script, /watch\(([^,]+),[\s\S]{0,400}?\{\s*deep:\s*true/g)) add('deep-watch', sOff + m.index, m[1].trim())
  for (const m of allMatches(script, /\b(ref|reactive)\(\s*\[\s*\{/g)) add('reactive-static-array', sOff + m.index, `${m[1]}([{...}]) - consider shallowRef or a plain const if never mutated`)
  for (const m of allMatches(script, /\.(filter|find)\([^)]*\)[\s\S]{0,80}?\.(filter|find|map)\(/g)) add('chained-array-pass', sOff + m.index, m[0].slice(0, 80).replace(/\s+/g, ' '))
  for (const m of allMatches(script, /addEventListener\(/g)) {
    if (!/removeEventListener\(/.test(script)) add('listener-without-cleanup', sOff + m.index, 'addEventListener without matching removeEventListener')
  }
  for (const m of allMatches(script, /set(Interval|Timeout)\(/g)) {
    if (m[1] === 'Interval' && !/clearInterval\(/.test(script)) add('interval-without-cleanup', sOff + m.index, 'setInterval without clearInterval')
  }
  const isOptionsApi = /export default\s*\{[\s\S]*\b(data|methods)\s*[(:]/.test(script) && !/\bsetup\s*\(/.test(script)
  if (isOptionsApi) add('options-api', null, 'Options API in a Composition API codebase')

  // Function definitions (for duplicate detection)
  for (const m of allMatches(script, /(?:const|function)\s+([a-zA-Z_$][\w$]*)\s*=?\s*(?:async\s*)?(?:\([^)]*\)\s*=>|\()/g)) {
    const name = m[1]
    if (!/^(format|get|calc|compute|to|parse|is|has)[A-Z]/.test(name)) continue
    if (!functionIndex.has(name)) functionIndex.set(name, [])
    functionIndex.get(name).push({ file: rel, line: lineOf(src, sOff + m.index) })
  }
  for (const m of allMatches(script, /import\s+[\s\S]*?from\s+['"]([^'"]+)['"]/g)) {
    if (!importIndex.has(m[1])) importIndex.set(m[1], [])
    importIndex.get(m[1]).push(rel)
  }

  // --- Style: index rule bodies for cross-file duplication ---
  for (const m of allMatches(style, /([^{}]+)\{([^{}]+)\}/g)) {
    const selector = m[1].trim()
    if (selector.startsWith('@')) continue
    const body = m[2].split(';').map(s => s.trim()).filter(Boolean).sort().join(';')
    if (body.split(';').length < 3) continue
    if (!selectorIndex.has(body)) selectorIndex.set(body, [])
    selectorIndex.get(body).push({ file: rel, selector })
  }

  if (isVue) {
    const loc = n => (n.match(/\n/g) || []).length
    const usedComponents = [...new Set(allMatches(template, /<([A-Z][A-Za-z0-9]+)/g).map(x => x[1]))]
    components.push({
      file: rel,
      lines: { total: loc(src), template: loc(template), script: loc(script), style: loc(style) },
      counts: {
        refs: allMatches(script, /\bref\(/g).length,
        computed: allMatches(script, /\bcomputed\(/g).length,
        watchers: allMatches(script, /\bwatch(Effect)?\(/g).length,
        vFor: allMatches(template, /v-for=/g).length,
        vIf: allMatches(template, /v-(else-)?if=/g).length,
        vShow: allMatches(template, /v-show=/g).length,
      },
      childComponents: usedComponents,
      oversized: loc(src) > 500,
      findings,
    })
  } else if (findings.length) {
    components.push({ file: rel, findings })
  }
}

const duplicateFunctions = [...functionIndex.entries()]
  .filter(([, locs]) => new Set(locs.map(l => l.file)).size > 1)
  .map(([name, locations]) => ({ name, locations }))

const duplicateStyleRules = [...selectorIndex.entries()]
  .filter(([, locs]) => new Set(locs.map(l => l.file)).size > 1)
  .map(([body, locations]) => ({ declarations: body, locations }))
  .sort((a, b) => b.locations.length - a.locations.length)
  .slice(0, 40)

// Shared class names in templates across >=3 files (pattern candidates, e.g. modal shells)
const classFiles = new Map()
for (const c of components) {
  if (!c.lines) continue
  const tpl = block(readFileSync(c.file, 'utf8'), 'template')
  for (const m of allMatches(tpl, /class="([^"]+)"/g)) {
    for (const cls of m[1].split(/\s+/)) {
      if (!classFiles.has(cls)) classFiles.set(cls, new Set())
      classFiles.get(cls).add(c.file)
    }
  }
}
const sharedClasses = [...classFiles.entries()]
  .filter(([, s]) => s.size >= 3)
  .map(([cls, s]) => ({ class: cls, files: [...s] }))
  .sort((a, b) => b.files.length - a.files.length)

const totals = {}
for (const c of components) for (const f of c.findings) totals[f.rule] = (totals[f.rule] || 0) + 1

console.log(JSON.stringify({
  scanned: files.length,
  ruleTotals: totals,
  components,
  reuse: { duplicateFunctions, duplicateStyleRules, sharedClasses },
}, null, 2))

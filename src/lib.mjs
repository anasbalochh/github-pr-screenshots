import { createHash } from 'node:crypto'
import { globSync, readFileSync, statSync } from 'node:fs'
import path from 'node:path'

const IMAGE = /\.(png|jpe?g|gif|webp)$/i
const MAX_COMMENT = 65000

/** Files that match the patterns (one per line, or an array). A folder means every image in it. */
export function findImages(patterns, cwd = process.cwd()) {
  const list = Array.isArray(patterns) ? patterns : String(patterns).split('\n')
  const found = new Set()
  for (const raw of list) {
    let pattern = raw.trim().replaceAll('\\', '/')
    if (!pattern) continue
    if (statSync(path.resolve(cwd, pattern), { throwIfNoEntry: false })?.isDirectory()) {
      pattern = `${pattern.replace(/\/+$/, '')}/**/*`
    }
    for (const file of globSync(pattern, { cwd })) {
      if (IMAGE.test(file) && statSync(path.resolve(cwd, file)).isFile()) found.add(path.resolve(cwd, file))
    }
  }
  return [...found].sort()
}

/** Read images into { name, data, sha }. Names are relative to their common folder. */
export function readImages(files) {
  const base = commonFolder(files)
  return files.map((file) => {
    const data = readFileSync(file)
    return { name: path.relative(base, file).replaceAll('\\', '/'), data, sha: blobSha(data) }
  })
}

function commonFolder(files) {
  if (!files.length) return ''
  let base = path.dirname(files[0])
  while (files.some((file) => path.relative(base, file).startsWith('..'))) base = path.dirname(base)
  return base
}

/** The id git gives to this content, so equal images can be found without decoding them. */
export function blobSha(data) {
  return createHash('sha1').update(`blob ${data.length}\0`).update(data).digest('hex')
}

/** Pair images by name and say what happened to each. */
export function compare(before, after) {
  const old = new Map(before.map((image) => [image.name, image]))
  const rows = after.map((image) => {
    const previous = old.get(image.name)
    old.delete(image.name)
    const status = !previous ? 'new' : previous.sha === image.sha ? 'same' : 'changed'
    return { name: image.name, before: previous, after: image, status }
  })
  for (const image of old.values()) rows.push({ name: image.name, before: image, after: undefined, status: 'removed' })
  return rows.sort((a, b) => (a.name < b.name ? -1 : 1))
}

const escapeHtml = (text) =>
  text.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c])
const code = (text) => `<code>${escapeHtml(text).replaceAll('|', '&#124;').replaceAll('@', '&#64;')}</code>`

export function imageTag(url, name, width) {
  const size = width ? ` width="${Number(width)}"` : ''
  return `<a href="${escapeHtml(url)}"><img src="${escapeHtml(url)}" alt="${escapeHtml(name)}"${size}></a>`
}

export const marker = (key) => `<!-- github-pr-screenshots:${key} -->`

export function render({ title, key, images, rows, urlOf, width, sha }) {
  const head = [marker(key), `### ${title}`, '']
  const foot = sha ? ['', `<sub>From commit ${sha}</sub>`] : []
  const cell = (image) => (image ? imageTag(urlOf(image), image.name, width) : '–')
  const items = []
  if (rows) {
    const shown = rows.filter((row) => row.status !== 'same')
    const same = rows.length - shown.length
    if (same) foot.unshift('', `${same} unchanged ${same === 1 ? 'image is' : 'images are'} not shown.`)
    if (shown.length) head.push('| | Before | After |', '|---|---|---|')
    else head.push('No visual changes.')
    for (const row of shown) {
      items.push(`| ${code(row.name)}<br>${row.status} | ${cell(row.before)} | ${cell(row.after)} |`)
    }
  } else {
    for (const image of images) items.push(`${code(image.name)}<br>\n${cell(image)}\n`)
  }
  // GitHub refuses a comment above 65,536 characters
  let left = MAX_COMMENT - [...head, ...foot].join('\n').length
  const kept = []
  for (const item of items) {
    left -= item.length + 1
    if (left < 100) break
    kept.push(item)
  }
  if (kept.length < items.length) foot.unshift('', `${items.length - kept.length} more did not fit in this comment.`)
  return [...head, ...kept, ...foot].join('\n')
}

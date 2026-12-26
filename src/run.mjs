import { compare, findImages, marker, readImages, render } from './lib.mjs'
import { GitHub } from './github.mjs'

export const refPrefix = (pr) => `refs/pr-screenshots/${pr}/`

export async function run(options) {
  const { pr, files, before, after, comment = true, title = 'Screenshots', key = 'default', width, sha, cwd } = options
  if (!/^[1-9]\d*$/.test(String(pr ?? ''))) throw new Error('No pull request number. Run on a pull_request event, or set it.')
  if (!/^[A-Za-z0-9][A-Za-z0-9_-]*$/.test(key)) throw new Error(`The key may only have letters, digits, - and _, got "${key}"`)
  const github = new GitHub(options)

  if (options.cleanup) return { removed: await github.removeRefs(refPrefix(pr)) }

  let images, rows, stored
  if (before || after) {
    if (!before || !after) throw new Error('Set both before and after, or only files.')
    const [old, now] = [before, after].map((patterns) => readImages(findImages(patterns, cwd)))
    if (!old.length && !now.length) throw new Error(`No images found in ${before} or ${after}`)
    rows = compare(old, now)
    const changed = rows.filter((row) => row.status !== 'same')
    for (const row of changed) {
      if (row.before) row.before.path = `before/${row.name}`
      if (row.after) row.after.path = `after/${row.name}`
    }
    stored = changed.flatMap((row) => [row.before, row.after]).filter(Boolean)
  } else {
    images = readImages(findImages(files ?? '', cwd))
    if (!images.length) throw new Error(`No images found for: ${files ?? ''}`)
    for (const image of images) image.path = image.name
    stored = images
  }

  const commit = stored.length ? await github.store(refPrefix(pr) + key, stored) : undefined
  const urlOf = (image) => github.imageUrl(commit, image.path)
  const markdown = render({ title, key, images, rows, urlOf, width, sha })
  const posted = comment ? await github.comment(pr, marker(key), markdown) : undefined
  return { markdown, urls: stored.map(urlOf), commentUrl: posted?.html_url, changed: rows ? stored.length > 0 : undefined }
}

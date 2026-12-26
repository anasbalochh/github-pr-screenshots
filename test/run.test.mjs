import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { after, before, beforeEach, test } from 'node:test'
import { spawn } from 'node:child_process'
import { blobSha, compare, render } from '../src/lib.mjs'
import { run } from '../src/run.mjs'

// A small stand-in for the GitHub API that keeps refs and comments in memory
let server, api, dir, state
before(async () => {
  server = createServer(async (request, response) => {
    let text = ''
    for await (const chunk of request) text += chunk
    const body = text ? JSON.parse(text) : undefined
    const route = request.url.replace('/repos/o/r', '')
    state.calls.push(`${request.method} ${route}`)
    const send = (status, value) => response.writeHead(status, { 'content-type': 'application/json' }).end(value === null ? '' : JSON.stringify(value))
    if (state.fail.length) return send(...state.fail.shift())
    if (route === '/git/blobs') return send(201, { sha: blobSha(Buffer.from(body.content, 'base64')) })
    if (route === '/git/trees') return (state.tree = body.tree), send(201, { sha: 'tree' })
    if (route === '/git/commits') return send(201, { sha: `c${++state.commits}` })
    if (route === '/git/refs') return state.refs.set(body.ref, body.sha), send(201, {})
    if (route.startsWith('/git/matching-refs/')) {
      const prefix = `refs/${route.slice('/git/matching-refs/'.length)}`
      return send(200, [...state.refs.keys()].filter((ref) => ref.startsWith(prefix)).map((ref) => ({ ref })))
    }
    if (route.startsWith('/git/refs/')) {
      const ref = route.slice('/git/'.length)
      if (!state.refs.has(ref)) return send(422, { message: 'Reference does not exist' })
      if (request.method === 'DELETE') return state.refs.delete(ref), send(204, null)
      return state.refs.set(ref, body.sha), send(200, {})
    }
    if (request.method === 'GET') {
      const page = Number(new URLSearchParams(route.split('?')[1]).get('page'))
      return send(200, state.comments.slice((page - 1) * 100, page * 100))
    }
    if (request.method === 'PATCH') {
      const comment = state.comments.find(({ id }) => route.endsWith(`/${id}`))
      comment.body = body.body
      return send(200, comment)
    }
    const comment = { id: state.comments.length + 1, body: body.body, html_url: `comment-${state.comments.length + 1}` }
    state.comments.push(comment)
    send(201, comment)
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  api = `http://127.0.0.1:${server.address().port}`
})
after(() => server.close())
beforeEach((t) => {
  state = { calls: [], refs: new Map(), comments: [], commits: 0, fail: [], tree: undefined }
  dir = mkdtempSync(path.join(tmpdir(), 'pr-screenshots-'))
  t.after?.(() => rmSync(dir, { recursive: true, force: true }))
})

const put = (name, data = name) => {
  mkdirSync(path.dirname(path.join(dir, name)), { recursive: true })
  writeFileSync(path.join(dir, name), data)
}
const go = (options) => run({ token: 't', repo: 'o/r', pr: 7, api, retryDelay: 1, cwd: dir, ...options })

test('posts the images of a folder and ignores other files', async () => {
  put('shots/home.png')
  put('shots/mobile/home page.PNG')
  put('shots/log.txt')
  const result = await go({ files: 'shots' })
  assert.deepEqual(state.tree.map((file) => file.path), ['home.png', 'mobile/home page.PNG'])
  assert.deepEqual([...state.refs], [['refs/pr-screenshots/7/default', 'c1']])
  assert.equal(result.urls[1], 'https://github.com/o/r/blob/c1/mobile/home%20page.PNG?raw=true')
  assert.equal(result.commentUrl, 'comment-1')
  assert.match(state.comments[0].body, /src="https:\/\/github\.com\/o\/r\/blob\/c1\/home\.png\?raw=true"/)
})

test('a second run updates the same comment and ref', async () => {
  put('a.png')
  await go({ files: '*.png' })
  await go({ files: '*.png' })
  assert.equal(state.comments.length, 1)
  assert.match(state.comments[0].body, /blob\/c2\//)
  assert.deepEqual([...state.refs.values()], ['c2'])
})

test('another key gets its own comment', async () => {
  put('a.png')
  await go({ files: 'a.png' })
  await go({ files: 'a.png', key: 'mobile' })
  assert.equal(state.comments.length, 2)
  assert.equal(state.refs.size, 2)
})

test('finds its comment after the first hundred', async () => {
  put('a.png')
  state.comments = Array.from({ length: 150 }, (_, i) => ({ id: i + 1, body: 'hi' }))
  state.comments[120].body = '<!-- github-pr-screenshots:default -->\nold'
  await go({ files: 'a.png' })
  assert.equal(state.comments.length, 150)
  assert.match(state.comments[120].body, /a\.png/)
})

test('before and after shows what changed and uploads nothing else', async () => {
  put('old/same.png'); put('new/same.png', 'old/same.png')
  put('old/nav.png'); put('new/nav.png')
  put('old/gone.png'); put('new/added.png')
  const { markdown, changed } = await go({ before: 'old', after: 'new' })
  assert.equal(changed, true)
  assert.deepEqual(state.tree.map((file) => file.path), ['after/added.png', 'before/gone.png', 'before/nav.png', 'after/nav.png'])
  assert.match(markdown, /added\.png<\/code><br>new \| – \| <a/)
  assert.match(markdown, /gone\.png<\/code><br>removed \| <a.*\| – \|/)
  assert.match(markdown, /1 unchanged image is not shown/)
})

test('says so when nothing changed, without uploading', async () => {
  put('old/a.png', 'x'); put('new/a.png', 'x')
  const { markdown, changed } = await go({ before: 'old', after: 'new' })
  assert.equal(changed, false)
  assert.match(markdown, /No visual changes/)
  assert.equal(state.refs.size, 0)
})

test('comment: false only uploads', async () => {
  put('a.png')
  const { markdown, commentUrl } = await go({ files: 'a.png', comment: false })
  assert.equal(state.comments.length, 0)
  assert.equal(commentUrl, undefined)
  assert.match(markdown, /a\.png/)
})

test('cleanup only removes the images of this pull request', async () => {
  for (const ref of ['7/default', '7/mobile', '70/default']) state.refs.set(`refs/pr-screenshots/${ref}`, 'c')
  assert.deepEqual(await go({ cleanup: true }), { removed: 2 })
  assert.deepEqual([...state.refs.keys()], ['refs/pr-screenshots/70/default'])
})

test('tries again after a server error and a rate limit, but not after other errors', async () => {
  put('a.png')
  state.fail = [[502, {}], [403, { message: 'You have exceeded a secondary rate limit' }]]
  await go({ files: 'a.png' })
  assert.equal(state.comments.length, 1)
  state.calls = []
  state.fail = [[403, { message: 'Resource not accessible by integration' }]]
  await assert.rejects(go({ files: 'a.png' }), { status: 403 })
  assert.equal(state.calls.length, 1)
})

test('clear errors for wrong options', async () => {
  await assert.rejects(go({ files: 'none/*.png' }), /No images found for: none/)
  await assert.rejects(go({ pr: undefined, files: 'a' }), /No pull request number/)
  await assert.rejects(go({ pr: '../1', files: 'a' }), /No pull request number/)
  await assert.rejects(go({ key: '../x', files: 'a' }), /key may only/)
  await assert.rejects(go({ before: 'old' }), /both before and after/)
  await assert.rejects(go({ token: '', files: 'a' }), /No token/)
  await assert.rejects(go({ repo: 'o', files: 'a' }), /owner\/name/)
})

test('file names cannot add HTML, table cells or mentions', () => {
  const image = { name: '"><b>|@team.png', path: 'x' }
  const markdown = render({ title: 'T', key: 'k', rows: compare([], [image]), urlOf: () => 'u' })
  assert.doesNotMatch(markdown, /<b>|@team\.png<\/code>/)
  assert.equal(markdown.split('\n').find((line) => line.includes('new |')).split('|').length, 5 + 1)
})

test('a very long list still fits in a comment', () => {
  const images = Array.from({ length: 900 }, (_, i) => ({ name: `${i}.png` }))
  const markdown = render({ title: 'T', key: 'k', images, urlOf: (image) => `https://github.com/${image.name}` })
  assert.ok(markdown.length < 65536)
  assert.match(markdown, /\d+ more did not fit/)
})

const start = (file, args, env) =>
  new Promise((resolve) => {
    const child = spawn(process.execPath, [path.resolve(import.meta.dirname, '../src', file), ...args], { cwd: dir, env: { ...process.env, ...env } })
    let out = ''
    child.stdout.on('data', (data) => (out += data))
    child.stderr.on('data', (data) => (out += data))
    child.on('close', (status) => resolve({ status, out }))
  })

test('command line', async () => {
  put('a.png')
  const env = { GITHUB_TOKEN: 't', GITHUB_API_URL: api, GITHUB_REPOSITORY: 'o/r', GITHUB_SERVER_URL: '' }
  delete env.GITHUB_SERVER_URL
  assert.deepEqual(await start('cli.mjs', ['--pr', '7', 'a.png'], env), { status: 0, out: 'comment-1\n' })
  assert.match((await start('cli.mjs', ['--pr', '7', '--no-comment', 'a.png'], env)).out, /<img/)
  assert.equal((await start('cli.mjs', ['a.png'], env)).status, 1)
})

test('action: a read-only token of a fork is a warning, anywhere else an error', async () => {
  put('a.png')
  const event = (full_name) => put('event.json', JSON.stringify({ pull_request: { number: 7, head: { sha: 'abc', repo: { full_name } } } }))
  const env = { INPUT_TOKEN: 't', INPUT_FILES: 'a.png', INPUT_COMMENT: 'true', INPUT_KEY: 'default', GITHUB_REPOSITORY: 'o/r', GITHUB_API_URL: api, GITHUB_EVENT_PATH: path.join(dir, 'event.json'), GITHUB_OUTPUT: path.join(dir, 'out'), GITHUB_STEP_SUMMARY: path.join(dir, 'sum') }
  const refused = [403, { message: 'Resource not accessible by integration' }]
  event('someone/r')
  state.fail = Array(4).fill(refused)
  assert.deepEqual(await start('action.mjs', [], env).then(({ status, out }) => [status, out.slice(0, 11)]), [0, '::warning::'])
  event('o/r')
  state.fail = Array(4).fill(refused)
  const failed = await start('action.mjs', [], env)
  assert.equal(failed.status, 1)
  assert.match(failed.out, /::error::.*contents: write/)
  state.fail = []
  assert.deepEqual(await start('action.mjs', [], env), { status: 0, out: 'comment-1\n' })
  assert.match(state.comments[0].body, /From commit abc/)
})

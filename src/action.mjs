import { randomUUID } from 'node:crypto'
import { appendFileSync, readFileSync } from 'node:fs'
import { run } from './run.mjs'

const env = process.env
const input = (name) => env[`INPUT_${name.toUpperCase()}`]?.trim() || undefined
const flag = (name) => input(name)?.toLowerCase() === 'true'
const escape = (text) => text.replaceAll('%', '%25').replaceAll('\r', '%0D').replaceAll('\n', '%0A')

function output(name, value) {
  const end = `end_${randomUUID()}`
  if (env.GITHUB_OUTPUT) appendFileSync(env.GITHUB_OUTPUT, `${name}<<${end}\n${value ?? ''}\n${end}\n`)
}

const event = env.GITHUB_EVENT_PATH ? JSON.parse(readFileSync(env.GITHUB_EVENT_PATH, 'utf8')) : {}
const pull = event.pull_request
const fork = pull && pull.head?.repo?.full_name !== env.GITHUB_REPOSITORY

try {
  const result = await run({
    token: input('token'),
    repo: env.GITHUB_REPOSITORY,
    api: env.GITHUB_API_URL,
    server: env.GITHUB_SERVER_URL,
    pr: input('pr') ?? pull?.number ?? (event.issue?.pull_request && event.issue.number),
    files: input('files'),
    before: input('before'),
    after: input('after'),
    title: input('title'),
    key: input('key'),
    width: input('width'),
    comment: flag('comment'),
    cleanup: flag('cleanup'),
    sha: pull?.head?.sha,
  })
  if (result.removed !== undefined) console.log(`Removed ${result.removed} image ref(s)`)
  else {
    console.log(result.commentUrl ?? result.markdown)
    if (env.GITHUB_STEP_SUMMARY) appendFileSync(env.GITHUB_STEP_SUMMARY, `${result.markdown}\n`)
    output('markdown', result.markdown)
    output('urls', result.urls.join('\n'))
    output('comment-url', result.commentUrl)
    output('changed', result.changed)
  }
} catch (error) {
  if (error.status === 403 && fork) {
    console.log(`::warning::${escape('This pull request comes from a fork, so its token is read-only and no images were posted. See "Pull requests from forks" in the README.')}`)
  } else {
    const hint = error.status === 403 ? ' Give the job "contents: write" and "pull-requests: write" permissions.' : ''
    console.log(`::error::${escape(error.message + hint)}`)
    process.exitCode = 1
  }
}

#!/usr/bin/env node
import { parseArgs } from 'node:util'
import { run } from './run.mjs'

const HELP = `Usage: github-pr-screenshots --repo owner/name --pr 12 <images or folders...>
       github-pr-screenshots --repo owner/name --pr 12 --before old --after new

  --repo      Repository (default: GITHUB_REPOSITORY)
  --pr        Pull request number
  --before    Folder with the old images
  --after     Folder with the new images
  --title     Heading of the comment (default: Screenshots)
  --key       Name of the comment, to keep several on one pull request
  --width     Width of each image in pixels
  --no-comment  Only upload, and print the Markdown
  --cleanup   Delete the stored images of this pull request

The token comes from GITHUB_TOKEN or GH_TOKEN.`

const text = { type: 'string' }
try {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    allowNegative: true,
    options: {
      repo: text, pr: text, before: text, after: text, title: text, key: text, width: text,
      comment: { type: 'boolean', default: true },
      cleanup: { type: 'boolean' },
      help: { type: 'boolean', short: 'h' },
    },
  })
  if (values.help || !process.argv[2]) console.log(HELP)
  else {
    const { env } = process
    const result = await run({
      ...values,
      files: positionals,
      repo: values.repo ?? env.GITHUB_REPOSITORY,
      token: env.GITHUB_TOKEN || env.GH_TOKEN,
      api: env.GITHUB_API_URL,
      server: env.GITHUB_SERVER_URL,
    })
    console.log(result.removed !== undefined ? `Removed ${result.removed} image ref(s)` : (result.commentUrl ?? result.markdown))
  }
} catch (error) {
  console.error(error.message)
  process.exitCode = 1
}

# GitHub PR Screenshots

[![Test](https://github.com/anasbalochh/github-pr-screenshots/actions/workflows/test.yml/badge.svg)](https://github.com/anasbalochh/github-pr-screenshots/actions/workflows/test.yml)

**Post screenshots in a GitHub pull request comment from GitHub Actions, a bot or an AI agent.** It works with the normal `GITHUB_TOKEN`. No screenshots branch, no image host, no personal access token.

![A pull request comment with a before and after table](demo/comment.png)

[See it on a real pull request](https://github.com/anasbalochh/github-pr-screenshots/pull/3)

```yaml
permissions:
  contents: write
  pull-requests: write

steps:
  # ... take your screenshots with Playwright, Cypress, Puppeteer or anything else ...
  - uses: anasbalochh/github-pr-screenshots@v1
    with:
      files: screenshots
```

The next push updates the same comment.

## Why

GitHub has no API that lets `GITHUB_TOKEN` upload an image to a comment. `gh pr comment --attach` works for people, but the upload answers `404` to Actions and GitHub App tokens ([cli/cli#14309](https://github.com/cli/cli/issues/14309)).

| | Works with `GITHUB_TOKEN` | Repository stays clean | Private images stay private |
|---|---|---|---|
| **This action** | ✅ | ✅ | ✅ |
| `gh pr comment --attach` | ❌ | ✅ | ✅ |
| Commit to a screenshots branch | ✅ | ❌ | ✅ |
| Upload to S3 or an image host | ✅ | ✅ | depends on the host |

## Before and after

Give it two folders. Images with the same name are compared, and the ones that didn't change are left out.

```yaml
- uses: anasbalochh/github-pr-screenshots@v1
  with:
    before: screenshots/main
    after: screenshots/pr
    width: 320
```

Images count as equal only when the files are identical. It doesn't compare pixels, so an animation or a clock on the page shows up as a change.

## Show Playwright screenshots when a test fails

```yaml
- run: npx playwright test
- uses: anasbalochh/github-pr-screenshots@v1
  if: failure()
  with:
    files: test-results
    title: Failed tests
```

For Cypress use `files: cypress/screenshots`.

## Use it from an AI agent or any script

The same code is a command line tool. It needs Node.js 22 or newer and has no dependencies.

```bash
export GITHUB_TOKEN=...
npx github:anasbalochh/github-pr-screenshots --repo owner/name --pr 12 screenshots/
```

Add this to your `AGENTS.md` or `CLAUDE.md`:

```markdown
After a change to the UI, take screenshots into `screenshots/` and post them with
`npx github:anasbalochh/github-pr-screenshots --repo owner/name --pr <number> screenshots/`
```

With `--no-comment` it uploads and prints the Markdown, so you can put it in a pull request description or an issue.

## Delete the images when the pull request closes

```yaml
on:
  pull_request:
    types: [opened, synchronize, reopened, closed]

jobs:
  cleanup:
    if: github.event.action == 'closed'
    runs-on: ubuntu-latest
    permissions:
      contents: write
    steps:
      - uses: anasbalochh/github-pr-screenshots@v1
        with:
          cleanup: true
```

After this GitHub may remove the images from old comments at any time. Leave it out if you want to keep them. It isn't a way to take back a secret: a deleted image can stay reachable by its URL for a while.

## Options

| Input | Default | |
|---|---|---|
| `files` | | Images, folders or glob patterns, one per line (png, jpg, gif, webp) |
| `before`, `after` | | Two folders to compare, instead of `files` |
| `title` | `Screenshots` | Heading of the comment |
| `key` | `default` | Use a different key for each comment on the same pull request |
| `width` | | Width of each image in pixels |
| `comment` | `true` | `false` only uploads. Use the `markdown` output yourself |
| `cleanup` | `false` | `true` deletes the stored images of the pull request |
| `pr` | from the event | Pull request number |
| `token` | `github.token` | Needs `contents: write` and `pull-requests: write` |

Outputs: `markdown`, `urls`, `comment-url`, and `changed` (with `before` and `after`). The images are also in the job summary.

## How it works

The images go into a git commit that belongs to no branch. A ref outside `refs/heads`, such as `refs/pr-screenshots/12/default`, keeps it alive. `git clone`, `git fetch` and the branch list don't show that ref, so your history and clones stay the same size. The images do count toward the size of the repository on GitHub.

In a private repository, the image links only open for people who can open the repository. For the same reason they don't show in notification emails.

## Pull requests from forks

GitHub gives these a read-only token, so the action can't post. It prints a warning and doesn't fail your build. To support forks, take the screenshots in the `pull_request` workflow, save them with `actions/upload-artifact`, and post them from a second workflow that runs on `workflow_run`, with the `pr` input. Don't check out and run a fork's code with `pull_request_target`: it would run with your write token.

## License

MIT

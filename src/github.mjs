const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

export class GitHub {
  constructor({ token, repo, api = 'https://api.github.com', server = 'https://github.com', retryDelay = 1000 }) {
    if (!/^[\w.-]+\/[\w.-]+$/.test(repo ?? '')) throw new Error(`Repository must look like owner/name, got "${repo ?? ''}"`)
    if (!token) throw new Error('No token. Set GITHUB_TOKEN or GH_TOKEN.')
    Object.assign(this, { token, repo, api, server, retryDelay })
  }

  async request(method, route, body, { allow = [] } = {}) {
    for (let attempt = 1; ; attempt++) {
      const response = await fetch(`${this.api}/repos/${this.repo}${route}`, {
        method,
        headers: {
          authorization: `Bearer ${this.token}`,
          accept: 'application/vnd.github+json',
          'user-agent': 'github-pr-screenshots',
        },
        body: body && JSON.stringify(body),
      })
      if (response.ok) return response.status === 204 ? null : response.json()
      const { message = response.statusText } = await response.json().catch(() => ({}))
      if (allow.includes(response.status)) return null
      const limited = response.status === 429 || (response.status === 403 && /rate limit/i.test(message))
      if ((limited || response.status >= 500) && attempt < 4) {
        const seconds = Number(response.headers.get('retry-after'))
        await wait(seconds ? Math.min(seconds, 60) * 1000 : this.retryDelay * 2 ** attempt)
        continue
      }
      const error = new Error(`${method} ${route.split('?')[0]}: ${response.status} ${message}`)
      error.status = response.status
      throw error
    }
  }

  /**
   * Store files in a commit that no branch points to. The ref keeps it alive;
   * it isn't under refs/heads or refs/tags, so clones and the branch list never see it.
   */
  async store(ref, files) {
    const blobs = new Map()
    const queue = [...new Map(files.map((file) => [file.sha, file])).values()]
    const worker = async () => {
      for (let file; (file = queue.shift()); ) {
        const { sha } = await this.request('POST', '/git/blobs', { content: file.data.toString('base64'), encoding: 'base64' })
        blobs.set(file.sha, sha)
      }
    }
    await Promise.all(Array.from({ length: 4 }, worker))
    const tree = await this.request('POST', '/git/trees', {
      tree: files.map((file) => ({ path: file.path, mode: '100644', type: 'blob', sha: blobs.get(file.sha) })),
    })
    const commit = await this.request('POST', '/git/commits', { message: `Images for ${ref}`, tree: tree.sha, parents: [] })
    const updated = await this.request('PATCH', `/git/${ref}`, { sha: commit.sha, force: true }, { allow: [404, 422] })
    if (!updated) await this.request('POST', '/git/refs', { ref, sha: commit.sha })
    return commit.sha
  }

  imageUrl(commit, file) {
    return `${this.server}/${this.repo}/blob/${commit}/${file.split('/').map(encodeURIComponent).join('/')}?raw=true`
  }

  async findComment(number, text) {
    for (let page = 1; ; page++) {
      const comments = await this.request('GET', `/issues/${number}/comments?per_page=100&page=${page}`)
      const found = comments.find((comment) => comment.body?.startsWith(text))
      if (found || comments.length < 100) return found
    }
  }

  async comment(number, text, body) {
    const existing = await this.findComment(number, text)
    return existing
      ? this.request('PATCH', `/issues/comments/${existing.id}`, { body })
      : this.request('POST', `/issues/${number}/comments`, { body })
  }

  async removeRefs(prefix) {
    const refs = await this.request('GET', `/git/matching-refs/${prefix.replace(/^refs\//, '')}`)
    for (const { ref } of refs) await this.request('DELETE', `/git/${ref}`, undefined, { allow: [404, 422] })
    return refs.length
  }
}

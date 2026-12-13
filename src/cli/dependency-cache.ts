import { createHash, randomUUID } from 'node:crypto'
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'

export type CacheMode = 'default' | 'offline' | 'refresh'
export type DependencyCache = {
  directory: string
  mode: CacheMode
  localPrefix: string
  started: number
}

export function dependencyCache(mode: CacheMode, localPrefix: string): DependencyCache {
  const root = process.env.XDG_CACHE_HOME || join(homedir(), '.cache')
  return { directory: join(root, 'devjar', 'modules-v1'), mode, localPrefix, started: Date.now() }
}

const day = 86_400_000
const hash = (value: string) => createHash('sha256').update(value).digest('hex')

// Key by the entire URL, including CDN, version, conditions and subpath.
// Preserve redirect destinations so relative references resolve identically.
export async function fetchDependency(url: string, cache: DependencyCache | undefined): Promise<Response> {
  if (!cache || url.startsWith(cache.localPrefix + '/')) return fetch(url)
  const key = hash(url)
  const path = join(cache.directory, key.slice(0, 2), key)
  try {
    const entry = JSON.parse(await readFile(path, 'utf8'))
    const fresh = cache.mode === 'offline' || entry.time >= cache.started - (cache.mode === 'refresh' ? 0 : day)
    if (fresh && entry.hash === hash(JSON.stringify([entry.url, entry.type, entry.body]))) {
      const response = new Response(Buffer.from(entry.body, 'base64'), { headers: { 'Content-Type': entry.type } })
      return Object.defineProperty(response, 'url', { value: entry.url })
    }
  } catch {
    // Missing or damaged entries are cache misses.
  }
  if (cache.mode === 'offline') throw new Error(`Missing cached dependency: ${url}. Run devjar build online first.`)
  const response = await fetch(url)
  if (!response.ok) return response
  if (/\b(no-store|private)\b/i.test(response.headers.get('cache-control') || '')) {
    await rm(path, { force: true }).catch(() => {})
    return response
  }
  const type = response.headers.get('content-type') || ''
  const body = Buffer.from(await response.clone().arrayBuffer()).toString('base64')
  const entry = { time: Date.now(), url: response.url, type, body, hash: hash(JSON.stringify([response.url, type, body])) }
  const temp = path + '.' + randomUUID()
  try {
    await mkdir(dirname(path), { recursive: true, mode: 0o700 })
    await writeFile(temp, JSON.stringify(entry), { mode: 0o600 })
    await rename(temp, path)
  } catch {
    // A read-only cache must not prevent online builds.
    await rm(temp, { force: true }).catch(() => {})
  }
  return response
}

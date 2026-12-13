import { fetchDependency, type DependencyCache } from '../dependency-cache.ts'
import type { InitializeHook, LoadHook, ResolveHook } from 'node:module'

// Lets runners import CDN modules over HTTP and map bare specifiers to them.
let cache: DependencyCache | undefined
const redirects = new Map<string, string>()
let imports: Record<string, string> = {}

const isHttp = (url: string | undefined) => Boolean(url?.startsWith('http://') || url?.startsWith('https://'))

export const initialize: InitializeHook<{ cache: DependencyCache | undefined, imports: Record<string, string> }> = data => {
  cache = data.cache
  imports = data.imports
}

export const resolve: ResolveHook = async (specifier, context, nextResolve) => {
  if (imports[specifier]) return { url: imports[specifier], shortCircuit: true }
  if (isHttp(specifier)) return { url: specifier, shortCircuit: true }
  if (isHttp(context.parentURL) && (specifier.startsWith('/') || specifier.startsWith('.'))) {
    return { url: new URL(specifier, redirects.get(context.parentURL!) || context.parentURL).href, shortCircuit: true }
  }
  return nextResolve(specifier, context)
}

export const load: LoadHook = async (url, context, nextLoad) => {
  if (!isHttp(url)) return nextLoad(url, context)
  const response = await fetchDependency(url, cache)
  if (!response.ok) throw new Error(`Unable to load ${url}: ${response.status}`)
  if (response.url && response.url !== url) redirects.set(url, response.url)
  return { format: 'module', source: await response.text(), shortCircuit: true }
}

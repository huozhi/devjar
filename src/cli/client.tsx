import React, { Component, type ElementType, type ErrorInfo, type ReactNode } from 'react'
import { createRoot, hydrateRoot, type Root } from 'react-dom/client'
import { createHotUpdater } from './hmr'
import type { HmrChange, RouteEntry, RouteManifest } from './protocol'
import { restoreScroll } from './scroll'
import { routeHref } from '../shared/project'

performance.mark('devjar:client-start')

type RouteModule = {
  default?: unknown
}

type ErrorBoundaryProps = {
  children?: ReactNode
  revision: number
}

type ErrorBoundaryState = {
  error: unknown
}

function getRoot(id: string) {
  const root = document.getElementById(id)
  if (!root) throw new Error(`Devjar could not find #${id}`)
  return root
}

const errorRoot = document.getElementById('__jarError')

function getBase() {
  const base = document.querySelector<HTMLMetaElement>('meta[name="devjar-base"]')?.content
  if (!base) throw new Error('Devjar could not find its base path')
  return base
}

const base = getBase()
const prerenderedRoute = routeFromPathname(location.pathname)

const appRoot = getRoot('__jar')
let reactRoot: Root | undefined

class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  state: ErrorBoundaryState = { error: null }

  static getDerivedStateFromError(error: unknown) {
    return { error }
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    showError(`${errorMessage(error)}${info.componentStack || ''}`)
  }

  componentDidUpdate(previousProps: ErrorBoundaryProps) {
    if (previousProps.revision !== this.props.revision && this.state.error) {
      this.setState({ error: null })
    }
  }

  render() {
    if (this.state.error) {
      const message = this.state.error instanceof Error
        ? this.state.error.message
        : String(this.state.error)
      return React.createElement('div', null, message)
    }
    return this.props.children
  }
}

let loadRevision = 0
let renderRevision = 0
// Until a page loads, an update can only recover by loading the page again.
let loadFailed = true
let routeManifest: RouteManifest
const routeModules = new Map<string, Promise<RouteModule>>()

function normalizeRoute(route: string) {
  const cleanRoute = route.replace(/^\/+|\/+$/g, '')
  return cleanRoute ? `/${cleanRoute}` : '/'
}

function withBase(path: string) {
  if (path === '/') return base
  return base === '/' ? path : `${base.slice(0, -1)}${path}`
}

function routeFromPathname(pathname: string) {
  try {
    if (/%2f|%5c/i.test(pathname)) return '/_jar/invalid-path'
    pathname = decodeURIComponent(pathname)
  } catch { return '/_jar/invalid-path' }
  if (base === '/') return normalizeRoute(pathname)
  if (pathname === base.slice(0, -1)) return '/'
  if (pathname.startsWith(base)) return normalizeRoute(pathname.slice(base.length))
  return normalizeRoute(pathname)
}

function checkRouteManifest(data: { version?: unknown, base?: unknown }) {
  if (data.version !== 4) throw new Error(`Unsupported Devjar route manifest: ${data.version}`)
  if (data.base !== base) throw new Error(`Unexpected Devjar base path: ${data.base}`)
  return data as RouteManifest
}

async function getRouteManifest(revision: number) {
  // A built page carries the routes of the build that rendered it. Fetching them instead could return a newer
  // deployment's routes, whose modules use their own copy of React
  const embedded = revision ? null : document.getElementById('__jarRoutes')
  if (embedded) return checkRouteManifest(JSON.parse(embedded.textContent || '{}'))
  const url = new URL(withBase('/_jar/routes.json'), location.origin)
  if (revision) url.searchParams.set('v', String(revision))
  const response = await fetch(url)
  const data = await response.json()
  if (!response.ok) throw new Error(data.error || 'Unable to load routes')
  return checkRouteManifest(data)
}

// A page left open across a deployment may find its build's modules gone. Loading the page again gets the new build;
// once per page, so a build that's actually broken shows its error instead of reloading forever
function reloadStaleBuild(url: string) {
  if (!routeManifest || routeManifest.liveReload) return false
  const key = `devjar:reloaded:${url}`
  try {
    if (sessionStorage.getItem(key)) return false
    sessionStorage.setItem(key, '1')
  } catch {
    return false
  }
  location.assign(url)
  return true
}

function getRouteEntry(route: string) {
  return routeManifest.routes[normalizeRoute(route)] || routeManifest.notFound
}

function importRoute(entry: RouteEntry) {
  let promise = routeModules.get(entry.module)
  if (!promise) {
    promise = import(/* webpackIgnore: true */ /* @vite-ignore */ entry.module) as Promise<RouteModule>
    routeModules.set(entry.module, promise)
    promise.catch(() => routeModules.delete(entry.module))
  }
  return promise
}

/** The page a default entrance redirects to, if the route is one. */
function redirectTarget(route: string): string | undefined {
  return routeManifest.redirects[normalizeRoute(route)]
}

function isKnownRoute(route: string) {
  return Boolean(routeManifest.routes[normalizeRoute(route)] || redirectTarget(route))
}

function preloadRoute(route: string) {
  const entry = getRouteEntry(redirectTarget(route) || route)
  if (!entry || entry.page.endsWith('.md') || routeModules.has(entry.module)) return
  const preload = document.createElement('link')
  preload.rel = 'modulepreload'
  preload.href = entry.module
  document.head.appendChild(preload)
  void importRoute(entry).catch(() => {})
}

function errorMessage(error: unknown) {
  if (error instanceof Error) {
    const message = `${error.name}: ${error.message}`
    return error.stack?.includes(message) ? error.stack : `${message}\n${error.stack || ''}`
  }
  return String(error)
}

function showError(error: unknown) {
  const message = errorMessage(error)
  console.error(message)
  if (!errorRoot) return
  errorRoot.textContent = message
  errorRoot.hidden = false
}

function hideError() {
  if (!errorRoot) return
  errorRoot.hidden = true
  errorRoot.textContent = ''
}

function syncDefaultTitle() {
  requestAnimationFrame(() => {
    const defaultTitle = document.head.querySelector('title[data-devjar-default]')
    const pageTitle = document.head.querySelector('title:not([data-devjar-default])')
    if (pageTitle) {
      defaultTitle?.remove()
      return
    }
    if (defaultTitle) return

    const title = document.createElement('title')
    title.dataset.devjarDefault = ''
    title.textContent = 'Devjar'
    document.head.appendChild(title)
  })
}

function isElementType(value: unknown): value is ElementType {
  return typeof value === 'string'
    || typeof value === 'function'
    || (typeof value === 'object' && value !== null)
}

async function load(route: string) {
  const target = redirectTarget(route)
  if (target) {
    route = target
    history.replaceState(null, '', withBase(routeHref(target) + '/') + location.search + location.hash)
  }
  const revision = ++loadRevision
  try {
    const entry = getRouteEntry(route)
    if (!entry) {
      if (!reactRoot) reactRoot = createRoot(appRoot)
      reactRoot.render(React.createElement('h1', null, '404 — Not found'))
      loadFailed = false
      hideError()
      return
    }
    const module = await importRoute(entry)
    if (revision !== loadRevision) return
    if (!isElementType(module.default)) {
      throw new Error(`Devjar page ${entry.page} must have a default React component export`)
    }

    loadFailed = false
    renderRevision++
    const page = React.createElement(
      ErrorBoundary,
      { revision: renderRevision },
      React.createElement(module.default, { params: entry.params }),
    )
    // A navigation can finish importing before the initial route. Only hydrate
    // when the requested page matches the route that supplied the HTML.
    if (!reactRoot && route === prerenderedRoute && !routeManifest.liveReload && appRoot.hasChildNodes()) {
      reactRoot = hydrateRoot(appRoot, page, { onRecoverableError: showError })
    } else {
      if (!reactRoot) reactRoot = createRoot(appRoot)
      reactRoot.render(page)
    }
    syncDefaultTitle()
    hideError()
    if (!performance.getEntriesByName('devjar:first-render').length) {
      performance.mark('devjar:first-render')
      performance.measure(
        'devjar:first-render',
        'devjar:client-start',
        'devjar:first-render',
      )
    }
    dispatchEvent(new CustomEvent('devjar:render'))
  } catch (error) {
    if (revision === loadRevision) {
      loadFailed = true
      showError(error)
    }
    throw error
  }
}

function routeAnchor(target: EventTarget | null) {
  const anchor = target instanceof Element
    ? target.closest<HTMLAnchorElement>('a[href]')
    : null
  if (!anchor) return
  const url = new URL(anchor.href, location.href)
  if (url.origin !== location.origin) return
  const route = routeFromPathname(url.pathname)
  if (route.startsWith('/api/') || route.startsWith('/_jar/')) return
  if (/\.[^/]+$/.test(route)) return
  return { anchor, route, url }
}

function shouldNavigate(event: MouseEvent, anchor: HTMLAnchorElement) {
  if (event.defaultPrevented || event.button !== 0) return false
  if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return false
  if ((anchor.target && anchor.target !== '_self') || anchor.hasAttribute('download')) return false
  return true
}

function navigate(event: MouseEvent) {
  const route = routeAnchor(event.target)
  if (!route || !shouldNavigate(event, route.anchor)) return
  if (!isKnownRoute(route.route)) return
  const pathname = withBase(routeHref(route.route) + (route.route !== '/' && route.url.pathname.endsWith('/') ? '/' : ''))
  if (pathname === location.pathname
    && route.url.search === location.search
    && route.url.hash) return

  event.preventDefault()
  if (getRouteEntry(redirectTarget(route.route) || route.route)?.page.endsWith('.md')) {
    location.assign(pathname + route.url.search + route.url.hash)
    return
  }
  history.pushState(null, '', pathname + route.url.search + route.url.hash)
  void load(route.route).catch(() => reloadStaleBuild(location.href))
}

function preloadNavigation(event: Event) {
  const route = routeAnchor(event.target)
  if (route && isKnownRoute(route.route)) preloadRoute(route.route)
}

function createUpdater(initialLoad: Promise<void>) {
  return createHotUpdater({
    refreshRuntime: globalThis.__jarRefreshRuntime,
    initialLoad,
    loadFailed: () => loadFailed,
    reloadRoutes: async revision => {
      const route = routeFromPathname(location.pathname)
      // Leave out the module URL. It changes with every edit, which Fast Refresh applies.
      const current = () => {
        const entry = getRouteEntry(route)
        return JSON.stringify([redirectTarget(route), entry?.page, entry?.params])
      }
      const before = current()
      routeManifest = await getRouteManifest(revision)
      // Generated routes can change params, disappear, or become redirects.
      if (current() !== before) await load(route)
    },
    beforeRefresh: hideError,
    onRefresh: detail => {
      syncDefaultTitle()
      dispatchEvent(new CustomEvent('devjar:render', { detail }))
    },
  })
}

async function startPage() {
  routeManifest = await getRouteManifest(0)
  document.addEventListener('click', navigate)
  document.addEventListener('pointerover', preloadNavigation)
  document.addEventListener('focusin', preloadNavigation)
  addEventListener('popstate', () => {
    void load(routeFromPathname(location.pathname)).catch(() => {})
  })

  await load(routeFromPathname(location.pathname))
  try {
    sessionStorage.removeItem(`devjar:reloaded:${location.href}`)
  } catch {}
  restoreScroll()
}

async function start() {
  // Only development pages load React Refresh.
  if (!globalThis.__jarRefreshRuntime) return startPage()
  let started: (page: Promise<void>) => void
  const hotUpdater = createUpdater(new Promise(resolve => { started = resolve }))
  // Listen before loading, so a page that starts broken recovers when it's fixed.
  const events = new EventSource(withBase('/_jar/events'))
  events.addEventListener('change', event => {
    hotUpdater.enqueue(JSON.parse((event as MessageEvent).data) as HmrChange, showError)
  })
  const page = startPage()
  started!(page)
  await page
}

void start().catch(error => {
  if (!reloadStaleBuild(location.href)) showError(error)
})

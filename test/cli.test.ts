import { afterAll, beforeAll, describe, expect, spyOn, test } from 'bun:test'
import { cp, mkdir, mkdtemp, readFile, readdir, realpath, rename, rm, writeFile } from 'node:fs/promises'
import { createServer as createHttpServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { init, parse } from 'es-module-lexer/minimal'
import {
  buildProject,
  loadRouteManifest,
  startBuiltServer,
  startDevServer,
} from '../src/cli/index'
import { CDN_HOST, createEsmShResolver } from '../src/shared/cdn'
import { createIframeRouteManifest, linkModules } from '../src/client/core'
import { buildId, builtModuleUrl, collectProjectFiles, compileProjectModule } from '../src/cli/modules'
import { getTailwindBrowserUrl, getTailwindBuildUrls } from '../src/cli/tailwind'
import { extractTailwindCandidates } from '../src/cli/tailwind-build'
import { testCdnModule } from '../scripts/test-cdn'
import { normalizeBase, withBase, withoutBase } from '../src/shared/project'

const root = resolve(import.meta.dir, '../examples/basic')
const dashboardRoot = resolve(import.meta.dir, '../examples/dashboard')
const websiteRoot = resolve(import.meta.dir, '../site')

function testModuleUrl(projectPath: string) {
  return `/modules/${projectPath}`
}

function loadTestRouteManifest(projectRoot: string) {
  return loadRouteManifest(projectRoot, {
    liveReload: true,
    revision: 7,
    base: '/',
    moduleUrl: testModuleUrl,
  })
}

async function readChangeEvent(
  reader: ReadableStreamDefaultReader<Uint8Array>,
) {
  const decoder = new TextDecoder()
  let buffer = ''
  while (true) {
    const result = await reader.read()
    if (result.done) throw new Error('Development event stream closed')
    buffer += decoder.decode(result.value, { stream: true })
    for (const block of buffer.split('\n\n')) {
      if (!block.includes('event: change')) continue
      const data = block.split('\n').find(line => line.startsWith('data: '))
      if (data) return JSON.parse(data.slice('data: '.length))
    }
  }
}

describe('project loading', () => {
  test('keeps parent-directory imports in the local module graph', async () => {
    await init()
    const files = {
      'pages/index.tsx': `import { Card } from '../components/card'; import '../styles.css'`,
      'components/card.tsx': 'export function Card() {}',
      'styles.css': 'body {}',
    }
    const linked = await linkModules(files, specifier => `https://esm.sh/${specifier}`, files)
    expect(linked.dependencies['@pages/index.tsx']).toEqual([
      '@components/card.tsx',
      '@styles.css',
    ])
    expect(linked.files['@pages/index.tsx']).not.toContain('https://esm.sh/../')
  })

  test('uses CLI page conventions for iframe projects', () => {
    expect(createIframeRouteManifest({
      'pages/index.tsx': '',
      'pages/about.tsx': '',
      'pages/docs/index.jsx': '',
      'pages/404.tsx': '',
      'components/card.tsx': '',
    })).toEqual({
      routes: {
        '/': '@pages/index.tsx',
        '/404': '@pages/404.tsx',
        '/about': '@pages/about.tsx',
        '/docs': '@pages/docs/index.jsx',
      },
      notFound: '@pages/404.tsx',
    })
  })

  test('keeps single-file iframe projects compatible', () => {
    expect(createIframeRouteManifest({ 'index.js': '' })).toEqual({
      routes: { '/': '@index.js' },
      notFound: undefined,
    })
  })

  test('loads a route manifest with module entries', async () => {
    const manifest = await loadTestRouteManifest(root)
    expect(manifest.version).toBe(4)
    expect(manifest.base).toBe('/')
    expect(manifest.revision).toBe(7)
    expect(manifest.routes['/']).toEqual({
      module: '/modules/pages/index.tsx',
      page: 'pages/index.tsx',
    })
    expect(manifest.routes['/about']).toEqual({
      module: '/modules/pages/about.tsx',
      page: 'pages/about.tsx',
    })
    expect(manifest.notFound).toBeUndefined()
  })

  test('uses a custom module CDN', async () => {
    const compiled = await compileProjectModule({
      root,
      projectPath: 'pages/about.tsx',
      resolveModule: createEsmShResolver(
        { react: '19.2.0' },
        'https://modules.example.test/',
        true,
      ),
      moduleUrl: testModuleUrl,
      assetUrl: () => '/assets/test',
      runtimeModuleUrl: '/_jar/runtime.js',
      development: true,
      refresh: false,
      platform: 'browser',
    })
    expect(compiled.code).toContain('https://modules.example.test/react@19.2.0/jsx-dev-runtime?dev')
  })

  test('defines NODE_ENV and only minifies production browser modules', async () => {
    const projectRoot = await mkdtemp(join(tmpdir(), 'devjar-production-module-'))
    try {
      await mkdir(join(projectRoot, 'pages'))
      await writeFile(
        join(projectRoot, 'pages/index.ts'),
        `export const environment = process.env.NODE_ENV
if (process.env.NODE_ENV !== 'production') console.log('development-only')
export function projectComponent() { return environment }
`,
      )
      const canonicalRoot = await realpath(projectRoot)
      const compile = (development: boolean, platform: 'browser' | 'server') => (
        compileProjectModule({
          root: canonicalRoot,
          projectPath: 'pages/index.ts',
          resolveModule: createEsmShResolver({}, CDN_HOST, development),
          moduleUrl: testModuleUrl,
          assetUrl: () => '/assets/test',
          runtimeModuleUrl: '/_jar/runtime.js',
          development,
          refresh: false,
          platform,
        })
      )

      const development = await compile(true, 'browser')
      expect(development.code).not.toContain('process.env.NODE_ENV')
      expect(development.code).toContain('development-only')
      expect(development.code.trim()).toContain('\n')

      const production = await compile(false, 'browser')
      expect(production.code).not.toContain('process.env.NODE_ENV')
      expect(production.code).toContain('production')
      expect(production.code).not.toContain('development-only')
      expect(production.code.trim()).not.toContain('\n')

      const server = await compile(false, 'server')
      expect(server.code).toContain('production')
      expect(server.code).not.toContain('development-only')
      expect(server.code.trim()).toContain('\n')
    } finally {
      await rm(projectRoot, { recursive: true, force: true })
    }
  })

  test('uses project dependencies for the app and Devjar dependencies for its runtime', async () => {
    const requests: string[] = []
    const cdn = createHttpServer((request, response) => {
      const pathname = new URL(request.url || '/', 'http://localhost').pathname
      requests.push(pathname)
      response.writeHead(200, { 'Content-Type': 'text/javascript' })
      response.end(testCdnModule(pathname))
    })
    await new Promise<void>((resolvePromise, reject) => {
      cdn.once('error', reject)
      cdn.listen(0, '127.0.0.1', resolvePromise)
    })
    const address = cdn.address() as import('node:net').AddressInfo
    const projectRoot = await mkdtemp(join(tmpdir(), 'devjar-zero-config-'))
    try {
      await cp(root, projectRoot, { recursive: true })
      const indexPath = join(projectRoot, 'pages/index.tsx')
      await writeFile(indexPath, `import 'devjar'\n${await readFile(indexPath, 'utf8')}`)
      const packageJsonPath = join(projectRoot, 'package.json')
      const packageJson = JSON.parse(await readFile(packageJsonPath, 'utf8'))
      packageJson.devjar = { cdn: 'https://modules.example.test/' }
      packageJson.dependencies = {
        'es-module-lexer': '9.9.9',
        react: '19.3.0',
        'react-dom': '19.3.0',
      }
      packageJson.devDependencies.react = '18.3.0'
      packageJson.devDependencies['react-dom'] = '18.3.0'
      await writeFile(packageJsonPath, JSON.stringify(packageJson))

      const result = await buildProject({
        root: projectRoot,
        outDir: 'dist',
        cdn: `http://127.0.0.1:${address.port}`,
        prerender: false,
        exclude: [],
        base: '/',
      })
      const manifest = JSON.parse(await readFile(join(result.outDir, 'manifest.json'), 'utf8'))
      const entry = await readFile(join(result.outDir, manifest.routes['/'].module), 'utf8')
      const document = await readFile(join(result.outDir, 'index.html'), 'utf8')
      expect(entry).toMatch(/\/_jar\/vendor\/[a-f0-9]{12}\/[a-f0-9]{12}\.js/)
      expect(entry).not.toContain('http://')
      expect(entry).not.toContain('https://')
      expect(entry).not.toContain('jsx-dev-runtime')
      expect(entry).not.toContain('?dev')
      expect(entry).not.toContain('modules.example.test')
      expect(document).not.toContain('http://')
      expect(document).not.toContain('https://')
      expect(requests.some(path => path.includes('/es-module-lexer@3.0.4'))).toBe(true)
      expect(requests.some(path => path.includes('/es-module-lexer@9.9.9'))).toBe(false)
      expect(requests.some(path => path.includes('/react@19.3.0'))).toBe(true)
      expect(requests.some(path => path.includes('/react@18.3.0'))).toBe(false)
      expect(requests.some(path => path.includes('/react-dom@19.3.0'))).toBe(true)
      expect(requests.some(path => path.includes('/react-dom@18.3.0'))).toBe(false)
    } finally {
      await new Promise<void>(resolvePromise => cdn.close(() => resolvePromise()))
      await rm(projectRoot, { recursive: true, force: true })
    }
  })

  test('loads the hosted dashboard example and its 404 page', async () => {
    const manifest = await loadTestRouteManifest(dashboardRoot)
    expect(manifest.routes['/projects'].page).toBe('pages/projects.tsx')
    expect(manifest.notFound?.page).toBe('pages/404.tsx')
  })

  test('normalizes and applies public base paths', () => {
    expect(normalizeBase('docs/preview')).toBe('/docs/preview/')
    expect(normalizeBase('/')).toBe('/')
    expect(withBase('/docs/', '/_jar/client.js')).toBe('/docs/_jar/client.js')
    expect(withBase('/docs/', 'opengraph-image.jpg')).toBe('/docs/opengraph-image.jpg')
    expect(withoutBase('/docs/', '/docs/about')).toBe('/about')
    expect(withoutBase('/docs/', '/docs')).toBe('/')
    expect(withoutBase('/docs/', '/outside')).toBeUndefined()
    expect(() => normalizeBase('../docs')).toThrow('Invalid base path')
  })

  test('loads the website and its editable source files', async () => {
    const manifest = await loadTestRouteManifest(websiteRoot)
    expect(manifest.routes['/'].page).toBe('pages/index.tsx')
    expect(manifest.routes['/docs'].page).toBe('pages/docs.tsx')

    const files = await collectProjectFiles(
      await realpath(websiteRoot),
      join(websiteRoot, 'pages/index.tsx'),
    )
    expect([...files]).toEqual(expect.arrayContaining([
      'assets/fonts/IoskeleyMono-Regular.woff2',
      'components/banner.tsx',
      'components/codesandbox.css',
      'components/codesandbox.tsx',
      'components/example-gallery.css',
      'components/example-gallery.tsx',
      'components/file-icon.tsx',
      'components/root-actions.tsx',
      'lib/demo-files.ts',
      'lib/examples/drums.ts',
      'lib/examples/shader.ts',
      'pages/index.tsx',
      'styles.css',
    ]))
  })

  test('uses the project Tailwind version for the cached browser runtime', () => {
    expect(getTailwindBrowserUrl(
      { tailwindcss: '^4.1.0' },
      'https://modules.example.test/',
      true,
    )).toBe(
      'https://modules.example.test/@tailwindcss/browser@%5E4.1.0?dev',
    )
    expect(getTailwindBrowserUrl({}, CDN_HOST, true)).toBeUndefined()
  })

  test('uses the project Tailwind version for production compilation', () => {
    expect(getTailwindBuildUrls(
      { '@tailwindcss/browser': '^4.1.0' },
      'https://modules.example.test/',
    )).toEqual({
      compiler: 'https://modules.example.test/tailwindcss@%5E4.1.0',
      stylesheet: 'https://modules.example.test/tailwindcss@%5E4.1.0/index.css',
    })
    expect(getTailwindBuildUrls(
      { '@tailwindcss/browser': '4.1.0', tailwindcss: '4.2.0' },
      'https://modules.example.test/',
    )?.compiler).toBe('https://modules.example.test/tailwindcss@4.2.0')
    expect(getTailwindBuildUrls({}, CDN_HOST)).toBeUndefined()
  })

  test('collects static Tailwind candidates from component source', () => {
    const candidates = extractTailwindCandidates(`
      <main className="grid content-['hello_world'] sm:grid-cols-2">
        <aside className={open ? 'block' : 'hidden'} />
        <div className={\`flex \${active ? 'bg-green-500' : 'bg-red-500'} text-white\`} />
      </main>
    `)
    expect(candidates).toContain('grid')
    expect(candidates).toContain("content-['hello_world']")
    expect(candidates).toContain('sm:grid-cols-2')
    expect(candidates).toContain('block')
    expect(candidates).toContain('hidden')
    expect(candidates).toContain('bg-green-500')
    expect(candidates).toContain('bg-red-500')
    expect(candidates).toContain('text-white')
  })

  test('rewrites dynamic local imports as module URLs', async () => {
    const projectRoot = await mkdtemp(join(tmpdir(), 'devjar-dynamic-import-'))
    try {
      await mkdir(join(projectRoot, 'pages'))
      await mkdir(join(projectRoot, 'components'))
      await writeFile(
        join(projectRoot, 'pages/index.tsx'),
        `export const loadCard = () => import('../components/card')`,
      )
      await writeFile(join(projectRoot, 'components/card.tsx'), 'export default function Card() {}')
      const compiled = await compileProjectModule({
        root: await realpath(projectRoot),
        projectPath: 'pages/index.tsx',
        resolveModule: createEsmShResolver({}, CDN_HOST, true),
        moduleUrl: testModuleUrl,
        assetUrl: () => '/assets/test',
        runtimeModuleUrl: '/_jar/runtime.js',
        development: true,
        refresh: false,
        platform: 'browser',
      })
      expect(compiled.code).toContain(`import("/modules/components/card.tsx")`)
    } finally {
      await rm(projectRoot, { recursive: true, force: true })
    }
  })

  test('ignores import-like text inside project source strings', async () => {
    const projectRoot = await mkdtemp(join(tmpdir(), 'devjar-source-strings-'))
    try {
      await mkdir(join(projectRoot, 'pages'))
      await mkdir(join(projectRoot, 'lib'))
      await writeFile(
        join(projectRoot, 'pages/index.tsx'),
        `import { example } from '../lib/example'
export default function Page() { return <pre>{example}</pre> }`,
      )
      await writeFile(
        join(projectRoot, 'lib/example.ts'),
        "export const example = `import Missing from '../components/missing'`",
      )

      const files = await collectProjectFiles(
        await realpath(projectRoot),
        join(projectRoot, 'pages/index.tsx'),
      )
      expect([...files].sort()).toEqual([
        'lib/example.ts',
        'pages/index.tsx',
      ])
    } finally {
      await rm(projectRoot, { recursive: true, force: true })
    }
  })
})

describe('dev server', () => {
  test('renders pages into one #__jar with base styles that project CSS overrides', async () => {
    const projectRoot = await mkdtemp(join(tmpdir(), '__jar-'))
    let server: Awaited<ReturnType<typeof startDevServer>> | undefined
    try {
      await mkdir(join(projectRoot, 'pages'))
      await writeFile(join(projectRoot, 'pages/index.tsx'), 'export default function Page() { return <h1>Home</h1> }')
      server = await startDevServer({ root: projectRoot, host: '127.0.0.1', port: 0, cdn: undefined, base: '/' })
      const document = await (await fetch(`http://${server.host}:${server.port}/`)).text()
      expect(document).toContain('<body><div id="__jar"></div>')
      expect(document).not.toContain('__reactRoot')
      // Zero specificity in the lowest layer: any project rule for body wins.
      expect(document).toContain('<style>@layer devjar{:where(body){margin:0}}</style>')
      expect(document).toMatch(/<pre id="__jarError" style="[^"]+" hidden><\/pre>/)
    } finally {
      await server?.close()
      await rm(projectRoot, { recursive: true, force: true })
    }
  })

  test('reports original module errors with a stack in the terminal', async () => {
    const projectRoot = await mkdtemp(join(tmpdir(), 'devjar-diagnostics-'))
    const errors = spyOn(console, 'error').mockImplementation(() => {})
    let server: Awaited<ReturnType<typeof startDevServer>> | undefined
    try {
      await mkdir(join(projectRoot, 'pages'))
      await writeFile(join(projectRoot, 'pages/index.tsx'), 'export default () => <div>')
      server = await startDevServer({ root: projectRoot, host: '127.0.0.1', port: 0, cdn: undefined, base: '/' })
      const response = await fetch(`http://${server.host}:${server.port}/_jar/module?path=pages%2Findex.tsx`)
      expect(response.status).toBe(500)
      const message = String(errors.mock.calls[0][0])
      expect(message).toContain('Unexpected token')
      expect(message).toContain('at ')
      expect(await response.text()).toContain(JSON.stringify(message))
    } finally {
      errors.mockRestore()
      await server?.close()
      await rm(projectRoot, { recursive: true, force: true })
    }
  })

  test('discovers root metadata images and reloads when they change', async () => {
    const projectRoot = await mkdtemp(join(tmpdir(), 'devjar-metadata-'))
    let server: Awaited<ReturnType<typeof startDevServer>> | undefined
    let reader: ReadableStreamDefaultReader<Uint8Array> | undefined
    try {
      await mkdir(join(projectRoot, 'pages'))
      await mkdir(join(projectRoot, 'public'))
      await writeFile(join(projectRoot, 'pages/index.tsx'), 'export default function Page() { return null }')
      const icons = ['ico', 'png', 'jpg', 'jpeg', 'svg', 'gif', 'webp'].map(ext => `icon.${ext}`)
      const images = ['png', 'jpg', 'jpeg', 'gif', 'webp'].map(ext => `opengraph-image.${ext}`)
      const media = [
        ['opengraph-video.mp4', 'og:video', 'video/mp4'],
        ['opengraph-video.webm', 'og:video', 'video/webm'],
        ['opengraph-audio.mp3', 'og:audio', 'audio/mpeg'],
        ['opengraph-audio.ogg', 'og:audio', 'audio/ogg'],
        ['opengraph-audio.wav', 'og:audio', 'audio/wav'],
      ]
      for (const filename of [...icons, ...images, ...media.map(([filename]) => filename)]) {
        await writeFile(join(projectRoot, filename), filename)
      }
      await writeFile(join(projectRoot, 'public/icon.svg'), 'public icon')
      await writeFile(join(projectRoot, 'opengraph-image.svg'), '<svg/>')
      await writeFile(join(projectRoot, 'icon.txt'), 'unsupported')
      await mkdir(join(projectRoot, 'opengraph-image.ico'))
      await writeFile(join(projectRoot, 'opengraph-video.mov'), 'unsupported')
      server = await startDevServer({ root: projectRoot, host: '127.0.0.1', port: 0, cdn: undefined, base: '/docs/' })
      const base = `http://${server.host}:${server.port}/docs`
      for (const route of ['/', '/nested/page']) {
        const document = await (await fetch(`${base}${route}`)).text()
        expect(document).toContain('<meta name="twitter:card" content="summary_large_image">')
        for (const filename of icons) expect(document).toContain(`rel="icon" href="/docs/${filename}"`)
        for (const filename of images) {
          expect(document).toContain(`property="og:image" content="http://localhost:3000/docs/${filename}"`)
          expect(document).toContain(`name="twitter:image" content="http://localhost:3000/docs/${filename}"`)
        }
        for (const [filename, property, type] of media) {
          expect(document).toContain(`<meta property="${property}" content="http://localhost:3000/docs/${filename}"><meta property="${property}:type" content="${type}">`)
        }
        expect(document).not.toContain('opengraph-image.svg')
        expect(document).not.toContain('icon.txt')
        expect(document).not.toContain('opengraph-image.ico')
        expect(document).not.toContain('opengraph-video.mov')
      }
      for (const filename of [...icons, ...images]) {
        const response = await fetch(`${base}/${filename}`)
        expect(response.headers.get('content-type')).toStartWith('image/')
        expect(await response.text()).toBe(filename)
      }
      const events = await fetch(`${base}/_jar/events`)
      reader = events.body!.getReader()
      await reader.read()
      await rm(join(projectRoot, 'icon.svg'))
      const change = await Promise.race([
        readChangeEvent(reader),
        new Promise<never>((_resolve, reject) => {
          setTimeout(() => reject(new Error('Timed out waiting for metadata reload')), 2_000)
        }),
      ])
      expect(change.reload).toBe(true)
      const document = await (await fetch(`${base}/`)).text()
      expect(document).not.toContain('href="/docs/icon.svg"')
    } finally {
      await reader?.cancel()
      await server?.close()
      await rm(projectRoot, { recursive: true, force: true })
    }
  })

  let server: Awaited<ReturnType<typeof startDevServer>> | undefined
  afterAll(async () => server?.close())

  test('serves pages, static APIs, public files, and runtime assets', async () => {
    server = await startDevServer({
      root,
      host: '127.0.0.1',
      port: 0,
      cdn: undefined,
      base: '/',
    })
    const base = `http://${server.host}:${server.port}`

    const shell = await fetch(`${base}/about`)
    expect(shell.status).toBe(200)
    expect(shell.headers.get('cross-origin-opener-policy')).toBeNull()
    expect(shell.headers.get('cross-origin-embedder-policy')).toBeNull()
    const shellSource = await shell.text()
    expect(shellSource).toContain('/_jar/client.js')
    expect(shellSource).toContain("import * as RefreshModule from 'react-refresh/runtime'")
    expect(shellSource).toContain('data-devjar-tailwind')
    expect(shellSource).toContain('https://esm.sh/@tailwindcss/browser@%5E4.1.0')
    expect(shellSource).toContain('Devjar could not start')
    expect(shellSource).toContain(`Devjar could not start:\\n\\n`)
    expect(shellSource).toContain('id="__jarError"')
    expect(shellSource).not.toContain('<iframe')
    expect(await (await fetch(`${base}/about`, { method: 'HEAD' })).text()).toBe('')
    const bootstrap = shellSource.match(/<script>\n([\s\S]+?)<\/script>/)?.[1]
    expect(bootstrap).toBeDefined()
    const overlay = { hidden: true, textContent: '' }
    const listeners: Record<string, (event: { message?: string; error?: Error; reason?: Error }) => void> = {}
    new Function('document', 'addEventListener', bootstrap!)(
      { getElementById: () => overlay },
      (type: string, listener: typeof listeners[string]) => { listeners[type] = listener },
    )
    for (const message of [
      'ResizeObserver loop completed with undelivered notifications.',
      'ResizeObserver loop limit exceeded',
    ]) {
      listeners.error({ message })
      expect(overlay.hidden).toBe(true)
      listeners.error({ message, error: new Error(message) })
      expect(overlay.hidden).toBe(false)
      expect(overlay.textContent).toContain(message)
      overlay.hidden = true
    }
    listeners.error({ message: 'App failed', error: new Error('App failed') })
    expect(overlay.hidden).toBe(false)
    expect(overlay.textContent).toContain('App failed')
    listeners.unhandledrejection({ reason: new Error('Async failed') })
    expect(overlay.textContent).toContain('Async failed')

    const routes = await (await fetch(`${base}/_jar/routes.json`)).json()
    expect(routes.routes['/about'].page).toBe('pages/about.tsx')
    const pageModule = await (await fetch(`${base}${routes.routes['/about'].module}`)).text()
    expect(pageModule).toContain('/_jar/module?path=components%2Fshell.tsx')
    expect(pageModule).toContain('/_jar/module?path=styles.css')
    expect(pageModule).toContain('https://esm.sh/react@19.2.0/jsx-dev-runtime?dev')
    expect(pageModule).toContain('__jarRegisterModule')
    expect(pageModule).toContain('__jarRefreshRuntime')
    const sharedModule = await (await fetch(`${base}/_jar/module?path=components%2Fshell.tsx`)).text()
    expect(sharedModule).not.toContain('ReactNode')
    const client = await (await fetch(`${base}/_jar/client.js`)).text()
    await init()
    expect(() => parse(client)).not.toThrow()
    expect(client).toContain('/_jar/routes.json')
    expect(client).toContain('modulepreload')
    expect(client).toContain('pointerover')
    expect(client).not.toContain('/_jar/project')
    expect(client).not.toContain('linkModules')
    expect(client).not.toContain('createElement("iframe")')
    expect(client).not.toContain('@tailwindcss/browser')
    expect(client).toContain('.liveReload')
    expect(client).toContain('popstate')
    expect(client).toContain('history.pushState')
    expect(client).not.toContain('document.title = entry.page')

    const json = await fetch(`${base}/api/status.json`)
    expect(json.headers.get('content-type')).toContain('application/json')
    expect(await json.json()).toEqual({ ok: true })

    expect(await (await fetch(`${base}/api/message.txt`)).text()).toContain('Hello from Devjar')
    expect(await (await fetch(`${base}/hello.txt`)).text()).toContain('This file is public')
    expect((await fetch(`${base}/api/blocked.js`)).status).toBe(404)
    expect((await fetch(`${base}/api/status.json`, { method: 'POST' })).status).toBe(405)

    const transformAssetsResponse = await fetch(`${base}/_jar/transform-assets.json`)
    expect(transformAssetsResponse.headers.get('cache-control')).toBe('no-store')
    const transformAssets = await transformAssetsResponse.json()
    expect(transformAssets.worker).toMatch(/^assets\/transform-worker-[a-z0-9]+\.js$/)
    expect(transformAssets.wasm).toMatch(/^assets\/transform-[a-z0-9]+\.wasm$/)
    const worker = await fetch(`${base}/_jar/${transformAssets.worker}`)
    expect(worker.headers.get('content-type')).toContain('text/javascript')
    expect(worker.headers.get('cross-origin-embedder-policy')).toBeNull()
    expect(worker.headers.get('cache-control')).toBe('public, max-age=31536000, immutable')
    const binding = await fetch(`${base}/_jar/${transformAssets.binding}`)
    expect(binding.status).toBe(200)
    expect(binding.headers.get('content-type')).toContain('text/javascript')
    const wasm = await fetch(`${base}/_jar/${transformAssets.wasm}`)
    expect(wasm.headers.get('content-type')).toBe('application/wasm')

    await server.close()
    await expect(server.close()).resolves.toBeUndefined()
  })

  test('sends a precise update for a changed refresh boundary', async () => {
    const projectRoot = await mkdtemp(join(tmpdir(), 'devjar-hmr-'))
    await mkdir(join(projectRoot, 'pages'))
    await mkdir(join(projectRoot, 'components'))
    await writeFile(join(projectRoot, 'components/icon.svg'), '<svg><title>Icon</title></svg>')
    await writeFile(join(projectRoot, 'styles.css'), `.hero { background: url('./components/icon.svg'); }`)
    await writeFile(
      join(projectRoot, 'pages/index.tsx'),
      `import { Card } from '../components/card'
import icon from '../components/icon.svg'
import '../styles.css'
export default function Page() { return <><img className="hero" src={icon} /><Card /></> }`,
    )
    const cardPath = join(projectRoot, 'components/card.tsx')
    await writeFile(cardPath, `export function Card() { return <p>one</p> }`)

    const hmrServer = await startDevServer({
      root: projectRoot,
      host: '127.0.0.1',
      port: 0,
      cdn: undefined,
      base: '/',
    })
    const base = `http://${hmrServer.host}:${hmrServer.port}`
    let reader: ReadableStreamDefaultReader<Uint8Array> | undefined
    try {
      await new Promise(resolvePromise => setTimeout(resolvePromise, 100))
      const routes = await (await fetch(`${base}/_jar/routes.json`)).json()
      const pageModule = await (await fetch(`${base}${routes.routes['/'].module}`)).text()
      const cardModuleUrl = pageModule.match(/\/_jar\/module\?path=components%2Fcard\.tsx/)?.[0]
      const assetModuleUrl = pageModule.match(/\/_jar\/module\?path=components%2Ficon\.svg/)?.[0]
      const cssModuleUrl = pageModule.match(/\/_jar\/module\?path=styles\.css/)?.[0]
      expect(cardModuleUrl).toBeDefined()
      expect(assetModuleUrl).toBeDefined()
      expect(cssModuleUrl).toBeDefined()
      const cardModule = await (await fetch(`${base}${cardModuleUrl}`)).text()
      expect(cardModule).toContain('__jarRegisterModule')
      const assetModule = await (await fetch(`${base}${assetModuleUrl}`)).text()
      const assetUrl = assetModule.match(/"(\/_jar\/asset\?path=components%2Ficon\.svg&v=[a-f0-9]{10})"/)?.[1]
      expect(assetUrl).toBeDefined()
      const asset = await fetch(`${base}${assetUrl}`)
      expect(asset.headers.get('content-type')).toContain('image/svg+xml')
      expect(asset.headers.get('cache-control')).toBe('no-store')
      expect(await asset.text()).toContain('<title>Icon</title>')
      const cssModule = await (await fetch(`${base}${cssModuleUrl}`)).text()
      expect(cssModule).toContain('/_jar/asset?path=components%2Ficon.svg')

      const eventResponse = await fetch(`${base}/_jar/events`)
      reader = eventResponse.body!.getReader()
      await reader.read()
      await writeFile(cardPath, `export function Card() { return <p>two</p> }`)
      const change = await Promise.race([
        readChangeEvent(reader),
        new Promise<never>((_resolve, reject) => {
          setTimeout(() => reject(new Error('Timed out waiting for HMR update')), 2_000)
        }),
      ])
      const { timestamp, ...changeWithoutTimestamp } = change
      expect(timestamp).toBeNumber()
      expect(changeWithoutTimestamp).toEqual({
        revision: routes.revision + 1,
        reload: false,
        routes: false,
        updates: [{
          path: 'components/card.tsx',
          type: 'refresh',
          url: '/_jar/module?path=components%2Fcard.tsx&v=1',
        }],
      })

      await writeFile(join(projectRoot, 'components/icon.svg'), '<svg><title>Updated</title></svg>')
      const assetChange = await Promise.race([
        readChangeEvent(reader),
        new Promise<never>((_resolve, reject) => {
          setTimeout(() => reject(new Error('Timed out waiting for asset HMR update')), 2_000)
        }),
      ])
      const { timestamp: assetTimestamp, ...assetChangeWithoutTimestamp } = assetChange
      expect(assetTimestamp).toBeNumber()
      expect(assetChangeWithoutTimestamp).toEqual({
        revision: routes.revision + 2,
        reload: false,
        routes: false,
        updates: [
          {
            path: 'styles.css',
            type: 'css',
            url: '/_jar/module?path=styles.css&v=1',
          },
          {
            path: 'pages/index.tsx',
            type: 'refresh',
            url: '/_jar/module?path=pages%2Findex.tsx&v=1',
          },
        ],
      })

      const replacementPath = join(projectRoot, 'components/card.next.tsx')
      await writeFile(replacementPath, `export function Card() { return <p>three</p> }`)
      await rename(replacementPath, cardPath)
      const replacementChange = await Promise.race([
        readChangeEvent(reader),
        new Promise<never>((_resolve, reject) => {
          setTimeout(() => reject(new Error('Timed out waiting for atomic-save HMR update')), 2_000)
        }),
      ])
      expect(replacementChange.reload).toBe(false)
      expect(replacementChange.updates.map(update => update.path)).toContain('components/card.tsx')

      await rm(cardPath)
      const deletionChange = await Promise.race([
        readChangeEvent(reader),
        new Promise<never>((_resolve, reject) => {
          setTimeout(() => reject(new Error('Timed out waiting for deleted-module HMR update')), 2_000)
        }),
      ])
      expect(deletionChange.reload).toBe(true)
    } finally {
      await reader?.cancel()
      await hmrServer.close()
      await rm(projectRoot, { recursive: true, force: true })
    }
  })
})

test('a build is named after its sources and dependencies', async () => {
  const root = await mkdtemp(join(tmpdir(), 'devjar-build-id-'))
  try {
    await writeFile(join(root, 'page.tsx'), 'export default () => null')
    await writeFile(join(root, 'notes.md'), 'Notes')
    const options = { root, projectPaths: ['page.tsx', 'notes.md?devjar-text'], base: '/', vendorRevision: 'a', runtime: Buffer.from('client') }
    const first = await buildId(options)
    expect(await buildId({ ...options, projectPaths: [...options.projectPaths].reverse() })).toBe(first)
    expect(await buildId({ ...options, vendorRevision: 'b' })).not.toBe(first)
    await writeFile(join(root, 'notes.md'), 'Changed notes')
    expect(await buildId(options)).not.toBe(first)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

describe('production build', () => {
  let projectRoot = ''
  let buildRoot = ''
  let cdn: ReturnType<typeof createHttpServer> | undefined
  let server: Awaited<ReturnType<typeof startBuiltServer>> | undefined

  beforeAll(async () => {
    cdn = createHttpServer((request, response) => {
      response.writeHead(200, { 'Content-Type': 'text/javascript' })
      response.end(testCdnModule(new URL(request.url || '/', 'http://localhost').pathname))
    })
    await new Promise<void>((resolvePromise, reject) => {
      cdn!.once('error', reject)
      cdn!.listen(0, '127.0.0.1', resolvePromise)
    })
    const address = cdn.address() as import('node:net').AddressInfo
    projectRoot = await mkdtemp(join(tmpdir(), 'devjar-build-'))
    await cp(dashboardRoot, projectRoot, { recursive: true })
    await writeFile(join(projectRoot, 'icon.svg'), '<svg/>')
    await writeFile(join(projectRoot, 'opengraph-image.jpg'), 'social image')
    const result = await buildProject({
      root: projectRoot,
      outDir: 'dist',
      cdn: `http://127.0.0.1:${address.port}`,
      prerender: false,
      exclude: [],
      base: '/preview/',
    })
    buildRoot = result.outDir
  })

  afterAll(async () => {
    await server?.close()
    if (cdn) await new Promise<void>(resolvePromise => cdn!.close(() => resolvePromise()))
    if (projectRoot) await rm(projectRoot, { recursive: true, force: true })
  })

  test('omits the unused Devjar runtime while writing the static site', async () => {
    const manifest = JSON.parse(await readFile(join(buildRoot, 'manifest.json'), 'utf8'))
    expect(Object.keys(manifest.routes).sort()).toEqual(['/', '/404', '/projects', '/settings'])
    expect(manifest.version).toBe(4)
    expect(manifest.base).toBe('/preview/')
    expect(manifest.liveReload).toBe(false)
    expect(manifest.routes['/'].module).toMatch(/^\/preview\/_jar\/modules\/.+\.js$/)
    const assetFiles = await readdir(join(buildRoot, '_jar/assets'))
    const clientAssets = assetFiles.filter(file => /^client-[a-f0-9]{10}\.js$/.test(file))
    expect(clientAssets).toHaveLength(1)
    const clientAsset = clientAssets[0]
    expect(await readFile(join(buildRoot, '_jar/assets', clientAsset), 'utf8'))
      .toContain('_jar/routes.json')
    expect(await readFile(join(buildRoot, '_jar/routes.json'), 'utf8')).toBe(JSON.stringify(manifest))
    const entryModule = await readFile(
      join(buildRoot, withoutBase(manifest.base, manifest.routes['/'].module)!),
      'utf8',
    )
    expect(entryModule).toMatch(/\/preview\/_jar\/vendor\/[a-f0-9]{12}\/[a-f0-9]{12}\.js/)
    expect(entryModule).not.toContain('http://')
    expect(entryModule).not.toContain('https://')
    expect(entryModule).not.toContain('jsx-dev-runtime')
    expect(entryModule).not.toContain('?dev')
    expect(entryModule).not.toContain('__jarRegisterModule')
    const builtHtml = await readFile(join(buildRoot, 'index.html'), 'utf8')
    expect(builtHtml).toContain('<title data-devjar-default>Devjar</title>')
    expect(builtHtml).toContain(`<link rel="modulepreload" href="${manifest.routes['/'].module}">`)
    expect(builtHtml).not.toContain(`<link rel="modulepreload" href="${manifest.routes['/projects'].module}">`)
    expect(builtHtml).toContain('<meta name="devjar-base" content="/preview/">')
    expect(builtHtml).toContain('<meta name="twitter:card" content="summary_large_image">')
    expect(builtHtml).toContain('<meta name="twitter:image" content="http://localhost:3000/preview/opengraph-image.jpg">')
    expect(builtHtml).toContain(`src="/preview/_jar/assets/${clientAsset}"`)
    expect(builtHtml).toMatch(/<link data-devjar-tailwind rel="stylesheet" href="\/preview\/_jar\/assets\/tailwind-[a-f0-9]{10}\.css">/)
    expect(builtHtml).not.toContain('<script data-devjar-tailwind')
    expect(builtHtml).not.toContain('react-refresh')
    expect(builtHtml).not.toContain('jsx-dev-runtime')
    expect(builtHtml).not.toContain('?dev')
    expect(builtHtml).not.toContain('/_jar/runtime.js')
    expect(builtHtml).not.toContain('es-module-lexer')
    const runtimeFiles = await readdir(join(buildRoot, '_jar'))
    expect(runtimeFiles).toContain('vendor')
    expect(runtimeFiles).not.toContain('runtime.js')
    expect(runtimeFiles.some(file => /^runtime-[a-f0-9]{10}\.js$/.test(file))).toBe(false)
    expect(runtimeFiles).not.toContain('transform-assets.json')
    expect(assetFiles).toHaveLength(3)
    // Project CSS ships as a hashed file; its module links the file instead of embedding the CSS.
    const stylesAsset = assetFiles.find(file => /^styles-[a-f0-9]{10}\.css$/.test(file))!
    expect(await readFile(join(buildRoot, '_jar/assets', stylesAsset), 'utf8')).toContain('accent-color: #84cc16')
    const [build] = await readdir(join(buildRoot, '_jar/modules'))
    const stylesModule = await readFile(join(buildRoot, '_jar/modules', build, `${Buffer.from('styles.css').toString('base64url')}.js`), 'utf8')
    expect(stylesModule).toContain(`/preview/_jar/assets/${stylesAsset}`)
    expect(stylesModule).not.toContain('accent-color')
    const tailwindAsset = assetFiles.find(file => /^tailwind-[a-f0-9]{10}\.css$/.test(file))
    expect(tailwindAsset).toBeDefined()
    const tailwindCss = await readFile(join(buildRoot, '_jar/assets', tailwindAsset!), 'utf8')
    expect(tailwindCss).toContain('hover:bg-white')
    expect(tailwindCss).toContain('shadow-[3px_3px_0_#1c1917]')
    expect(await readFile(join(buildRoot, 'api/projects.json'), 'utf8')).toContain('Mobile refresh')
    expect(await readFile(join(buildRoot, 'mark.svg'), 'utf8')).toContain('<svg')
    for (const page of ['index.html', 'projects/index.html', '404.html']) {
      const document = await readFile(join(buildRoot, page), 'utf8')
      expect(document).toContain('<link rel="icon" href="/preview/icon.svg" type="image/svg+xml">')
      expect(document).toContain('<meta property="og:image" content="http://localhost:3000/preview/opengraph-image.jpg">')
    }
    expect(await readFile(join(buildRoot, 'icon.svg'), 'utf8')).toBe('<svg/>')
    expect(await readFile(join(buildRoot, 'opengraph-image.jpg'), 'utf8')).toBe('social image')
  })

  test('refuses to clean an output directory outside the project', async () => {
    await expect(buildProject({
      root: projectRoot,
      outDir: '../outside',
      cdn: undefined,
      prerender: false,
      exclude: [],
      base: '/',
    })).rejects.toThrow(
      'The build output must be a directory inside the project root',
    )
  })

  test('serves prebuilt projects without development events', async () => {
    server = await startBuiltServer({ root: buildRoot, host: '127.0.0.1', port: 0 })
    const origin = `http://${server.host}:${server.port}`
    expect(server.base).toBe('/preview/')
    expect(server.devjarRuntime).toBe(false)
    const outside = await fetch(origin)
    expect(outside.status).toBe(404)
    await outside.text()
    const document = await fetch(`${origin}/preview/`)
    expect(document.headers.get('cross-origin-opener-policy')).toBeNull()
    expect(document.headers.get('cross-origin-embedder-policy')).toBeNull()
    await document.text()

    const shell = await (await fetch(`${origin}/preview/projects`)).text()
    expect(shell).toMatch(/\/preview\/_jar\/vendor\/[a-f0-9]{12}\/[a-f0-9]{12}\.js/)
    expect(shell).not.toContain('/_jar/events')
    expect(shell).not.toContain('https://')
    expect(shell).not.toContain('?dev')
    const clientPath = shell.match(/\/preview\/_jar\/assets\/client-[a-f0-9]{10}\.js/)![0]
    const clientModule = await fetch(`${origin}${clientPath}`)
    expect(clientModule.status).toBe(200)
    expect(clientModule.headers.get('cache-control')).toBe('public, max-age=31536000, immutable')
    await clientModule.arrayBuffer()
    const vendorPath = shell.match(/\/preview\/_jar\/vendor\/[a-f0-9]{12}\/[a-f0-9]{12}\.js/)![0]
    const vendorModule = await fetch(`${origin}${vendorPath}`)
    expect(vendorModule.status).toBe(200)
    expect(vendorModule.headers.get('cache-control')).toBe('public, max-age=31536000, immutable')
    await vendorModule.arrayBuffer()
    const routes = await (await fetch(`${origin}/preview/_jar/routes.json`)).json()
    expect(routes.routes['/projects'].page).toBe('pages/projects.tsx')
    expect(routes.liveReload).toBe(false)
    expect(routes.notFound.page).toBe('pages/404.tsx')
    const projectModule = await fetch(`${origin}${routes.routes['/projects'].module}`)
    expect(projectModule.status).toBe(200)
    expect(projectModule.headers.get('content-type')).toContain('text/javascript')
    await projectModule.arrayBuffer()
    const transformAssetsResponse = await fetch(`${origin}/preview/_jar/transform-assets.json`)
    expect(transformAssetsResponse.status).toBe(404)
    await transformAssetsResponse.text()
    const eventsResponse = await fetch(`${origin}/preview/_jar/events`)
    expect(eventsResponse.status).toBe(404)
    await eventsResponse.text()
    expect(await (await fetch(`${origin}/preview/api/projects.json`)).json()).toHaveLength(4)
    expect(await (await fetch(`${origin}/preview/mark.svg`)).text()).toContain('<svg')

    // Finish every streamed response before testing graceful shutdown.
    await server.close()
  })
})

describe('static export', () => {
  test('writes rendered page content and styles into route HTML', async () => {
    const cdn = createHttpServer((request, response) => {
      response.writeHead(200, { 'Content-Type': 'text/javascript' })
      response.end(testCdnModule(new URL(request.url || '/', 'http://localhost').pathname))
    })
    await new Promise<void>((resolvePromise, reject) => {
      cdn.once('error', reject)
      cdn.listen(0, '127.0.0.1', resolvePromise)
    })
    const address = cdn.address() as import('node:net').AddressInfo
    const projectRoot = await mkdtemp(join(tmpdir(), 'devjar-static-export-'))
    const stdout = spyOn(process.stdout, 'write')
    const stderr = spyOn(process.stderr, 'write')
    try {
      await mkdir(join(projectRoot, 'pages'))
      await mkdir(join(projectRoot, 'pages/guides'))
      await mkdir(join(projectRoot, 'assets'))
      await mkdir(join(projectRoot, 'components'))
      await writeFile(join(projectRoot, 'package.json'), JSON.stringify({
        dependencies: { react: '19.2.0', 'react-dom': '19.2.0' },
      }))
      await writeFile(
        join(projectRoot, 'pages/index.tsx'),
        `import '../styles.css'
import { Message } from '../components/message'
import logo from '../assets/logo.svg'
import note from '../notes.md' with { type: 'text' }
import { DevJar } from 'devjar'
export default function Page() {
  console.log('prerender stdout', process.env['NODE_ENV'])
  console.warn('prerender stderr')
  return <>
    <title>Static title</title>
    <meta name="description" content="Static description" />
    <main className="page"><h1>Static now</h1><Message /><p>{note}</p><img src={logo} alt="Logo" /><DevJar files={{ 'pages/index.jsx': 'export default function Page() {}' }} /></main>
  </>
}`,
      )
      await writeFile(
        join(projectRoot, 'pages/guides/about.tsx'),
        `export default function About() { return <><title>About title</title><h1>About statically rendered</h1></> }`,
      )
      await writeFile(
        join(projectRoot, 'pages/404.tsx'),
        `export default function NotFound() { return <h1>Static not found</h1> }`,
      )
      await writeFile(
        join(projectRoot, 'styles.css'),
        `.page { color: black; background-image: url('./assets/background.png'); }
@font-face { font-family: Body; src: url("./assets/body.woff2?#iefix") format("woff2"); }`,
      )
      await writeFile(join(projectRoot, 'components/message.tsx'),
        `import note from '../notes.md' with { type: 'text' }
export function Message() { return <aside>{note}</aside> }`)
      await writeFile(join(projectRoot, 'icon.png'), 'icon')
      await writeFile(join(projectRoot, 'opengraph-image.png'), 'og')
      await writeFile(join(projectRoot, 'notes.md'), 'Text imported at build time')
      await writeFile(join(projectRoot, 'assets/logo.svg'), '<svg><circle r="4" /></svg>')
      await writeFile(join(projectRoot, 'assets/background.png'), Buffer.from('background'))
      await writeFile(join(projectRoot, 'assets/body.woff2'), Buffer.from('font'))

      const result = await buildProject({
        root: projectRoot,
        outDir: 'dist',
        cdn: `http://127.0.0.1:${address.port}`,
        prerender: true,
        exclude: [],
        base: '/',
      })
      expect(stdout.mock.calls.map(call => String(call[0])).join('')).toContain('prerender stdout production')
      expect(stderr.mock.calls.map(call => String(call[0])).join('')).toContain('prerender stderr')
      expect(result.devjarRuntime).toBe(true)
      const document = await readFile(join(result.outDir, 'index.html'), 'utf8')
      expect(document).toContain('<p>Text imported at build time</p>')
      expect(document).not.toContain('__jarError')
      expect(document).not.toContain('devjar-error')
      expect(document).toContain('<head><meta charset="utf-8"')
      expect(document).toContain('<title>Static title</title><meta name="description" content="Static description">')
      expect(document).not.toContain('<div id="__jar"><title>')
      expect(document).toContain('<main class="page"><h1>Static now</h1>')
      expect(document).toMatch(/<img src="\/_jar\/assets\/logo-[a-f0-9]{10}\.svg" alt="Logo"/)
      expect(document).toContain('<iframe')
      // Route CSS is linked as a hashed file instead of being inlined in every page.
      expect(document).not.toContain('<style data-devjar-static')
      const stylesheet = /<link rel="stylesheet" href="(\/_jar\/assets\/styles-[a-f0-9]{10}\.css)" data-devjar-css="styles.css">/.exec(document)!
      const css = await readFile(join(result.outDir, stylesheet[1]), 'utf8')
      expect(css).toMatch(/background-image: url\('\/_jar\/assets\/background-[a-f0-9]{10}\.png'\)/)
      expect(css).toMatch(/src: url\("\/_jar\/assets\/body-[a-f0-9]{10}\.woff2\?#iefix"\)/)
      expect(document).toContain('<div id="__jar"><main class="page">')
      const aboutDocument = await readFile(join(result.outDir, 'guides/about/index.html'), 'utf8')
      const preloads = (html: string) => [...html.split('</head>')[0].matchAll(/<link rel="modulepreload" href="([^"]+)">/g)]
        .map(match => match[1])
      // Each page carries the routes of its own build, so it never imports a newer deployment's modules
      const embeddedRoutes = (html: string) => JSON.parse(/<script type="application\/json" id="__jarRoutes">(.*?)<\/script>/.exec(html)![1])
      const routes = embeddedRoutes(document)
      expect(routes).toEqual(JSON.parse(await readFile(join(result.outDir, '_jar/routes.json'), 'utf8')))
      expect(embeddedRoutes(aboutDocument)).toEqual(routes)
      const build = /^\/_jar\/modules\/([a-f0-9]{12})\//.exec(routes.routes['/'].module)![1]
      const expectedModules = [
        'pages/index.tsx', 'components/message.tsx', 'styles.css',
        'assets/logo.svg', 'notes.md?devjar-text', 'assets/background.png', 'assets/body.woff2',
      ].map(path => builtModuleUrl(path, '/', build))
      expect(preloads(document).sort()).toEqual(expectedModules.sort())
      expect(preloads(aboutDocument)).toEqual([builtModuleUrl('pages/guides/about.tsx', '/', build)])
      for (const url of preloads(document)) {
        expect(await readFile(join(result.outDir, url), 'utf8')).not.toBe('')
      }
      expect(aboutDocument).toContain('<title>About title</title>')
      expect(aboutDocument).toContain('<h1>About statically rendered</h1>')
      const notFoundDocument = await readFile(join(result.outDir, '404.html'), 'utf8')
      expect(notFoundDocument).toContain('<title data-devjar-default>Devjar</title>')
      expect(notFoundDocument).toContain('<h1>Static not found</h1>')
      for (const page of [document, aboutDocument, notFoundDocument]) {
        expect(page).toContain('<meta name="twitter:card" content="summary_large_image">')
        expect(page).toContain('<link rel="icon" href="/icon.png" type="image/png">')
        expect(page).toContain('<meta property="og:image" content="http://localhost:3000/opengraph-image.png">')
        expect(page).toContain('<meta name="twitter:image" content="http://localhost:3000/opengraph-image.png">')
      }
      expect(await readFile(join(result.outDir, '404/index.html'), 'utf8'))
        .toContain('<h1>Static not found</h1>')
      const clientAsset = document.match(/\/_jar\/assets\/(client-[a-f0-9]{10}\.js)/)![1]
      expect(await readFile(join(result.outDir, '_jar/assets', clientAsset), 'utf8'))
        .toContain('hydrateRoot')
      const runtimePath = document.match(/\/_jar\/(runtime-[a-f0-9]{10}\.js)/)!
      const runtime = await readFile(join(result.outDir, '_jar', runtimePath[1]), 'utf8')
      expect(Buffer.byteLength(runtime)).toBeLessThan(20_000)
      expect(runtime).not.toContain('sourceMappingURL')
      const runtimeFiles = await readdir(join(result.outDir, '_jar'))
      expect(runtimeFiles.filter(file => /^runtime-[a-f0-9]{10}\.js$/.test(file)))
        .toEqual([runtimePath[1]])
      const manifest = JSON.parse(await readFile(join(result.outDir, 'manifest.json'), 'utf8'))
      const pageModule = await readFile(join(result.outDir, manifest.routes['/'].module), 'utf8')
      expect(pageModule).toContain(runtimePath[0])
      expect(pageModule).not.toContain('/_jar/runtime.js')
      expect(pageModule).not.toContain(`${address.port}/devjar`)
      const assetFiles = await readdir(join(result.outDir, '_jar/assets'))
      expect(assetFiles.some(file => /^logo-[a-f0-9]{10}\.svg$/.test(file))).toBe(true)
      expect(assetFiles.some(file => /^background-[a-f0-9]{10}\.png$/.test(file))).toBe(true)
      expect(assetFiles.some(file => /^body-[a-f0-9]{10}\.woff2$/.test(file))).toBe(true)
      const transformAssets = JSON.parse(
        await readFile(join(result.outDir, '_jar/transform-assets.json'), 'utf8'),
      )
      expect(Object.values(transformAssets)).toHaveLength(3)
      const builtServer = await startBuiltServer({
        root: result.outDir,
        host: '127.0.0.1',
        port: 0,
      })
      try {
        expect(builtServer.devjarRuntime).toBe(true)
        const response = await fetch(`http://${builtServer.host}:${builtServer.port}`)
        expect(response.headers.get('cross-origin-opener-policy')).toBeNull()
        expect(response.headers.get('cross-origin-embedder-policy')).toBeNull()
        const runtimeResponse = await fetch(
          `http://${builtServer.host}:${builtServer.port}${runtimePath[0]}`,
        )
        expect(runtimeResponse.headers.get('cache-control'))
          .toBe('public, max-age=31536000, immutable')
      } finally {
        await builtServer.close()
      }
    } finally {
      stdout.mockRestore()
      stderr.mockRestore()
      await new Promise<void>(resolvePromise => cdn.close(() => resolvePromise()))
      await rm(projectRoot, { recursive: true, force: true })
    }
  }, 15_000)
})

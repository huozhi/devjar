import { expect, spyOn, test } from 'bun:test'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { testCdnModule } from '../scripts/test-cdn'
import { buildProject } from '../src/cli/index'
import { linkModules } from '../src/client/core'
import { googleFont } from '../src/shared/google-font'

const specifier = 'devjar/font/google/Playfair+Display?weight=400..700&subset=latin'

test('embedded previews register fonts without resolving an npm package', async () => {
  const files = { 'pages/index.jsx': `import '${specifier}'` }
  const linked = await linkModules(files, name => 'https://example.test/' + name, files)
  const code = decodeURIComponent(linked.files['@pages/index.jsx'])
  expect(code).toContain('fonts.googleapis.com/css2?display=swap&family=Playfair+Display:wght@400..700')
  expect(code).toContain('--font-playfair-display')
})

test('rejects invalid font imports before requesting styles', () => {
  for (const suffix of ['A/B', 'A?weight=700..400', 'A?subset=latin&foo=1', 'A?weight=0']) {
    expect(() => googleFont('devjar/font/google/' + suffix)).toThrow('Invalid Google Font')
  }
})

test('exports a shared font once and only links it on importing routes', async () => {
  const root = await mkdtemp(join(tmpdir(), 'devjar-font-'))
  const cdn = Bun.serve({
    hostname: '127.0.0.1', port: 0,
    fetch: request => new Response(testCdnModule(new URL(request.url).pathname), {
      headers: { 'Content-Type': 'text/javascript' },
    }),
  })
  const original = globalThis.fetch
  const requests: string[] = []
  const mock = spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
    const url = String(input)
    if (url.startsWith(cdn.url.origin)) return original(input, init)
    requests.push(url)
    if (url.startsWith('https://fonts.googleapis.com/')) return new Response(`
/* greek */
@font-face { font-family: 'Playfair Display'; src: url(https://fonts.gstatic.com/s/greek.woff2); }
/* latin */
@font-face { font-family: 'Playfair Display'; src: url(https://fonts.gstatic.com/s/latin.woff2); unicode-range: U+0000-00FF; }`)
    return new Response('wOF2fixture')
  })
  try {
    await mkdir(join(root, 'pages'))
    await writeFile(join(root, 'pages/index.tsx'), `import font from '${specifier}'
export default function Page() { return <p className={font.className}>{font.variable}</p> }`)
    await writeFile(join(root, 'pages/other.tsx'), `import '${specifier}'
export default function Page() { return null }`)
    await writeFile(join(root, 'pages/plain.tsx'), 'export default function Page() { return null }')
    const { outDir } = await buildProject({
      root, base: '/site/', outDir: 'dist', cdn: cdn.url.origin, exclude: [], prerender: true,
    })
    expect(requests).toEqual([
      'https://fonts.googleapis.com/css2?display=swap&family=Playfair+Display:wght@400..700',
      'https://fonts.gstatic.com/s/latin.woff2',
    ])
    const html = await readFile(join(outDir, 'index.html'), 'utf8')
    expect(html).toContain('<p class="dj-font-playfair-display">--font-playfair-display</p>')
    const href = html.match(/href="(\/site\/_jar\/assets\/[^"]+\.css)"/)![1]
    const preload = html.match(/as="font"[^>]+href="(\/site\/_jar\/assets\/[^"]+\.woff2)"/)![1]
    const css = await readFile(join(outDir, href.slice(6)), 'utf8')
    expect(css).toContain(preload)
    expect(css).toContain('unicode-range: U+0000-00FF')
    expect(css).not.toContain('fonts.gstatic.com')
    expect(await readFile(join(outDir, preload.slice(6)), 'utf8')).toBe('wOF2fixture')
    expect(await readFile(join(outDir, 'other/index.html'), 'utf8')).toContain(href)
    expect(await readFile(join(outDir, 'plain/index.html'), 'utf8')).not.toContain(href)
  } finally {
    mock.mockRestore()
    await cdn.stop(true)
    await rm(root, { recursive: true, force: true })
  }
})

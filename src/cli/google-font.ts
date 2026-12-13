import { googleFont } from '../shared/google-font'
import { builtAssetUrl, linkedCssModule, staticAssetName } from './modules'

async function download(url: string) {
  const response = await fetch(url, {
    redirect: 'error',
    signal: AbortSignal.timeout(30000),
    // Google selects the font format from the browser version.
    headers: { 'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36' },
  })
  if (!response.ok) throw new Error(`Unable to download ${url}: HTTP ${response.status}`)
  return response
}

export async function buildGoogleFonts(imports: Map<string, Set<string>>, base: string) {
  const assets = new Map<string, Buffer>()
  const modules = new Map<string, { code: string, href: string, preload: string | undefined, files: Set<string> }>()
  const styles = new Map<string, string>()
  const urls = new Map<string, Promise<string>>()
  function asset(name: string, contents: Buffer) {
    assets.set(staticAssetName(name, contents), contents)
    return builtAssetUrl(name, contents, base)
  }
  async function downloadFont(url: string, slug: string) {
    const contents = Buffer.from(await (await download(url)).arrayBuffer())
    if (contents.toString('ascii', 0, 4) !== 'wOF2') throw new Error(`Invalid WOFF2 font: ${url}`)
    return asset(slug + '.woff2', contents)
  }
  for (const [specifier, files] of imports) {
    const font = googleFont(specifier)
    const source = styles.get(font.url) ?? await (await download(font.url)).text()
    styles.set(font.url, source)
    const faces = [...source.matchAll(/(?:\/\*\s*([^*]+?)\s*\*\/\s*)?@font-face\s*\{[^}]*\}/g)]
      .filter(match => !font.subset || match[1] === font.subset)
    if (!faces.length) throw new Error(`No matching Google Font faces for ${specifier}`)
    const css = [font.css]
    const resources = new Set<string>()
    async function localize(face: string) {
      const match = /url\((https:\/\/fonts\.gstatic\.com\/s\/[\w./-]+\.woff2)\)/.exec(face)
      if (!match || /url\(|@import/i.test(face.replace(match[0], ''))) {
        throw new Error(`Expected a Google Fonts WOFF2 source for ${specifier}`)
      }
      const url = match[1]
      const pending = urls.get(url) ?? downloadFont(url, font.slug)
      urls.set(url, pending)
      const href = await pending
      resources.add(href)
      return face.replace(match[0], () => 'url(' + JSON.stringify(href) + ')')
    }
    // CJK families can contain hundreds of unicode-range shards.
    for (let i = 0; i < faces.length; i += 6) {
      css.push(...await Promise.all(faces.slice(i, i + 6).map(([face]) => localize(face))))
    }
    const href = asset(font.slug + '.css', Buffer.from(css.join('\n')))
    const preload = font.subset && resources.size === 1 ? [...resources][0] : undefined
    modules.set(specifier, { code: linkedCssModule(href, specifier, font.code), href, preload, files })
  }
  return { modules, assets }
}

import { randomUUID } from 'node:crypto'
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { dirname, extname, join } from 'node:path'
import { contentTypes } from './content-types'
import { escapeHtml, markdownDocument, type MarkdownPage } from './markdown'
import { markdownStylesRoot, type MarkdownTheme } from './markdown-theme'
import { mathAssetsRoot } from './math'
import { compileProjectModule, moduleAssetName } from './modules'
import type { PrerenderedRoute } from './prerender'
import type { VendoredModules } from './vendor'

export function inlineAsset(path: string, contents: Buffer) {
  const type = contentTypes[extname(path).toLowerCase()] || 'application/octet-stream'
  return `data:${type};base64,${contents.toString('base64')}`
}

export async function writeStandalone(output: string, document: string) {
  await mkdir(dirname(output), { recursive: true })
  const temp = output + '.' + randomUUID()
  try {
    await writeFile(temp, document)
    await rename(temp, output)
  } finally {
    await rm(temp, { force: true })
  }
}

export async function standaloneMarkdown(page: MarkdownPage, theme: MarkdownTheme) {
  const styles = new Map<string, string>()
  for (const file of ['base.css', theme + '.css', 'print.css']) {
    styles.set('/_jar/markdown/' + file, await readFile(join(markdownStylesRoot(), file), 'utf8'))
  }
  if (page.hasMath) {
    const root = mathAssetsRoot()
    let css = await readFile(join(root, 'katex.min.css'), 'utf8')
    for (const [, file] of css.matchAll(/url\(["']?(fonts\/[\w.-]+)["']?\)/g)) {
      css = css.split(file).join(inlineAsset(file, await readFile(join(root, file))))
    }
    styles.set('/_jar/math/katex.min.css', css)
  }
  const html = markdownDocument(page, { base: '/', theme, liveReload: false, metadataHead: '' })
  return html.replace(/href="(\/_jar\/(?:markdown|math)\/[^"]+)"/g, (match, path) => {
    const css = styles.get(path)
    return css === undefined ? match : `href="${inlineAsset(path, Buffer.from(css))}"`
  })
}

export async function standaloneReact(options: {
  root: string
  entry: string
  projectPaths: Set<string>
  vendored: VendoredModules
  resolveModule: (name: string) => string
  rendered: PrerenderedRoute
  tailwindCss: Buffer | undefined
  baseStyles: string
}) {
  const { root, projectPaths, rendered, tailwindCss } = options
  // Use stable import-map keys even for cycles. A data: module has no
  // hierarchical base URL, so relative module references would fail.
  const imports = options.vendored.inline()
  const resolveModule = (name: string) => 'devjar:' + options.resolveModule(name)
  const moduleUrl = (path: string) => 'devjar:app/' + moduleAssetName(path)
  for (const projectPath of projectPaths) {
    const { code } = await compileProjectModule({
      root, projectPath, moduleUrl, resolveModule, assetUrl: inlineAsset,
      runtimeModuleUrl: '', development: false, refresh: false, platform: 'browser', stylesheets: 'linked',
    })
    imports[moduleUrl(projectPath)] = inlineAsset('module.js', Buffer.from(code)) + '#' + moduleAssetName(projectPath)
  }
  const styles = rendered.stylesheets.map(({ href, projectPath }) =>
    `<link rel="stylesheet" href="${href}" data-devjar-css="${escapeHtml(projectPath)}">`
  ).join('')
  const tailwind = tailwindCss ? `<link rel="stylesheet" href="${inlineAsset('tailwind.css', tailwindCss)}">` : ''
  return `<!doctype html>
<html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
${rendered.head}<style>${options.baseStyles}</style>${styles}${tailwind}
<script type="importmap">${JSON.stringify({ imports }).replace(/</g, '\\u003c')}</script>
</head><body><div id="__jar">${rendered.markup}</div>
<script type="module">
import { createElement } from "${resolveModule('react')}"
import { hydrateRoot } from "${resolveModule('react-dom/client')}"
import Page from "${moduleUrl(options.entry)}"
hydrateRoot(document.getElementById('__jar'), createElement(Page))
</script></body></html>`
}

import { fontModuleUrl, googleFontPrefix } from '../shared/google-font'
import { textModuleSuffix, isTextImport, createTextModule } from '../shared/text'
import { createJsonModule } from '../shared/json'
import { createHash } from 'node:crypto'
import { readFile, realpath, stat } from 'node:fs/promises'
import { basename, extname, relative, resolve, sep } from 'node:path'
import { init, parse } from 'es-module-lexer/minimal'
import { minifySync } from 'oxc-minify'
import { transformSync } from 'oxc-transform'
import { sourceExtensions, withBase } from '../shared/project'
import { getTransformErrorMessage, getTransformOptions } from './transform'
import type { HmrUpdate } from './protocol'

export const staticAssetExtensions = [
  '.avif',
  '.gif',
  '.ico',
  '.jpeg',
  '.jpg',
  '.mp3',
  '.mp4',
  '.ogg',
  '.otf',
  '.pdf',
  '.png',
  '.svg',
  '.ttf',
  '.wav',
  '.webm',
  '.webp',
  '.woff',
  '.woff2',
] as const
export const localExtensions = [...sourceExtensions, '.css', '.json', ...staticAssetExtensions]

type ModuleGraphEntry = {
  dependencies: Set<string>
  refreshBoundary: boolean
}

export type CompiledProjectModule = {
  code: string
  dependencies: string[]
  refreshBoundary: boolean
  style: string | undefined
}

export type CompileProjectModuleOptions = {
  root: string
  projectPath: string
  resolveModule: (specifier: string) => string
  moduleUrl: (projectPath: string) => string
  assetUrl: (projectPath: string, contents: Buffer) => string
  runtimeModuleUrl: string
  development: boolean
  refresh: boolean
  platform: 'browser' | 'server'
  /**
   * How browser CSS modules apply styles: `adopted` embeds the CSS in the
   * module; `linked` links the hashed file a production build writes.
   */
  stylesheets: 'adopted' | 'linked'
}

export function isStaticAsset(projectPath: string) {
  return (staticAssetExtensions as readonly string[]).includes(extname(projectPath).toLowerCase())
}

export function staticAssetName(projectPath: string, contents: Buffer) {
  const extension = extname(projectPath).toLowerCase()
  const name = basename(projectPath, extname(projectPath))
    .replace(/[^a-zA-Z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '') || 'asset'
  const hash = createHash('sha256').update(contents).digest('hex').slice(0, 10)
  return `${name}-${hash}${extension}`
}

export function devAssetUrl(projectPath: string, contents: Buffer, base: string) {
  const parameters = new URLSearchParams({
    path: projectPath,
    v: createHash('sha256').update(contents).digest('hex').slice(0, 10),
  })
  return `${withBase(base, '/_jar/asset')}?${parameters}`
}

export function builtAssetUrl(projectPath: string, contents: Buffer, base: string) {
  return withBase(base, `/_jar/assets/${staticAssetName(projectPath, contents)}`)
}

async function fileExists(path: string) {
  try {
    return (await stat(path)).isFile()
  } catch {
    return false
  }
}

function isInside(root: string, path: string) {
  const pathFromRoot = relative(root, path)
  return pathFromRoot === ''
    || (!pathFromRoot.startsWith(`..${sep}`) && pathFromRoot !== '..')
}

async function findSourceFile(path: string) {
  if (await fileExists(path) && localExtensions.includes(extname(path).toLowerCase())) return path
  if (extname(path)) return
  for (const extension of localExtensions) {
    if (await fileExists(path + extension)) return path + extension
  }
  for (const extension of localExtensions) {
    const indexPath = resolve(path, `index${extension}`)
    if (await fileExists(indexPath)) return indexPath
  }
}

async function localImports(projectPath: string, source: string) {
  const output = transformSync(
    projectPath,
    source,
    getTransformOptions(projectPath, false, false),
  )
  const error = getTransformErrorMessage(output.errors)
  if (error) throw new Error(error)

  await init()
  const [parsedImports] = parse(output.code)
  const imports = new Set<string>()
  for (const imported of parsedImports) {
    if (imported.n?.startsWith('./') || imported.n?.startsWith('../')) {
      imports.add(imported.n + (isTextImport(output.code, imported) ? textModuleSuffix : ''))
    }
  }
  return imports
}

function cssAssetSpecifiers(source: string) {
  const specifiers = new Set<string>()
  for (const match of source.matchAll(/url\(\s*(?:(["'])(.*?)\1|([^)'"\s][^)]*))\s*\)/g)) {
    const specifier = (match[2] || match[3] || '').trim()
    const path = specifier.split(/[?#]/, 1)[0]
    if (path && !path.startsWith('/') && !path.startsWith('#')
      && !/^(?:data|https?):/i.test(path)) specifiers.add(specifier)
  }
  return specifiers
}

async function resolveCssAssets(
  root: string,
  sourcePath: string,
  source: string,
) {
  const assets = new Map<string, { path: string, projectPath: string, contents: Buffer }>()
  for (const specifier of cssAssetSpecifiers(source)) {
    const path = specifier.split(/[?#]/, 1)[0]
    const assetPath = await resolveProjectSource(root, relative(root, resolve(sourcePath, '..', path)), false)
    if (!isStaticAsset(assetPath)) {
      throw new Error(`CSS URL must reference a static asset: ${specifier}`)
    }
    assets.set(specifier, {
      path: assetPath,
      projectPath: relative(root, assetPath).split(sep).join('/'),
      contents: await readFile(assetPath),
    })
  }
  return assets
}

function rewriteCssAssets(
  source: string,
  assets: Map<string, { path: string, projectPath: string, contents: Buffer }>,
  assetUrl: CompileProjectModuleOptions['assetUrl'],
) {
  return source.replace(
    /url\(\s*(?:(["'])(.*?)\1|([^)'"\s][^)]*))\s*\)/g,
    (match, _quote: string | undefined, quoted: string | undefined, unquoted: string | undefined) => {
      const specifier = (quoted || unquoted || '').trim()
      const asset = assets.get(specifier)
      if (!asset) return match
      const path = specifier.split(/[?#]/, 1)[0]
      const suffix = specifier.slice(path.length)
      return match.replace(specifier, `${assetUrl(asset.projectPath, asset.contents)}${suffix}`)
    },
  )
}

export async function usesDevjarRuntime(root: string, projectPaths: Set<string>) {
  for (const projectPath of projectPaths) {
    if (!sourceExtensions.includes(extname(projectPath))) continue
    const source = await readFile(resolve(root, projectPath), 'utf8')
    const output = transformSync(
      projectPath,
      source,
      getTransformOptions(projectPath, false, false),
    )
    const error = getTransformErrorMessage(output.errors)
    if (error) return true

    await init()
    const [imports] = parse(output.code)
    if (imports.some(imported => imported.n === 'devjar')) return true
  }
  return false
}

export async function collectPackageImports(root: string, projectPaths: Set<string>) {
  const specifiers = new Set<string>()
  const fonts = new Map<string, Set<string>>()
  for (const projectPath of projectPaths) {
    if (!sourceExtensions.includes(extname(projectPath))) continue
    const source = await readFile(resolve(root, projectPath), 'utf8')
    const output = transformSync(
      projectPath,
      source,
      getTransformOptions(projectPath, false, false),
    )
    const error = getTransformErrorMessage(output.errors)
    if (error) throw new Error(error)

    await init()
    const [imports] = parse(output.code)
    for (const imported of imports) {
      if (imported.n?.startsWith(googleFontPrefix)) {
        const files = fonts.get(imported.n) ?? new Set<string>()
        files.add(projectPath)
        fonts.set(imported.n, files)
        continue
      }
      if (imported.n
        && imported.n !== 'devjar'
        && !imported.n.startsWith('./')
        && !imported.n.startsWith('../')) specifiers.add(imported.n)
    }
  }
  return { specifiers, fonts }
}

export async function collectProjectFiles(root: string, entry: string) {
  const projectPaths = new Set<string>()
  const queue = [entry]
  const visited = new Set<string>()

  while (queue.length) {
    const path = queue.shift()!
    const text = path.endsWith(textModuleSuffix)
    const canonicalPath = await realpath(text ? path.slice(0, -textModuleSuffix.length) : path)
    if (!isInside(root, canonicalPath)) {
      throw new Error(`Local import escapes the project root: ${relative(root, path)}`)
    }
    const visitKey = canonicalPath + (text ? textModuleSuffix : '')
    if (visited.has(visitKey)) continue
    visited.add(visitKey)

    const projectPath = relative(root, canonicalPath).split(sep).join('/')
    projectPaths.add(projectPath + (text ? textModuleSuffix : ''))
    if (text) continue
    if (isStaticAsset(canonicalPath) || extname(canonicalPath) === '.json') continue

    const source = await readFile(canonicalPath, 'utf8')
    if (extname(canonicalPath) === '.css') {
      for (const asset of (await resolveCssAssets(root, canonicalPath, source)).values()) {
        queue.push(asset.path)
      }
      continue
    }
    for (const specifier of await localImports(projectPath, source)) {
      const text = specifier.endsWith(textModuleSuffix)
      const target = resolve(canonicalPath, '..', text ? specifier.slice(0, -textModuleSuffix.length) : specifier)
      const imported = text ? (await fileExists(target) ? target : undefined) : await findSourceFile(target)
      if (!imported) {
        throw new Error(`Cannot resolve "${specifier}" imported by ${projectPath}.\nCheck that the file exists and the import path matches its capitalization.`)
      }
      queue.push(imported + (text ? textModuleSuffix : ''))
    }
  }
  return projectPaths
}

export function devModuleUrl(projectPath: string, version: number, base: string) {
  const parameters = new URLSearchParams({ path: projectPath })
  if (version) parameters.set('v', String(version))
  return `${withBase(base, '/_jar/module')}?${parameters}`
}

export function moduleAssetName(projectPath: string) {
  return `${Buffer.from(projectPath).toString('base64url')}.js`
}

export function builtModuleUrl(projectPath: string, base: string) {
  return withBase(base, `/_jar/modules/${moduleAssetName(projectPath)}`)
}

function browserCssModule(source: string, projectPath: string) {
  return `const sheet = new CSSStyleSheet()
sheet.replaceSync(${JSON.stringify(source)})
globalThis.__jarStyleSheets ||= new Map()
const previous = globalThis.__jarStyleSheets.get(${JSON.stringify(projectPath)})
const sheets = [...document.adoptedStyleSheets]
const index = sheets.indexOf(previous)
if (index < 0) sheets.push(sheet)
else sheets[index] = sheet
document.adoptedStyleSheets = sheets
globalThis.__jarStyleSheets.set(${JSON.stringify(projectPath)}, sheet)
export default sheet
`
}

// Production CSS ships as hashed files. A page links the stylesheets its route
// needs; a module for any other stylesheet links it and waits for it to load,
// so each file is downloaded and parsed once and cached across pages.
export function linkedCssModule(href: string, projectPath: string, exportCode: string) {
  return `const path = ${JSON.stringify(projectPath)}
let link = [...document.querySelectorAll('link[data-devjar-css]')].find(link => link.getAttribute('data-devjar-css') === path)
if (!link) {
  link = document.createElement('link')
  link.rel = 'stylesheet'
  link.href = ${JSON.stringify(href)}
  link.setAttribute('data-devjar-css', path)
  const loaded = new Promise(resolve => {
    link.addEventListener('load', resolve, { once: true })
    link.addEventListener('error', resolve, { once: true })
  })
  document.head.append(link)
  await loaded
}
${exportCode}
`
}

function serverCssModule(source: string) {
  return `export default ${JSON.stringify(source)}\n`
}

function outputModuleCode(
  options: CompileProjectModuleOptions,
  projectPath: string,
  code: string,
) {
  if (options.development || options.platform !== 'browser') return code

  return minifyModule(projectPath, code)
}

export function minifyModule(projectPath: string, code: string) {
  const output = minifySync(projectPath, code, {
    module: true,
    compress: { target: 'es2022' },
    mangle: true,
    codegen: {
      removeWhitespace: true,
      legalComments: 'eof',
    },
    sourcemap: false,
  })
  const error = output.errors.find(error => error.severity === 'Error')
  if (error) throw new Error(error.codeframe || error.message)
  return output.code
}

async function resolveProjectSource(root: string, projectPath: string, text: boolean) {
  const requestedPath = resolve(root, projectPath)
  if (!isInside(root, requestedPath)) {
    throw new Error(`Local module escapes the project root: ${projectPath}`)
  }
  const sourcePath = text ? (await fileExists(requestedPath) ? requestedPath : undefined) : await findSourceFile(requestedPath)
  if (!sourcePath) throw new Error(`Module not found: ${projectPath}`)
  const canonicalPath = await realpath(sourcePath)
  if (!isInside(root, canonicalPath)) {
    throw new Error(`Local module escapes the project root: ${projectPath}`)
  }
  return canonicalPath
}

export async function compileProjectModule(
  options: CompileProjectModuleOptions,
): Promise<CompiledProjectModule> {
  const text = options.projectPath.endsWith(textModuleSuffix)
  const requestedPath = text ? options.projectPath.slice(0, -textModuleSuffix.length) : options.projectPath
  const sourcePath = await resolveProjectSource(options.root, requestedPath, text)
  const projectPath = relative(options.root, sourcePath).split(sep).join('/')
  const contents = await readFile(sourcePath)
  if (text) {
    return {
      code: outputModuleCode(options, options.projectPath, createTextModule(contents.toString('utf8'))),
      dependencies: [projectPath],
      refreshBoundary: false,
      style: undefined,
    }
  }
  if (isStaticAsset(sourcePath)) {
    return {
      code: outputModuleCode(
        options,
        projectPath,
        `export default ${JSON.stringify(options.assetUrl(projectPath, contents))}\n`,
      ),
      dependencies: [],
      refreshBoundary: false,
      style: undefined,
    }
  }

  let source = contents.toString('utf8')
  if (extname(sourcePath) === '.json') {
    return {
      code: outputModuleCode(options, projectPath, createJsonModule(source)),
      dependencies: [],
      refreshBoundary: false,
      style: undefined,
    }
  }
  if (extname(sourcePath) === '.css') {
    const assets = await resolveCssAssets(options.root, sourcePath, source)
    source = rewriteCssAssets(source, assets, options.assetUrl)
    return {
      code: outputModuleCode(
        options,
        projectPath,
        options.platform === 'server'
          ? serverCssModule(source)
          : options.stylesheets === 'linked'
            ? linkedCssModule(options.assetUrl(projectPath, Buffer.from(source)), projectPath, 'export default link.sheet')
            : browserCssModule(source, projectPath),
      ),
      dependencies: [...assets.values()].map(asset => asset.projectPath),
      refreshBoundary: false,
      style: source,
    }
  }

  const output = transformSync(
    projectPath,
    source,
    getTransformOptions(projectPath, options.development, options.refresh),
  )
  const error = getTransformErrorMessage(output.errors)
  if (error) throw new Error(error)

  await init()
  const [imports, exports] = parse(output.code)
  const replacements: Array<{ start: number, end: number, value: string }> = []
  const localDependencies: string[] = []
  for (const imported of imports) {
    if (!imported.n) continue
    let value: string
    const text = isTextImport(output.code, imported)
    if (text && !imported.n.startsWith('./') && !imported.n.startsWith('../')) {
      throw new Error('Text imports must reference a local file: ' + imported.n)
    }
    if (imported.n === 'devjar') {
      value = options.runtimeModuleUrl
    } else if (imported.n.startsWith(googleFontPrefix) && (options.development || options.platform === 'server')) {
      value = fontModuleUrl(imported.n, options.platform === 'browser')
    } else if (imported.n.startsWith('./') || imported.n.startsWith('../')) {
      const importedPath = await resolveProjectSource(
        options.root,
        relative(options.root, resolve(sourcePath, '..', imported.n)),
        text,
      )
      const importedProjectPath = relative(options.root, importedPath).split(sep).join('/') + (text ? textModuleSuffix : '')
      value = options.moduleUrl(importedProjectPath)
      localDependencies.push(importedProjectPath)
    } else {
      value = options.resolveModule(imported.n)
    }
    if (text) {
      replacements.push({
        start: imported.ss,
        end: imported.se,
        value: imported.d < 0
          ? output.code.slice(imported.ss, imported.s) + value + output.code.slice(imported.e, imported.e + 1)
          : output.code.slice(imported.ss, imported.s) + JSON.stringify(value) + ')',
      })
      continue
    }
    replacements.push({
      start: imported.s,
      end: imported.e,
      value: imported.d >= 0 ? JSON.stringify(value) : value,
    })
  }

  let code = output.code
  for (const replacement of replacements.reverse()) {
    code = code.slice(0, replacement.start) + replacement.value + code.slice(replacement.end)
  }

  const refreshNames = new Set(
    [...output.code.matchAll(/\$RefreshReg\$\([^,]+,\s*["']([^"']+)["']\)/g)]
      .map(match => match[1]),
  )
  const refreshBoundary = options.refresh
    && exports.length > 0
    && exports.every(exported => Boolean(exported.ln && refreshNames.has(exported.ln)))
  if (options.refresh) {
    const registeredExports = exports
      .filter(exported => exported.ln)
      .map(exported => `${JSON.stringify(exported.n)}: ${exported.ln}`)
      .join(', ')
    code = `const $RefreshReg$ = (type, id) => globalThis.__jarRefreshRuntime.register(type, ${JSON.stringify(`${projectPath} `)} + id)
const $RefreshSig$ = globalThis.__jarRefreshRuntime.createSignatureFunctionForTransform
${code}
globalThis.__jarRegisterModule(${JSON.stringify(projectPath)}, import.meta.url, { ${registeredExports} })
`
  }
  return {
    code: outputModuleCode(options, projectPath, code),
    dependencies: [...new Set(localDependencies)],
    refreshBoundary,
    style: undefined,
  }
}

export class DevModuleGraph {
  private readonly modules = new Map<string, ModuleGraphEntry>()
  private readonly importers = new Map<string, Set<string>>()
  private readonly versions = new Map<string, number>()

  constructor(private readonly base: string) {}

  readonly moduleUrl = (projectPath: string) => (
    devModuleUrl(projectPath, this.versions.get(projectPath) || 0, this.base)
  )

  isTracked(projectPath: string) {
    return this.modules.has(projectPath)
      || this.modules.has(projectPath + textModuleSuffix)
      || Boolean(this.importers.get(projectPath)?.size)
      || Boolean(this.importers.get(projectPath + textModuleSuffix)?.size)
  }

  update(projectPath: string, compiled: CompiledProjectModule) {
    const previous = this.modules.get(projectPath)
    for (const dependency of previous?.dependencies || []) {
      this.importers.get(dependency)?.delete(projectPath)
    }

    const dependencies = new Set(compiled.dependencies)
    this.modules.set(projectPath, {
      dependencies,
      refreshBoundary: compiled.refreshBoundary,
    })
    for (const dependency of dependencies) {
      let dependencyImporters = this.importers.get(dependency)
      if (!dependencyImporters) {
        dependencyImporters = new Set()
        this.importers.set(dependency, dependencyImporters)
      }
      dependencyImporters.add(projectPath)
    }
  }

  invalidate(changedFiles: string[]) {
    const invalidated = new Set<string>()
    const cssUpdates = new Set<string>()
    const refreshBoundaries = new Set<string>()
    let reload = false

    for (const projectPath of changedFiles) {
      if (!this.modules.has(projectPath) && !this.importers.has(projectPath)) continue
      invalidated.add(projectPath)
      if (this.modules.has(projectPath + textModuleSuffix)) invalidated.add(projectPath + textModuleSuffix)
      if (extname(projectPath).toLowerCase() === '.css') {
        if (this.modules.has(projectPath)) cssUpdates.add(projectPath)
        if (!this.importers.has(projectPath + textModuleSuffix)) continue
      }
      if (isStaticAsset(projectPath)) {
        for (const importer of this.importers.get(projectPath) || []) {
          if (extname(importer).toLowerCase() === '.css') {
            invalidated.add(importer)
            cssUpdates.add(importer)
          }
        }
      }
      const result = this.findRefreshBoundaries(projectPath)
      reload ||= result.reload
      for (const boundary of result.boundaries) {
        invalidated.add(boundary)
        refreshBoundaries.add(boundary)
      }
    }

    for (const projectPath of invalidated) {
      this.versions.set(projectPath, (this.versions.get(projectPath) || 0) + 1)
    }
    const updates: HmrUpdate[] = [
      ...[...cssUpdates].map(path => ({
        path,
        type: 'css' as const,
        url: this.moduleUrl(path),
      })),
      ...[...refreshBoundaries].map(path => ({
        path,
        type: 'refresh' as const,
        url: this.moduleUrl(path),
      })),
    ]
    return { invalidated: invalidated.size > 0, reload, updates }
  }

  private findRefreshBoundaries(projectPath: string) {
    const boundaries = new Set<string>()
    const visited = new Set<string>()
    const queue = [projectPath]
    let reload = false

    while (queue.length) {
      const current = queue.shift()!
      if (visited.has(current)) continue
      visited.add(current)
      const entry = this.modules.get(current)
      if (entry?.refreshBoundary) {
        boundaries.add(current)
        continue
      }
      const importers = this.importers.get(current)
      if (!importers?.size) {
        reload = true
        continue
      }
      queue.push(...importers)
    }
    return { boundaries, reload }
  }
}

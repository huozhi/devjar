import { homedir, networkInterfaces } from 'node:os'
import { createUpdateHint } from '../cli/update'
import { networkUrls } from '../cli/network'
import { readFile } from 'node:fs/promises'
import { isAbsolute, join, relative, resolve } from 'node:path'
import { buildProject, startBuiltServer, startDevServer } from '../cli/index'
import { pageEntry } from '../cli/entry'
import { isPortFree } from '../cli/port'
import { startStaticServer, staticTarget } from '../cli/static'
import { vercelOutputRoot, writeVercelOutput } from '../cli/vercel-output'

type Command = 'dev' | 'build' | 'start'

const useColor = Boolean(process.stdout.isTTY && !process.env.NO_COLOR)

function style(code: number, value: string) {
  return useColor ? `\u001b[${code}m${value}\u001b[0m` : value
}

function help() {
  console.log(`devjar [command] [root] [options]
devjar <file.html|file.tsx|file.md|directory> [options]

Build a static website from React or Markdown pages, or preview a single file.

Commands:
  dev      Start a development server
  build    Export a React or Markdown file to HTML, or a site to <root>/dist
  start    Serve the production build from <root>/dist

Options:
  --math          Render LaTeX math in Markdown pages (dev and build)
  --theme <name>  Markdown theme: minimal, github, editorial, academic (dev and build; default: minimal)
  --offline       Use only cached build dependencies
  --refresh       Fetch fresh build dependencies
  --cdn <url>      ESM-compatible module CDN (dev and build)
  --base <path>    Public base path (dev and build; default: /)
  --origin <url>   Absolute origin for metadata URLs (build; default: Vercel URL or http://localhost:3000)
  --sitemap[=<filename>] Export a sitemap (build; default filename: sitemap.xml)
  --exclude <path> Exclude a page file or directory from the build (repeatable)
  --host <host>    Host to listen on (dev and start; default: localhost)
  --port <port>    Port to listen on (dev and start; default: 3000, or the next free port)
  -o <file.html>  Single-file output (default: next to the input, same name)
  -o, --out-dir   Project output relative to the project root (build and start; default: dist)
  -v, --version    Show the installed version
  -h, --help       Show this help

Examples:
  devjar report.html
  devjar ./output
  devjar chart.tsx
  devjar build chart.tsx -o report.html
  devjar dev
  devjar dev examples/dashboard
  devjar build examples/dashboard
  devjar start examples/dashboard`)
}

function valueAfter(args: string[], index: number) {
  const value = args[index + 1]
  if (!value || value.startsWith('-')) throw new Error(`Missing value for ${args[index]}`)
  return value
}

async function version() {
  const candidates = [
    new URL('../package.json', import.meta.url),
    new URL('../../package.json', import.meta.url),
  ]
  for (const url of candidates) {
    try {
      const packageJson = JSON.parse(await readFile(url, 'utf8'))
      if (packageJson.name === 'devjar' && packageJson.version) return packageJson.version as string
    } catch {}
  }
  return 'unknown'
}

function friendlyError(error: unknown) {
  if ((error as NodeJS.ErrnoException)?.code === 'EADDRINUSE') {
    return 'Port is already in use. Choose another one with --port <port>, or omit --port to use the next free port.'
  }
  return error instanceof Error ? error.message : String(error)
}

function routeTree(routes: string[]) {
  return [...routes]
    .sort((a, b) => a === '/' ? -1 : b === '/' ? 1 : a.localeCompare(b))
    .map((route, index, sortedRoutes) => (
      `${index === sortedRoutes.length - 1 ? '└──' : '├──'} ${route}`
    ))
    .join('\n')
}

async function startRoot(root: string, outDir: string | undefined) {
  if (outDir) return join(root, outDir)
  try {
    await readFile(join(root, 'manifest.json'))
    return root
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
    return join(root, 'dist')
  }
}

async function run() {
  const args = process.argv.slice(2)
  let takeUpdateHint: (() => string | undefined) | undefined
  if (!args.includes('--offline') && process.stderr.isTTY && !process.env.CI && !process.env.NO_UPDATE_NOTIFIER
    && !args.includes('--version') && !args.includes('-v')) {
    takeUpdateHint = createUpdateHint({
      version: await version(),
      cacheFile: join(process.env.XDG_CACHE_HOME || join(homedir(), '.cache'), 'devjar', 'update.json'),
      registry: 'https://registry.npmjs.org/',
    })
  }
  function showUpdateHint() {
    const hint = takeUpdateHint?.()
    if (hint) process.stderr.write(hint)
  }
  if (args.length === 0 || args.includes('--help') || args.includes('-h')) {
    help()
    showUpdateHint()
    return
  }
  if (args.includes('--version') || args.includes('-v')) {
    console.log(await version())
    return
  }

  const commands = new Set<Command>(['dev', 'build', 'start'])
  const command: Command = commands.has(args[0] as Command) ? args.shift() as Command : 'dev'
  let root: string | undefined
  let host: string | undefined
  let port: number | undefined
  let cdn: string | undefined
  let base: string | undefined
  let origin: string | undefined
  let sitemap: string | undefined
  let theme: string | undefined
  let math = false
  let outDir: string | undefined
  const exclude: string[] = []
  const offline = args.includes('--offline')
  const refresh = args.includes('--refresh')
  if (offline && refresh) throw new Error('Choose either --offline or --refresh')
  if ((offline || refresh) && command !== 'build') throw new Error('--offline and --refresh are only available for build')

  for (let index = 0; index < args.length; index++) {
    const arg = args[index]
    if (arg === '--offline' || arg === '--refresh') continue
    if (arg === '--host') host = valueAfter(args, index++)
    else if (arg === '--port' || arg === '-p') port = Number(valueAfter(args, index++))
    else if (arg === '--cdn') cdn = valueAfter(args, index++)
    else if (arg === '--math') math = true
    else if (arg === '--theme') theme = valueAfter(args, index++)
    else if (arg === '--base') base = valueAfter(args, index++)
    else if (arg === '--origin') origin = valueAfter(args, index++)
    else if (arg === '--sitemap') sitemap = 'sitemap.xml'
    else if (arg.startsWith('--sitemap=')) sitemap = arg.slice('--sitemap='.length)
    else if (arg === '--exclude') exclude.push(valueAfter(args, index++))
    else if (arg === '--out-dir' || arg === '-o') outDir = valueAfter(args, index++)
    else if (arg.startsWith('-')) throw new Error(`Unknown option: ${arg}`)
    else if (!root) root = arg
    else throw new Error(`Unexpected argument: ${arg}`)
  }

  if (port !== undefined && (!Number.isInteger(port) || port < 0 || port > 65535)) {
    throw new Error(`Invalid port: ${port}`)
  }
  if (command === 'build' && (host || port !== undefined)) {
    throw new Error('build does not accept --host or --port')
  }
  if (command !== 'build' && origin) throw new Error('--origin is only available for build')
  if (command !== 'build' && sitemap !== undefined) throw new Error('--sitemap is only available for build')
  if (command === 'start' && math) throw new Error('--math is only available for dev and build')
  if (command === 'start' && theme !== undefined) throw new Error('--theme is only available for dev and build')
  if (command === 'start' && (cdn || base)) {
    throw new Error('start does not accept --cdn or --base; configure these when building')
  }
  if (command !== 'build' && exclude.length) throw new Error('--exclude is only available for build')
  if (command === 'dev' && outDir) throw new Error('dev does not accept --out-dir')

  const page = command !== 'start' && root ? await pageEntry(root) : undefined
  const target = command === 'dev' && !page ? await staticTarget(root || process.cwd()) : undefined
  if (command === 'build' && !page && root && /\.([jt]sx?|md)$/i.test(root)) {
    throw new Error(`Page file not found: ${root}`)
  }
  if (command !== 'dev' && !page && root && /\.(html?|[jt]sx?|md)$/i.test(root)) {
    throw new Error(`${command} needs a project with pages/. Preview a single file with: devjar ${root}`)
  }
  if (target) {
    const unsupported = [cdn && '--cdn', base && '--base', theme !== undefined && '--theme', math && '--math'].filter(Boolean)
    if (unsupported.length) throw new Error(`${unsupported.join(', ')} ${unsupported.length > 1 ? 'are' : 'is'} not available when serving HTML files directly`)
  }

  if (command === 'build') {
    if (page && (base || origin || sitemap || exclude.length || args.includes('--out-dir'))) {
      throw new Error('Single-file builds do not accept project flags (--base, --origin, --sitemap, --exclude, --out-dir). Use -o file.html for output.')
    }
    const single = page && root ? { entry: page.entry, output: resolve(outDir || root.replace(/\.[^.]+$/, '.html')) } : undefined
    if (single && !/\.html$/i.test(single.output)) throw new Error('Single-file output must end in .html')
    const result = await buildProject({
      root: page?.root || root || process.cwd(),
      single,
      cacheMode: offline ? 'offline' : refresh ? 'refresh' : 'default',
      outDir: outDir || 'dist',
      cdn,
      prerender: true,
      exclude,
      base: base || '/',
      origin,
      sitemap,
      theme,
      math,
    })
    if (single) {
      console.log('Built ' + relative(process.cwd(), single.output))
      showUpdateHint()
      return
    }
    const deploymentRoot = vercelOutputRoot(process.cwd())
    if (deploymentRoot) await writeVercelOutput(result.outDir, deploymentRoot)
    console.log(style(1, 'Devjar build complete'))
    console.log('')
    console.log(`Output  ${style(36, relative(process.cwd(), result.outDir) || '.')}`)
    console.log('')
    console.log('Routes')
    console.log(routeTree([
      ...result.routes,
      ...Object.entries(result.redirects).map(([route, target]) => `${route} → ${target}`),
    ]))
    showUpdateHint()
    return
  }

  const requestedPort = port ?? 3000
  const startServer = async (port: number) => target
    ? await startStaticServer({ target, host: host || 'localhost', port })
    : command === 'start'
    ? await startBuiltServer({
        root: await startRoot(root || process.cwd(), outDir),
        host: host || 'localhost',
        port,
      })
    : await startDevServer({
        root: page?.root || root || process.cwd(),
        host: host || 'localhost',
        port,
        cdn,
        base: base || '/',
        theme,
        math,
        entry: page?.entry,
      })
  // Agents often run several previews at once; take the next free port unless
  // one was requested explicitly.
  const startWithFreePort = async (attempt: number): ReturnType<typeof startServer> => {
    if (port === undefined && attempt < 9 && !await isPortFree(requestedPort + attempt, host || 'localhost')) {
      return startWithFreePort(attempt + 1)
    }
    try {
      return await startServer(requestedPort + attempt)
    } catch (error) {
      if (port !== undefined || attempt === 9 || (error as NodeJS.ErrnoException).code !== 'EADDRINUSE') throw error
      return startWithFreePort(attempt + 1)
    }
  }
  const server = await startWithFreePort(0)
  const browserHost = server.host === '0.0.0.0' || server.host === '::'
    ? 'localhost'
    : server.host.includes(':') ? `[${server.host}]` : server.host
  const url = `http://${browserHost}:${server.port}${server.base}`
  if (server.port !== requestedPort) console.log(`Port ${requestedPort} is in use; using ${server.port}.`)
  console.log(style(1, command === 'start' ? 'Devjar production server ready' : 'Devjar development server ready'))
  console.log('')
  console.log(`Local  ${style(36, url)}`)
  const served = page ? join(page.root, page.entry) : target ? join(target.root, target.entry || '') : undefined
  if (served) {
    const shown = relative(process.cwd(), served)
    console.log(`Serving  ${shown.startsWith('..') || isAbsolute(shown) ? served : shown || '.'}`)
  }
  const urls = networkUrls(server.host, server.port, server.base, networkInterfaces())
  for (const url of urls) console.log(`Network  ${style(36, url)}`)
  if (urls.length) console.log('Open a Network URL on your phone while connected to the same Wi-Fi.')
  showUpdateHint()

  let shuttingDown = false
  async function close(signal: string) {
    if (shuttingDown) return
    shuttingDown = true
    console.log(`\n${signal} received, shutting down…`)
    try {
      await server.close()
    } catch (error) {
      console.error(friendlyError(error))
      process.exitCode = 1
    }
  }
  process.once('SIGINT', () => void close('SIGINT'))
  process.once('SIGTERM', () => void close('SIGTERM'))
}

run().catch(error => {
  console.error(`Devjar: ${friendlyError(error)}`)
  process.exitCode = 1
})

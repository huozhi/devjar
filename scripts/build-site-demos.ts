import { cp, readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { buildProject } from '../src/cli/index'
import { sampleFiles } from '../site/lib/sample-files'
import './build-markdown-demo'

const site = join(import.meta.dir, '../site')
const root = join(site, 'lib/file-samples')
const files = join(site, 'public/file-previews')
const snippets: Record<string, string> = {}
const options = { outDir: 'dist', cdn: undefined, prerender: true, exclude: [] }

for (const entry of sampleFiles) {
  const output = join(files, entry.replace(/\.[^.]+$/, '.html'))
  await buildProject({ ...options, root, base: '/', single: { entry, output } })
  const source = await readFile(join(root, entry), 'utf8')
  snippets[entry] = source.split('\n').slice(0, 18).join('\n')
}
await writeFile(join(files, 'sources.json'), JSON.stringify(snippets))

const guide = await buildProject({
  ...options, root: join(site, 'lib/trail-guide'), base: '/trail-guide/',
})
const destination = join(site, 'public/trail-guide')
await rm(destination, { recursive: true, force: true })
await cp(guide.outDir, destination, { recursive: true })

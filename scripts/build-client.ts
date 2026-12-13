import { watch } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const entry = join(root, 'src/cli/client.tsx')
// Watch directories, not files: git replaces files on checkout, which ends a file watch.
const sources = [join(root, 'src/cli'), join(root, 'src/shared')]

async function buildClient() {
  const result = await Bun.build({
    entrypoints: [entry],
    outdir: join(root, 'dist'),
    naming: 'client.js',
    target: 'browser',
    format: 'esm',
    minify: true,
    external: ['react', 'react-dom'],
  })

  if (!result.success) {
    for (const log of result.logs) console.error(log)
    throw new Error('Unable to build the Devjar browser client')
  }

  for (const output of result.outputs) {
    console.log(`${output.path.replace(`${root}/`, '')} ${output.size} bytes`)
  }
}

await buildClient()

if (process.argv.includes('--watch')) {
  let building = false
  let pending = false
  let timer: ReturnType<typeof setTimeout> | undefined

  async function rebuild() {
    if (building) {
      pending = true
      return
    }
    building = true
    try {
      await buildClient()
    } catch (error) {
      console.error(error)
    } finally {
      building = false
      if (pending) {
        pending = false
        rebuild()
      }
    }
  }

  for (const source of sources) {
    watch(source, { recursive: true }, (_event, file) => {
      if (!file || !/\.tsx?$/.test(file)) return
      // Wait for a branch switch or save to finish writing every file.
      clearTimeout(timer)
      timer = setTimeout(rebuild, 100)
    })
  }
}

import type { ImportSpecifier } from 'es-module-lexer/minimal'
import { sourceExtensions } from './project'
import { isTextImport } from './text'

export const moduleExtensions = [...sourceExtensions, '.css', '.json']
export const isRelative = (name: string) => name.startsWith('./') || name.startsWith('../')

export function moduleCandidates(path: string, extensions: string[]) {
  return [
    ...extensions.map(extension => path + extension),
    ...extensions.map(extension => path + '/index' + extension),
  ]
}

// Both virtual files and disk files use the same import semantics. Only the
// mapping from a module name to its final URL depends on the environment.
export function describeImport(source: string, imported: ImportSpecifier) {
  const name = imported.n
  if (!name) return
  const local = isRelative(name)
  const text = isTextImport(source, imported)
  if (text && !local) throw new Error('Text imports must reference a local file: ' + name)
  return { name, local, text }
}

export function linkImport(source: string, imported: ImportSpecifier, specifier: string, text: boolean) {
  const { ss, s, e, se, d } = imported
  const value = d < 0 ? specifier : JSON.stringify(specifier)
  const suffix = text ? (d < 0 ? source[e] : ')') : source.slice(e, se)
  return source.slice(ss, s) + value + suffix
}

// Keep this factory self-contained. The iframe runs a serialized copy.
export function createModuleGraph() {
  const dependencies = new Map<string, Set<string>>()
  const importers = new Map<string, Set<string>>()
  function update(key: string, imports: string[]) {
    for (const previous of dependencies.get(key) || []) {
      const parents = importers.get(previous)!
      parents.delete(key)
      if (!parents.size) importers.delete(previous)
    }
    const next = new Set(imports)
    dependencies.set(key, next)
    for (const dependency of next) {
      let parents = importers.get(dependency)
      if (!parents) {
        parents = new Set()
        importers.set(dependency, parents)
      }
      parents.add(key)
    }
  }

  // The iframe propagates to all importers. The dev server can stop at
  // a Fast Refresh boundary, or reload when it reaches an unhandled root.
  function affected(changed: Iterable<string>, stop: (key: string) => boolean) {
    const visited = new Set(changed)
    for (const key of visited) {
      if (stop(key)) continue
      for (const parent of importers.get(key) || []) visited.add(parent)
    }
    return visited
  }
  return { update, affected, dependencies, importers }
}

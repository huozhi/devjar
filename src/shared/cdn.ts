export const CDN_HOST = 'https://esm.sh'

const defaultVersions: Record<string, string> = {
  react: '19.2.0',
  'react-dom': '19.2.0',
  'react-refresh': '0.17.0',
}

export function packageName(specifier: string) {
  if (specifier.startsWith('@')) return specifier.split('/').slice(0, 2).join('/')
  return specifier.split('/')[0]
}

export function normalizeCdnHost(cdn: string) {
  const url = new URL(cdn)
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new Error(`Module CDN must use http or https: ${cdn}`)
  }
  return url.href.replace(/\/$/, '')
}

export function createEsmShResolver(
  dependencies: Record<string, string>,
  cdn: string,
  development: boolean,
) {
  const host = normalizeCdnHost(cdn)
  // A single React pin should select a matching renderer in all environments.
  // Local paths belong to individual packages and cannot be shared.
  const react = dependencies.react || dependencies['react-dom']
  const pairedVersion = react && /^[~^]?\d/.test(react) ? react : undefined
  return (specifier: string) => {
    const name = packageName(specifier)
    const paired = name === 'react' || name === 'react-dom'
    const version = dependencies[name] || (paired && pairedVersion) || defaultVersions[name]
    if (version && /^(?:file:|link:|workspace:|git|https?:)/.test(version)) {
      throw new Error(`CDN dependencies cannot use ${name}@${version}`)
    }
    const subpath = specifier.slice(name.length)
    // Packages import React and ReactDOM from the page, not their own copies: esm.sh would otherwise pick a
    // ReactDOM version for each package (the newest its range allows) instead of the project's pin.
    const externals = host !== CDN_HOST || name === 'react' ? [] : name === 'react-dom' ? ['react'] : ['react', 'react-dom']
    const parameters = [
      ...(development ? ['dev'] : []),
      ...(externals.length ? [`external=${externals.join(',')}`] : []),
    ]
    const query = parameters.length ? `?${parameters.join('&')}` : ''
    const packagePath = version ? `${name}@${encodeURIComponent(version)}${subpath}` : specifier
    return `${host}/${packagePath}${query}`
  }
}

// Iframes do not inherit the host page's import map. Ask esm.sh to resolve
// React inside dependency modules instead of leaving a bare React import.
export function createPreviewResolver(dependencies: Record<string, string>) {
  const reactVersion = dependencies.react || dependencies['react-dom'] || defaultVersions.react
  const resolveModule = createEsmShResolver({
    ...dependencies,
    react: reactVersion,
    'react-dom': dependencies['react-dom'] || reactVersion,
  }, CDN_HOST, true)
  return (specifier: string) => {
    if (packageName(specifier) === 'react') return resolveModule(specifier)
    const url = new URL(resolveModule(specifier))
    url.searchParams.delete('external')
    url.searchParams.set('dev', '')
    url.searchParams.set('deps', `react@${reactVersion}`)
    return url.href
  }
}

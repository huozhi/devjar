export const googleFontPrefix = 'devjar/font/google/'

export function googleFont(specifier: string) {
  const request = specifier.slice(googleFontPrefix.length)
  const [name, query] = request.split('?')
  const params = new URLSearchParams(query)
  const weight = params.get('weight') ?? '400'
  const subset = params.get('subset')
  const [min, max] = weight.split('..').map(Number)
  if (request.length > 120 || !/^[A-Za-z0-9]+(?:\+[A-Za-z0-9]+)*$/.test(name)
    || request.split('?').length > 2
    || [...params.keys()].some(key => !['weight', 'subset'].includes(key) || params.getAll(key).length > 1)
    || !/^(?:[1-9]\d{0,2}|1000)(?:\.\.(?:[1-9]\d{0,2}|1000))?$/.test(weight)
    || (max !== undefined && min >= max)
    || (subset !== null && !/^[a-z0-9-]+$/.test(subset))) {
    throw new Error(`Invalid Google Font import: ${specifier}. Try devjar/font/google/Inter?weight=400..700&subset=latin`)
  }
  const family = name.replace(/\+/g, ' ')
  const slug = name.toLowerCase().replace(/\+/g, '-')
  const variable = '--font-' + slug
  const className = 'dj-font-' + slug
  const fontFamily = '"' + family + '", sans-serif'
  return {
    url: `https://fonts.googleapis.com/css2?display=swap&family=${name}:wght@${weight}`,
    subset,
    slug,
    css: `:root { ${variable}: ${fontFamily}; }\n.${className} { font-family: var(${variable}); }`,
    code: 'export default ' + JSON.stringify({ className, variable, style: { fontFamily } }),
  }
}

// A data URL gives each import one module instance per document, including in an iframe.
export function fontModuleUrl(specifier: string, browser: boolean) {
  const font = googleFont(specifier)
  const setup = browser ? `
const link = document.createElement('link')
link.rel = 'stylesheet'
link.href = ${JSON.stringify(font.url)}
const style = document.createElement('style')
style.textContent = ${JSON.stringify(font.css)}
document.head.append(link, style)
` : ''
  return 'data:text/javascript,' + encodeURIComponent(setup + font.code).replace(/'/g, '%27')
}

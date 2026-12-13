import { useEffect, useRef, useState } from 'react'
import { Commands } from './command'
import { MarkdownThemes } from './markdown-themes'

const base = '/trail-guide/'
const pages = [
  { file: 'index.tsx', kind: 'React page', href: base, paths: ['/'] },
  { file: '[trail].tsx', kind: 'Dynamic route', href: base + 'pine/', paths: ['/pine/', '/lake/'] },
  { file: 'about.md', kind: 'Markdown page', href: base + 'about/', paths: ['/about/'] },
]

function FileIcon() {
  return (
    <svg width="14" height="16" viewBox="0 0 14 16" aria-hidden="true">
      <path d="M1.5 1.5A1 1 0 0 1 2.5.5H9L13 4.5V14.5A1 1 0 0 1 12 15.5H2.5A1 1 0 0 1 1.5 14.5Z" fill="#fff" stroke="#b9b9bf" />
      <path d="M9 .5V4.5H13" fill="none" stroke="#b9b9bf" />
    </svg>
  )
}

export function DeployDemo() {
  const [path, setPath] = useState('/')
  const preview = useRef<HTMLIFrameElement>(null)

  useEffect(() => {
    const iframe = preview.current!
    const frame = iframe.contentWindow!
    function sync() {
      const url = frame.location.pathname
      if (url.startsWith(base)) setPath(url.slice(base.length - 1))
    }
    function trackRoute() {
      sync()
      // React links change routes without reloading the iframe.
      frame.addEventListener('devjar:render', sync)
    }
    iframe.addEventListener('load', trackRoute)
    trackRoute()
    return () => {
      iframe.removeEventListener('load', trackRoute)
      frame.removeEventListener('devjar:render', sync)
    }
  }, [])

  return (
    <section className="site-demo" id="sites">
      <div className="workflow">
        <div>
          <h2>Preview a whole site</h2>
          <p>Each React or Markdown file in <code>pages/</code> becomes a route, like Next.js. Here, one React page turns two hikes in <code>trails.json</code> into two URLs.</p>
          <ul className="file-tree" aria-label="Project files">
            <li>
              <span className="tree-row">
                <span className="tree-toggle" aria-hidden="true" />
                <svg width="16" height="14" viewBox="1 2 18 14" aria-hidden="true">
                  <path d="M1 4Q1 2 3 2H8L10 4H17Q19 4 19 6V14Q19 16 17 16H3Q1 16 1 14Z" fill="#529cdb" />
                  <rect x="1" y="6" width="18" height="10" rx="2" fill="#88cbf5" />
                </svg>
                pages<span className="tree-kind">Routes</span>
              </span>
              <ul>
                {pages.map(page =>
                  <li key={page.file}>
                    <a className="tree-row" href={page.href} target="trail-guide"
                      onClick={() => preview.current?.scrollIntoView({ block: 'nearest' })}
                      aria-current={page.paths.includes(path) ? 'page' : undefined}>
                      <FileIcon />{page.file}<span className="tree-kind">{page.kind}</span>
                    </a>
                  </li>
                )}
              </ul>
            </li>
            <li><span className="tree-row"><span className="tree-toggle" hidden /><FileIcon />trails.json<span className="tree-kind">Data</span></span></li>
          </ul>
          <Commands items={[
            { text: 'npx devjar dev', note: 'Preview pages/' },
            { text: 'npx devjar build', note: 'Export to dist/' },
          ]} />
        </div>
        <div className="sample-site">
          <div className="window-bar">
            <span className="window-lights" aria-hidden="true"><i /><i /><i /></span>
            <span className="window-url">localhost:3000{path}</span>
          </div>
          <iframe ref={preview} title="Trail guide" name="trail-guide" src={base} />
        </div>
      </div>
      <details className="theme-example">
        <summary>Building with Markdown only? Try a theme</summary>
        <MarkdownThemes />
      </details>
    </section>
  )
}

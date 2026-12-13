'use client'

import { useEffect, useRef, useState } from 'react'
import { Code } from '@sugar-high/react'
import { sampleFiles } from '../lib/sample-files'
import { Commands, Copy } from './command'
import './home.css'

const prompt = 'Create a React file, preview it with Devjar and export it as HTML. Follow https://devjar.vercel.app/llms.txt'

function DocumentIcon({ file }: { file: string }) {
  return (
    <svg className="document-art" viewBox="0 0 96 116" aria-hidden="true">
      <path d="M9 1H68L95 28V107Q95 115 87 115H9Q1 115 1 107V9Q1 1 9 1Z" fill="white" stroke="#d1d1d6" />
      <path d="M68 1V21Q68 28 75 28H95" fill="#f2f2f4" stroke="#d1d1d6" />
      {file === 'ridge.tsx' ? <>
        <rect x="10" y="35" width="76" height="48" rx="3" fill="#f7d8c6" />
        <circle cx="60" cy="50" r="10" fill="#fff2bd" />
        <path d="M10 58L27 48L42 59L51 56L67 63L86 52V78H10Z" fill="#e69d83" />
        <path d="M10 65L26 59L41 69L69 56L86 66V80H10Z" fill="#ae5761" />
        <path d="M10 67L25 71L37 66L60 75L86 66V80Q86 83 83 83H13Q10 83 10 80Z" fill="#573958" />
      </> : file === 'notes.md' ? <g strokeLinecap="round">
        <path d="M14 24H46M14 59H38" stroke="#3b434e" strokeWidth="5" />
        <path d="M14 36H81M14 43H68M24 70H77M24 78H62" stroke="#aaa9a1" strokeWidth="3" />
        <path d="M14 70H15M14 78H15" stroke="#c28c3d" strokeWidth="4" />
      </g> : <>
        <text x="13" y="57" fontFamily="system-ui, sans-serif" fontSize="17" fontWeight="300" fill="#1d1d1f">02:14.6</text>
        <rect x="14" y="66" width="30" height="11" rx="5.5" fill="#ececef" />
        <rect x="48" y="66" width="30" height="11" rx="5.5" fill="#f2542d" />
      </>}
      <text x="48" y="104" fill="#7e8081" fontSize="14" fontWeight="600" textAnchor="middle">
        {file.split('.').pop()?.toUpperCase()}
      </text>
    </svg>
  )
}

export function Banner() {
  const [active, setActive] = useState(sampleFiles[0])
  const [hover, setHover] = useState<string | null>(null)
  const [mode, setMode] = useState<'preview' | 'source' | null>(null)
  const [snippets, setSnippets] = useState<Record<string, string> | null>(null)
  const dialog = useRef<HTMLDialogElement>(null)
  const file = hover ?? active
  const output = file.replace(/\.[^.]+$/, '.html')

  useEffect(() => {
    fetch('/file-previews/sources.json').then(response => response.json())
      .then(setSnippets).catch(() => setSnippets({}))
  }, [])

  useEffect(() => {
    if (!hover) return
    function dismiss(event: KeyboardEvent) {
      if (event.key === 'Escape') setHover(null)
    }
    window.addEventListener('keydown', dismiss)
    return () => window.removeEventListener('keydown', dismiss)
  }, [hover])

  function open(name: string) {
    setActive(name)
    setHover(null)
    setMode('preview')
    dialog.current?.showModal()
  }

  const source = (hover || mode === 'source') && (
    <div className="source-card">
      <Code extension={file.split('.').pop()} controls={false} padding="0" fontSize="13px" wrapLongLines>
        {snippets ? snippets[file] ?? 'Source unavailable' : 'Loading…'}
      </Code>
    </div>
  )

  return (
    <section className="workflow home-hero">
      <div>
        <h1>Preview your code</h1>
        <p>Open a React or Markdown file in the browser with no install. Build it into a single HTML file you can share.</p>
        <Commands items={[
          { text: `npx devjar ${file}`, note: 'Preview' },
          { text: `npx devjar build ${file}`, note: `Export ${output}` },
        ]} />
        <div className="agent-prompt">
          <Copy text={prompt} label="Copy prompt for your coding agent" />
        </div>
      </div>
      <div className="sample-folder" role="group" aria-label="Example files">
        <div className="folder-bar">
          <span className="window-lights" aria-hidden="true"><i /><i /><i /></span>
          <svg width="16" height="14" viewBox="1 2 18 14" aria-hidden="true">
            <path d="M1 4Q1 2 3 2H8L10 4H17Q19 4 19 6V14Q19 16 17 16H3Q1 16 1 14Z" fill="#529cdb" />
            <rect x="1" y="6" width="18" height="10" rx="2" fill="#88cbf5" />
          </svg>
          Samples
        </div>
        <div className="folder-grid">
          {sampleFiles.map(name => (
            <div className="folder-item" key={name}
              onPointerEnter={event => {
                if (event.pointerType !== 'mouse' || mode) return
                const rect = event.currentTarget.getBoundingClientRect()
                event.currentTarget.classList.toggle('above', rect.bottom + 225 > innerHeight && rect.top > 225)
                setHover(name)
              }}
              onPointerLeave={() => setHover(null)}>
              <button aria-haspopup="dialog" onClick={() => open(name)}>
                <DocumentIcon file={name} />
                <span>{name}</span>
              </button>
              {hover === name && <div className="source-popover" aria-hidden="true">{source}</div>}
            </div>
          ))}
        </div>
        <div className="folder-hint">Open a file to preview it</div>
      </div>
      <dialog ref={dialog} className="file-preview" aria-label={`Preview of ${active}`}
        onClose={() => setMode(null)}
        onClick={event => {
          if (event.target === event.currentTarget) event.currentTarget.close()
        }}>
        <div className="preview-bar">
          <button className="window-close" aria-label="Close preview" onClick={() => dialog.current?.close()}>
            <svg viewBox="0 0 8 8" aria-hidden="true"><path d="M2 2L6 6M6 2L2 6" /></svg>
          </button>
          <strong>{active}</strong>
          <button className="mode-toggle" onClick={() => setMode(mode === 'source' ? 'preview' : 'source')}>
            {mode === 'source' ? 'Preview' : 'Source'}
          </button>
        </div>
        {mode === 'source' && source}
        {mode && (
          <iframe hidden={mode === 'source'} title={`Preview of ${active}`} src={`/file-previews/${output}`}
            onLoad={event => event.currentTarget.contentWindow?.addEventListener('keydown', key => {
              if (key.key === 'Escape') dialog.current?.close()
            })} />
        )}
      </dialog>
    </section>
  )
}

import { useEffect, useRef, useState } from 'react'

export function Commands({ items }: { items: { text: string, note: string }[] }) {
  return (
    <ul className="commands">
      {items.map(item =>
        <li key={item.text}>
          <code>{item.text}</code>
          <span className="command-note">{item.note}</span>
          <Copy text={item.text} label="" />
        </li>
      )}
    </ul>
  )
}

export function Copy({ text, label }: { text: string, label: string }) {
  const [status, setStatus] = useState('')
  const timeout = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  useEffect(() => () => clearTimeout(timeout.current), [])

  async function copy() {
    try {
      await navigator.clipboard.writeText(text)
      setStatus('Copied')
    } catch {
      setStatus('Copy failed')
    }
    clearTimeout(timeout.current)
    timeout.current = setTimeout(() => setStatus(''), 2000)
  }

  return (
    <span className="copy-action">
      <button onClick={copy} aria-label={label || `Copy ${text}`} title="Copy">
        {label}
        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true">
          <rect x="8" y="8" width="12" height="12" rx="2" />
          <path d="M16 8V4H4v12h4" />
        </svg>
      </button>
      <span role="status">{status}</span>
    </span>
  )
}

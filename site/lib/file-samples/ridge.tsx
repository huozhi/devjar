import { useEffect, useState } from 'react'

const palettes = {
  Dusk: ['#f7d8c6', '#fff2bd', '#e69d83', '#d97565', '#ae5761', '#814566', '#573958', '#322944'],
  Pacific: ['#f6edd8', '#ff562c', '#9cbcca', '#668fad', '#417aaa', '#235c94', '#123e76', '#102e56'],
  Forest: ['#f5e6bf', '#eb662b', '#a8bb91', '#86a680', '#528a73', '#306b59', '#1d524a', '#143b37'],
}

const themes = Object.entries(palettes)

function ridge(layer: number, seed: number) {
  const phase = seed * 1.7 + layer * 1.45
  return Array.from({ length: 401 }, (_, i) => {
    const x = i * 2
    const elevation = 45 * Math.sin(x / 135 + phase) + 22 * Math.sin(x / 70 - phase)
      + 7 * Math.cos(x / 21 + phase) + 3 * Math.cos(x / 9 - phase)
      + 2 * Math.sin(x * 3.75 + phase) + 1.5 * Math.cos(i * 2.7 + seed)
    return `${x},${(174 + layer * 44 + elevation).toFixed(1)}`
  }).join(' ')
}

export default function Ridge() {
  const [theme, setTheme] = useState(0)
  const [seed, setSeed] = useState(0)
  const [playing, setPlaying] = useState(false)
  const [sky, sun, ...hills] = themes[theme][1]

  useEffect(() => {
    const preference = window.matchMedia('(prefers-reduced-motion: reduce)')
    const sync = () => setPlaying(!preference.matches)
    sync()
    preference.addEventListener('change', sync)
    return () => preference.removeEventListener('change', sync)
  }, [])

  useEffect(() => {
    if (!playing) return
    const timer = setInterval(() => {
      if (document.hidden) return
      setSeed(current => current + 1)
      setTheme(current => (current + 1) % themes.length)
    }, 3500)
    return () => clearInterval(timer)
  }, [playing, theme])

  return (
    <main>
      <title>Ridge</title>
      <style>{`
        body { margin: 0; background: #fff; color: #1d1d1f; }
        main { max-width: 1000px; margin: auto; font: 14px system-ui, sans-serif; }
        svg { display: block; width: 100%; }
        rect, circle { transition: fill 1.2s ease-in-out; }
        path { transition: d 1.6s ease-in-out, fill 1.2s ease-in-out; }
        footer { display: flex; align-items: center; padding: 0 5%; height: 66px; }
        button { cursor: pointer; background: transparent; padding: 0; border: 0; font: inherit; color: inherit; }
        button[aria-pressed] { display: grid; place-items: center; width: 40px; height: 44px; }
        button span {
          width: 26px;
          height: 26px;
          border-radius: 50%;
          transform: scale(.58);
          outline: 1px solid transparent;
          outline-offset: 3px;
          transition: transform .45s cubic-bezier(.2,.8,.25,1.3), outline-color .35s;
        }
        button[aria-pressed=true] span { transform: scale(1); outline-color: currentColor; }
        @media (prefers-reduced-motion: reduce) {
          path, rect, circle, button span { transition: none; }
        }
        button:last-child { margin-left: auto; padding: 10px 0; font-weight: 500; }
      `}</style>
      <svg viewBox="0 0 800 440" role="img" aria-label="Sun over six mountain ridges">
        <defs>
          <filter id="paper">
            <feTurbulence type="fractalNoise" baseFrequency=".66" numOctaves="3" stitchTiles="stitch" />
            <feColorMatrix type="saturate" values="0" />
          </filter>
        </defs>
        <rect width="800" height="440" fill={sky} />
        <circle cx="546" cy="142" r="79" fill={sun} />
        {hills.map((color, i) =>
          <path key={i} d={`M0,440 L${ridge(i, seed)} 800,440 Z`} fill={color} />
        )}
        <rect width="800" height="440" filter="url(#paper)" opacity=".37" style={{ mixBlendMode: 'overlay' }} />
      </svg>
      <footer>
        {themes.map(([name, colors], index) =>
          <button key={name} title={name} aria-label={name} aria-pressed={theme === index}
            onClick={() => setTheme(index)}>
            <span style={{ backgroundColor: colors[5] }} />
          </button>
        )}
        <button onClick={() => setPlaying(!playing)}>{playing ? 'Pause' : 'Play'}</button>
      </footer>
    </main>
  )
}

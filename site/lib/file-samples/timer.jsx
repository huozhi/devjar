import { useEffect, useState } from 'react'

function format(ms) {
  const seconds = Math.floor(ms / 1000)
  const minutes = String(Math.floor(seconds / 60)).padStart(2, '0')
  return `${minutes}:${String(seconds % 60).padStart(2, '0')}.${Math.floor(ms / 100) % 10}`
}

export default function Timer() {
  const [startedAt, setStartedAt] = useState(null)
  const [saved, setSaved] = useState(0)
  const [now, setNow] = useState(0)
  const [laps, setLaps] = useState([])
  const running = startedAt !== null
  const time = running ? saved + now - startedAt : saved

  useEffect(() => {
    if (!running) return
    let frame = requestAnimationFrame(function tick() {
      setNow(performance.now())
      frame = requestAnimationFrame(tick)
    })
    return () => cancelAnimationFrame(frame)
  }, [running])

  function toggle() {
    const at = performance.now()
    if (running) setSaved(time)
    setNow(at)
    setStartedAt(running ? null : at)
  }

  function lap() {
    if (running) setLaps([time, ...laps])
    else { setSaved(0); setLaps([]) }
  }

  return (
    <main>
      <style>{`
        body { margin: 0; background: #fff; color: #1d1d1f; }
        main { display: grid; align-content: center; gap: 28px; height: 100vh;
          padding: 0 9%; font: 15px system-ui, sans-serif; }
        span { color: #8e8e93; }
        output { font: 200 clamp(56px, 17vw, 132px)/1 system-ui, sans-serif;
          font-variant-numeric: tabular-nums; letter-spacing: -.04em; }
        .actions { display: flex; gap: 10px; }
        button { width: 96px; height: 40px; border: 0; border-radius: 20px; cursor: pointer;
          font: 500 14px system-ui; color: #1d1d1f; background: #f0f0f2; }
        button:last-child { color: #fff; background: #f2542d; }
        button:disabled { opacity: .45; cursor: default; }
        ol { height: 96px; margin: 0; padding: 0; list-style: none; overflow: hidden;
          color: #6e6e73; font-variant-numeric: tabular-nums; }
        li { display: flex; justify-content: space-between; height: 32px; align-items: center;
          border-top: 1px solid #e5e5ea; }
`}</style>
      <span>Summit splits</span>
      <output>{format(time)}</output>
      <div className="actions">
        <button onClick={lap} disabled={!running && !time}>{running || !time ? 'Lap' : 'Reset'}</button>
        <button onClick={toggle}>{running ? 'Pause' : 'Start'}</button>
      </div>
      <ol>
        {laps.map((at, i) =>
          <li key={laps.length - i}>Lap {laps.length - i}{format(at - (laps[i + 1] ?? 0))}</li>
        )}
      </ol>
    </main>
  )
}

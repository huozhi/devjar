import type trails from './trails.json'
import './guide.css'

export function Guide({ home, children }: { home: string, children: React.ReactNode }) {
  return <main>
    <header>
      <a className="brand" href={home}>
        <svg viewBox="0 0 20 20" aria-hidden="true"><path d="M1 17L7.5 6L11 12L13.5 8.5L19 17Z" /></svg>
        Trail guide
      </a>
      <nav>
        <a href={home} aria-current="page">Hikes</a>
        <a href={home + 'about/'}>About</a>
      </nav>
    </header>
    {children}
  </main>
}

export function Profile({ trail }: { trail: typeof trails[number] }) {
  return <>
    <svg className="profile" viewBox="0 0 180 85" aria-label="Elevation profile" role="img">
      {[25, 50, 75].map(y => <path key={y} d={`M0 ${y}h180`} stroke="#ececef" />)}
      <polygon fill={trail.color} points={`0,85 ${trail.profile.map((height, i) => `${i * 10},${85 - height}`).join(' ')} 180,85`} />
    </svg>
    <strong>{trail.name}</strong>
    <span>{trail.distance} km · {trail.gain} m ascent</span>
  </>
}

import { Guide, Profile } from '../guide'
import trails from '../trails.json'

export function paths() {
  return trails.map(({ slug }) => ({ trail: slug }))
}

export default function Trail({ params }: { params: { trail: string } }) {
  const trail = trails.find(item => item.slug === params.trail)!
  return <Guide home="../">
    <a className="back" href="../">← All hikes</a>
    <article>
      <Profile trail={trail} />
      <p>{trail.description}</p>
    </article>
  </Guide>
}

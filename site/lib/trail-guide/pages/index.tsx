import { Guide, Profile } from '../guide'
import trails from '../trails.json'

export default function Index() {
  return <Guide home="./">
    <h1>Day hikes</h1>
    <p className="lead">Two walks from the same trailhead.</p>
    <section>
      {trails.map(trail =>
        <a key={trail.slug} href={`./${trail.slug}/`}><Profile trail={trail} /></a>
      )}
    </section>
  </Guide>
}

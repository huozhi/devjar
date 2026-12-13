import { SiteHeader } from '../components/site-nav'
import { Footer } from '../components/footer'
import { DeployDemo } from '../components/deploy-demo'
import { Banner } from '../components/banner'
import { ExampleGallery } from '../components/example-gallery'
import { Analytics } from "@vercel/analytics/react"
import { Code } from '@sugar-high/react'
import '../styles.css'

const title = 'Devjar — Preview your code'
const description = 'Preview React or Markdown without installing dependencies. Export a single HTML file, build a static site, or embed live previews.'

const snippet = `import { DevJar } from 'devjar'

<DevJar files={{
  'pages/index.tsx':
    'export default () => <h1>Hi</h1>',
}} />`

export default function Page() {
  return (
    <>
      <title>{title}</title>
      <meta name="description" content={description} />
      <meta name="author" content="@huozhi" />
      <meta property="og:title" content={title} />
      <meta property="og:description" content={description} />
      <meta name="twitter:title" content={title} />
      <meta name="twitter:description" content={description} />
      <link rel="alternate" type="text/plain" title="Devjar agent reference" href="/llms.txt" />
      <SiteHeader active={undefined} />
      <main className="home-page">
        <Banner />
        <DeployDemo />
        <section id="live-demo" className="embed-demo">
          <div className="embed-intro">
            <div>
              <h2>Embed live React previews</h2>
              <p>Pass files to the <code>DevJar</code> component in your React app. Edit a file below to see the preview update.</p>
            </div>
            <div className="embed-snippet">
              <Code extension="tsx" controls={false} padding="0" fontSize="13px">{snippet}</Code>
            </div>
          </div>
          <ExampleGallery />
          <a href="/docs#devjar-component">Add DevJar to your app ↗</a>
        </section>
      </main>
      <Footer />
      <Analytics />
    </>
  )
}

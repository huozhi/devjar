import { Footer } from '../components/footer'
import { DeployDemo } from '../components/deploy-demo'
import { PreviewDemo } from '../components/preview-demo'
import { Banner } from '../components/banner'
import { ExampleGallery } from '../components/example-gallery'
import { Analytics } from "@vercel/analytics/react"
import '../styles.css'

const title = 'Devjar — Run React from a single file'
const description = 'Run React from a single file, export standalone HTML or static sites, and embed live previews.'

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
      <main>
        <Banner />

        <div className="playground-container" id="live-demo">
          <div className="playground-wrapper">
            <ExampleGallery />
          </div>
        </div>
        <PreviewDemo />
        <DeployDemo />
      </main>
      <Footer />
      <Analytics />
    </>
  )
}

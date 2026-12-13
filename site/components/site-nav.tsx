import { GitHubLink } from './github-link'

export function SiteNav({ active }: { active: 'docs' | undefined }) {
  return <nav className="site-nav" aria-label="Page navigation">
    <a href="/docs" aria-current={active === 'docs' ? 'page' : undefined}>Docs</a>
    <GitHubLink />
  </nav>
}

export function SiteHeader({ active }: { active: 'docs' | undefined }) {
  return (
    <header className="site-header">
      <a className="site-brand" href="/"><img src="/icon.svg" width="36" height="36" alt="" />devjar</a>
      <SiteNav active={active} />
    </header>
  )
}

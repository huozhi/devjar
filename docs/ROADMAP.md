# Devjar roadmap

Keep product ideas, open questions, and decisions here. Each proposal should
name the user problem and a small way to test it. Move finished work to the
user docs. These ideas do not promise a release date or public API.

## Current direction

Run a React file, edit it live, and share the result as HTML. Keep the same
imports working when the file grows into a static site or opens in a playground.
Keep CLI settings in flags and preserve the zero-setup path.

| Capability | Current scope | Next check |
| --- | --- | --- |
| Single-file builds | React and Markdown to one HTML file, optional `-o` | Open an exported report on a different machine. Identify unsupported external resources such as Workers and runtime fetches. |
| Dependency resolution | Local packages, versioned CDN URLs, persistent build cache, offline and refresh modes | Rebuild with the CDN unavailable. Check cache misses for transitive packages and assets. |
| Shared runtime core | Common import resolution, linking and invalidation for disk and virtual files. One dependency graph for project builds and prerendering. | Compare the same project in an iframe, CLI preview, and exported HTML. Track differences in CSS, assets, cycles and refresh behavior. |

## Next investigations

### Reproducible builds

A cache can expire and a version range can drift. Explore an opt-in dependency
snapshot with resolved URLs, redirects and content digests. Verify that a clean
machine reproduces the same dependency tree or reports the changed resource.
Keep local packages live. Measure cache growth and decide how to evict old entries.

### Project graph and incremental builds

Measure cold builds, warm builds and a one-file edit for 1, 100 and 1,000 routes.
Include many pages sharing one component and many paths sharing one entry.
Use the results to prioritize incremental transforms, affected-route rendering
and bounded parallel work. Preserve CSS order and Fast Refresh boundaries.

### Isolated previews

Hosts that run user submissions need an independent preview origin. Define the
trust boundary, messaging contract, asset hosting, navigation and cleanup
before offering this mode. Review it separately. Current previews require trusted code.

## Ideas to validate

### Programmatic exports

An editor already holds source in memory. Explore passing the same file map
used by DevJar to a Node builder and returning HTML or a directory of assets.
For a browser-only editor, evaluate an HTML or ZIP download without uploading
source. Prototype against a real integration before adding package entry points
such as `devjar/node` or `devjar/browser`. Neither is currently public.

### Agent diagnostics

The terminal already reports browser failures after a browser loads the page.
A script can read a build exit code today. Try an automated edit and retry loop
with an occupied port, a missing import, a prerender exception and a click-time
exception. Record failures caused by parsing text or missing a browser event.

If parsing is the bottleneck, start with opt-in JSON lines for the ready URL,
diagnostic phase, file, location and message. Consider a separate check command
only if running a full build is too costly. Keep browser verification optional.
A successful compile cannot establish that an interaction works.

## Out of scope

Keep the CLI focused on browser projects and static output. Avoid adding an
application server, RSC, executable API routes, databases or a config file.

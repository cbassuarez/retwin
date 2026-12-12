import { renderToStaticMarkup, renderToString } from 'react-dom/server'
import { LazyMotion, domAnimation } from 'framer-motion'
import { publicPages, type PublicPage } from './app/publicPages'
import { Welcome } from './app/Welcome'

// Render only public content. Storage, imports, the camera and the workspace
// belong to App, which starts in the browser after this document arrives.
export function render(template: string, page: PublicPage) {
  const { url, title, description } = publicPages[page]
  const head = renderToStaticMarkup(<>
    <title>{title}</title>
    <meta name="description" content={description} />
    <link rel="canonical" href={url} />
    <meta property="og:type" content="website" />
    <meta property="og:site_name" content="retwin" />
    <meta property="og:url" content={url} />
    <meta property="og:title" content={title} />
    <meta property="og:description" content={description} />
    <meta property="og:image" content={publicPages.home.url + 'icon-512.png'} />
    <meta property="og:image:alt" content="retwin" />
    <meta name="twitter:card" content="summary" />
  </>)
  const body = renderToString(
    <LazyMotion features={domAnimation} strict>
      <Welcome page={page} ready={false} sessions={[]} onOpen={() => {}} onNew={() => {}}
        onResume={() => {}} onImport={async () => {}} onLayout={async () => {}} />
    </LazyMotion>,
  )
  return template.replace('<!--retwin-head-->', () => head)
    .replace('<!--retwin-page-->', () => `<div id="root" data-page="${page}">${body}</div>`)
}

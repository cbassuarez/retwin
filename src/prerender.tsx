import { renderToStaticMarkup, renderToString } from 'react-dom/server'
import { Fragment } from 'react'
import { LazyMotion, domAnimation } from 'framer-motion'
import { publicPages, shareImages } from './app/publicPages'
import { isReadingPage, type DocumentId, type ReadingPage } from './app/reading/paths'
import { Reader } from './app/reading/Reader'
import { articles, posts, readingImages, readingMeta } from './app/reading/content'
import { Welcome } from './app/Welcome'

const website = { '@type':'WebSite', '@id':publicPages.home.url + '#website',
  name:'retwin', url:publicPages.home.url, inLanguage:'en-US' }
const publisher = { '@type':'Organization', '@id':publicPages.home.url + '#publisher',
  name:'retwin', url:publicPages.home.url }

function structuredPublic(page: keyof typeof publicPages) {
  const { title, description, url } = publicPages[page]
  return { '@context':'https://schema.org', '@graph':[
    { ...website, publisher:{ '@id':publisher['@id'] } },
    publisher,
    { '@type':page === 'about' ? 'AboutPage' : 'WebPage', '@id':url + '#webpage',
      name:title, description, url, inLanguage:'en-US',
      isPartOf:{ '@id':website['@id'] }, publisher:{ '@id':publisher['@id'] },
      primaryImageOfPage:{ '@type':'ImageObject', url:shareImages(page)[0].url },
    },
  ] }
}

function structuredReading(page: ReadingPage) {
  const { title, description, url } = readingMeta(page)
  const base = { '@context':'https://schema.org', '@id':url + '#content',
    name:title, description, url, inLanguage:'en-US', publisher, isPartOf:website,
    image:readingImages(page).map(image => image.url) }
  if (page === 'blog') return { ...base, '@type':'Blog',
    blogPost: posts.map(post => ({ '@type':'BlogPosting', headline:articles[post].title[0], url:readingMeta(post).url })) }
  if (page === 'howTo') return { ...base, '@type':'HowTo',
    step:articles.howTo.sections.map(({id,title,paragraphs}, index) => ({
      '@type':'HowToStep', name:title[0], position:index + 1, url:url + '#' + id,
      text:paragraphs.map(line => line[0].replace(/\[\[(.+?)\]\]/g, '$1')).join(' '),
    })) }
  return { ...base, '@type':'BlogPosting', headline:articles[page].title[0], mainEntityOfPage:url,
    articleSection:articles[page].sections.map(s => s.title[0]) }
}

// Render only public content. Storage, imports, the camera and the workspace
// belong to App, which starts in the browser after this document arrives.
export function render(template: string, page: DocumentId) {
  const { url, title, description } = isReadingPage(page) ? readingMeta(page) : publicPages[page]
  const images = isReadingPage(page) ? readingImages(page) : shareImages(page)
  const head = renderToStaticMarkup(<>
    <title>{title}</title>
    <meta name="description" content={description} />
    <link rel="canonical" href={url} />
    <meta property="og:type" content={posts.some(post => post === page) ? 'article' : 'website'} />
    <script type="application/ld+json" dangerouslySetInnerHTML={{
      __html:JSON.stringify(isReadingPage(page) ? structuredReading(page) : structuredPublic(page)).replaceAll('<', '\\u003c'),
    }} />
    <meta property="og:locale" content="en_US" />
    <meta property="og:site_name" content="retwin" />
    <meta property="og:url" content={url} />
    <meta property="og:title" content={title} />
    <meta property="og:description" content={description} />
    {images.map(image => <Fragment key={image.url}>
      <meta property="og:image" content={image.url} />
      <meta property="og:image:type" content="image/png" />
      <meta property="og:image:width" content={String(image.width)} />
      <meta property="og:image:height" content={String(image.height)} />
      <meta property="og:image:alt" content={image.alt} />
    </Fragment>)}
    <meta name="twitter:card" content="summary_large_image" />
    <meta name="twitter:title" content={title} />
    <meta name="twitter:description" content={description} />
    <meta name="twitter:image" content={images[0].url} />
    <meta name="twitter:image:alt" content={images[0].alt} />
  </>)
  const body = renderToString(
    <LazyMotion features={domAnimation} strict>
      {isReadingPage(page) ? <Reader page={page} /> :
        <Welcome page={page} ready={false} sessions={[]} onOpen={() => {}} onNew={() => {}}
          onResume={() => {}} onImport={async () => {}} onLayout={async () => {}} onModel={() => {}} />}
    </LazyMotion>,
  )
  return template.replace('<!--retwin-head-->', () => head)
    .replace('<!--retwin-page-->', () => `<div id="root" data-page="${page}">${body}</div>`)
}

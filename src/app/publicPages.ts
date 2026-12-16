import { locale, t } from '../i18n'

export const publicPages = {
  home: {
    url: 'https://retwin.app/',
    cover: 'retwin',
    artwork: 'Two curved mesh walls projected onto bright tape lines on a blue grid.',
    headline: 'Your 3D files, at full scale.',
    title: 'Tape your 3D files in physical space using retwin',
    description: 'Turn a 3D scan into a full-scale floor layout. Preview the plan on a supported phone, check each corner with a tape measure and print a field sheet.',
  },
  about: {
    url: 'https://retwin.app/about.html',
    cover: 'guide',
    artwork: 'A roll of bright tape follows the footprint of a five-wall room on a blue grid.',
    headline: 'Walk the room at full scale.',
    title: 'How retwin works | Walk your 3D layout at full scale',
    description: 'Turn a 3D file into a full-scale tape plan. Compare three layouts of the same room, see what to measure on site and learn where retwin stores your scans.',
  },
}

export type PublicPage = keyof typeof publicPages

export function shareImages(page: PublicPage) {
  const { cover, artwork, headline } = publicPages[page]
  const base = publicPages.home.url + 'share/' + cover
  return [
    { url: base + '.png', width: 1200, height: 630, alt: 'retwin. ' + headline + ' ' + artwork },
    { url: base + '-square.png', width: 1080, height: 1080, alt: 'retwin. ' + artwork },
  ]
}

// The public HTML has English defaults. Match client-side metadata to the
// translated document, including when the guide opens from a saved project.
export function localizePage(page: PublicPage) {
  const { title, description } = publicPages[page]
  setDocumentMeta({ title: t(title), description: t(description), url: publicPages[page].url }, shareImages(page))
}

export function setDocumentMeta({ title, description, url }: {title:string; description:string; url:string}, images:ReturnType<typeof shareImages>) {
  document.title = title
  const canonical = document.querySelector<HTMLLinkElement>('link[rel="canonical"]')
  if (canonical) canonical.href = url
  const meta = (selector: string, content: string) => {
    document.querySelector<HTMLMetaElement>('meta[' + selector + ']')?.setAttribute('content', content)
  }
  meta('name="description"', description)
  meta('property="og:description"', description)
  meta('property="og:title"', document.title)
  meta('property="og:locale"', locale().replace('-', '_'))
  meta('property="og:url"', url)
  meta('name="twitter:title"', document.title)
  meta('name="twitter:description"', description)
  meta('name="twitter:image"', images[0].url)
  meta('name="twitter:image:alt"', images[0].alt)
  for (const [property, field] of [['og:image', 'url'], ['og:image:alt', 'alt']] as const) {
    document.querySelectorAll<HTMLMetaElement>('meta[property="' + property + '"]').forEach((el, i) => {
      if (images[i]) el.content = images[i][field]
    })
  }
}

export function documentPage(): PublicPage {
  return document.getElementById('root')?.dataset.page === 'about' ? 'about' : 'home'
}

// Preserve bookmarks and let an active layout open the guide in place.
export function route(): PublicPage | 'start' | 'work' | 'models' {
  switch (location.hash) {
    case '#work': return 'work'
    case '#start': return 'start'
    case '#models': return 'models'
    case '#about':
    case '#scan':
    case '#field':
    case '#checks':
    case '#faq':
    case '#files': return 'about'
    case '#home': return 'home'
    default: return documentPage()
  }
}

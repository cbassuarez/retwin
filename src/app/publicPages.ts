export const publicPages = {
  home: {
    url: 'https://retwin.app/',
    title: 'Tape your 3D files in physical space using retwin',
    description: 'Turn a 3D scan into a full-scale floor layout. Preview the plan on a supported phone, check each corner with a tape measure and print a field sheet.',
  },
  about: {
    url: 'https://retwin.app/about.html',
    title: 'How retwin works | From a 3D scan to a full-scale tape plan',
    description: 'Learn which 3D files retwin accepts, how to transfer a plan to a phone, how to check tape lines and where retwin stores your scans.',
  },
}

export type PublicPage = keyof typeof publicPages

export function documentPage(): PublicPage {
  return document.getElementById('root')?.dataset.page === 'about' ? 'about' : 'home'
}

// Preserve bookmarks and let an active layout open the guide in place.
export function route() {
  switch (location.hash) {
    case '#work': return 'work'
    case '#start': return 'start'
    case '#about':
    case '#scan':
    case '#files': return 'about'
    case '#home': return 'home'
    default: return documentPage()
  }
}

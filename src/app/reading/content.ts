import { languageQuery, locale, t } from '../../i18n'
import { launch, translate } from '../../i18n/core'
import { publicPages } from '../publicPages'
import { readingFiles, type ReadingPage } from './paths'
import type { Line, Reading } from './types'
import howTo from './howTo'
import walkthrough from './walkthrough'
import model from './model'
import scan from './scan'

export const posts = ['walkthrough', 'model', 'scan'] as const
export type Post = typeof posts[number]
export const articles: Record<Exclude<ReadingPage, 'blog'>, Reading> = { howTo, walkthrough, model, scan }

// Article text stays in the reading chunk. A translation can move a command
// without duplicating that control's wording in all the language catalogs.
export function say(line: Line) {
  const tag = locale()
  const lang = launch.findIndex(code => tag.startsWith(code + '-'))
  return lang === -1 ? translate({}, tag, line[0]) : line[lang + 1]
}

export const blogTitle: Line = ['From plan to floor','Vom Plan auf den Boden','Du plan au sol','図面から実寸へ','Del plano al piso','Da planta ao piso']
export const blogIntro: Line = [
  'Try the layout on the floor. Check the scan against the room. Find out what to change while it still takes just a strip of tape.',
  'Probieren Sie den Entwurf auf dem Boden aus. Vergleichen Sie den Scan mit dem Raum. Jetzt genügt noch ein Streifen Klebeband, um etwas zu ändern.',
  'Testez le plan au sol et comparez le scan à la pièce. Repérez les changements à faire tant qu’il suffit de déplacer un morceau de ruban adhésif.',
  '床でレイアウトを試し、スキャンと実際の部屋を照合します。テープを貼り直すだけで済むうちに、変更点を見つけましょう。',
  'Prueba la distribución en el piso y compara el escaneo con la habitación. Descubre qué cambiar cuando todavía basta con mover una tira de cinta adhesiva.',
  'Teste o layout no piso e compare a digitalização com o ambiente. Descubra o que mudar enquanto ainda basta mover uma tira de fita adesiva.',
]
export const topic: Record<Post, Line> = {
  walkthrough:['Floor plans','Grundrisse','Plans au sol','間取り図','Planos de planta','Plantas baixas'],
  model:['3D models','3D-Modelle','Modèles 3D','3Dモデル','Modelos 3D','Modelos 3D'],
  scan:['Room scans','Raumscans','Scans de pièces','部屋のスキャン','Escaneos de habitaciones','Digitalização de ambientes'],
}

// Social images are snapshots of the English documents, even for a translated visit.
export function readingImages(page: ReadingPage) {
  const base = publicPages.home.url + 'share/' + readingFiles[page].replace(/\.html$/, '')
  const alt = 'retwin. ' + (page === 'blog' ? blogTitle[0] : articles[page].title[0])
  return [
    { url:base + '.png', width:1200, height:630, alt },
    { url:base + '-square.png', width:1080, height:1080, alt },
  ]
}

export function readingMeta(page: ReadingPage) {
  const title = page === 'blog' ? say(blogTitle) + ' | ' + t('Blog') : say(articles[page].title)
  return {
    title: page === 'howTo' ? title : title + ' | retwin',
    description: page === 'blog' ? say(blogIntro) : say(articles[page].description),
    url: publicPages.home.url + readingFiles[page],
  }
}

export function readingHref(page: ReadingPage | 'home' | 'start' | 'example' | 'about') {
  const query = languageQuery()
  if (page === 'example') return './' + (query ? query + '&' : '?') + 'example=room#start'
  if (page === 'start') return './' + query + '#start'
  if (page === 'home') return './' + query
  return './' + (page === 'about' ? 'about.html' : readingFiles[page]) + query
}

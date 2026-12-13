import { ArrowRight, ArrowUp, ChevronRight, Download } from 'lucide-react'
import { useEffect, useState, useSyncExternalStore } from 'react'
import { languagePreference, subscribeLanguage, t } from '../../i18n'
import { exampleRoomObj } from '../../lib/exampleRoom'
import { LanguageMenu } from '../LanguageMenu'
import { Mitre } from '../Mitre'
import { AboutGrid } from '../SectionDrawing'
import { StepSketch } from '../StepSketch'
import { Brand } from '../Welcome'
import { setDocumentMeta } from '../publicPages'
import { articles, blogIntro, blogTitle, posts, readingHref, readingImages, readingMeta, say, topic, type Post } from './content'
import { Demo, TapeEdge } from './Drawings'
import { ScanComparison } from './ScanComparison'
import type { ReadingPage } from './paths'
import type { Line, Reading } from './types'

const example = 'data:text/plain;charset=utf-8,' + encodeURIComponent(exampleRoomObj())
const sectionLabel: Line = ['On this page','Auf dieser Seite','Sur cette page','このページの内容','En esta página','Nesta página','In questa pagina','本页内容','이 페이지의 내용']
const topLabel: Line = ['Back to top','Nach oben','Haut de page','ページ上部へ','Volver arriba','Voltar ao início','Torna su','返回顶部','맨 위로']

function text(line: Line) {
  return say(line).split(/\[\[(.+?)\]\]/g).map((segment, i) =>
    i % 2 === 1 ? <strong key={i}>{t(segment)}</strong> : segment)
}

function OpenPlanner({ sample = false }: {sample?:boolean}) {
  return <Mitre href={readingHref(sample ? 'example' : 'start')}>
    {t(sample ? 'Try an example' : 'Open planner')}
  </Mitre>
}

const nextStep = {
  walkthrough: { section:'bring-the-plan', guide:'example' },
  model: { section:'export', guide:'file' },
  scan: { section:'corners', guide:'file' },
} as const

function Contents({ sections }: {sections: Reading['sections']}) {
  const [active, select] = useState('')
  useEffect(() => {
    const nodes = sections.map(s => document.getElementById(s.id)!)
    function update() {
      const top = Math.min(160, innerHeight * .22)
      const visible = nodes.filter(n => n.getBoundingClientRect().top <= top)
      select(visible.at(-1)?.id ?? '')
    }
    update()
    window.addEventListener('scroll', update, { passive:true })
    window.addEventListener('resize', update)
    return () => {
      window.removeEventListener('scroll', update)
      window.removeEventListener('resize', update)
    }
  }, [sections])
  return <aside className="reading-index">
    <h2>{say(sectionLabel)}</h2>
    <ol>{sections.map(({ id, title }, i) => <li key={id}>
      <a href={'#' + id} aria-current={active === id ? 'location' : undefined}>
        <span>{String(i + 1).padStart(2, '0')}</span>{say(title)}
      </a>
    </li>)}</ol>
  </aside>
}

function Blog() {
  return <>
    <div className="reading-mast">
      <div><p className="reading-kicker">{t('Blog')}</p><h1>{say(blogTitle)}</h1></div>
      <p>{say(blogIntro)}</p>
    </div>
    <div className="reading-paper">
      <div className="reading-posts">
        {posts.map(post => (
          <a className="reading-tile" key={post} href={readingHref(post)}>
            <div className="reading-plate" aria-hidden="true">
              <Demo post={post} preview />
            </div>
            <div>
              <p className="reading-kicker">{say(topic[post])}<ArrowRight aria-hidden size={24} /></p>
              <h2>{say(articles[post].title)}</h2>
              <p>{say(articles[post].description)}</p>
            </div>
          </a>
        ))}
      </div>
    </div>
  </>
}

function Related({ post }: {post:Post}) {
  return <a className="reading-related" href={readingHref(post)}>
    <span>{say(topic[post])}</span>
    <span>{say(articles[post].title)} <ArrowRight size={21} aria-hidden /></span>
  </a>
}

function Article({ page }: {page:Exclude<ReadingPage,'blog'>}) {
  const article = articles[page]
  const tutorial = page === 'howTo'
  return <article>
    <div className="reading-hero">
      <div>
        <p className="reading-kicker">{tutorial ? t('Guide') : <><a href={readingHref('blog')}>{t('Blog')}</a><ChevronRight size={14} aria-hidden />{say(topic[page])}</>}</p>
        <h1>{say(article.title)}</h1>
        <p className="reading-intro">{say(article.intro)}</p>
        <div className="reading-actions">
          <OpenPlanner sample={tutorial || page === 'walkthrough'} />
          {tutorial ? <a href={example} download="Example room.obj"><Download size={17} aria-hidden />{t('Example room (.obj)')}</a>
            : <a href={'#' + article.sections[0].id}>{say(article.sections[0].title)} <ArrowRight size={17} aria-hidden /></a>}
        </div>
      </div>
      {tutorial ? <StepSketch /> : <Demo post={page} />}
    </div>
    <div className="reading-paper">
      <div className="reading-body">
        <Contents sections={article.sections} />
        <div className="reading-text">
          {article.sections.map(({ id, title, paragraphs }, i) => (
            <section key={id} id={id}>
              <h2>{tutorial && <span>{String(i+1).padStart(2,'0')}</span>}{say(title)}</h2>
              {paragraphs.map((line,j) => <p key={j}>{text(line)}</p>)}
              {page === 'scan' && id === 'corners' && <ScanComparison />}
              {!tutorial && id === nextStep[page].section && <div className="reading-inline-actions">
                <a className="reading-inline needs-script" href={readingHref(page === 'walkthrough' ? 'example' : 'start')}>
                  {t(page === 'walkthrough' ? 'Try an example' : 'Open planner')} <ArrowRight size={18} aria-hidden />
                </a>
                <a className="reading-inline" href={readingHref('howTo') + '#' + nextStep[page].guide}>
                  {t('How to use retwin')} <ArrowRight size={18} aria-hidden />
                </a>
              </div>}
              {tutorial && id === 'file' && <a className="reading-inline" href={readingHref('scan')}>{say(articles.scan.title)} <ArrowRight size={18} aria-hidden /></a>}
              {tutorial && id === 'tape' && <TapeEdge />}
            </section>
          ))}
          <p className="reading-point">{say(article.takeaway)}</p>
          <Related post={page === 'walkthrough' ? 'model' : page === 'model' ? 'scan' : 'walkthrough'} />
        </div>
      </div>
    </div>
  </article>
}

export function Reader({ page }: {page:ReadingPage}) {
  const language = useSyncExternalStore(subscribeLanguage, languagePreference, languagePreference)
  useEffect(() => setDocumentMeta(readingMeta(page), readingImages(page)), [language, page])
  useEffect(() => {
    if (location.hash) document.getElementById(location.hash.slice(1))?.scrollIntoView()
  }, [])
  return <div className="welcome welcome-marketing reading-page" id="top">
    <AboutGrid />
    <header>
      <Brand marketing href={readingHref('home')} />
      <span className="dimension" aria-hidden />
      <nav aria-label={t('Main')}>
        <a href={readingHref('home')}>{t('Home')}</a>
        {page !== 'blog' && <a className={page === 'howTo' ? undefined : 'reading-nav-blog'} href={readingHref('blog')}>{t('Blog')}</a>}
        {page !== 'howTo' && <a className="reading-nav-guide" href={readingHref('howTo')}>{t('How to use retwin')}</a>}
      </nav>
      <LanguageMenu />
    </header>
    <main>
      {page === 'blog' ? <Blog /> : <Article page={page} />}
      <div className="reading-end">
        <div className="reading-actions">
          <OpenPlanner />
          <a href={readingHref(page === 'howTo' ? 'blog' : 'howTo')}>{page === 'howTo' ? t('Blog') : t('How to use retwin')} <ArrowRight size={18} aria-hidden /></a>
          <a href={readingHref('about')}>{t('About')}</a>
        </div>
        <a href="#top">{say(topLabel)} <ArrowUp size={16} aria-hidden /></a>
      </div>
    </main>
  </div>
}

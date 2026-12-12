// All documents sit beside index.html, including deployments under a project path.
export const readingFiles = {
  howTo: 'how-to-use-retwin.html',
  blog: 'blog.html',
  walkthrough: 'full-scale-floor-plan-walkthrough.html',
  model: 'view-3d-model-in-room.html',
  scan: 'check-a-3d-room-scan.html',
} as const
export type ReadingPage = keyof typeof readingFiles
export function isReadingPage(page: string | undefined): page is ReadingPage {
  return !!page && Object.hasOwn(readingFiles, page)
}
export const publicFiles = { home:'index.html', about:'about.html', ...readingFiles }
export type DocumentId = keyof typeof publicFiles
export const pages = Object.keys(publicFiles) as DocumentId[]

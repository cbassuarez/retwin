# Search Console preparation

This prepares retwin.app for owner-side Google validation. No property, DNS
verification record, sitemap submission, indexing request or issue validation is
created by this work.

## Public content

The nine sitemap pages are the homepage, About, the privacy and terms policies,
How to use retwin, the blog, and three articles about full-scale floor plans,
3D model previews and room-scan checks.
Their English text, links, metadata and drawings are rendered at build time.
JavaScript adds the planner and optional controls. It is not required to read the
public pages.

Keep the canonical URLs in `src/app/publicPages.ts` and
`src/app/reading/paths.ts` aligned with `public/sitemap.xml`. Include only public
pages that are ready for search. Omit workspace hashes, private project files,
checkout and license endpoints. Keep `public/robots.txt` open to crawlers and
point it at the root sitemap. Use `lastmod` only when a meaningful page-change
date is known.

`src/prerender.tsx` emits metadata, social previews and structured data. The
homepage names the site `retwin`. General site/page identity markup does not
promise a Google rich result. Keep existing article and instruction markup
truthful. Do not invent ratings, authors, prices, release dates or accuracy claims.

The translated interface uses the English canonical documents. Do not advertise
language-specific `hreflang` URLs unless those URLs serve independently crawlable
translated documents.

The 404 document does not start the planner or canonicalize a missing URL to the
homepage. Its actual production response must remain HTTP 404. The service worker
must replay only known public documents.

## Release checks

```sh
npx vitest run src/app/publicPages.test.ts src/app/structuredData.test.ts src/app/reading/reading.test.ts
npm run build
npm run test:seo
```

The Pages workflow also runs the full existing accuracy suite before deployment.
Check the actual deployed content, not only the repository or a successful local
build. Fetch every sitemap URL, preview image and favicon. Confirm HTTP/www
redirects to `https://retwin.app/` and a genuine missing URL's 404 response.
Check desktop and phone viewport rendering, navigation and hydration separately.
These checks do not replace physical-device tests or Google's own fetch.

## Owner handoff

1. Select or create the **retwin.app** Domain property in the intended Google
   account. Use the exact Google-issued DNS record if verification is required.
   Keep successful verification records. Public DNS alone cannot prove account
   access. A URL-prefix property covers only its exact prefix.
2. In URL Inspection, use **Test live URL** on the homepage, About, the how-to
   page and an article. Inspect Google's rendered HTML and screenshot.
3. Check applicable pages in Rich Results Test. General identity markup and
   HowTo markup are not guarantees of a supported search enhancement.
4. When submission is authorized, submit
   **https://retwin.app/sitemap.xml** in Sitemaps and retain the actual status.
   Request indexing for a small priority set after its live tests pass.
5. Use **Validate fix** only for an existing issue whose affected URLs have
   actually been corrected. Record the Page indexing and Search performance
   baseline. Submission and crawlability do not guarantee indexing or rankings.

References: [ownership verification](https://support.google.com/webmasters/answer/9008080),
[URL Inspection](https://support.google.com/webmasters/answer/9012289/),
[sitemap guidance](https://developers.google.com/search/docs/crawling-indexing/sitemaps/build-sitemap),
[JavaScript SEO](https://developers.google.com/search/docs/crawling-indexing/javascript/javascript-seo-basics),
[structured data](https://developers.google.com/search/docs/appearance/structured-data/intro-structured-data).

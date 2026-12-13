# Retwin languages and field terminology

Retwin uses US English as its source and serves German, French, Japanese, Spanish, Brazilian Portuguese, Italian, Simplified Chinese and Korean. The web picker offers 24 regional choices plus the device default. The language names appear in their own languages. The regional choices share translations within each language. A regional tag does not imply an independent review for that market.

The Blueprint picker lists each language once. Choose a language with an arrow to see its regions. Select a region to apply it, or go back to keep the current choice. Japanese, Korean and Brazilian Portuguese apply immediately. The language code in the heading shows the active locale, even while browsing other regions.

| Language | Available web regions |
| --- | --- |
| English | US, UK, Australia, Canada, Ireland, New Zealand |
| Deutsch | Germany, Austria, Switzerland |
| Français | France, Belgium, Canada, Switzerland |
| 日本語 | Japan |
| Español | Spain, Mexico, US, Latin America |
| Português | Brazil |
| Italiano | Italy, Switzerland |
| 简体中文 | Mainland China, Singapore |
| 한국어 | South Korea |

Regions of one language differ in formatting, not wording. Switzerland writes 2015.5 in German and Italian, while Germany and Italy write 2015,5. Canadian French writes dates year first.

Script decides Chinese. A device set to `zh-CN`, `zh-SG` or plain `zh` gets Simplified Chinese. A device set to `zh-TW`, `zh-HK` or `zh-Hant` is not served Simplified text. Retwin moves on to that reader's next preferred language, then US English.

The web and installed app start in **Device language** mode. Retwin follows the browser’s ordered language preferences, keeps the primary language’s regional variant when available, and tries the next preferred language if the primary language is unavailable. US English is the final fallback and the default for static HTML without JavaScript. A device language change updates the open app in place.

Selecting a language saves an override on that device. A supported link such as `?lang=fr-CA#start` takes temporary precedence. Unsupported links and invalid saved settings are ignored. Selecting **Device language** clears both overrides and resumes automatic updates. Inferred choices are never saved.

The [locale registry](../src/i18n/core.ts) also reserves Dutch, Polish and Traditional Chinese. They need translations and field review before they appear in the picker. The Italian, Simplified Chinese and Korean text has not yet had a fluent field review. The iOS and Android companions use their own app or device language settings.

Keep the project's units and dimensions independent of the language. Display decimal marks without thousands separators. Preserve the exact names, manufacturers, notes, IDs and geometry in a handoff. The paper menu affects the field sheet only. Verify printed reference tags with a ruler. Language availability does not establish regional prices, tax treatment, contractual terms or checkout readiness.

## Terms that change meaning on site

| Meaning | Deutsch | Français | 日本語 | Español | Português (Brasil) | Italiano | 简体中文 | 한국어 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Adhesive tape | Klebeband | ruban adhésif | テープ | cinta adhesiva | fita adesiva | nastro adesivo | 胶带 | 테이프 |
| Tape measure | Maßband | mètre ruban | 巻尺 | cinta métrica | trena | metro a nastro | 卷尺 | 줄자 |
| Mark with tape | mit Klebeband markieren | tracer avec du ruban adhésif | テープで印を付ける | marcar con cinta adhesiva | marcar com fita adesiva | segnare con il nastro | 用胶带标记 | 테이프로 표시 |
| Reference geometry | Referenz | repère | 基準 | referencia | referência | riferimento | 基准 | 기준 |
| Printed tag | gedruckter Marker | balise imprimée | 印刷したタグ | marcador impreso | marcador impresso | marcatore stampato | 打印标签 | 인쇄한 태그 |

Use the full name of the material at first mention. In a roll or color selector the shorter name can work. When a person must check a dimension, name the measuring tool. For placement, identify the edge or center of the tape and its position relative to the solid guide. A dashed line shows another edge. Preserve all stop instructions, tolerances and limits on the meaning of a pass.

Run `npm test -- localization.test usEnglish.test` for catalog, terminology, and spelling checks. With the production preview running locally and Playwright available, run `node training/languages-browser.mjs` to exercise the picker, drawing units and field sheet. Run `node training/language-handoff.mjs` to check an English plan on a Spanish phone and a German review screen. These tests use the same `RETWIN_URL` and `PLAYWRIGHT_MODULE` settings as the browser suite.

## Suggested order for field review

Start with US Spanish for a handoff from an English-speaking planner to a Spanish-speaking installer. A crew needs to agree on which edge to mark, how to check it and when to stop. The ranking below assumes a North American launch. No Retwin usage breakdown by language was available. The evidence describes potential audiences. It cannot predict sales.

| Priority | Language and locale | Why it matters for Retwin |
| --- | --- | --- |
| 1 | Spanish for the US (`es-US`), then Mexico (`es-MX`) | Spanish accounted for 61.1% of US residents age five or older who spoke a language other than English at home in the [2018–2022 American Community Survey](https://www.census.gov/newsroom/press-releases/2023/language-at-home-acs-5-year.html). [CPWR](https://www.cpwr.com/wp-content/uploads/DataBulletin-December2024.pdf) identifies a shortage of Spanish training materials in construction. Start with shared Spanish terminology and review it with crews on both sides of the border. Test inch and metric jobs in both locales. |
| 2 | French for Canada (`fr-CA`), then France (`fr-FR`) | In the [2021 Canadian census](https://www150.statcan.gc.ca/n1/daily-quotidien/221130/dq221130b-eng.htm), 79.9% of workers living in Quebec mainly used French at work. A Quebec pilot can test bilingual reports. Get a separate review of French trade terms for France. |
| 3 | German (`de-DE`) | Germany accounted for 23% of EU construction value added in 2023 and led in employment, followed by France. [Eurostat](https://ec.europa.eu/eurostat/statistics-explained/index.php?title=Businesses_in_the_construction_sector) supports moving German up if the first expansion is into Europe. Test long labels on the phone and decimal commas in measurements. |
| 4 | Brazilian Portuguese (`pt-BR`) | Brazil's [2023 construction survey](https://agenciadenoticias.ibge.gov.br/media/com_mediaibge/arquivos/3cb095e56c1bc8ecc7703ac580aa2eb0.pdf#page=8) counted 2.5 million people working in the industry. Prioritize Brazilian installation vocabulary and metric field sheets. |
| 5 | Japanese (`ja-JP`) | [Japan's employment tables](https://www.stat.go.jp/data/nenkan/76nenkan/pdf/19.pdf#page=14) show a substantial construction workforce. Pilot with a design team that can check drawing labels, offline font coverage and line breaks on printed sheets. |

[SketchUp supports all five languages](https://help.sketchup.com/en/accounts-and-administration/product-questions), a useful check on the design side of the handoff. If the launch stays US-only, validate Chinese with prospective crews before funding international expansion. The [Census survey](https://www.census.gov/newsroom/press-releases/2023/language-at-home-acs-5-year.html) groups Chinese languages together. Ask readers which written form they use before choosing Simplified (`zh-Hans`) or Traditional (`zh-Hant`).

## First acceptance test

1. Create a plan in English on the desktop. Include a centered line, an edge guide and a named mark. Print a sheet and send the plan to a Spanish-speaking installer.
2. Open it offline on a phone. Have the installer point to the reference, the printed tag, the floor mark and the correct tape edge without help. Check that warnings distinguish a preview, an ungraded reading, a failed check and a pass for sampled points only.
3. Repeat with a metric plan. A language change must preserve the plan's units, coordinates, direction, tape width, thresholds, IDs, revision and notes. Verify that 0.25 in and 6.35 mm describe the same length. Test decimal input and reject ambiguous values before accepting a measurement.
4. Return a report with a failed check. Verify that both people identify the same point and the same stop instruction on the phone, the desktop and each printed page. Check the [stop rules](never-events.md) with a fluent field reviewer before release.

Use completed handoffs and observed misunderstandings from volunteer crews to revise the order. Keep scans, site names and coordinates out of language research.

// Builds site/ into site/dist/ (or the folder given as argv[2]) with zero dependencies.
// Usage: node site/build.js [outDir]
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const SITE_DIR = path.dirname(fileURLToPath(import.meta.url))
const ROOT_DIR = path.dirname(SITE_DIR)
const OUT_DIR = process.argv[2] ? path.resolve(process.argv[2]) : path.join(SITE_DIR, 'dist')
const SCENE_SRC = path.join(ROOT_DIR, 'web', 'scene')
const SITE_URL = 'https://handoffice.zers.dev'

const LANGS = {
  en: { label: 'English', tag: 'en', ogLocale: 'en_US', href: '/' },
  tr: { label: 'Türkçe', tag: 'tr', ogLocale: 'tr_TR', href: '/tr/' },
}

const MARK_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" focusable="false"><path d="M2.5 6.5A1.5 1.5 0 0 1 4 5h5.2l2 2.2H20A1.5 1.5 0 0 1 21.5 8.7v1.8h-19v-4Zm0 5.5h19v6.5A1.5 1.5 0 0 1 20 20H4a1.5 1.5 0 0 1-1.5-1.5V12Z"/></svg>`

const escapeHtml = (value) =>
  String(value).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

const readJson = (file) => JSON.parse(fs.readFileSync(file, 'utf8'))

const copyIfExists = (src, dest) => {
  if (!fs.existsSync(src)) return
  fs.cpSync(src, dest, { recursive: true })
}

// Clean output directory.
fs.mkdirSync(OUT_DIR, { recursive: true })
for (const entry of fs.readdirSync(OUT_DIR)) {
  fs.rmSync(path.join(OUT_DIR, entry), { recursive: true, force: true })
}

// Copy static site assets.
for (const file of ['style.css', 'main.js', 'office.js', 'icon.svg']) {
  fs.copyFileSync(path.join(SITE_DIR, file), path.join(OUT_DIR, file))
}
copyIfExists(path.join(SITE_DIR, 'fonts'), path.join(OUT_DIR, 'fonts'))
copyIfExists(path.join(SITE_DIR, 'img'), path.join(OUT_DIR, 'img'))

// Copy the real isometric office scene from web/scene/*.js.
const sceneOut = path.join(OUT_DIR, 'scene')
fs.mkdirSync(sceneOut, { recursive: true })
for (const file of fs.readdirSync(SCENE_SRC)) {
  if (file.endsWith('.js')) {
    fs.copyFileSync(path.join(SCENE_SRC, file), path.join(sceneOut, file))
  }
}

// Render localized HTML pages.
const template = fs.readFileSync(path.join(SITE_DIR, 'index.html'), 'utf8')
const langCodes = Object.keys(LANGS)
const baseKeys = Object.keys(readJson(path.join(SITE_DIR, 'i18n', 'en.json')))

const alternates = [
  ...langCodes.map((code) => [LANGS[code].tag, LANGS[code].href]),
  ['x-default', '/'],
]
  .map(([tag, href]) => `<link rel="alternate" hreflang="${tag}" href="${SITE_URL}${href}">`)
  .join('\n')

for (const code of langCodes) {
  const info = LANGS[code]
  const text = readJson(path.join(SITE_DIR, 'i18n', `${code}.json`))
  const missing = baseKeys.filter((k) => typeof text[k] !== 'string' || !text[k].trim())
  const extra = Object.keys(text).filter((k) => !baseKeys.includes(k))
  if (missing.length || extra.length) {
    throw new Error(`${code}.json key mismatch — missing: [${missing.join(', ')}] extra: [${extra.join(', ')}]`)
  }

  const menu = langCodes
    .map(
      (other) =>
        `<li><a href="${LANGS[other].href}" lang="${LANGS[other].tag}" data-lang="${other}"${
          other === code ? ' aria-current="page"' : ''
        }>${LANGS[other].label}</a></li>`,
    )
    .join('')

  const page = template
    .replaceAll('<!--mark-->', () => MARK_SVG)
    .replace('<!--alternates-->', () => alternates)
    .replace('<!--languages-->', () => menu)
    .replaceAll('{{lang}}', info.tag)
    .replaceAll('{{og_locale}}', info.ogLocale)
    .replaceAll('{{home_href}}', info.href)
    .replaceAll('{{url}}', SITE_URL + info.href)
    .replaceAll('{{language_name}}', info.label)
    .replace(/\{\{(\w+)\}\}/g, (_, key) => {
      if (!(key in text)) throw new Error(`Unknown template key: ${key}`)
      return escapeHtml(text[key])
    })

  const pageDir = code === 'en' ? OUT_DIR : path.join(OUT_DIR, code)
  fs.mkdirSync(pageDir, { recursive: true })
  fs.writeFileSync(path.join(pageDir, 'index.html'), page)
}

// Generate sitemap.xml.
const sitemapEntries = langCodes
  .map((code) => {
    const loc = `${SITE_URL}${LANGS[code].href}`
    const links = [
      ...langCodes.map(
        (other) =>
          `    <xhtml:link rel="alternate" hreflang="${LANGS[other].tag}" href="${SITE_URL}${LANGS[other].href}"/>`,
      ),
      `    <xhtml:link rel="alternate" hreflang="x-default" href="${SITE_URL}/"/>`,
    ].join('\n')
    return `  <url>\n    <loc>${loc}</loc>\n${links}\n  </url>`
  })
  .join('\n')

const sitemap = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">
${sitemapEntries}
</urlset>
`
fs.writeFileSync(path.join(OUT_DIR, 'sitemap.xml'), sitemap)

// Generate robots.txt.
fs.writeFileSync(path.join(OUT_DIR, 'robots.txt'), `User-agent: *\nAllow: /\nSitemap: ${SITE_URL}/sitemap.xml\n`)

// Generate CSP-friendly 404.html.
const notFound = `<!doctype html>
<html lang="en" dir="ltr">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Page not found · Handoffice</title>
<meta name="robots" content="noindex">
<meta name="theme-color" content="#E4EAE6">
<link rel="icon" href="/icon.svg" type="image/svg+xml">
<link rel="preload" href="/fonts/funnel-display.woff2" as="font" type="font/woff2" crossorigin>
<link rel="preload" href="/fonts/funnel-sans.woff2" as="font" type="font/woff2" crossorigin>
<link rel="stylesheet" href="/style.css">
</head>
<body>
<main class="end panel">
  <div class="big" aria-hidden="true">${MARK_SVG}</div>
  <div class="end-text">
    <h2>404</h2>
    <p class="end-note">This page does not exist. / Bu sayfa bulunamadı.</p>
    <div class="end-status">
      <a class="soon" href="/">English</a>
      <a class="soon" href="/tr/">Türkçe</a>
    </div>
  </div>
  <p class="small"><a href="https://zers.dev">zers.dev</a></p>
</main>
</body>
</html>
`
fs.writeFileSync(path.join(OUT_DIR, '404.html'), notFound)

console.log(`Built ${langCodes.join(', ')} + scene + sitemap.xml + robots.txt + 404.html -> ${OUT_DIR}`)

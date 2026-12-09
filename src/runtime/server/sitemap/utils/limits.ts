// Search engine limits for one sitemap file:
// https://www.sitemaps.org/protocol.html
// https://developers.google.com/search/docs/crawling-indexing/sitemaps/build-sitemap
export const SITEMAP_MAX_URLS = 50_000
export const SITEMAP_MAX_BYTES = 52_428_800

const LIMIT_SOURCES = 'https://www.sitemaps.org/protocol.html, https://developers.google.com/search/docs/crawling-indexing/sitemaps/build-sitemap'
const CHUNKING_DOCS = 'https://nuxtseo.com/docs/sitemap/advanced/chunking-sources'

export interface SitemapLimitCheck {
  sitemapName: string
  urlCount: number
  /** The rendered XML. Omit it when the response streams and no string exists. */
  xml?: string
  /** A chunk of a chunked sitemap. Its chunk size bounds its URL count. */
  isChunk: boolean
  isMultiSitemap: boolean
  /** Sitemaps were expanded per locale, so the name may not be a key in the user's config. */
  isI18nMapped: boolean
}

type SitemapLimitBreach
  = | { _tag: 'TooManyUrls', urlCount: number }
    | { _tag: 'TooLarge', byteLength: number }

function utf8ByteLength(s: string): number {
  let bytes = 0
  for (let i = 0; i < s.length; i++) {
    const code = s.charCodeAt(i)
    if (code < 0x80) {
      bytes += 1
    }
    else if (code < 0x800) {
      bytes += 2
    }
    else if (code >= 0xD800 && code <= 0xDBFF && (s.charCodeAt(i + 1) & 0xFC00) === 0xDC00) {
      // A surrogate pair is one 4-byte character. A lone surrogate encodes as U+FFFD, 3 bytes.
      bytes += 4
      i++
    }
    else {
      bytes += 3
    }
  }
  return bytes
}

function exceedsByteLimit(xml: string): number | undefined {
  // UTF-8 uses 1 to 3 bytes per UTF-16 code unit, so a short string cannot reach the limit.
  if (xml.length * 3 <= SITEMAP_MAX_BYTES)
    return undefined
  const byteLength = utf8ByteLength(xml)
  return byteLength > SITEMAP_MAX_BYTES ? byteLength : undefined
}

function findBreaches(check: SitemapLimitCheck): SitemapLimitBreach[] {
  const breaches: SitemapLimitBreach[] = []
  if (check.urlCount > SITEMAP_MAX_URLS)
    breaches.push({ _tag: 'TooManyUrls', urlCount: check.urlCount })
  const byteLength = check.xml === undefined ? undefined : exceedsByteLimit(check.xml)
  if (byteLength !== undefined)
    breaches.push({ _tag: 'TooLarge', byteLength })
  return breaches
}

function formatWarning(check: SitemapLimitCheck, breach: SitemapLimitBreach): string {
  const problem = breach._tag === 'TooManyUrls'
    ? `Sitemap \`${check.sitemapName}\` has ${breach.urlCount.toLocaleString('en-US')} URLs. Search engines read at most 50,000 URLs from one sitemap file.`
    : `Sitemap \`${check.sitemapName}\` is ${(breach.byteLength / 1024 / 1024).toFixed(1)}MB uncompressed. Search engines read at most 50MB from one uncompressed sitemap file.`
  const fix = check.isI18nMapped
    ? 'To split it into several files, enable `chunks` on the sitemap config that it comes from.'
    : check.isMultiSitemap
      ? `To split it into several files, set \`chunks: true\` on the \`${check.sitemapName}\` sitemap.`
      : 'To split it into several files, set `sitemaps: true` and a `defaultSitemapsChunkSize`.'
  return `${problem} ${fix} See ${CHUNKING_DOCS}. Limits: ${LIMIT_SOURCES}.`
}

/**
 * Warns when one sitemap file is over the search engine limits. Each sitemap warns once per limit.
 */
export function reportSitemapLimits(check: SitemapLimitCheck, warned: Set<string>, warn: (message: string) => void): void {
  if (check.isChunk)
    return
  for (const breach of findBreaches(check)) {
    const key = `${check.sitemapName}:${breach._tag}`
    if (warned.has(key))
      continue
    warned.add(key)
    warn(formatWarning(check, breach))
  }
}

import type { ElementNode } from 'ultrahtml'
import type { ResolvedSitemapUrl, SitemapUrl, VideoEntry } from '../runtime/types'
import { fixSlashes } from 'nuxt-site-config/urls'
import { parseURL, withLeadingSlash, withoutTrailingSlash, withTrailingSlash } from 'ufo'
import { ELEMENT_NODE, parse, TEXT_NODE, walkSync } from 'ultrahtml'

// eslint-disable-next-line no-control-regex
const CONTROL_CHARACTERS_RE = /[\x00-\x1F\x7F-\x9F]/g
const HTML_ENTITIES: Record<string, string> = {
  amp: '&',
  apos: '\'',
  gt: '>',
  lt: '<',
  quot: '"',
}
const HTML_ENTITY_RE = /&(?:#(\d+)|#x([\da-f]+)|amp|apos|gt|lt|quot);/gi

function decodeHtmlEntities(value: string): string {
  return value.replace(HTML_ENTITY_RE, (match, decimal: string | undefined, hexadecimal: string | undefined) => {
    if (decimal || hexadecimal) {
      const entity = decimal || hexadecimal || ''
      const codePoint = Number.parseInt(entity, decimal ? 10 : 16)
      if (Number.isFinite(codePoint) && codePoint >= 0 && codePoint <= 0x10FFFF) {
        return String.fromCodePoint(codePoint)
      }
      return match
    }

    return HTML_ENTITIES[match.slice(1, -1).toLowerCase()] || match
  })
}

// Validation helpers
function isValidUrl(url: string): boolean {
  if (!url || typeof url !== 'string')
    return false
  const trimmed = url.trim()
  if (!trimmed)
    return false

  // Reject data URLs, blob URLs, and other non-http(s) protocols for sitemap content
  if (trimmed.startsWith('data:') || trimmed.startsWith('blob:') || trimmed.startsWith('file:')) {
    return false
  }

  try {
    const parsed = parseURL(trimmed)
    // Allow both absolute URLs (with protocol/host) and relative paths (with pathname)
    return !!(parsed.protocol && parsed.host) || !!parsed.pathname
  }
  catch {
    return false
  }
}

function isValidString(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0
}

function sanitizeString(value: unknown): string {
  if (!isValidString(value))
    return ''
  return decodeHtmlEntities(String(value).trim().replace(CONTROL_CHARACTERS_RE, '')).replace(CONTROL_CHARACTERS_RE, '')
}

function isValidDate(dateString: string): boolean {
  if (!dateString)
    return false
  const date = new Date(dateString)
  return !Number.isNaN(date.getTime()) && date.getFullYear() > 1900 && date.getFullYear() < 3000
}

export function hasDataSitemapIgnore(attrs: Record<string, unknown>): boolean {
  const hasKebab = 'data-sitemap-ignore' in attrs
  const hasCamel = 'dataSitemapIgnore' in attrs
  if (!hasKebab && !hasCamel)
    return false
  const value = hasKebab ? attrs['data-sitemap-ignore'] : attrs.dataSitemapIgnore
  if (value === undefined || value === null || value === false)
    return false
  if (typeof value === 'string' && value.trim().toLowerCase() === 'false')
    return false
  return true
}

export function isAriaHidden(attrs: Record<string, unknown>): boolean {
  const value = 'aria-hidden' in attrs ? attrs['aria-hidden'] : attrs.ariaHidden
  if (value === true)
    return true
  return typeof value === 'string' && value.trim().toLowerCase() === 'true'
}

export function isIgnoredSitemapImage(attrs: Record<string, unknown>): boolean {
  if (hasDataSitemapIgnore(attrs) || isAriaHidden(attrs))
    return true

  // An explicit empty alt attribute marks an image as decorative (WCAG H67).
  // Missing alt is kept so images without alt text are still discovered.
  if ('alt' in attrs && typeof attrs.alt === 'string' && attrs.alt.trim() === '')
    return true

  if (typeof attrs.role === 'string') {
    const primaryRole = attrs.role.trim().toLowerCase().split(/\s+/)[0]
    if (primaryRole === 'presentation' || primaryRole === 'none')
      return true
  }

  return false
}

function hasIgnoredImageAncestor(element: ElementNode): boolean {
  let current = element.parent
  while (current && current.type === ELEMENT_NODE) {
    const attrs = current.attributes || {}
    if (hasDataSitemapIgnore(attrs) || isAriaHidden(attrs))
      return true
    current = current.parent
  }
  return false
}

const HTTP_PROTOCOL_RE = /^https?:\/\//i
const SENTINEL_ORIGIN_A = 'https://a.invalid'
const SENTINEL_ORIGIN_B = 'http://b.invalid'
// HTML5 §13.2.6.4.4 ("in head" insertion mode): any other top-level element implies <body> start.
const HEAD_METADATA_TAGS = new Set(['base', 'basefont', 'bgsound', 'link', 'meta', 'noframes', 'noscript', 'script', 'style', 'template', 'title'])

function isLocalhostHostname(hostname: string): boolean {
  const lower = hostname.toLowerCase()
  return lower === 'localhost'
    || lower.endsWith('.localhost')
    || lower === '127.0.0.1'
    || lower === '0.0.0.0'
    || lower === '[::1]'
    || lower === '::1'
}

function normalizeQueryString(search: string): string {
  if (!search || search === '?')
    return ''
  const params = new URLSearchParams(search)
  params.sort()
  const serialized = params.toString()
  return serialized ? `?${serialized}` : ''
}

function isRootElement(element: ElementNode): boolean {
  return !element.parent || element.parent.type !== ELEMENT_NODE
}

function isInActiveHead(element: ElementNode, activeHeadElement: ElementNode | null, hasDocumentRoot: boolean, seenImplicitBody: boolean): boolean {
  const parent = element.parent
  if (parent && parent.type === ELEMENT_NODE)
    return activeHeadElement !== null && parent === activeHeadElement
  return !hasDocumentRoot && !seenImplicitBody
}

function isBlockingRobotsMeta(content: string): boolean {
  return content
    .split(',')
    .some((directive) => {
      const trimmed = directive.trim()
      if (!trimmed || trimmed.includes(':'))
        return false
      return trimmed.split(/\s+/).some(token => token === 'noindex' || token === 'none')
    })
}

function buildDocumentBaseUrl(expected: URL, rawRoute?: string): URL {
  if (!rawRoute || expected.pathname === '/')
    return expected
  const rawPathname = parseURL(rawRoute).pathname || '/'
  if (rawPathname === '/')
    return expected
  const expectedHasSlash = expected.pathname.endsWith('/')
  const rawHasSlash = rawPathname.endsWith('/')
  if (expectedHasSlash === rawHasSlash)
    return expected
  const docUrl = new URL(expected.href)
  docUrl.pathname = rawHasSlash ? withTrailingSlash(expected.pathname) : withoutTrailingSlash(expected.pathname)
  return docUrl
}

function resolveCanonicalAgainstOrigin(
  expectedRaw: string,
  rawRoute: string | undefined,
  canonicalHref: string,
  baseHref: string | undefined,
  fallbackOrigin?: string,
): { expected: URL, canonical: URL } | null {
  try {
    const expected = fallbackOrigin
      ? new URL(withLeadingSlash(expectedRaw), fallbackOrigin)
      : new URL(expectedRaw)
    const documentUrl = buildDocumentBaseUrl(expected, rawRoute)
    let canonicalBase = documentUrl
    if (baseHref) {
      try {
        const resolvedBase = new URL(baseHref, documentUrl)
        if (resolvedBase.protocol === 'http:' || resolvedBase.protocol === 'https:')
          canonicalBase = resolvedBase
      }
      catch {
        // Ignore invalid <base href>
      }
    }
    return { expected, canonical: new URL(canonicalHref, canonicalBase) }
  }
  catch {
    return null
  }
}

function checkCanonicalMismatch(canonicalHref: string, baseHref: string | undefined, options: ParseHtmlExtractSitemapMetaOptions): { mismatch: boolean, expectedUrl?: string } {
  const expectedRaw = options.canonicalUrl ?? (
    options.route
      ? (options.route.startsWith('/') && options.resolveUrl ? options.resolveUrl(options.route) : options.route)
      : undefined
  )
  if (!expectedRaw)
    return { mismatch: false }

  const hasExpectedOrigin = HTTP_PROTOCOL_RE.test(expectedRaw)
  let expected: URL
  let canonical: URL
  let canonicalB: URL | undefined
  if (hasExpectedOrigin) {
    const resolved = resolveCanonicalAgainstOrigin(expectedRaw, options.route, canonicalHref, baseHref)
    if (!resolved)
      return { mismatch: false }
    expected = resolved.expected
    canonical = resolved.canonical
  }
  else {
    const resolvedA = resolveCanonicalAgainstOrigin(expectedRaw, options.route, canonicalHref, baseHref, SENTINEL_ORIGIN_A)
    const resolvedB = resolveCanonicalAgainstOrigin(expectedRaw, options.route, canonicalHref, baseHref, SENTINEL_ORIGIN_B)
    if (!resolvedA || !resolvedB)
      return { mismatch: false }
    expected = resolvedA.expected
    canonical = resolvedA.canonical
    canonicalB = resolvedB.canonical
  }

  if (canonical.protocol !== 'http:' && canonical.protocol !== 'https:')
    return { mismatch: false }

  if (hasExpectedOrigin) {
    // Do not exclude production canonicals solely because the build ran against localhost.
    if (!isLocalhostHostname(expected.hostname) && canonical.origin !== expected.origin)
      return { mismatch: true, expectedUrl: expectedRaw }
  }
  else if (options.allowedOrigins?.length && canonicalB) {
    // Compare parsed URLs against two distinct sentinel origins (https://a.invalid vs http://b.invalid)
    // so WHATWG-normalized authorities (including `/\host`, `//host`, `<base href>`) are detected reliably.
    const inheritedDocumentOrigin = canonical.host === 'a.invalid' && canonicalB.host === 'b.invalid'
    if (!inheritedDocumentOrigin) {
      const allowed = new Set<string>()
      const schemes = new Set<string>()
      for (const origin of options.allowedOrigins) {
        try {
          const parsed = new URL(origin)
          allowed.add(parsed.origin)
          schemes.add(parsed.protocol)
        }
        catch {
          allowed.add(origin.toLowerCase())
        }
      }
      const isSchemeRelative = canonical.hostname === canonicalB.hostname && canonical.protocol !== canonicalB.protocol
      if (isSchemeRelative) {
        const candidateSchemes = schemes.size ? Array.from(schemes) : ['https:']
        const matchedOrigin = candidateSchemes.some((scheme) => {
          const candidate = resolveCanonicalAgainstOrigin(expectedRaw, options.route, canonicalHref, baseHref, `${scheme}//a.invalid`)
          return candidate ? allowed.has(candidate.canonical.origin) : false
        })
        if (!matchedOrigin)
          return { mismatch: true, expectedUrl: expectedRaw }
      }
      else if (!allowed.has(canonical.origin)) {
        return { mismatch: true, expectedUrl: expectedRaw }
      }
    }
  }

  if (normalizeQueryString(canonical.search) !== normalizeQueryString(expected.search))
    return { mismatch: true, expectedUrl: expectedRaw }

  const expectedPath = fixSlashes(options.trailingSlash, expected.pathname)
  const canonicalPath = fixSlashes(options.trailingSlash, canonical.pathname)
  return { mismatch: canonicalPath !== expectedPath, expectedUrl: expectedRaw }
}

export interface ParseHtmlExtractSitemapMetaOptions {
  images?: boolean
  videos?: boolean
  lastmod?: boolean
  alternatives?: boolean
  resolveUrl?: (s: string) => string
  route?: string
  canonicalUrl?: string
  allowedOrigins?: string[]
  trailingSlash?: boolean
  onCanonicalMismatch?: (info: { canonicalHref: string, expectedUrl: string }) => void
}

export function parseHtmlExtractSitemapMeta(html: string, options?: ParseHtmlExtractSitemapMetaOptions): Partial<SitemapUrl> | null {
  options = options || { images: true, videos: true, lastmod: true, alternatives: true }
  const payload: Partial<SitemapUrl> = {}
  const resolveUrl = options?.resolveUrl || ((s: string) => s)

  let doc: any
  try {
    doc = parse(html)
  }
  catch (error) {
    console.warn('Failed to parse HTML:', error)
    return payload
  }

  // Collect all needed data in a single traversal
  let mainElement: ElementNode | null = null
  const images = new Set<string>()
  const videos: Array<{ videoObj: VideoEntry, element: ElementNode }> = []
  const videoSources = new Map<ElementNode, string[]>()
  let articleModifiedTime: string | undefined
  const alternatives: ResolvedSitemapUrl['alternatives'] = []
  let hasBaseHref = false
  let baseHref: string | undefined
  let canonicalHref: string | undefined
  let isBlocked = false
  let activeHeadElement: ElementNode | null = null
  let hasDocumentRoot = false
  let seenImplicitBody = false
  for (const child of (doc.children || []) as any[]) {
    if (child.type !== ELEMENT_NODE)
      continue
    const tag = String(child.name || '').toLowerCase()
    if (tag === 'head') {
      activeHeadElement ||= child as ElementNode
      hasDocumentRoot = true
    }
    else if (tag === 'html') {
      hasDocumentRoot = true
      if (!activeHeadElement) {
        for (const htmlChild of (child.children || []) as any[]) {
          if (htmlChild.type === ELEMENT_NODE && String(htmlChild.name || '').toLowerCase() === 'head') {
            activeHeadElement = htmlChild as ElementNode
            break
          }
        }
      }
    }
  }

  // First pass: find main element and collect document-level elements
  walkSync(doc, (node) => {
    if (!hasDocumentRoot && !seenImplicitBody && node.type === TEXT_NODE && (!node.parent || node.parent.type !== ELEMENT_NODE) && String((node as { value?: string }).value || '').trim()) {
      seenImplicitBody = true
      return
    }
    if (node.type === ELEMENT_NODE) {
      const element = node as ElementNode
      const attrs = element.attributes || {}
      if (!hasDocumentRoot && !seenImplicitBody && isRootElement(element)) {
        const tag = String(element.name || '').toLowerCase()
        if (!HEAD_METADATA_TAGS.has(tag))
          seenImplicitBody = true
      }

      // Find main element
      if (element.name === 'main' && !mainElement) {
        mainElement = element
      }

      // Check for blocking meta tags (robots and googlebot)
      if (element.name === 'meta') {
        const name = sanitizeString(attrs.name).toLowerCase()
        const content = sanitizeString(attrs.content).toLowerCase()
        if ((name === 'robots' || name === 'googlebot') && isBlockingRobotsMeta(content)) {
          isBlocked = true
        }
      }

      // Collect lastmod meta tags (document-level)
      if (options?.lastmod && element.name === 'meta') {
        const property = sanitizeString(attrs.property)
        const content = sanitizeString(attrs.content)
        if ((property === 'article:modified_time' || property === 'article:published_time') && content && isValidDate(content)) {
          // prioritize modified_time
          if (property === 'article:modified_time' || !articleModifiedTime) {
            articleModifiedTime = content
          }
        }
      }

      if (!hasBaseHref && element.name === 'base' && 'href' in attrs && isInActiveHead(element, activeHeadElement, hasDocumentRoot, seenImplicitBody)) {
        hasBaseHref = true
        baseHref = sanitizeString(attrs.href)
      }

      if (element.name === 'link') {
        const rel = sanitizeString(attrs.rel)
        const href = sanitizeString(attrs.href)

        // Collect first canonical link from active document head for parity check
        if (!canonicalHref && href && isInActiveHead(element, activeHeadElement, hasDocumentRoot, seenImplicitBody) && rel.toLowerCase().split(/\s+/).includes('canonical')) {
          canonicalHref = href
        }

        // Collect alternative links (document-level)
        if (options?.alternatives) {
          const hreflang = sanitizeString(attrs.hreflang)
          if (rel === 'alternate' && href && hreflang && isValidUrl(href)) {
            // Validate hreflang format (language codes)
            const hreflangPattern = /^[a-z]{2}(?:-[A-Z]{2})?$|^x-default$/
            if (hreflangPattern.test(hreflang)) {
              try {
                const parsed = parseURL(href)
                if (parsed.pathname) {
                  alternatives.push({
                    hreflang,
                    href: parsed.pathname,
                  })
                }
              }
              catch {
                // Skip invalid URLs
              }
            }
          }
        }
      }
    }
  })

  if (isBlocked) {
    return null
  }
  if (canonicalHref) {
    const canonicalCheck = checkCanonicalMismatch(canonicalHref, baseHref, options)
    if (canonicalCheck.mismatch) {
      options.onCanonicalMismatch?.({ canonicalHref, expectedUrl: canonicalCheck.expectedUrl! })
      return null
    }
  }

  // Second pass: traverse search scope for content elements
  const searchScope = mainElement || doc
  walkSync(searchScope, (node) => {
    if (node.type === ELEMENT_NODE) {
      const element = node as ElementNode
      const attrs = element.attributes || {}

      // Collect images
      if (options?.images && element.name === 'img') {
        if (isIgnoredSitemapImage(attrs) || hasIgnoredImageAncestor(element))
          return
        const src = sanitizeString(attrs.src)
        if (src && isValidUrl(src)) {
          const resolvedUrl = resolveUrl(src)
          if (isValidUrl(resolvedUrl)) {
            images.add(resolvedUrl)
          }
        }
      }

      // Collect videos
      if (options?.videos && element.name === 'video') {
        const content_loc = sanitizeString(attrs.src)
        const thumbnail_loc = sanitizeString(attrs.poster)
        const title = sanitizeString(attrs['data-title'])
        const description = sanitizeString(attrs['data-description'])

        // Skip videos with invalid required fields
        if (!title || !description) {
          return
        }

        const videoObj: VideoEntry = {
          content_loc,
          thumbnail_loc,
          title,
          description,
        }

        // Handle optional video attributes with validation
        const player_loc = sanitizeString(attrs['data-player-loc'])
        if (player_loc && isValidUrl(player_loc)) {
          videoObj.player_loc = player_loc
        }

        const duration = sanitizeString(attrs['data-duration'])
        if (duration) {
          const parsedDuration = Number.parseInt(duration, 10)
          if (!Number.isNaN(parsedDuration) && parsedDuration > 0 && parsedDuration <= 28800) { // Max 8 hours
            videoObj.duration = parsedDuration
          }
        }

        const expiration_date = sanitizeString(attrs['data-expiration-date'])
        if (expiration_date && isValidDate(expiration_date)) {
          videoObj.expiration_date = expiration_date
        }

        const rating = sanitizeString(attrs['data-rating'])
        if (rating) {
          const parsedRating = Number.parseFloat(rating)
          if (!Number.isNaN(parsedRating) && parsedRating >= 0 && parsedRating <= 5) {
            videoObj.rating = parsedRating
          }
        }

        const view_count = sanitizeString(attrs['data-view-count'])
        if (view_count) {
          const parsedViewCount = Number.parseInt(view_count, 10)
          if (!Number.isNaN(parsedViewCount) && parsedViewCount >= 0) {
            videoObj.view_count = parsedViewCount
          }
        }

        const publication_date = sanitizeString(attrs['data-publication-date'])
        if (publication_date && isValidDate(publication_date)) {
          videoObj.publication_date = publication_date
        }

        const family_friendly = sanitizeString(attrs['data-family-friendly'])
        if (family_friendly && ['yes', 'no'].includes(family_friendly.toLowerCase())) {
          videoObj.family_friendly = family_friendly.toLowerCase() as VideoEntry['family_friendly']
        }

        const requires_subscription = sanitizeString(attrs['data-requires-subscription'])
        if (requires_subscription && ['yes', 'no'].includes(requires_subscription.toLowerCase())) {
          videoObj.requires_subscription = requires_subscription.toLowerCase() as VideoEntry['requires_subscription']
        }

        const live = sanitizeString(attrs['data-live'])
        if (live && ['yes', 'no'].includes(live.toLowerCase())) {
          videoObj.live = live.toLowerCase() as VideoEntry['live']
        }

        const tag = sanitizeString(attrs['data-tag'])
        if (tag && tag.length <= 256) { // Reasonable tag length limit
          videoObj.tag = tag
        }

        // Store video element for later source processing
        videos.push({ videoObj, element })
      }

      // Collect video sources
      if (options?.videos && element.name === 'source' && element.parent && element.parent.name === 'video') {
        const videoElement = element.parent as ElementNode
        const src = sanitizeString(attrs.src)
        if (src && isValidUrl(src)) {
          if (!videoSources.has(videoElement)) {
            videoSources.set(videoElement, [])
          }
          videoSources.get(videoElement)!.push(src)
        }
      }
    }
  })

  // Process collected data
  if (options?.images && images.size > 0) {
    payload.images = Array.from(images, i => ({ loc: i }))
  }

  if (options?.videos) {
    const processedVideos: VideoEntry[] = []

    for (const { videoObj, element } of videos) {
      const sources = videoSources.get(element) || []

      if (sources.length > 0) {
        // Video has source elements - create one video entry per source
        for (const source of sources) {
          const resolvedVideoObj = { ...videoObj }
          if (resolvedVideoObj.thumbnail_loc) {
            resolvedVideoObj.thumbnail_loc = resolveUrl(String(resolvedVideoObj.thumbnail_loc))
          }
          processedVideos.push({
            ...resolvedVideoObj,
            content_loc: resolveUrl(source),
          })
        }
      }
      else {
        // Video has no source elements - use the video element directly
        processedVideos.push(videoObj)
      }
    }

    const validVideos = processedVideos.filter((v) => {
      return (
        isValidString(v.title)
        && isValidString(v.description)
        && isValidString(v.content_loc) && isValidUrl(v.content_loc)
        && isValidString(v.thumbnail_loc) && isValidUrl(v.thumbnail_loc)
        && v.title.length <= 2048 // Google's title limit
        && v.description.length <= 2048 // Google's description limit
      )
    })
    if (validVideos.length > 0) {
      payload.videos = validVideos
    }
  }

  if (options?.lastmod && articleModifiedTime) {
    payload.lastmod = articleModifiedTime
  }

  if (options?.alternatives && alternatives.length > 0 && (alternatives.length > 1 || alternatives[0]?.hreflang !== 'x-default')) {
    payload.alternatives = alternatives
  }

  return payload
}

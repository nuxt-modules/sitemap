import type {
  NitroUrlResolvers,
  ResolvedSitemapUrl,
  SitemapUrl,
  SitemapUrlInput,
} from '../../../types'
import { defu } from 'defu'
import {
  encodePath,
  hasProtocol,
  parsePath,
  parseQuery,
  parseURL,
  stringifyParsedURL,
  stringifyQuery,
  withoutTrailingSlash,
} from 'ufo'
import { mergeOnKey } from '../../../utils-pure.ts'

const VALID_CHANGEFREQ = ['always', 'hourly', 'daily', 'weekly', 'monthly', 'yearly', 'never']

export function validateSitemapUrl(url: SitemapUrlInput): string[] {
  if (typeof url === 'string')
    return []
  const warnings: string[] = []
  if (url.lastmod) {
    const d = typeof url.lastmod === 'string' ? url.lastmod : undefined
    if (d && !isValidW3CDate(d))
      warnings.push(`lastmod "${d}" is not a valid W3C date`)
  }
  if (url.changefreq && !VALID_CHANGEFREQ.includes(url.changefreq))
    warnings.push(`changefreq "${url.changefreq}" is not valid (expected: always|hourly|daily|weekly|monthly|yearly|never)`)
  if (url.priority !== undefined) {
    const p = typeof url.priority === 'number' ? url.priority : Number.parseFloat(String(url.priority))
    if (Number.isNaN(p) || p < 0 || p > 1)
      warnings.push(`priority "${url.priority}" is not valid (expected: number between 0.0 and 1.0)`)
  }
  return warnings
}

function resolve(s: string | URL, resolvers?: NitroUrlResolvers): string
function resolve(s: string | URL | undefined, resolvers?: NitroUrlResolvers): string | undefined
function resolve(s: string | URL | undefined, resolvers?: NitroUrlResolvers): string | undefined {
  if (typeof s === 'undefined')
    return undefined
  // convert url to string
  const str = typeof s === 'string' ? s : s.toString()
  if (!resolvers)
    return str
  // avoid transforming remote urls and urls already resolved
  if (hasProtocol(str, { acceptRelative: true, strict: false }))
    return resolvers.fixSlashes(str)

  return resolvers.canonicalUrlResolver(str)
}

function resolveRelative(s: string | URL, resolvers?: NitroUrlResolvers): string {
  const str = typeof s === 'string' ? s : s.toString()
  if (!resolvers || hasProtocol(str, { acceptRelative: true, strict: false }))
    return str
  return resolvers.canonicalUrlResolver(str)
}

function removeTrailingSlash(s: string) {
  // need to account for query strings and hashes
  // this assumes the URL is normalised
  let pathEnd = s.length
  const queryIndex = s.indexOf('?')
  if (queryIndex !== -1)
    pathEnd = queryIndex
  const hashIndex = s.indexOf('#')
  if (hashIndex !== -1 && hashIndex < pathEnd)
    pathEnd = hashIndex
  return pathEnd > 0 && s.charCodeAt(pathEnd - 1) === 47
    ? s.slice(0, pathEnd - 1) + s.slice(pathEnd)
    : s
}

export function preNormalizeEntry(_e: SitemapUrl | string, resolvers?: NitroUrlResolvers): ResolvedSitemapUrl {
  // Normalize url → loc before casting to ResolvedSitemapUrl
  const input = typeof _e === 'string' ? { loc: _e } : { ..._e }
  if (input.url && !input.loc) {
    input.loc = input.url
  }
  delete input.url
  if (typeof input.loc !== 'string') {
    input.loc = ''
  }
  // Check if URL is marked as already encoded
  const skipEncoding = input._encoded === true
  const e = input as ResolvedSitemapUrl
  // we want a uniform loc so we can dedupe using it, remove slashes and only get the path
  e.loc = removeTrailingSlash(e.loc)
  e._abs = hasProtocol(e.loc, { acceptRelative: false, strict: false })
  try {
    e._path = e._abs ? parseURL(e.loc) : parsePath(e.loc)
  }
  catch {
    e._path = null
  }
  if (e._path) {
    const search = e._path.search
    // Skip parse/stringify if no query string
    const qs = search && search.length > 1
      ? stringifyQuery(parseQuery(search))
      : ''
    const pathname = skipEncoding ? e._path.pathname : encodePath(e._path.pathname)
    e._relativeLoc = `${pathname}${qs.length ? `?${qs}` : ''}`
    if (e._path.host) {
      e.loc = stringifyParsedURL(e._path)
    }
    else {
      e.loc = e._relativeLoc
    }
  }
  else if (!skipEncoding && !isEncoded(e.loc)) {
    e.loc = encodeURI(e.loc)
  }
  if (e.loc === '')
    e.loc = `/`
  e.loc = resolve(e.loc, resolvers)
  e._key = `${e._sitemap || ''}${withoutTrailingSlash(e.loc)}`
  return e as ResolvedSitemapUrl
}

export function isEncoded(url: string) {
  // checks, if an url is already decoded
  try {
    return url !== decodeURIComponent(url)
  }
  catch {
    return false
  }
}

interface NormaliseCache {
  lastmodInput?: string | Date
  lastmodOutput?: string | false
}

export function normaliseEntry(_e: ResolvedSitemapUrl, defaults?: Omit<SitemapUrl, 'loc'>, resolvers?: NitroUrlResolvers, cache?: NormaliseCache): ResolvedSitemapUrl {
  // `defu` recursively clones the entire entry even when no defaults exist. The shallow copy is
  // sufficient here because every nested collection we normalize is cloned below.
  const e = (defaults ? defu(_e, defaults) : { ..._e }) as ResolvedSitemapUrl
  if (import.meta.dev) {
    const warnings = validateSitemapUrl(e)
    if (warnings.length)
      e._warnings = (e._warnings || []).concat(warnings)
  }
  if (e.lastmod) {
    const date = cache?.lastmodInput === e.lastmod
      ? cache.lastmodOutput
      : normaliseDate(e.lastmod)
    if (cache && cache.lastmodInput !== e.lastmod) {
      cache.lastmodInput = e.lastmod
      cache.lastmodOutput = date
    }
    if (date)
      e.lastmod = date
    else
      delete e.lastmod
  }
  // make sure it's valid
  if (!e.lastmod)
    delete e.lastmod

  // need to make sure siteURL doesn't have the base on the end
  e.loc = resolve(e.loc, resolvers)

  // correct alternative hrefs
  if (e.alternatives) {
    const alternatives = e.alternatives.map(({ _i18nGenerated: _, ...alternative }) => alternative)
    for (const alt of alternatives) {
      if (typeof alt.href === 'string') {
        alt.href = resolve(alt.href, resolvers)
      }
      else if (typeof alt.href === 'object' && alt.href) {
        alt.href = resolve(alt.href.href, resolvers)
      }
    }
    e.alternatives = mergeOnKey(alternatives, 'hreflang')
  }

  if (e.images) {
    const images = e.images.map(i => ({ ...i }))
    for (const img of images) {
      img.loc = resolve(img.loc, resolvers)
    }
    e.images = mergeOnKey(images, 'loc')
  }

  if (e.news?.publication_date instanceof Date) {
    const news = { ...e.news }
    const date = normaliseDateObject(news.publication_date as Date)
    if (date)
      news.publication_date = date
    else
      delete (news as Partial<typeof news>).publication_date
    e.news = news
  }

  if (e.videos) {
    const videos = e.videos.map((v, i) => {
      const video = { ...v }
      for (const key of ['publication_date', 'expiration_date'] as const) {
        const value = video[key]
        if (value instanceof Date) {
          const date = normaliseDateObject(value)
          if (date)
            video[key] = date
          else
            delete video[key]
        }
      }
      if (video.content_loc)
        video.content_loc = resolve(video.content_loc, resolvers)
      // only relative URLs are resolved, so third-party players (YouTube etc.) keep their exact URL
      if (video.player_loc)
        video.player_loc = resolveRelative(video.player_loc, resolvers)
      if (video.thumbnail_loc)
        video.thumbnail_loc = resolveRelative(video.thumbnail_loc, resolvers)
      // embed-only videos have no content_loc, so they are told apart by player_loc
      return { ...video, _key: String(video.content_loc || video.player_loc || `#${i}`) }
    })
    e.videos = mergeOnKey(videos, '_key').map(({ _key: _, ...video }) => video)
  }
  return e
}

// Hook entries can carry Date objects, which would otherwise render as Date.toString()
function normaliseDateObject(d: Date): string | false {
  return Number.isNaN(d.getTime()) ? false : normaliseDate(d)
}

const IS_VALID_W3C_DATE = [
  /^\d{4}-[01]\d-[0-3]\dT[0-2]\d:[0-5]\d:[0-5]\d\.\d+([+-][0-2]\d:[0-5]\d|Z)$/,
  /^\d{4}-[01]\d-[0-3]\dT[0-2]\d:[0-5]\d:[0-5]\d([+-][0-2]\d:[0-5]\d|Z)$/,
  /^\d{4}-[01]\d-[0-3]\dT[0-2]\d:[0-5]\d([+-][0-2]\d:[0-5]\d|Z)$/,
  /^\d{4}-[01]\d-[0-3]\d$/,
  /^\d{4}-[01]\d$/,
  /^\d{4}$/,
]
export function isValidW3CDate(d: string) {
  if (!IS_VALID_W3C_DATE.some(r => r.test(d)))
    return false
  // The shape regex alone accepts impossible dates (e.g. month 13, Feb 30);
  // reject those explicitly rather than silently normalising garbage.
  const [year, month, day] = d.slice(0, 10).split('-').map(Number)
  if (month !== undefined && (month < 1 || month > 12))
    return false
  if (day !== undefined && (day < 1 || day > new Date(year!, month!, 0).getDate()))
    return false
  return true
}

export function normaliseDate(date: string | Date): string
export function normaliseDate(d: Date | string) {
  // lastmod must adhere to W3C Datetime encoding rules
  if (typeof d === 'string') {
    // correct a time component without a timezone
    const tIdx = d.indexOf('T')
    if (tIdx !== -1) {
      const t = d.slice(tIdx + 1)
      if (!t.includes('+') && !t.includes('-') && !t.includes('Z')) {
        // add UTC timezone
        d += 'Z'
      }
    }
    // skip invalid w3c date
    if (!isValidW3CDate(d))
      return false
    // otherwise we need to parse it
    d = new Date(d)
    d.setMilliseconds(0)
    // check for invalid date
    if (Number.isNaN(d.getTime()))
      return false
  }
  const z = (n: number) => (`0${n}`).slice(-2)
  // need to normalise for google sitemap spec
  const date = `${d.getUTCFullYear()
  }-${
    z(d.getUTCMonth() + 1)
  }-${
    z(d.getUTCDate())
  }`
  // check if we have a time set
  if (d.getUTCHours() > 0 || d.getUTCMinutes() > 0 || d.getUTCSeconds() > 0) {
    return (
      `${date}T${
        z(d.getUTCHours())
      }:${
        z(d.getUTCMinutes())
      }:${
        z(d.getUTCSeconds())
      }Z`
    )
  }
  return date
}

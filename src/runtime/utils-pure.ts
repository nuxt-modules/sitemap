import type { LocaleAlternate, RuntimeI18nConfig, RuntimeRouteContext } from 'nuxtseo-shared/i18n-runtime'
import type { AlternativeEntry, AutoI18nConfig, FilterInput } from './types'
import { createDefu } from 'defu'
import { computeLocaleAlternates, resolveLocaleFromRoute } from 'nuxtseo-shared/i18n-runtime'
import { createFilter, createModuleLogger } from 'nuxtseo-shared/utils'
import { joinURL, parseURL, withHttps, withLeadingSlash, withoutBase, withoutTrailingSlash } from 'ufo'

export { createFilter, type CreateFilterOptions } from 'nuxtseo-shared/utils'

export const logger = createModuleLogger('@nuxt/sitemap')

const XML_ENTITIES: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  '\'': '&apos;',
}
const XML_SPECIAL_CHARS_RE = /[&<>"']/g
const HAS_XML_SPECIAL_CHARS_RE = /[&<>"']/

export function xmlEscape(value: string | number | boolean | Date): string {
  const input = String(value)
  return HAS_XML_SPECIAL_CHARS_RE.test(input)
    ? input.replace(XML_SPECIAL_CHARS_RE, char => XML_ENTITIES[char]!)
    : input
}

const merger = createDefu((obj, key, value) => {
  // merge arrays using a set
  if (Array.isArray(obj[key]) && Array.isArray(value))
    // @ts-expect-error untyped
    obj[key] = Array.from(new Set([...obj[key], ...value]))
  return obj[key]
})

export function mergeOnKey<T, K extends keyof T>(arr: T[], key: K, onMerge?: (key: T[K]) => void): T[] {
  if (arr.length < 2)
    return arr

  const seen = new Map<string, number>()

  // Compact in place: all runtime callers pass a temporary array, so a second full-size result
  // allocation only increases peak memory for large sitemaps.
  let resultLength = 0

  for (const item of arr) {
    const k = item[key] as string
    if (seen.has(k)) {
      const existingIndex = seen.get(k)!
      onMerge?.(item[key])
      // @ts-expect-error untyped
      arr[existingIndex] = merger(item, arr[existingIndex])
    }
    else {
      seen.set(k, resultLength)
      arr[resultLength++] = item
    }
  }

  arr.length = resultLength
  return arr
}

export function splitForLocales(path: string, locales: readonly string[] | Set<string>): [string | null, string] {
  // we only want to use the first path segment otherwise we can end up turning "/ending" into "/en/ding"
  const start = path.charCodeAt(0) === 47 ? 1 : 0
  const end = path.indexOf('/', start)
  const prefix = path.slice(start, end === -1 ? path.length : end)
  // make sure prefix is a valid locale
  const hasLocale = locales instanceof Set ? locales.has(prefix) : locales.includes(prefix)
  if (prefix && hasLocale) {
    const prefixEnd = start + prefix.length
    return [prefix, start === 1 ? path.slice(prefixEnd) : path]
  }
  return [null, path]
}

export interface ResolvedI18nRouteEntry {
  locale: AutoI18nConfig['locales'][number]
  loc: string
  alternatives: AlternativeEntry[]
}

function toRuntimeI18nConfig(i18n: AutoI18nConfig): RuntimeI18nConfig {
  return {
    ...i18n,
    // Sitemap transforms keep the unprefixed default URL alongside Nuxt's prefixed route.
    strategy: i18n.strategy === 'prefix_and_default' ? 'prefix_except_default' : i18n.strategy,
    pages: i18n.pages && Object.fromEntries(
      Object.entries(i18n.pages).map(([pageName, pageLocales]) => [
        pageName,
        Object.fromEntries(i18n.locales.map((locale) => {
          const configuredPath = pageLocales[locale.code]
          return [locale.code, configuredPath === undefined ? withLeadingSlash(pageName) : configuredPath]
        })),
      ]),
    ),
    locales: i18n.locales.map(locale => ({
      ...locale,
      hreflang: locale._hreflang,
    })),
  }
}

function localeAlternateHref(alternate: LocaleAlternate): string {
  return alternate.domain
    ? joinURL(withHttps(alternate.domain), alternate.path)
    : alternate.path
}

export function resolveI18nRouteEntries(route: string, i18n: AutoI18nConfig, includeHref: (href: string) => boolean = () => true, context: RuntimeRouteContext = {}): ResolvedI18nRouteEntry[] {
  const runtimeConfig = toRuntimeI18nConfig(i18n)
  const currentLocale = resolveLocaleFromRoute(route, runtimeConfig, context).locale
  const alternates = computeLocaleAlternates(route, runtimeConfig, { ...context, locale: currentLocale })
  const localizedAlternates = alternates.map(alternate => ({
    alternate,
    href: localeAlternateHref(alternate),
  }))
  const defaultHref = localizedAlternates.find(({ alternate }) => alternate.code === i18n.defaultLocale)?.href
  const sitemapAlternatives: AlternativeEntry[] = [
    ...(defaultHref && includeHref(defaultHref) ? [{ hreflang: 'x-default', href: defaultHref }] : []),
    ...localizedAlternates
      .filter(({ href }) => includeHref(href))
      .map(({ alternate, href }) => ({ hreflang: alternate.hreflang, href })),
  ]

  return localizedAlternates.flatMap(({ alternate, href }) => {
    const locale = i18n.locales.find(locale => locale.code === alternate.code)
    return locale ? [{ locale, loc: href, alternatives: sitemapAlternatives }] : []
  })
}

/**
 * Resolve which locale a multi-sitemap name belongs to.
 *
 * i18n-mapped sitemaps are named either `<localeSitemap>` (default) or
 * `<localeSitemap>-<name>` (custom sitemaps). Locale `_sitemap` keys can share a
 * prefix (e.g. `zh` and `zh-Hant`), so a naive `name.startsWith(`${key}-`)` check
 * collides: `zh-Hant` would match the `zh` locale. Resolve by the longest matching
 * key to disambiguate.
 */
export function resolveI18nSitemapLocaleKey(sitemapName: string, localeSitemapKeys: string[]): string | null {
  let best: string | null = null
  for (const key of localeSitemapKeys) {
    if (sitemapName === key || sitemapName.startsWith(`${key}-`)) {
      if (best === null || key.length > best.length)
        best = key
    }
  }
  return best
}

const StringifiedRegExpPattern = /\/(.*?)\/([gimsuy]*)$/

/**
 * Transform a literal notation string regex to RegExp
 */
export function normalizeRuntimeFilters(input?: FilterInput[]): (RegExp | string)[] {
  return (input || []).map((rule) => {
    if (rule instanceof RegExp || typeof rule === 'string')
      return rule
    // regex is already validated
    const match = rule.regex.match(StringifiedRegExpPattern)
    if (match)
      return new RegExp(match[1]!, match[2])
    return false
  }).filter(Boolean) as (RegExp | string)[]
}

export function createPathFilter(options: { include?: (FilterInput | string | RegExp)[], exclude?: (FilterInput | string | RegExp)[] } = {}, baseURL?: string) {
  const urlFilter = createFilter({
    include: normalizeRuntimeFilters(options.include),
    exclude: normalizeRuntimeFilters(options.exclude),
  })
  const hasBase = baseURL && baseURL !== '/'
  return (loc: string, pathname?: string) => {
    let path = pathname
    if (typeof path !== 'string') {
      try {
        // e.loc is absolute here
        path = parseURL(loc).pathname
      }
      catch {
        // invalid URL
        return false
      }
    }
    if (hasBase)
      path = withoutBase(path, baseURL)
    return urlFilter(withLeadingSlash(path))
  }
}

const ROBOTS_BLOCKING_DIRECTIVES = new Set(['noindex', 'none'])

/**
 * Whether a page level `robots` value keeps the page out of search results.
 * Accepts the frontmatter forms: `false`, or a directive string such as `noindex, nofollow`.
 */
export function robotsBlocksIndexing(robots: unknown): boolean {
  if (robots === false)
    return true
  if (typeof robots !== 'string')
    return false
  return robots.split(',').some(directive => ROBOTS_BLOCKING_DIRECTIVES.has(directive.trim().toLowerCase()))
}

export interface NormalizedExcludedTarget {
  origin?: string
  pathWithSearch: string
}

function normalizeSortedSearch(search: string): string {
  if (!search || search === '?')
    return ''
  const params = new URLSearchParams(search)
  params.sort()
  const serialized = params.toString()
  return serialized ? `?${serialized}` : ''
}

export function normalizeExcludedTarget(raw: string, baseURL?: string): NormalizedExcludedTarget {
  const parsed = parseURL(raw)
  let origin: string | undefined
  if (parsed.protocol && parsed.host) {
    try {
      origin = new URL(raw).origin
    }
    catch {
      origin = `${parsed.protocol.toLowerCase()}//${parsed.host.toLowerCase()}`
    }
  }
  let pathname = parsed.pathname || '/'
  if (baseURL && baseURL !== '/')
    pathname = withoutBase(pathname, baseURL)
  const normalizedPath = withoutTrailingSlash(withLeadingSlash(pathname)) || '/'
  const search = normalizeSortedSearch(parsed.search || '')
  return { origin, pathWithSearch: `${normalizedPath}${search}` }
}

export function matchesExcludedTarget(entry: NormalizedExcludedTarget, excluded: NormalizedExcludedTarget): boolean {
  if (entry.pathWithSearch !== excluded.pathWithSearch)
    return false
  if (excluded.origin && entry.origin)
    return entry.origin === excluded.origin
  return true
}

/**
 * Filter resolved sitemap entries against routes excluded during prerendering
 * (redirects, robots/googlebot noindex, or non-canonical pages).
 * Preserves explicit user-provided entries (`_userProvided`), query-string
 * variants (e.g. `/catalog?page=1`), and distinct origins, and prunes excluded
 * URLs from sibling `alternatives` (hreflang links).
 */
export function filterPrerenderExcludedUrls<T extends { loc: string, _path?: { pathname?: string, search?: string } | null, alternatives?: AlternativeEntry[], _userProvided?: boolean }>(
  entries: T[],
  excludedPaths: Iterable<string>,
  baseURL?: string,
): T[] {
  const excludedByPathWithSearch = new Map<string, NormalizedExcludedTarget[]>()
  for (const path of excludedPaths) {
    if (!path)
      continue
    const target = normalizeExcludedTarget(path, baseURL)
    const bucket = excludedByPathWithSearch.get(target.pathWithSearch)
    if (bucket)
      bucket.push(target)
    else
      excludedByPathWithSearch.set(target.pathWithSearch, [target])
  }
  if (!excludedByPathWithSearch.size)
    return entries

  const preservedUserTargets = new Map<string, NormalizedExcludedTarget[]>()
  for (const entry of entries) {
    if (!entry._userProvided)
      continue
    const raw = entry.loc || (entry._path ? `${entry._path.pathname || '/'}${entry._path.search || ''}` : '')
    if (!raw)
      continue
    const target = normalizeExcludedTarget(raw, baseURL)
    const bucket = preservedUserTargets.get(target.pathWithSearch)
    if (bucket)
      bucket.push(target)
    else
      preservedUserTargets.set(target.pathWithSearch, [target])
  }

  const isExcluded = (raw: string, respectUserOverride = false): boolean => {
    const candidate = normalizeExcludedTarget(raw, baseURL)
    if (respectUserOverride) {
      const preserved = preservedUserTargets.get(candidate.pathWithSearch)
      if (preserved?.some(target => matchesExcludedTarget(candidate, target)))
        return false
    }
    const matching = excludedByPathWithSearch.get(candidate.pathWithSearch)
    return !!matching && matching.some(target => matchesExcludedTarget(candidate, target))
  }

  const result: T[] = []
  for (const entry of entries) {
    const raw = entry.loc || (entry._path ? `${entry._path.pathname || '/'}${entry._path.search || ''}` : '')
    if (!entry._userProvided && raw && isExcluded(raw))
      continue
    if (entry.alternatives?.length) {
      const prunedAlternatives = entry.alternatives.filter(alt => !alt.href || !isExcluded(String(alt.href), true))
      if (prunedAlternatives.length !== entry.alternatives.length) {
        result.push({ ...entry, alternatives: prunedAlternatives })
        continue
      }
    }
    result.push(entry)
  }
  return result
}

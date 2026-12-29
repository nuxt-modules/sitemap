import type { Nuxt } from '@nuxt/schema'
import type { ConsolaInstance } from 'consola'
import type { NuxtPage } from 'nuxt/schema'
import type { AppSourceContext, AutoI18nConfig, FilterInput, ModuleOptions, SitemapDefinition, SitemapUrl, SitemapUrlInput } from '../runtime/types'
import { statSync } from 'node:fs'
import { extname } from 'node:path'
import { pathToFileURL } from 'node:url'
import { importModule, resolveModule, useNuxt } from '@nuxt/kit'
import { defu } from 'defu'
import { joinURL, parseURL, withBase, withHttps, withLeadingSlash, withoutTrailingSlash } from 'ufo'
import { createPathFilter, matchesExcludedTarget, normalizeExcludedTarget, robotsBlocksIndexing } from '../runtime/utils-pure.ts'
import { expandCompactLocaleRoute } from './i18n.ts'

export async function resolveUrls(urls: Required<SitemapDefinition>['urls'], ctx: { logger: Pick<ConsolaInstance, 'error'>, path: string }): Promise<SitemapUrlInput[]> {
  try {
    if (typeof urls === 'function')
      urls = urls()
    // resolve promise
    urls = await urls
  }
  catch (e) {
    ctx.logger.error(`Failed to resolve ${typeof urls} urls.`)
    ctx.logger.error(e)
    return []
  }
  // we need to validate that the urls can be serialised properly for example to avoid circular references
  try {
    urls = JSON.parse(JSON.stringify(urls))
  }
  catch (e) {
    ctx.logger.error(`Failed to serialize ${typeof urls} \`${ctx.path}\`, please make sure that the urls resolve as a valid array without circular dependencies.`)
    ctx.logger.error(e)
    return []
  }
  return urls as SitemapUrlInput[]
}

export interface NuxtPagesToSitemapEntriesOptions {
  normalisedLocales: AutoI18nConfig['locales']
  routesNameSeparator?: string
  autoLastmod: boolean
  defaultLocale: string
  strategy: 'no_prefix' | 'prefix_except_default' | 'prefix' | 'prefix_and_default'
  isI18nMapped: boolean
  filter: { include?: FilterInput[], exclude?: FilterInput[] }
  autoI18n: boolean
  multiDomainLocales?: boolean
}

interface PageEntry extends SitemapUrl {
  page?: NuxtPage
  locale?: string
  depth?: number
}

function deepForEachPage(
  pages: NuxtPage[],
  callback: (page: NuxtPage, fullpath: string, depth: number) => void,
  opts: NuxtPagesToSitemapEntriesOptions,
  fullpath: string | undefined | null = null,
  depth: number = 0,
) {
  pages.forEach((page) => {
    let currentPath
    if (page.path.startsWith('/')) {
      currentPath = page.path
    }
    else {
      currentPath = page.path === '' ? fullpath : `${fullpath!.replace(/\/$/, '')}/${page.path}`
    }

    let didCallback = false
    // Expand compacted i18n routes (`/:locale(en|fr)/about`) back into one entry per
    // locale. Used by `nuxt-i18n-micro` and by `@nuxtjs/i18n` experimental compactRoutes.
    const compacted = expandCompactLocaleRoute(currentPath || '', opts.normalisedLocales.map(l => l.code))
    if (compacted) {
      for (const { locale, path: localizedPath } of compacted) {
        const subPage = { ...page }
        subPage.name = `${page.name || ''}${opts.routesNameSeparator}${locale}`
        subPage.path = localizedPath
        callback(subPage, localizedPath, depth)
        didCallback = true
      }
    }
    if (!didCallback) {
      callback(page, currentPath || '', depth)
    }
    if (page.children) {
      deepForEachPage(page.children, callback, opts, currentPath, depth + 1)
    }
  })
}

/**
 * Paths of pages that opt out with `definePageMeta({ sitemap: false })`.
 *
 * The page source drops these itself. Prerendered routes reach the sitemap by a
 * second path, so the module removes these paths from them too.
 */
export async function resolvePageMetaExcludedPaths(pages: NuxtPage[], _config: Pick<NuxtPagesToSitemapEntriesOptions, 'normalisedLocales' | 'routesNameSeparator'>, nuxt: Nuxt): Promise<{ has: (path: string) => boolean }> {
  const hasExcluded = (entries: NuxtPage[]): boolean => entries.some(page => page.meta?.sitemap === false || (!!page.children?.length && hasExcluded(page.children)))
  if (!hasExcluded(pages))
    return new Set<string>()

  interface PageRecord { path: string, name: string, alias: string | string[], meta: { excluded: boolean }, children?: PageRecord[] }
  let nextName = 0
  const records = (entries: NuxtPage[]): PageRecord[] => entries.map(page => ({
    path: page.path,
    name: String(nextName++),
    alias: page.alias || [],
    meta: { excluded: page.meta?.sitemap === false },
    children: page.children ? records(page.children) : undefined,
  }))

  // Match static variants and dynamic params with the app's router options.
  // Its parser preserves optional, repeatable and custom-regexp params.
  // Resolving through Nuxt also works when the app has no direct vue-router dependency.
  const nuxtEntry = resolveModule('nuxt', { url: pathToFileURL(`${nuxt.options.rootDir}/package.json`) })
  const { createRouterMatcher } = await importModule<{
    createRouterMatcher: (records: PageRecord[], options: { sensitive?: boolean, strict?: boolean, end?: boolean }) => {
      resolve: (location: { path: string }, currentLocation: { path: string }) => { meta: { excluded?: boolean } }
    }
  }>('vue-router', { url: pathToFileURL(nuxtEntry) })
  const { sensitive, strict, end } = nuxt.options.router.options
  const matcher = createRouterMatcher(records(pages), {
    ...(sensitive === undefined ? {} : { sensitive }),
    ...(strict === undefined ? {} : { strict }),
    ...(end === undefined ? {} : { end }),
  })
  return { has: path => matcher.resolve({ path }, { path: '/' }).meta.excluded === true }
}

/**
 * Whether chunk URLs need the root chunk middleware.
 *
 * Only a root prefix (`/` or `false`) with a chunked sitemap puts chunks at
 * `/<name>-<index>.xml`, where the router cannot match them. Every other config
 * skips the middleware, so it costs nothing per request.
 */
export function needsRootChunkMiddleware(config: Pick<ModuleOptions, 'sitemapsPathPrefix' | 'sitemaps'>): boolean {
  if (config.sitemapsPathPrefix && config.sitemapsPathPrefix !== '/')
    return false
  if (!config.sitemaps || typeof config.sitemaps !== 'object')
    return false
  return Object.entries(config.sitemaps)
    .some(([name, definition]) => name !== 'index' && !!(definition as Partial<SitemapDefinition> | undefined)?.chunks)
}

/**
 * Top level keys that multi sitemap mode ignores, so the module can warn about them.
 *
 * Top level `sources` are not ignored when a child sitemap sets `includeAppSources`:
 * that sitemap reads them with the app sources.
 */
export function resolveIgnoredMultiSitemapKeys(config: Pick<ModuleOptions, 'sources' | 'includeAppSources' | 'sitemaps'>): ('sources' | 'includeAppSources')[] {
  if (!config.sitemaps || typeof config.sitemaps !== 'object')
    return []
  const sitemapNames = Object.keys(config.sitemaps)
  // a config with only `index` lists remote sitemaps and keeps the app sitemap as is
  if (!sitemapNames.length || (sitemapNames.length === 1 && sitemapNames[0] === 'index'))
    return []
  const children = Object.entries(config.sitemaps)
    .filter(([name]) => name !== 'index')
    .map(([, definition]) => definition as Partial<SitemapDefinition> | undefined)
  const ignored: ('sources' | 'includeAppSources')[] = []
  if (config.sources?.length && !children.some(child => child?.includeAppSources))
    ignored.push('sources')
  if (config.includeAppSources !== undefined)
    ignored.push('includeAppSources')
  return ignored
}

export function convertNuxtPagesToSitemapEntries(pages: NuxtPage[], config: NuxtPagesToSitemapEntriesOptions) {
  const pathFilter = createPathFilter(config.filter)
  const routesNameSeparator = config.routesNameSeparator || '___'
  let flattenedPages: PageEntry[] = []
  deepForEachPage(
    pages,
    (page, loc, depth) => {
      flattenedPages.push({ page, loc, depth })
    },
    {
      ...config,
      routesNameSeparator: config.routesNameSeparator || '___',
    },
  )
  flattenedPages = flattenedPages
    // Removing dynamic routes
    .filter(page => !page.loc.includes(':'))
    // Removing duplicates
    .filter((page, idx, arr) => {
      return !arr.some((p) => {
        return p.loc === page.loc && p.depth! > page.depth!
      })
    })
    .map((p) => {
      delete p.depth
      return p
    })

  if (config.strategy === 'prefix_and_default' && !config.multiDomainLocales) {
    // filter out any pages started with the default locale
    flattenedPages = flattenedPages.filter((p) => {
      if (p.page?.name) {
        const [, locale] = p.page.name.split(routesNameSeparator)
        return locale !== config.defaultLocale || p.page.name.endsWith('__default')
      }
      return true
    })
  }

  const pagesWithMeta = flattenedPages.filter(p => p.page?.meta?.sitemap !== false).map((p) => {
    if (config.autoLastmod && p.page!.file) {
      const stats = statSync(p.page!.file, { throwIfNoEntry: false })
      if (stats?.mtime)
        p.lastmod = stats.mtime
    }
    if (p.page?.meta?.sitemap) {
      // merge in page meta
      p = defu(p.page.meta.sitemap, p)
    }
    return p
  })
  const localeGroups: Record<string, PageEntry[]> = {}
  pagesWithMeta.reduce((acc: Record<string, any>, e) => {
    if (e.page!.name?.includes(routesNameSeparator)) {
      const [name, locale] = e.page!.name.split(routesNameSeparator)
      if (!name)
        return acc
      if (!acc[name])
        acc[name] = []
      const { _sitemap } = config.normalisedLocales.find(l => l.code === locale) || { _sitemap: locale }
      acc[name].push({ ...e, _sitemap: config.isI18nMapped ? _sitemap : undefined, locale })
    }
    else {
      acc.default = acc.default || []
      acc.default.push(e)
    }

    return acc
  }, localeGroups)

  // now need to convert to alternatives
  return Object.entries(localeGroups).map(([locale, entries]) => {
    if (locale === 'default') {
      // we add pages without a prefix, they may have disabled i18n
      return entries.map((e) => {
        const [name] = (e.page?.name || '').split(routesNameSeparator)
        if (!name)
          return false
        // we need to check if the same page with a prefix exists within the default locale
        // for example this will fix the `/` if the configuration is set to `prefix`
        if (localeGroups[name]?.some(a => a.locale === config.defaultLocale))
          return false
        if (config.multiDomainLocales)
          e._i18nUnlocalized = true
        const defaultLocale = config.normalisedLocales.find(l => l.code === config.defaultLocale)
        // Nonlocalized pages use the request default on multi-domain sites.
        if (defaultLocale && config.isI18nMapped && (!config.multiDomainLocales || config.strategy === 'no_prefix'))
          e._sitemap = defaultLocale._sitemap
        delete e.page
        delete e.locale
        return { ...e }
      }).filter(Boolean)
    }
    return entries.map((entry) => {
      const alternatives = config.autoI18n
        ? entries.map((entry) => {
            const locale = config.normalisedLocales.find(l => l.code === entry.locale)
            // check if the locale has a iso code
            if (!pathFilter(entry.loc))
              return false
            const href = locale?.domain ? withHttps(withBase(entry.loc, locale?.domain)) : entry.loc
            return {
              hreflang: locale?._hreflang,
              href,
            }
          }).filter(alternative => alternative !== false)
        : []
      if (config.autoI18n) {
        const xDefault = entries.find(a => a.locale === config.defaultLocale)
        if (xDefault && alternatives.length && pathFilter(xDefault.loc)) {
          const locale = config.normalisedLocales.find(l => l.code === xDefault.locale)
          const href = locale?.domain ? withHttps(withBase(xDefault.loc, locale?.domain)) : xDefault.loc
          alternatives.push({
            hreflang: 'x-default',
            href,
          })
        }
      }
      const e = { ...entry }
      if (config.isI18nMapped) {
        const { _sitemap } = config.normalisedLocales.find(l => l.code === entry.locale) || { _sitemap: locale }
        e._sitemap = _sitemap
      }
      delete e.page
      delete e.locale
      return {
        ...e,
        ...(alternatives.length
          ? { alternatives: config.multiDomainLocales ? alternatives.map(alternative => ({ ...alternative, _i18nGenerated: JSON.stringify([alternative.hreflang, alternative.href]) })) : alternatives }
          : {}),
      }
    })
  }).filter(Boolean).flat() as SitemapUrlInput[]
}

export function generateExtraRoutesFromNuxtConfig(nuxt: Nuxt = useNuxt()) {
  const filterForValidPage = (p: unknown): p is string => typeof p === 'string' && !!p && !extname(p) && !p.startsWith('/api/') && !p.startsWith('/_')
  const routeRules = Object.entries(nuxt.options.routeRules || {})
    .filter(([k, v]) => {
      // make sure key doesn't use a wildcard and its not for a file
      if (k.includes('*') || k.includes('.') || k.includes(':'))
        return false
      if ('robots' in v && robotsBlocksIndexing(v.robots))
        return false
      // make sure that we're not redirecting
      return !v.redirect
    })
    .map(([k]) => k)
    .filter(filterForValidPage)
  return { routeRules }
}

/**
 * Resolve the app sources to exclude, honouring exclusions added after this module set up.
 *
 * `defineNuxtModule` hands `setup` a fresh object from `defu(...)` and never writes it
 * back to `nuxt.options.sitemap`, so a module that loads after this one cannot reach
 * the config we resolved. App sources are built lazily, well after every module has
 * set up, so the two lists are unioned at that point instead.
 */
export function resolveExcludedAppSources(
  resolved: true | AppSourceContext[],
  authored: unknown,
): true | AppSourceContext[] {
  if (resolved === true || authored === true)
    return true
  if (!Array.isArray(authored))
    return resolved
  const excluded = [...resolved]
  for (const source of authored) {
    if (typeof source === 'string' && !excluded.includes(source as AppSourceContext))
      excluded.push(source as AppSourceContext)
  }
  return excluded
}

function normalizeRoutePath(raw: string): string {
  const pathname = parseURL(raw).pathname || '/'
  return withoutTrailingSlash(withLeadingSlash(pathname)) || '/'
}

/**
 * Filter static app source URLs against routes excluded during prerendering
 * (redirects, robots/googlebot noindex, or non-canonical pages).
 * Preserves `_i18nTransform` seeds until locale expansion and matches on
 * normalized URL identity (including query string and origin when known).
 */
export function filterExcludedSourceUrls<T extends SitemapUrlInput>(
  urls: T[],
  excludedPaths: ReadonlySet<string>,
  baseURL?: string,
): T[] {
  if (!excludedPaths.size || !urls.length)
    return urls
  const excludedByPathWithSearch = new Map<string, ReturnType<typeof normalizeExcludedTarget>[]>()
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
    return urls
  return urls.filter((entry) => {
    if (typeof entry === 'object' && entry._i18nTransform)
      return true
    const loc = typeof entry === 'string' ? entry : entry.loc
    if (!loc)
      return true
    const candidate = normalizeExcludedTarget(loc, baseURL)
    const matching = excludedByPathWithSearch.get(candidate.pathWithSearch)
    if (!matching)
      return true
    return !matching.some(target => matchesExcludedTarget(candidate, target))
  })
}

/**
 * Collect normalized exclusion targets from prerendered routes marked `_sitemap: false`,
 * keeping both the actual prerendered URL and any custom `_sitemap.loc`.
 */
export function collectPrerenderExcludedPaths(
  routes: Array<{ route: string, _sitemap?: unknown }>,
): Set<string> {
  const excluded = new Set<string>()
  for (const r of routes) {
    if (typeof r._sitemap !== 'object' || r._sitemap === null)
      continue
    const meta = r._sitemap as { _sitemap?: unknown, loc?: unknown, _excludedLocs?: unknown }
    if (meta._sitemap !== false)
      continue
    if (typeof meta.loc === 'string' && meta.loc)
      excluded.add(meta.loc)
    else if (r.route)
      excluded.add(r.route)
    if (Array.isArray(meta._excludedLocs)) {
      for (const extra of meta._excludedLocs) {
        if (typeof extra === 'string' && extra)
          excluded.add(extra)
      }
    }
  }
  return excluded
}

/**
 * Find static page routes omitted because `i18n.pages` auto-excluded `nuxt:pages`.
 */
export function findDroppedI18nPageRoutes(
  pageSource: SitemapUrlInput[],
  i18nPageUrls: SitemapUrlInput[],
  options?: {
    pages?: Record<string, Record<string, string | false>>
    strategy?: 'no_prefix' | 'prefix_except_default' | 'prefix' | 'prefix_and_default'
    multiDomainLocales?: boolean
    locales?: Array<{ code: string, domains?: string[], defaultForDomains?: string[] }>
  },
): string[] {
  const covered = new Set<string>()
  const addPath = (raw: string | undefined) => {
    if (!raw)
      return
    covered.add(normalizeRoutePath(raw))
  }
  for (const entry of i18nPageUrls) {
    if (typeof entry === 'string') {
      addPath(entry)
      continue
    }
    addPath(entry.loc)
    for (const alt of entry.alternatives || []) {
      if (typeof alt.href === 'string')
        addPath(alt.href)
    }
  }
  if (options?.pages) {
    // Ignore routes explicitly disabled (`false`) in `i18n.pages` so intentional exclusions never warn.
    for (const [pageKey, pageLocales] of Object.entries(options.pages)) {
      const defaultPagePath = pageKey === 'index' ? '/' : withLeadingSlash(pageKey.replace(/\/index$/, ''))
      const entries = Object.entries(pageLocales)
      const allDisabled = entries.length > 0 && entries.every(([, val]) => val === false)
      if (allDisabled)
        addPath(defaultPagePath)
      for (const [localeCode, customPath] of entries) {
        if (customPath !== false)
          continue
        if (options.strategy !== 'prefix')
          addPath(defaultPagePath)
        if (options.strategy !== 'no_prefix')
          addPath(joinURL('/', localeCode, defaultPagePath))
      }
    }
  }
  // Only multiDomainLocales with a prefixing strategy emits single-locale transform seeds
  // instead of concrete per-locale URLs, so expand raw mappings only in that mode.
  if (options?.pages && options.multiDomainLocales && options.strategy !== 'no_prefix') {
    const localeByCode = options.locales ? new Map(options.locales.map(l => [l.code, l])) : undefined
    const hasExplicitDefaults = !!options.locales?.some(l => l.defaultForDomains !== undefined)
    for (const pageLocales of Object.values(options.pages)) {
      for (const [localeCode, customPath] of Object.entries(pageLocales)) {
        if (typeof customPath !== 'string' || customPath.includes('['))
          continue
        const locale = localeByCode?.get(localeCode)
        if (localeByCode && !locale)
          continue
        const canBeDefault = options.strategy !== 'prefix'
          && (!hasExplicitDefaults || !!locale?.defaultForDomains?.length)
        if (canBeDefault)
          addPath(customPath)
        const allDomains = locale?.domains || []
        const defaultDomains = locale?.defaultForDomains || []
        const onlyDefaultEverywhere = options.strategy === 'prefix_except_default'
          && allDomains.length > 0
          && allDomains.every(d => defaultDomains.includes(d))
        if (!onlyDefaultEverywhere)
          addPath(joinURL('/', localeCode, customPath))
      }
    }
  }
  const dropped: string[] = []
  const seen = new Set<string>()
  for (const entry of pageSource) {
    const loc = typeof entry === 'string' ? entry : entry.loc
    if (!loc)
      continue
    const normalized = normalizeRoutePath(loc)
    if (covered.has(normalized) || seen.has(normalized))
      continue
    seen.add(normalized)
    dropped.push(loc)
  }
  return dropped
}

export function formatI18nPagesDropWarning(i18nModule: string, droppedRoutes: string[]): string {
  const sample = droppedRoutes.slice(0, 3).map(r => `\`${r}\``).join(', ')
  const extra = droppedRoutes.length > 3 ? ` (+${droppedRoutes.length - 3} more)` : ''
  const count = droppedRoutes.length
  return `\`${i18nModule}\` \`pages\` config excludes the \`nuxt:pages\` sitemap source, omitting ${count} page route${count === 1 ? '' : 's'} (${sample}${extra}). Add them to \`i18n.pages\` or \`sitemap.urls\` to include them.`
}

/**
 * Only warn about missing `defineSitemapSchema()` when zero public `page`
 * collections opted in. If the user already opted at least one page collection
 * in, omitting other page collections (e.g. partials or drafts) is intentional.
 */
export function resolveMissingContentSitemapSchemaCollections(
  collectionsWithSchema: ReadonlySet<string>,
  collectionsWithoutSchema: ReadonlySet<string>,
): string[] {
  if (collectionsWithSchema.size > 0 || collectionsWithoutSchema.size === 0)
    return []
  return Array.from(collectionsWithoutSchema)
}

export function formatMissingContentSitemapSchemaWarning(collectionNames: string[]): string {
  if (collectionNames.length === 1) {
    return `@nuxt/content page collection \`${collectionNames[0]}\` has no \`sitemap\` schema field, so its pages are omitted from the sitemap. Add \`sitemap: defineSitemapSchema()\` to its schema to include them. See https://nuxtseo.com/sitemap/guides/content`
  }
  const names = collectionNames.map(name => `\`${name}\``).join(', ')
  return `@nuxt/content page collections (${names}) have no \`sitemap\` schema field, so their pages are omitted from the sitemap. Add \`sitemap: defineSitemapSchema()\` to a collection schema to include it. See https://nuxtseo.com/sitemap/guides/content`
}

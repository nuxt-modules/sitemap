import type { FileAfterParseHook } from '@nuxt/content'
import type { NitroRouteConfig } from 'nitropack/types'
import type {
  ModuleOptions as _ModuleOptions,
  AppSourceContext,
  AutoI18nConfig,
  FilterInput,
  I18nIntegrationOptions,
  ModuleRuntimeConfig,
  MultiSitemapEntry,
  SitemapDefinition,
  SitemapSourceBase,
  SitemapSourceInput,
  SitemapSourceResolved,
  SitemapUrl,
} from './runtime/types'
import { readFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  addPrerenderRoutes,
  addServerHandler,
  addServerImports,
  addServerPlugin,
  createResolver,
  defineNuxtModule,
  getNitroVersion,
  getNuxtModuleVersion,
  hasNuxtModule,
  hasNuxtModuleCompatibility,
  resolveModule,
} from '@nuxt/kit'
import { defu } from 'defu'
import { isPathFile } from 'nuxt-site-config/urls'
import { setupNitroRuntimeCompatibility, setupRuntimeAliases, useModuleLogger } from 'nuxtseo-shared/kit'
import { serializeFilters } from 'nuxtseo-shared/utils'
import { joinURL, withBase, withLeadingSlash, withoutLeadingSlash, withTrailingSlash } from 'ufo'
import { COMARK_CONTENT_SITEMAP_ROUTE, COMARK_CONTENT_SOURCE } from './content-sources.ts'
import { setupDevToolsUI } from './devtools.ts'
import { includesSitemapRoot, setupPrerenderHandler } from './prerender.ts'
import { normaliseDate } from './runtime/server/sitemap/urlset/normalise.ts'
import { robotsBlocksIndexing } from './runtime/utils-pure.ts'
import { registerTypeTemplates } from './templates.ts'
import { createAppPagesReader } from './utils-internal/appPages.ts'
import { serializeContentCallback } from './utils-internal/contentCallbacks.ts'
import { resolveContentLastmod } from './utils-internal/contentLastmod.ts'
import {
  generatePathForI18nPages,
  normalizeLocales,
  resolveI18nFilterPaths,
  splitPathForI18nLocales,
} from './utils-internal/i18n.ts'
import { createNitroPromise, getNuxtModuleOptions, isNuxtGenerate, resolveContentProvider, resolveNitroPreset, setupContentRuntime } from './utils-internal/kit.ts'
import {
  collectPrerenderExcludedPaths,
  convertNuxtPagesToSitemapEntries,
  filterExcludedSourceUrls,
  findDroppedI18nPageRoutes,
  formatI18nPagesDropWarning,
  formatMissingContentSitemapSchemaWarning,
  generateExtraRoutesFromNuxtConfig,
  needsRootChunkMiddleware,
  resolveExcludedAppSources,
  resolveIgnoredMultiSitemapKeys,
  resolveMissingContentSitemapSchemaCollections,
  resolvePageMetaExcludedPaths,
  resolveUrls,
} from './utils-internal/nuxtSitemap.ts'
import { hasDataSitemapIgnore, isAriaHidden, isIgnoredSitemapImage } from './utils/parseHtmlExtractSitemapMeta.ts'

declare global {
  // eslint-disable-next-line vars-on-top
  var __sitemapCollectionFilters: Map<string, (entry: any) => boolean> | undefined
  // eslint-disable-next-line vars-on-top
  var __sitemapCollectionOnUrlFns: Map<string, (url: any, entry: any, collection: string) => void> | undefined
}

export type * from './runtime/types'

export interface ModuleOptions extends _ModuleOptions {}

export interface ModuleHooks {
  /**
   * Hook called after the prerender of the sitemaps is done.
   */
  'sitemap:prerender:done': (ctx: {
    options: ModuleRuntimeConfig
    sitemaps: { name: string, readonly content: string }[]
  }) => void | Promise<void>
}

declare module '@nuxt/schema' {
  interface NuxtHooks extends ModuleHooks {}
}

const IMAGE_TAGS = new Set(['image', 'img', 'nuxtimg', 'nuxt-img'])

type ContentBodyNode = [string, Record<string, any>, ...ContentBodyNode[]]

/**
 * Image locations declared in a parsed Markdown body.
 *
 * @nuxt/content holds its nodes under `value`, comark under `nodes`; both use the
 * same `[tag, attrs, ...children]` node. @nuxt/content lifts a raw `<img>` to the
 * top level, comark keeps it nested inside the paragraph that wrote it, so this
 * walks the tree rather than scanning one level.
 */
function discoverContentImages(body: { value?: ContentBodyNode[], nodes?: ContentBodyNode[] } | undefined): NonNullable<SitemapUrl['images']> {
  const images: NonNullable<SitemapUrl['images']> = []
  const walk = (nodes: ContentBodyNode[] | undefined) => {
    for (const node of nodes || []) {
      if (!Array.isArray(node) || typeof node[0] !== 'string')
        continue
      const attrs = (node[1] && typeof node[1] === 'object') ? node[1] : {}
      if (hasDataSitemapIgnore(attrs) || isAriaHidden(attrs))
        continue
      if (IMAGE_TAGS.has(node[0]) && attrs.src && !isIgnoredSitemapImage(attrs))
        images.push({ loc: attrs.src })
      walk(node.slice(2) as ContentBodyNode[])
    }
  }
  walk(body?.value ?? body?.nodes)
  return images
}

export default defineNuxtModule<ModuleOptions>({
  meta: {
    name: '@nuxtjs/sitemap',
    compatibility: {
      nuxt: '^4.6.0 || ^5.0.0-0',
    },
    configKey: 'sitemap',
  },
  moduleDependencies: {
    '@nuxtjs/i18n': {
      version: '>=8',
      optional: true,
    },
    'nuxt-i18n-micro': {
      version: '>=1',
      optional: true,
    },
    // Keep package-relative resolution until the minimum Nuxt version includes this fix:
    // https://github.com/nuxt/nuxt/pull/36542
    [fileURLToPath(import.meta.resolve('nuxt-site-config'))]: {
      version: '>=5.0.0',
    },
    '@nuxt/content': {
      version: '>=3',
      optional: true,
    },
    '@harlan-zw/comark-content': {
      version: '>=0.1.2',
      optional: true,
    },
    '@nuxtjs/robots': {
      version: '>=7.0.0',
      optional: true,
    },
  },
  defaults: {
    enabled: true,
    credits: true,
    cacheMaxAgeSeconds: 60 * 10, // cache for 10 minutes
    minify: false,
    debug: false,
    experimentalStreaming: false,
    defaultSitemapsChunkSize: 1000,
    autoLastmod: false,
    contentLastmod: true,
    discoverImages: true,
    discoverVideos: true,
    urls: [],
    sortEntries: true,
    sitemapsPathPrefix: '/__sitemap__/',
    xsl: false,
    xslTips: true,
    runtimeCacheStorage: true,
    sitemapName: 'sitemap.xml',
    // cacheControlHeader: 'max-age=600, must-revalidate',
    defaults: {},
    // index sitemap options filtering
    include: [],
    exclude: ['/_**'],
    // sources
    sources: [],
    excludeAppSources: [],
    zeroRuntime: false,
    zeroPrerender: false,
  },
  async setup(config, nuxt) {
    const { resolve } = createResolver(import.meta.url)
    const { name, version } = JSON.parse(await readFile(resolve('../package.json'), 'utf8'))
    const logger = useModuleLogger(name!, config, nuxt)
    if (config.enabled === false) {
      logger.debug('The module is disabled, skipping setup.')
      return
    }
    const nitroCompatibility = setupNitroRuntimeCompatibility(nuxt)
    if (nitroCompatibility._tag !== 'nitro-v3') {
      nuxt.options.nitro.externals ||= {}
      nuxt.options.nitro.externals.inline ||= []
      nuxt.options.nitro.externals.inline.push(resolve('./runtime'))
    }
    else if ((nuxt.options.nitro as { noExternals?: boolean | (string | RegExp)[] }).noExternals !== true) {
      const nitro = nuxt.options.nitro as { noExternals?: boolean | (string | RegExp)[] }
      const inline = Array.isArray(nitro.noExternals) ? nitro.noExternals : []
      if (!inline.includes('@nuxtjs/sitemap'))
        inline.push('@nuxtjs/sitemap')
      nitro.noExternals = inline
    }
    // /_nuxt/
    config.exclude!.push(`${withTrailingSlash(nuxt.options.app.buildAssetsDir)}**`)
    nuxt.options.alias['#sitemap'] = resolve('./runtime')
    nuxt.options.nitro.alias = nuxt.options.nitro.alias || {}
    nuxt.options.nitro.alias['#sitemap'] = resolve('./runtime')
    setupRuntimeAliases({ namespace: '#sitemap', server: resolve('./runtime/server') }, nuxt)
    nuxt.options.experimental.extraPageMetaExtractionKeys = nuxt.options.experimental.extraPageMetaExtractionKeys || []
    nuxt.options.experimental.extraPageMetaExtractionKeys.push('sitemap')
    config.xslColumns = config.xslColumns || [
      { label: 'URL', width: '50%' },
      { label: 'Images', width: '25%', select: 'count(image:image)' },
      {
        label: 'Last Updated',
        width: '25%',
        select: 'concat(substring(sitemap:lastmod,0,11),concat(\' \', substring(sitemap:lastmod,12,5)),concat(\' \', substring(sitemap:lastmod,20,6)))',
      },
    ]

    if (config.autoLastmod) {
      config.defaults = config.defaults || {}
      config.defaults.lastmod = normaliseDate(new Date())
    }

    // warn about bad config
    if (!nuxt.options._prepare) {
      for (const key of resolveIgnoredMultiSitemapKeys(config)) {
        logger.warn(`You are using multiple-sitemaps but have provided \`sitemap.${key}\` in your Nuxt config. This will be ignored, please move it to the child sitemap config.`)
        logger.warn('Learn more at: https://nuxtseo.com/sitemap/guides/multi-sitemaps')
      }
    }

    const userGlobalSources: SitemapSourceInput[] = [
      ...config.sources || [],
    ]
    const appGlobalSources: (SitemapSourceBase | SitemapSourceResolved)[] = []

    nuxt.options.nitro.storage = nuxt.options.nitro.storage || {}
    // provide cache storage for prerendering
    if (config.runtimeCacheStorage && !nuxt.options.dev && typeof config.runtimeCacheStorage === 'object')
      nuxt.options.nitro.storage.sitemap = config.runtimeCacheStorage

    if (!config.sitemapName.endsWith('xml')) {
      const newName = `${config.sitemapName.split('.')[0]}.xml`
      logger.warn(`You have provided a \`sitemapName\` that does not end with \`.xml\`. This is not supported by search engines, renaming to \`${newName}\`.`)
      config.sitemapName = newName
    }
    config.sitemapName = withoutLeadingSlash(config.sitemapName)

    let usingMultiSitemaps = !!config.sitemaps

    let isI18nMapped = false
    let nuxtI18nConfig = {} as I18nIntegrationOptions
    let resolvedAutoI18n: false | AutoI18nConfig = typeof config.autoI18n === 'boolean' ? false : config.autoI18n || false
    const hasDisabledAutoI18n = typeof config.autoI18n === 'boolean' && !config.autoI18n
    let normalisedLocales: AutoI18nConfig['locales'] = []
    let usingI18nPages = false
    let autoExcludedNuxtPagesForI18n = false
    let warnedI18nPagesDrop = false
    const i18nModule = ['@nuxtjs/i18n', 'nuxt-i18n-micro'].find(s => hasNuxtModule(s))
    if (i18nModule) {
      const i18nVersion = await getNuxtModuleVersion(i18nModule)
      if (i18nVersion && i18nModule === '@nuxtjs/i18n' && !await hasNuxtModuleCompatibility(i18nModule, '>=8'))
        logger.warn(`You are using ${i18nModule} v${i18nVersion}. For the best compatibility, please upgrade to ${i18nModule} v8.0.0 or higher.`)
      nuxtI18nConfig = (await getNuxtModuleOptions(i18nModule) || {}) as I18nIntegrationOptions
      normalisedLocales = normalizeLocales(nuxtI18nConfig)
      usingI18nPages = !!Object.keys(nuxtI18nConfig.pages || {}).length
      if (usingI18nPages && !hasDisabledAutoI18n) {
        const i18nPagesSources: SitemapSourceBase = {
          context: {
            name: `${i18nModule}:pages`,
            description: 'Generated from your i18n.pages config.',
            tips: [
              'You can disable this with `autoI18n: false`.',
            ],
          },
          urls: [],
        }
        for (const pageLocales of Object.values(nuxtI18nConfig?.pages as Record<string, Record<string, string>>)) {
          if (nuxtI18nConfig.multiDomainLocales && nuxtI18nConfig.strategy !== 'no_prefix') {
            // A domain's default locale is only known when its sitemap is requested.
            const sourceLocale = normalisedLocales.find(l => typeof pageLocales[l.code] === 'string' && !pageLocales[l.code]!.includes('['))
            if (sourceLocale) {
              i18nPagesSources.urls!.push({
                loc: generatePathForI18nPages({
                  localeCode: sourceLocale.code,
                  pageLocales: pageLocales[sourceLocale.code]!,
                  nuxtI18nConfig,
                  normalisedLocales,
                  forcedStrategy: 'prefix',
                }),
                _i18nTransform: true,
              })
            }
            continue
          }
          for (const localeCode in pageLocales) {
            const locale = normalisedLocales.find(l => l.code === localeCode)
            // add root entry for default locale and ignore dynamic routes
            if (!locale || !pageLocales[localeCode] || pageLocales[localeCode].includes('['))
              continue

            // add to sitemap
            const alternatives = Object.keys(pageLocales)
              // @ts-expect-error untyped
              .filter(l => pageLocales[l] !== false) // filter out disabled routes
              .map(l => ({
                hreflang: normalisedLocales.find(nl => nl.code === l)?._hreflang || l,
                // @ts-expect-error untyped
                href: generatePathForI18nPages({ localeCode: l, pageLocales: pageLocales[l], nuxtI18nConfig, normalisedLocales }),
              }))
            // @ts-expect-error untyped
            if (alternatives.length && nuxtI18nConfig.defaultLocale && pageLocales[nuxtI18nConfig.defaultLocale] && pageLocales[nuxtI18nConfig.defaultLocale] !== false)
              // @ts-expect-error untyped
              alternatives.push({ hreflang: 'x-default', href: generatePathForI18nPages({ normalisedLocales, localeCode: nuxtI18nConfig.defaultLocale, pageLocales: pageLocales[nuxtI18nConfig.defaultLocale], nuxtI18nConfig }) })
            i18nPagesSources.urls!.push({
              _sitemap: locale._sitemap,
              loc: generatePathForI18nPages({ normalisedLocales, localeCode, pageLocales: pageLocales[localeCode], nuxtI18nConfig }),
              alternatives,
            })
            // add extra loc with the default locale code prefix on prefix and default strategy
            if (nuxtI18nConfig.strategy === 'prefix_and_default' && localeCode === nuxtI18nConfig.defaultLocale) {
              i18nPagesSources.urls!.push({
                _sitemap: locale._sitemap,
                loc: generatePathForI18nPages({ normalisedLocales, localeCode, pageLocales: pageLocales[localeCode], nuxtI18nConfig, forcedStrategy: 'prefix' }),
                alternatives,
              })
            }
          }
        }
        appGlobalSources.push(i18nPagesSources)
        // pages will be wrong
        if (Array.isArray(config.excludeAppSources) && !config.excludeAppSources.includes('nuxt:pages')) {
          config.excludeAppSources.push('nuxt:pages')
          autoExcludedNuxtPagesForI18n = true
        }
      }
      else {
        if (!normalisedLocales.length)
          logger.warn(`You are using ${i18nModule} but have not configured any locales, this will cause issues with ${name}. Please configure \`locales\`.`)
      }
      const hasSetAutoI18n = typeof config.autoI18n === 'object' && Object.keys(config.autoI18n).length
      const hasI18nConfigForAlternatives = nuxtI18nConfig.differentDomains || usingI18nPages || (nuxtI18nConfig.strategy !== 'no_prefix' && nuxtI18nConfig.locales)
      if (!hasSetAutoI18n && !hasDisabledAutoI18n && hasI18nConfigForAlternatives) {
        resolvedAutoI18n = {
          differentDomains: nuxtI18nConfig.differentDomains,
          multiDomainLocales: nuxtI18nConfig.multiDomainLocales,
          defaultLocale: nuxtI18nConfig.defaultLocale!,
          locales: normalisedLocales,
          strategy: nuxtI18nConfig.strategy as 'prefix' | 'prefix_except_default' | 'prefix_and_default',
          // @ts-expect-error untyped
          pages: nuxtI18nConfig.pages,
        }
      }
      let canI18nMap = !hasDisabledAutoI18n && config.sitemaps !== false && nuxtI18nConfig.strategy !== 'no_prefix'
      if (typeof config.sitemaps === 'object') {
        const sitemapEntries = Object.entries(config.sitemaps).filter(([k]) => k !== 'index')
        const isSitemapIndexOnly = sitemapEntries.length === 0
        // Allow i18n mapping if any sitemap has includeAppSources
        const hasIncludeAppSources = sitemapEntries.some(([_, v]) => v && typeof v === 'object' && (v as SitemapDefinition).includeAppSources)
        if (!isSitemapIndexOnly && !hasIncludeAppSources)
          canI18nMap = false
      }
      // if they haven't set `sitemaps` explicitly then we can set it up automatically for them
      if (canI18nMap && resolvedAutoI18n) {
        const existingSitemaps: Record<string, unknown> = typeof config.sitemaps === 'object' ? config.sitemaps : {}
        const i18nSitemaps: Array<{ name: string, cfg: SitemapDefinition }> = []
        const nonI18nSitemaps: Record<string, unknown> = {}

        // Process existing sitemaps - separate includeAppSources from others
        for (const [name, cfg] of Object.entries(existingSitemaps)) {
          if (name === 'index')
            continue
          if (cfg && typeof cfg === 'object' && (cfg as SitemapDefinition).includeAppSources) {
            i18nSitemaps.push({ name, cfg: cfg as SitemapDefinition })
          }
          else {
            // Keep non-includeAppSources sitemaps as-is
            nonI18nSitemaps[name] = cfg
          }
        }

        // Build new sitemaps config
        const newSitemaps: Record<string, unknown> = {
          index: [...((existingSitemaps.index as unknown[]) || []), ...(config.appendSitemaps || [])],
        }

        // Expand each includeAppSources sitemap to per-locale sitemaps
        // If no custom sitemaps defined, use standard locale names (e.g., "en")
        // If custom sitemaps defined, use "{locale}-{name}" format (e.g., "en-pages")
        const hasCustomI18nSitemaps = i18nSitemaps.length > 0
        if (hasCustomI18nSitemaps) {
          for (const { name, cfg } of i18nSitemaps) {
            // Identity and chunk state are derived after locale expansion.
            const { sitemapName: _sitemapName, _route, _isChunking, _chunkSize, _chunkCount, ...inheritedConfig } = cfg
            for (const locale of resolvedAutoI18n.locales) {
              newSitemaps[`${locale._sitemap}-${name}`] = {
                ...inheritedConfig,
                includeAppSources: true,
              }
            }
          }
        }
        else {
          // Default behavior: create standard locale sitemaps
          for (const locale of resolvedAutoI18n.locales) {
            newSitemaps[locale._sitemap] = { includeAppSources: true }
          }
        }

        // Add back non-i18n sitemaps
        Object.assign(newSitemaps, nonI18nSitemaps)

        // @ts-expect-error untyped
        config.sitemaps = newSitemaps

        isI18nMapped = true
        usingMultiSitemaps = true
      }
    }

    // Capture explicit headers before Robots derives transport headers for a non-indexable site.
    const captureRouteRuleHeaders = () => Object.fromEntries(
      Object.entries(defu(nuxt.options.routeRules, nuxt.options.nitro.routeRules || {}) as Record<string, NitroRouteConfig>)
        .filter(([, rules]) => rules.headers)
        .map(([path, rules]) => [path, { headers: { ...rules.headers } }]),
    )
    // @ts-expect-error optional Robots hook
    nuxt.hooks.hook('robots:config', (robotsConfig) => {
      const routeRuleHeaders = captureRouteRuleHeaders()
      runtimeConfig.routeRuleHeaders = routeRuleHeaders
      staticRuntimeConfig.routeRuleHeaders = routeRuleHeaders
      robotsConfig.sitemap.push(usingMultiSitemaps ? '/sitemap_index.xml' : `/${config.sitemapName}`)
    })
    // avoid issues with module order
    nuxt.hooks.hook('modules:done', () => {
      if (!hasNuxtModule('@nuxtjs/robots', nuxt)) {
        setupRuntimeAliases({ namespace: '#robots', server: resolve('./runtime/server/robots-polyfill') }, nuxt)
        addServerImports([{
          name: 'getPathRobotConfig',
          as: 'getPathRobotConfig',
          from: '#robots/server',
        }])
      }
    })

    registerTypeTemplates(nitroCompatibility)
    // check if the user provided route /api/_sitemap-urls exists
    const prerenderedRoutes = (nuxt.options.nitro.prerender?.routes || []) as string[]
    let prerenderSitemap = isNuxtGenerate() || includesSitemapRoot(config.sitemapName, prerenderedRoutes)

    if (resolveNitroPreset() === 'vercel-edge') {
      logger.warn('Runtime sitemaps are not supported on Vercel Edge, falling back to prerendering sitemaps.')
      prerenderSitemap = true
    }

    // zeroPrerender opts out of prerendering sitemaps entirely (#675)
    if (config.zeroPrerender) {
      if (isNuxtGenerate()) {
        logger.warn('`zeroPrerender` is set while running `nuxt generate`. Sitemaps will be missing from the static output, they will only render when a server runs.')
      }
      if (resolveNitroPreset() === 'vercel-edge') {
        logger.warn('`zeroPrerender` is not supported on Vercel Edge as runtime sitemaps are not supported there. Remove `zeroPrerender`.')
      }
      if (config.zeroRuntime) {
        logger.warn('`zeroRuntime` requires prerendered sitemaps and cannot be combined with `zeroPrerender`. Remove one of the two options.')
      }
      prerenderSitemap = false
    }
    // zeroRuntime forces prerendering
    if (config.zeroRuntime && !config.zeroPrerender && !prerenderSitemap) {
      prerenderSitemap = true
      addPrerenderRoutes('/sitemap.xml')
      if (!nuxt.options.dev)
        logger.info('`zeroRuntime` enabled - sitemap routes will be prerendered.')
    }
    // base path for route handlers
    const routesPath = config.zeroRuntime
      ? './runtime/server/routes/__zero-runtime'
      : './runtime/server/routes'

    const routeRules: NitroRouteConfig = {}
    nuxt.options.nitro.routeRules = nuxt.options.nitro.routeRules || {}
    if (prerenderSitemap) {
      // add route rules for sitemap xmls so they're rendered properly
      routeRules.headers = {
        'Content-Type': 'text/xml; charset=UTF-8',
        'Cache-Control': config.cacheMaxAgeSeconds ? `public, max-age=${config.cacheMaxAgeSeconds}, must-revalidate` : 'no-cache, no-store',
        'X-Sitemap-Prerendered': new Date().toISOString(),
      }
    }
    // The xsl handler sets its own Content-Type header, so no routeRule needed for it.
    // Only register the per-sitemap routeRules entries when they actually carry content.
    // An empty {} rule still gets matched on every request via the routeRules matcher,
    // adding measurable overhead on unrelated routes for no benefit.
    const hasRouteRuleContent = Object.keys(routeRules).length > 0
    if (usingMultiSitemaps) {
      // A prerendered redirect is a meta refresh page, which hosts serve to crawlers as HTML.
      // Static builds get the index itself at /sitemap.xml instead (see prerender.ts).
      nuxt.options.nitro.routeRules['/sitemap.xml'] = {
        redirect: withBase('/sitemap_index.xml', nuxt.options.app.baseURL),
        prerender: false,
      }
      if (hasRouteRuleContent) {
        nuxt.options.nitro.routeRules['/sitemap_index.xml'] = routeRules
        if (typeof config.sitemaps === 'object') {
          for (const k in config.sitemaps) {
            if (k === 'index')
              continue
            nuxt.options.nitro.routeRules[joinURL(config.sitemapsPathPrefix || '', `/${k}.xml`)] = routeRules

            const sitemapConfig = config.sitemaps[k]!
            if (sitemapConfig.chunks)
              nuxt.options.nitro.routeRules[joinURL(config.sitemapsPathPrefix || '', `/${k}-*.xml`)] = routeRules
          }
        }
        else {
          nuxt.options.nitro.routeRules[joinURL(config.sitemapsPathPrefix || '', `/[0-9]+.xml`)] = routeRules
        }
      }
    }
    else if (hasRouteRuleContent) {
      nuxt.options.nitro.routeRules[`/${config.sitemapName}`] = routeRules
    }

    // skip experimental runtime plugins in zeroRuntime mode
    if (config.zeroRuntime && (config.experimentalWarmUp || config.experimentalCompression || config.experimentalStreaming))
      logger.warn('`experimentalWarmUp`, `experimentalCompression`, and `experimentalStreaming` are ignored in zeroRuntime mode.')
    if (!config.zeroRuntime) {
      if (config.experimentalWarmUp)
        addServerPlugin(resolve('./runtime/server/plugins/warm-up'))
      if (nitroCompatibility._tag !== 'nitro-v3' && (config.experimentalStreaming || config.experimentalCompression))
        addServerPlugin(resolve('./runtime/server/plugins/stream-transport'))
    }

    const contentProvider = await resolveContentProvider(nuxt)
    const isNuxtContentV3 = contentProvider._tag === 'NuxtContent' && contentProvider.version === 3
    if (contentProvider._tag === 'NuxtContent' && contentProvider.version === 2)
      logger.warn('Nuxt Content v2 is not supported, so its pages are not in the sitemap. Upgrade to Nuxt Content v3.')
    const isComarkContent = contentProvider._tag === 'Comark'
    const nuxtV3Collections = new Set<string>()
    const publicPageCollectionsWithSitemapSchema = new Set<string>()
    const publicPageCollectionsWithoutSitemapSchema = new Set<string>()
    let warnedMissingContentSitemapSchema = false
    setupContentRuntime(contentProvider, nuxt)

    // Both @nuxt/content v3 and comark-content fire this hook with the same context
    // shape, so the frontmatter mapping is written once. They differ in one place:
    // @nuxt/content declares a `sitemap` collection field only when the user added
    // `defineSitemapSchema()`, and that opt in is what gates the source. comark has
    // no schema-derived field list, so every page collection is in by default and the
    // collection opts out with `sitemap: false` in `defineCollection()` instead.
    const registerContentSitemapHook = (options: { requireCollectionField: boolean }) => {
      nuxt.hooks.hook('content:file:afterParse' as any, (ctx: FileAfterParseHook) => {
        try {
          const content = ctx.content as any as {
            body: { value: [string, Record<string, any>][] }
            sitemap?: Partial<SitemapUrl> | false
            path: string
          } & Record<string, any>
          nuxtV3Collections.add(ctx.collection.name)
          if (options.requireCollectionField && ctx.collection.type === 'page' && !ctx.collection.private && ctx.collection.name) {
            if (ctx.collection.fields && 'sitemap' in ctx.collection.fields)
              publicPageCollectionsWithSitemapSchema.add(ctx.collection.name)
            else
              publicPageCollectionsWithoutSitemapSchema.add(ctx.collection.name)
          }
          // ignore .dot files and paths
          if (String(ctx.content.path).includes('/.')) {
            ctx.content.sitemap = null
            return
          }
          if (options.requireCollectionField && (!ctx.collection.fields || !('sitemap' in ctx.collection.fields))) {
            ctx.content.sitemap = null
            return
          }
          // support sitemap: false
          if (typeof content.sitemap !== 'undefined' && !content.sitemap) {
            ctx.content.sitemap = null
            return
          }
          // `robots` is a schema field when the collection declares it, and lands in
          // `meta` with the other undeclared frontmatter keys when it does not.
          if (robotsBlocksIndexing(content.robots ?? content.meta?.robots)) {
            ctx.content.sitemap = null
            return
          }
          // add any images the body declares
          const images: SitemapUrl['images'] = []
          if (config.discoverImages)
            images.push(...discoverContentImages(content.body))
          // Note: videos only supported through prerendering for simpler logic

          const lastmod = config.contentLastmod === false ? undefined : resolveContentLastmod(content)
          const defaults: Partial<SitemapUrl> = {
            loc: content.path,
          }
          if (images.length > 0)
            defaults.images = images
          if (lastmod)
            defaults.lastmod = lastmod
          ctx.content.sitemap = defu(typeof content.sitemap === 'object' ? content.sitemap : {}, defaults) as Partial<SitemapUrl>
        }
        catch (e) {
          logger.warn(`Failed to process sitemap data for content file (collection: ${ctx.collection?.name}, path: ${ctx.content?.path}), skipping.`, e)
        }
      })
    }

    // Filter and onUrl callbacks registered by `defineSitemapSchema()` reach the
    // runtime as source, so both content providers read the same virtual modules.
    const addContentCallbackVirtuals = () => {
      nuxt.hook('nitro:config', (nitroConfig) => {
        const filterEntries: string[] = []
        if (globalThis.__sitemapCollectionFilters) {
          for (const [name, filterFn] of globalThis.__sitemapCollectionFilters.entries())
            filterEntries.push(`filters.set(${JSON.stringify(name)}, ${serializeContentCallback(filterFn, { collection: name, kind: 'filter' })})`)
        }
        const onUrlEntries: string[] = []
        if (globalThis.__sitemapCollectionOnUrlFns) {
          for (const [name, fn] of globalThis.__sitemapCollectionOnUrlFns.entries())
            onUrlEntries.push(`onUrlFns.set(${JSON.stringify(name)}, ${serializeContentCallback(fn, { collection: name, kind: 'onUrl' })})`)
        }

        nitroConfig.virtual = nitroConfig.virtual || {}
        nitroConfig.virtual['#sitemap/content-filters'] = `export const filters = new Map()\n${filterEntries.join('\n')}`
        nitroConfig.virtual['#sitemap/content-on-url'] = `export const onUrlFns = new Map()\n${onUrlEntries.join('\n')}`
      })
    }

    if (isNuxtContentV3) {
      // check if content was loaded first
      if (nuxt.options._installedModules.some(m => m.meta.name === 'Content')) {
        logger.warn('You have loaded `@nuxt/content` before `@nuxtjs/sitemap`, this may cause issues with the integration. Please ensure `@nuxtjs/sitemap` is loaded first.')
      }
      // // exclude /__nuxt_content
      config.exclude!.push('/__nuxt_content/**')
      const needsCustomAlias = await hasNuxtModuleCompatibility('@nuxt/content', '<3.6.0')
      if (needsCustomAlias) {
        nuxt.options.alias['#sitemap/content-v3-nitro-path'] = resolve(dirname(resolveModule('@nuxt/content')), 'runtime/nitro')
        nuxt.options.alias['@nuxt/content/nitro'] = resolve('./runtime/server/content-compat')
      }
      registerContentSitemapHook({ requireCollectionField: true })
      addContentCallbackVirtuals()
      addServerHandler({
        route: '/__sitemap__/nuxt-content-urls.json',
        handler: resolve('./runtime/server/routes/__sitemap__/content-urls'),
      })
      appGlobalSources.push({
        context: {
          name: '@nuxt/content@v3:urls',
          description: 'Generated from your markdown files.',
          tips: nuxtV3Collections.size
            ? [`Parsing the following collections: ${Array.from(nuxtV3Collections).join(', ')}`]
            : ['No collections found. Make sure your content collections have a `path` field.'],
        },
        fetch: '/__sitemap__/nuxt-content-urls.json',
      })
    }
    else if (isComarkContent) {
      registerContentSitemapHook({ requireCollectionField: false })
      addContentCallbackVirtuals()
      addServerHandler({
        route: COMARK_CONTENT_SITEMAP_ROUTE,
        handler: resolve('./runtime/server/routes/__sitemap__/content-urls'),
      })
      appGlobalSources.push({
        context: {
          name: COMARK_CONTENT_SOURCE,
          description: 'Generated from your markdown files.',
          tips: nuxtV3Collections.size
            ? [`Parsing the following collections: ${Array.from(nuxtV3Collections).join(', ')}`]
            : ['No collections found. Set `sitemap: false` on a collection to keep it out.'],
        },
        fetch: COMARK_CONTENT_SITEMAP_ROUTE,
      })
    }

    // config -> sitemaps
    const sitemaps: ModuleRuntimeConfig['sitemaps'] = {}

    if (usingMultiSitemaps) {
      addServerHandler({
        route: '/sitemap_index.xml',
        handler: resolve(`${routesPath}/sitemap_index.xml`),
        lazy: true,
        middleware: false,
      })
      if (config.sitemapsPathPrefix && config.sitemapsPathPrefix !== '/') {
        addServerHandler({
          route: joinURL(config.sitemapsPathPrefix, `/**:sitemap`),
          handler: resolve(`${routesPath}/sitemap/[sitemap].xml`),
          lazy: true,
          middleware: false,
        })
      }
      else {
        // when prefix is '/' or false, register individual sitemap routes
        // (chunks go through the root chunk middleware below)
        for (const sitemapName of Object.keys(config.sitemaps || {})) {
          if (sitemapName === 'index')
            continue
          addServerHandler({
            route: withLeadingSlash(`${sitemapName}.xml`),
            handler: resolve(`${routesPath}/sitemap/[sitemap].xml`),
            lazy: true,
            middleware: false,
          })
        }
      }
      // Chunks are `/<name>-<index>.xml` at the root. The router has no pattern for a
      // partial segment there, so a middleware serves every chunk index. Other
      // configs never register it.
      if (needsRootChunkMiddleware(config)) {
        addServerHandler({
          handler: resolve(`${routesPath}/sitemap/root-chunks`),
          middleware: true,
        })
      }
      sitemaps.index = {
        sitemapName: 'index',
        _route: withBase('sitemap_index.xml', nuxt.options.app.baseURL || '/'),
        // @ts-expect-error untyped
        sitemaps: [...(config.sitemaps!.index || []), ...(config.appendSitemaps || [])],
      }
      if (typeof config.sitemaps === 'object') {
        for (const sitemapName in config.sitemaps) {
          if (sitemapName === 'index')
            continue
          const definition = config.sitemaps[sitemapName] as MultiSitemapEntry[string]
          const sitemapConfig = defu(
            {
              sitemapName,
              _route: withBase(joinURL(config.sitemapsPathPrefix || '', `${sitemapName}.xml`), nuxt.options.app.baseURL || '/'),
              _hasSourceChunk: typeof definition.urls !== 'undefined' || definition.sources?.length,
            },
            { ...definition, urls: undefined, sources: undefined },
            { include: config.include, exclude: config.exclude },
          ) as ModuleRuntimeConfig['sitemaps'][string]

          // Set up chunking if enabled
          if (definition.chunks) {
            // Validate chunk configuration
            let chunkSize = config.defaultSitemapsChunkSize || 1000

            if (typeof definition.chunks === 'number') {
              if (definition.chunks <= 0) {
                logger.warn(`Invalid chunks value (${definition.chunks}) for sitemap "${sitemapName}". Using default.`)
              }
              else {
                chunkSize = definition.chunks
              }
            }

            if (definition.chunkSize !== undefined) {
              if (typeof definition.chunkSize !== 'number' || definition.chunkSize <= 0) {
                logger.warn(`Invalid chunkSize value (${definition.chunkSize}) for sitemap "${sitemapName}". Using default.`)
              }
              else {
                chunkSize = definition.chunkSize // chunkSize takes precedence
              }
            }

            sitemapConfig._isChunking = true
            sitemapConfig._chunkSize = chunkSize
            sitemapConfig.chunks = definition.chunks
            sitemapConfig.chunkSize = definition.chunkSize
          }

          sitemaps[sitemapName as keyof typeof sitemaps] = sitemapConfig
        }
      }
      else {
        // we have to register it as a middleware we can't match the URL pattern
        sitemaps.chunks = {
          sitemapName: 'chunks',
          defaults: config.defaults,
          include: config.include,
          exclude: config.exclude,
          includeAppSources: true,
        }
      }
    }
    else {
      // note: we don't need urls for the root sitemap, only child sitemaps
      sitemaps[config.sitemapName] = {
        sitemapName: config.sitemapName,
        route: withBase(config.sitemapName, nuxt.options.app.baseURL || '/'), // will contain the xml
        defaults: config.defaults,
        include: config.include,
        exclude: config.exclude,
        includeAppSources: true,
      } as SitemapDefinition
    }

    // for each sitemap, we need to transform the include and exclude
    // if the include or exclude has a URL without a locale prefix, then we insert all locale prefixes
    if (resolvedAutoI18n && usingI18nPages && !hasDisabledAutoI18n) {
      const i18n = resolvedAutoI18n
      for (const sitemapName in sitemaps) {
        if (['index', 'chunks'].includes(sitemapName))
          continue
        const sitemap = sitemaps[sitemapName]!
        sitemap.include = (sitemap.include || []).flatMap(path => resolveI18nFilterPaths(path, i18n))
        sitemap.exclude = (sitemap.exclude || []).flatMap(path => resolveI18nFilterPaths(path, i18n))
      }
    }
    else if (resolvedAutoI18n && resolvedAutoI18n.locales && resolvedAutoI18n.strategy !== 'no_prefix') {
      const i18n = resolvedAutoI18n
      for (const sitemapName in sitemaps) {
        if (['index', 'chunks'].includes(sitemapName))
          continue
        const sitemap = sitemaps[sitemapName]!
        sitemap.include = (sitemap.include || []).map(path => splitPathForI18nLocales(path, i18n)).flat()
        sitemap.exclude = (sitemap.exclude || []).map(path => splitPathForI18nLocales(path, i18n)).flat()
      }
    }
    for (const sitemapName in sitemaps) {
      const sitemap = sitemaps[sitemapName]!
      // we need to normalize the RegExp to a string because of the useRuntimeConfig can't jsonify it
      // note: this needs to occur after i18n has extended the rules
      sitemap.include = serializeFilters(sitemap.include || [], '@nuxtjs/sitemap') as FilterInput[]
      sitemap.exclude = serializeFilters(sitemap.exclude || [], '@nuxtjs/sitemap') as FilterInput[]
    }

    const builtInXslPath = '/__sitemap__/style.xsl'
    const xsl = config.xsl === true ? builtInXslPath : config.xsl
    const runtimeConfig: ModuleRuntimeConfig = {
      isI18nMapped,
      sitemapName: config.sitemapName,
      isMultiSitemap: usingMultiSitemaps,
      excludeAppSources: config.excludeAppSources,
      cacheMaxAgeSeconds: nuxt.options.dev ? 0 : config.cacheMaxAgeSeconds,
      experimentalStreaming: config.experimentalStreaming,
      experimentalCompression: config.experimentalCompression,
      routeRuleHeaders: captureRouteRuleHeaders(),

      autoLastmod: config.autoLastmod,
      defaultSitemapsChunkSize: config.defaultSitemapsChunkSize,

      minify: config.minify,
      sortEntries: config.sortEntries,
      debug: config.debug,
      // needed for nuxt/content integration and prerendering
      discoverImages: config.discoverImages,
      discoverVideos: config.discoverVideos,
      sitemapsPathPrefix: config.sitemapsPathPrefix,

      /* xsl styling */
      xsl,
      xslTips: config.xslTips,
      xslColumns: config.xslColumns,
      credits: config.credits,
      version: version!,
      sitemaps,
    }
    if (resolvedAutoI18n)
      runtimeConfig.autoI18n = resolvedAutoI18n
    if (hasDisabledAutoI18n)
      runtimeConfig.hasDisabledAutoI18n = true

    // Split into a small dynamic slice (kept in runtimeConfig for env-var overrides)
    // and a large static slice (emitted as a virtual module). Nitro deep-clones the
    // entire runtimeConfig on the first useRuntimeConfig(event) per request, so anything
    // sitting in there is per-request overhead for every route in the app, not just sitemap routes.
    const dynamicRuntimeConfig = {
      cacheMaxAgeSeconds: runtimeConfig.cacheMaxAgeSeconds,
      debug: runtimeConfig.debug,
    }
    // cacheMaxAgeSeconds is duplicated: dynamic copy lets users override the HTTP cache header via
    // env vars at runtime; static copy is read at server startup to size the in-memory cache layer
    // (defineCachedFunction takes maxAge as a static option, not a runtime callback).
    const { debug: _d, ...staticRuntimeConfig } = runtimeConfig
    // @ts-expect-error untyped
    nuxt.options.runtimeConfig.sitemap = dynamicRuntimeConfig
    nuxt.hook('nitro:config', (nitroConfig) => {
      // Literal capabilities let both server builders remove disabled response paths.
      nitroConfig.replace ||= {}
      nitroConfig.replace['import.meta._sitemapStreaming'] = JSON.stringify(!!config.experimentalStreaming)
      nitroConfig.replace['import.meta._sitemapCompression'] = JSON.stringify(!!config.experimentalCompression)
      nitroConfig.virtual = nitroConfig.virtual || {}
      nitroConfig.virtual['#sitemap-virtual/static-config.mjs']
        = `export default ${JSON.stringify(staticRuntimeConfig)}`
    })

    // debug endpoints - skip in production zeroRuntime as they pull in full sitemap code
    if ((config.debug || nuxt.options.dev) && !(config.zeroRuntime && !nuxt.options.dev)) {
      addServerHandler({
        route: '/__sitemap__/debug.json',
        handler: resolve('./runtime/server/routes/__sitemap__/debug'),
      })
      if (nuxt.options.dev) {
        addServerHandler({
          route: '/__sitemap__/debug-production.json',
          handler: resolve('./runtime/server/routes/__sitemap__/debug-production'),
        })
      }

      // Register handlers for all sitemaps in dev/debug mode
      if (usingMultiSitemaps) {
        addServerHandler({
          route: '/__sitemap__/**:sitemap',
          handler: resolve('./runtime/server/routes/sitemap/[sitemap].xml'),
          lazy: true,
          middleware: true,
        })
      }

      setupDevToolsUI(config, resolve)
    }

    const imports: typeof nuxt.options.imports.imports = [
      {
        from: '#sitemap/server',
        name: 'defineSitemapEventHandler',
      },
      {
        from: '#sitemap/server',
        name: 'asSitemapUrl',
      },
    ]
    addServerImports(imports)

    // Nuxt 5 inspects virtual sources before resolving app pages during development.
    // Read the latest snapshot on each compilation instead of waiting for that later phase.
    const readAppPages = createAppPagesReader(nuxt)
    const nitroPromise = createNitroPromise()
    if (nuxt.options.dev) {
      nuxt.hook('nitro:init', (nitro) => {
        nuxt.hooks.hookOnce('build:done', () => {
          // Nuxt exposes Nitro 2 types even when the configured builder uses Nitro 3.
          const hooks = nitro.hooks as unknown as {
            callHook: (name: 'rollup:reload' | 'build:reload') => Promise<void>
          }
          const reloadHook = getNitroVersion(nuxt) === 3 ? 'build:reload' : 'rollup:reload'
          nuxt.hook('pages:resolved', () => hooks.callHook(reloadHook))
        })
      })
    }
    let resolvedConfigUrls = false

    const isValidPrerenderRoute = (r: any) => {
      // avoid adding fallback pages to sitemap
      if (['/200.html', '/404.html', '/index.html'].includes(r.route) || r.error || isPathFile(r.route))
        return false
      return r.contentType?.includes('text/html')
    }

    const generateGlobalSources = async () => {
      // Read the authored config again, so a module that set up after this one can
      // still exclude an app source. See resolveExcludedAppSources.
      const excludedAppSources = resolveExcludedAppSources(
        config.excludeAppSources,
        (nuxt.options as { sitemap?: { excludeAppSources?: unknown } }).sitemap?.excludeAppSources,
      )
      const { routeRules } = generateExtraRoutesFromNuxtConfig(nuxt)
      const nitro = await nitroPromise
      const prerenderedRoutes = nitro._prerenderedRoutes || []
      const pages = readAppPages()
      // `definePageMeta({ sitemap: false })` also removes a page that was prerendered
      const pageMetaExcludedPaths = await resolvePageMetaExcludedPaths(pages, {
        normalisedLocales,
        routesNameSeparator: nuxtI18nConfig.routesNameSeparator,
      }, nuxt)
      const prerenderUrlsFinal = [
        ...prerenderedRoutes
          .filter(isValidPrerenderRoute)
          .filter(route => !pageMetaExcludedPaths.has(route.route))
          .map((r) => {
            if (r._sitemap)
              return r._sitemap
            // prerender:generate left no `_sitemap` (empty contents / nitro versions
            // without `route.contents`): fall back to the route itself, otherwise it is
            // dropped here yet still deduped out of the page source (#624). Skip internal
            // routes which are extensionless text/html but not real pages (same exclusion
            // as `filterForValidPage`).
            if (r.route.startsWith('/api/') || r.route.startsWith('/_'))
              return undefined
            return { loc: r.route }
          })
          .filter(entry => entry && (typeof entry === 'string' || entry._sitemap !== false)),
      ]
      if (config.debug) {
        logger.info('Prerendered routes:', prerenderUrlsFinal)
      }
      const pageSource = convertNuxtPagesToSitemapEntries(pages, {
        isI18nMapped,
        autoLastmod: config.autoLastmod,
        defaultLocale: nuxtI18nConfig.defaultLocale || 'en',
        strategy: nuxtI18nConfig.strategy || 'no_prefix',
        routesNameSeparator: nuxtI18nConfig.routesNameSeparator,
        normalisedLocales,
        multiDomainLocales: nuxtI18nConfig.multiDomainLocales,
        filter: {
          include: serializeFilters(config.include || [], '@nuxtjs/sitemap') as (string | RegExp)[],
          exclude: serializeFilters(config.exclude || [], '@nuxtjs/sitemap') as (string | RegExp)[],
        },
        autoI18n: !!resolvedAutoI18n,
      })
      const hasStaticPages = pageSource.length > 0
      if (!hasStaticPages) {
        pageSource.push(nuxt.options.app.baseURL || '/')
      }
      // Dedupe: remove pages that were prerendered (prerender data takes precedence)
      // but merge page meta sitemap data (from definePageMeta) into prerendered entries
      const allPrerenderedPaths = new Set(
        prerenderedRoutes
          .filter(isValidPrerenderRoute)
          .map(r => r.route),
      )
      const pageSourceByPath = new Map<string, (typeof pageSource)[number]>()
      for (const p of pageSource) {
        if (typeof p !== 'string' && p.loc)
          pageSourceByPath.set(p.loc, p)
      }
      // merge definePageMeta sitemap data into prerendered entries
      for (let i = 0; i < prerenderUrlsFinal.length; i++) {
        const entry = prerenderUrlsFinal[i]
        if (!entry || typeof entry === 'string')
          continue
        const pageEntry = pageSourceByPath.get(entry.loc)
        if (pageEntry && typeof pageEntry !== 'string') {
          prerenderUrlsFinal[i] = defu(entry, pageEntry) as typeof entry
        }
      }
      const prerenderExcludedPaths = collectPrerenderExcludedPaths(
        prerenderedRoutes.filter(isValidPrerenderRoute),
      )
      const filteredRouteRules = filterExcludedSourceUrls(routeRules, prerenderExcludedPaths, nuxt.options.app.baseURL)
      const dedupedPageSource = pageSource.filter((p) => {
        const path = typeof p === 'string' ? p : p.loc
        return !allPrerenderedPaths.has(path)
      })
      if (!resolvedConfigUrls && config.urls) {
        const urls = await resolveUrls(config.urls, { path: 'sitemap:urls', logger })
        if (urls.length) {
          userGlobalSources.push({
            context: {
              name: 'sitemap:urls',
              description: 'Set with the `sitemap.urls` config.',
            },
            urls,
          })
        }
        resolvedConfigUrls = true
      }
      if (isNuxtContentV3 && !warnedMissingContentSitemapSchema && !nuxt.options._prepare && excludedAppSources !== true) {
        const contentSourceExcluded = Array.isArray(excludedAppSources)
          && excludedAppSources.includes('@nuxt/content@v3:urls')
        if (!contentSourceExcluded) {
          const missingCollections = resolveMissingContentSitemapSchemaCollections(
            publicPageCollectionsWithSitemapSchema,
            publicPageCollectionsWithoutSitemapSchema,
          )
          if (missingCollections.length > 0) {
            warnedMissingContentSitemapSchema = true
            logger.warn(formatMissingContentSitemapSchemaWarning(missingCollections))
          }
        }
      }
      if (autoExcludedNuxtPagesForI18n && !warnedI18nPagesDrop && !nuxt.options._prepare && excludedAppSources !== true && hasStaticPages) {
        const excludedAppSourceSet = new Set(Array.isArray(excludedAppSources) ? excludedAppSources : [])
        const i18nPagesSourceExcluded = excludedAppSourceSet.has(`${i18nModule}:pages` as AppSourceContext)
        const routeRulesSourceExcluded = excludedAppSourceSet.has('nuxt:route-rules')
        const coveredUrls = [
          ...appGlobalSources
            .filter(s => !excludedAppSourceSet.has(s.context.name as AppSourceContext))
            .flatMap(s => s.urls || []),
          ...userGlobalSources.flatMap(s => (typeof s === 'object' && !Array.isArray(s) && s.urls) ? s.urls : []),
          ...(routeRulesSourceExcluded ? [] : filteredRouteRules),
        ]
        const droppedRoutes = findDroppedI18nPageRoutes(
          dedupedPageSource,
          coveredUrls,
          i18nPagesSourceExcluded
            ? undefined
            : {
                pages: nuxtI18nConfig.pages as Record<string, Record<string, string | false>> | undefined,
                strategy: nuxtI18nConfig.strategy as 'no_prefix' | 'prefix_except_default' | 'prefix' | 'prefix_and_default' | undefined,
                multiDomainLocales: nuxtI18nConfig.multiDomainLocales,
                locales: normalisedLocales,
              },
        )
        if (droppedRoutes.length > 0) {
          warnedI18nPagesDrop = true
          logger.warn(formatI18nPagesDropWarning(i18nModule!, droppedRoutes))
        }
      }
      const keptAppSources = excludedAppSources === true
        ? []
        : ([
            ...appGlobalSources.map(source => source.urls?.length && prerenderExcludedPaths.size
              ? { ...source, urls: filterExcludedSourceUrls(source.urls, prerenderExcludedPaths, nuxt.options.app.baseURL) }
              : source),
            {
              context: {
                name: 'nuxt:pages',
                description: 'Generated from your static page files.',
                tips: [
                  'Can be disabled with `{ excludeAppSources: [\'nuxt:pages\'] }`.',
                ],
              },
              urls: dedupedPageSource,
            },
            {
              context: {
                name: 'nuxt:route-rules',
                description: 'Generated from your route rules config.',
                tips: [
                  'Can be disabled with `{ excludeAppSources: [\'nuxt:route-rules\'] }`.',
                ],
              },
              urls: filteredRouteRules,
            },
            {
              context: {
                name: 'nuxt:prerender',
                description: 'Generated at build time when prerendering.',
                tips: [
                  'Can be disabled with `{ excludeAppSources: [\'nuxt:prerender\'] }`.',
                ],
              },
              urls: prerenderUrlsFinal,
            },
          ] as typeof appGlobalSources)
            .filter(s =>
              !(excludedAppSources as AppSourceContext[]).includes(s.context.name as AppSourceContext)
              && (!!s.urls?.length || !!s.fetch))
            .map((s) => {
              s.sourceType = 'app'
              return s
            })
      const globalSources: SitemapSourceInput[] = [
        ...userGlobalSources.map((s) => {
          if (typeof s === 'string' || Array.isArray(s)) {
            return {
              sourceType: 'user',
              fetch: s,
            } as SitemapSourceBase
          }
          s.sourceType = 'user'
          return s
        }),
        ...keptAppSources,
      ]
      return globalSources
    }

    const generatePrerenderExclusions = async () => {
      const nitro = await nitroPromise
      const prerenderedRoutes = nitro._prerenderedRoutes || []
      return Array.from(collectPrerenderExcludedPaths(prerenderedRoutes.filter(isValidPrerenderRoute)))
    }

    const extraSitemapModules = typeof config.sitemaps == 'object' ? Object.keys(config.sitemaps).filter(n => n !== 'index') : []
    const sitemapSources: Record<string, SitemapSourceInput[]> = {}
    const generateChildSources = async () => {
      for (const sitemapName of extraSitemapModules) {
        sitemapSources[sitemapName] = sitemapSources[sitemapName] || []
        const definition = (config.sitemaps as Record<string, SitemapDefinition>)[sitemapName] as SitemapDefinition
        if (!sitemapSources[sitemapName].length) {
          if (definition.urls) {
            sitemapSources[sitemapName].push({
              context: {
                name: `sitemaps:${sitemapName}:urls`,
                description: 'Set with the `sitemap.urls` config.',
              },
              urls: await resolveUrls(definition.urls, { path: `sitemaps:${sitemapName}:urls`, logger }),
            })
          }
          sitemapSources[sitemapName].push(...(definition.sources || [])
            .map((s) => {
              if (typeof s === 'string' || Array.isArray(s)) {
                return {
                  sourceType: 'user',
                  fetch: s,
                } as SitemapSourceBase
              }
              s.sourceType = 'user'
              return s
            }),
          )
        }
      }
      return sitemapSources
    }

    nuxt.hooks.hook('nitro:config', (nitroConfig) => {
      nitroConfig.virtual = nitroConfig.virtual || {}

      // Always provide read-sources module stub (real implementation added by prerender.ts when needed)
      if (!nitroConfig.virtual['#sitemap-virtual/read-sources.mjs']) {
        nitroConfig.virtual['#sitemap-virtual/read-sources.mjs'] = `
export async function readSourcesFromFilesystem() {
  return null
}
`
      }

      // Virtual templates provide the initial build-time sources. During
      // prerender, the filesystem handoff replaces them with the final sources
      // after all routes have been crawled.
      //
      // `nuxt prepare` never initialises Nitro, so the async content below
      // would wait on `nitro:init` forever and fail the template compilation
      // with NUXT_B1022 (#684). Sources are irrelevant during prepare, use
      // static stubs matching the runtime export shape.
      if (nuxt.options._prepare) {
        nitroConfig.virtual['#sitemap-virtual/global-sources.mjs'] = `export const sources = []\nexport const excludedPaths = []`
        nitroConfig.virtual['#sitemap-virtual/child-sources.mjs'] = `export const sources = {}`
        return
      }

      nitroConfig.virtual['#sitemap-virtual/global-sources.mjs'] = async () => {
        const [globalSources, excludedPaths] = await Promise.all([
          generateGlobalSources(),
          generatePrerenderExclusions(),
        ])
        return `export const sources = ${JSON.stringify(globalSources, null, 4)}\nexport const excludedPaths = ${JSON.stringify(excludedPaths)}`
      }

      nitroConfig.virtual![`#sitemap-virtual/child-sources.mjs`] = async () => {
        const childSources = await generateChildSources()
        return `export const sources = ${JSON.stringify(childSources, null, 4)}`
      }
    })

    if (xsl === builtInXslPath) {
      addServerHandler({
        route: xsl,
        handler: resolve('./runtime/server/routes/sitemap.xsl'),
      })

      if (prerenderSitemap)
        addPrerenderRoutes(withBase(xsl, nuxt.options.app.baseURL))
    }

    // either this will redirect to sitemap_index or will render the main sitemap.xml
    addServerHandler({
      route: `/${config.sitemapName}`,
      handler: resolve(`${routesPath}/sitemap.xml`),
      lazy: true,
    })

    setupPrerenderHandler({ runtimeConfig, logger, generateGlobalSources, generateChildSources, generatePrerenderExclusions, prerenderSitemap })

    // suggest zeroRuntime when no dynamic sources detected
    if (!config.zeroRuntime && !nuxt.options.dev && !nuxt.options._prepare) {
      const hasDynamicSource = (source: SitemapSourceInput) =>
        typeof source === 'string' || Array.isArray(source) || !!(source as SitemapSourceBase).fetch

      const globalHasFetch = (config.sources || []).some(hasDynamicSource)
      const sitemapsHaveFetch = typeof config.sitemaps === 'object'
        && Object.values(config.sitemaps).some(s => s && 'sources' in s && (s.sources || []).some(hasDynamicSource))

      if (!globalHasFetch && !sitemapsHaveFetch)
        logger.info('No dynamic sources detected. Consider enabling `zeroRuntime` to reduce server bundle size. See https://nuxtseo.com/sitemap/guides/zero-runtime')
    }
  },
})

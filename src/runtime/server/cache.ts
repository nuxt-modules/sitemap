import type { RequestEvent } from 'nuxt/server'
import type { CacheKeyPart, CacheOrigin } from './cache-key'
import { defineCachedFunction } from '#nuxtseo/nitro'
import { getSiteConfig } from '#site-config/server'
// @ts-expect-error virtual module
import staticConfig from '#sitemap-virtual/static-config.mjs'
import { createCacheKey, resolveCacheOrigin } from './cache-key'
import { getForwardedHost, getForwardedProtocol } from './request'

// Read at module init: defineCachedFunction takes a static maxAge. Falls back to 10 minutes
// when caching is disabled in static config (still bypassed at request time by each caller).
// A runtime NUXT_SITEMAP_CACHE_MAX_AGE_SECONDS override changes Cache-Control, not this TTL.
export const SERVER_CACHE_MAX_AGE = (staticConfig.cacheMaxAgeSeconds as number | false) || 60 * 10

// Site config fills `url` from the request host under this context when no URL is configured.
const REQUEST_SITE_URL_CONTEXT = 'nitro:init'

export function getCacheOrigin(e: RequestEvent): CacheOrigin {
  return resolveCacheOrigin({
    host: getForwardedHost(e),
    protocol: getForwardedProtocol(e),
    siteUrl: () => {
      const siteConfig = getSiteConfig(e, { debug: true })
      return siteConfig._context?.url === REQUEST_SITE_URL_CONTEXT ? undefined : siteConfig.url
    },
  })
}

interface SitemapCacheOptions<T, ArgsT extends [RequestEvent, ...any[]]> {
  name: string
  /** Inputs besides the origin that change the result, such as the sitemap name. */
  keyParts?: (...args: ArgsT) => CacheKeyPart[]
  validate?: (entry: { value?: T }, ...args: ArgsT) => boolean
}

/**
 * Rejects entries without a `generatedAt` build time, such as ones a persistent store kept
 * from before the field existed, so they are rebuilt instead of reporting the request time.
 */
function hasGeneratedAt(entry: { value?: unknown }): boolean {
  return typeof (entry.value as { generatedAt?: unknown } | undefined)?.generatedAt === 'number'
}

/**
 * `hasGeneratedAt`, and also rejects a build that had failed sources (`failedSources` on the
 * index, `errorInfo` on a sitemap). Caching one would pin the output without those URLs for a
 * whole cache window. Skipping it keeps serving the last good entry and the next request retries.
 */
export function isCompleteBuild(entry: { value?: unknown }): boolean {
  const value = entry.value as { failedSources?: unknown[], errorInfo?: unknown } | undefined
  return hasGeneratedAt(entry) && !value?.failedSources?.length && !value?.errorInfo
}

/**
 * A Nitro cached function in the `sitemap` storage, keyed on the request origin plus `keyParts`.
 * The key is always a hash, so a caller never builds a storage key by hand.
 */
export function defineSitemapCachedFunction<T, ArgsT extends [RequestEvent, ...any[]]>(
  fn: (...args: ArgsT) => T | Promise<T>,
  opts: SitemapCacheOptions<T, ArgsT>,
) {
  return defineCachedFunction(fn, {
    name: opts.name,
    group: 'sitemap',
    base: 'sitemap',
    maxAge: SERVER_CACHE_MAX_AGE,
    swr: true,
    getKey: (...args: ArgsT) => createCacheKey(getCacheOrigin(args[0]), opts.keyParts?.(...args) ?? []),
    ...(opts.validate ? { validate: opts.validate } : {}),
  })
}

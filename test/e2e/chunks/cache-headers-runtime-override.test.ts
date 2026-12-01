import { createResolver } from '@nuxt/kit'
import { fetch, setup } from '@nuxt/test-utils'
import { describe, expect, it } from 'vitest'

const { resolve } = createResolver(import.meta.url)

// The server cache TTL is fixed at build time. A runtime env override only changes Cache-Control.
await setup({
  rootDir: resolve('../../fixtures/chunks'),
  nuxtConfig: {
    sitemap: {
      chunks: true,
      defaultSitemapsChunkSize: 100,
      cacheMaxAgeSeconds: 900,
      runtimeCacheStorage: {
        driver: 'memory',
      },
    },
  },
  env: {
    NUXT_SITEMAP_CACHE_MAX_AGE_SECONDS: '30',
  },
})

describe('cache debug headers with a runtime cacheMaxAgeSeconds override', () => {
  it('should report the server cache TTL, not the runtime override', async () => {
    for (const path of ['/sitemap_index.xml', '/__sitemap__/0.xml']) {
      const response = await fetch(path)

      expect(response.headers.get('cache-control')).toContain('max-age=30')
      expect(response.headers.get('X-Sitemap-Cache-Duration')).toBe('900s')
      const generated = new Date(response.headers.get('X-Sitemap-Generated')!).getTime()
      const expires = new Date(response.headers.get('X-Sitemap-Cache-Expires')!).getTime()
      expect(expires - generated).toBe(900_000)
      expect(Number.parseInt(response.headers.get('X-Sitemap-Cache-Remaining')!)).toBeGreaterThan(30)
    }
  })
})

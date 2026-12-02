import NuxtSitemap from '../../../src/module'

export default defineNuxtConfig({
  modules: [NuxtSitemap],
  site: { url: 'https://nuxtseo.com' },
  compatibilityDate: '2025-01-15',
  sitemap: {
    autoLastmod: false,
    credits: false,
    cacheMaxAgeSeconds: 600,
    runtimeCacheStorage: { driver: 'memory' },
    excludeAppSources: true,
    sitemaps: {
      // sitemap:xml (or sitemap:render-plan when streaming)
      pages: {
        sources: ['/api/posts'],
      },
      // sitemap:index counts the chunks of this one
      posts: {
        sources: ['/api/posts'],
        chunks: 1,
      },
    },
  },
})

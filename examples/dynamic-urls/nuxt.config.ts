export default defineNuxtConfig({
  modules: ['@nuxtjs/sitemap'],

  site: {
    url: 'https://example.com',
  },

  sitemap: {
    sources: ['/api/__sitemap__/urls'],
  },

  compatibilityDate: '2025-01-01',
})

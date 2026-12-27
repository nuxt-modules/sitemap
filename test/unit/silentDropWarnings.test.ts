import { describe, expect, it } from 'vitest'
import { filterPrerenderExcludedUrls } from '../../src/runtime/utils-pure'
import {
  attachPrerenderExclusions,
  filterExcludedSourceUrls,
  findDroppedI18nPageRoutes,
  formatI18nPagesDropWarning,
  formatMissingContentSitemapSchemaWarning,
  shouldWarnMissingContentSitemapSchema,
} from '../../src/utils-internal/nuxtSitemap'

describe('silent route drop warnings', () => {
  describe('findDroppedI18nPageRoutes', () => {
    it('returns empty array when every page route is covered by i18n.pages', () => {
      const dropped = findDroppedI18nPageRoutes(
        [{ loc: '/en/about' }, { loc: '/fr/a-propos' }],
        [
          {
            loc: '/en/about',
            alternatives: [
              { hreflang: 'en', href: '/en/about' },
              { hreflang: 'fr', href: '/fr/a-propos' },
            ],
          },
          { loc: '/fr/a-propos' },
        ],
      )
      expect(dropped).toEqual([])
    })

    it('matches trailing slashes and domain-prefixed alternatives', () => {
      const dropped = findDroppedI18nPageRoutes(
        [{ loc: '/fr/a-propos/' }, { loc: '/' }],
        [
          {
            loc: '/en/',
            alternatives: [
              { hreflang: 'fr', href: 'https://fr.example.com/fr/a-propos' },
              { hreflang: 'x-default', href: '/' },
            ],
          },
        ],
      )
      expect(dropped).toEqual([])
    })

    it('covers custom paths across locales in multiDomainLocales mode', () => {
      const dropped = findDroppedI18nPageRoutes(
        [{ loc: '/' }, { loc: '/about' }, { loc: '/de/ueber' }, { loc: '/it/informazioni' }, { loc: '/privacy' }],
        [{ loc: '/en', _i18nTransform: true }, { loc: '/en/about', _i18nTransform: true }],
        {
          multiDomainLocales: true,
          strategy: 'prefix_except_default',
          pages: {
            index: { en: '/', de: '/', it: '/' },
            about: { en: '/about', de: '/ueber', it: '/informazioni' },
          },
        },
      )
      expect(dropped).toEqual(['/privacy'])
    })

    it('does not mark ungenerated prefixed paths as covered under no_prefix strategy', () => {
      const dropped = findDroppedI18nPageRoutes(
        [{ loc: '/about' }, { loc: '/en/about' }],
        [{ loc: '/about' }],
        {
          strategy: 'no_prefix',
          pages: {
            about: { en: '/about' },
          },
        },
      )
      expect(dropped).toEqual(['/en/about'])
    })

    it('returns uncovered static page routes without duplicates', () => {
      const dropped = findDroppedI18nPageRoutes(
        ['/en', '/en/about', '/en/pricing', '/en/pricing/', '/no-i18n'],
        [{ loc: '/en/about' }],
      )
      expect(dropped).toEqual(['/en', '/en/pricing', '/no-i18n'])
    })
  })

  describe('formatI18nPagesDropWarning', () => {
    it('lists up to three routes and summarizes the rest', () => {
      const message = formatI18nPagesDropWarning('@nuxtjs/i18n', ['/en', '/en/pricing', '/en/contact', '/en/blog'])
      expect(message).toContain('@nuxtjs/i18n')
      expect(message).toContain('nuxt:pages')
      expect(message).toContain('4 page routes')
      expect(message).toContain('`/en`, `/en/pricing`, `/en/contact` (+1 more)')
      expect(message).toContain('i18n.pages')
      expect(message).toContain('autoI18n: false')
    })

    it('uses singular wording for one dropped route', () => {
      const message = formatI18nPagesDropWarning('@nuxtjs/i18n', ['/privacy'])
      expect(message).toContain('1 page route (`\/privacy`)')
    })
  })

  describe('shouldWarnMissingContentSitemapSchema', () => {
    it('warns once for a public page collection without a sitemap field', () => {
      const warned = new Set<string>()
      const collection = { name: 'docs', type: 'page', private: false, fields: { title: 'string', path: 'string' } }
      expect(shouldWarnMissingContentSitemapSchema(collection, warned)).toBe(true)
      warned.add('docs')
      expect(shouldWarnMissingContentSitemapSchema(collection, warned)).toBe(false)
    })

    it.each([
      ['collection already has sitemap field', { name: 'docs', type: 'page', private: false, fields: { sitemap: 'json' } }],
      ['data collection', { name: 'authors', type: 'data', private: false, fields: { name: 'string' } }],
      ['private page collection', { name: 'internal', type: 'page', private: true, fields: { title: 'string' } }],
      ['unnamed collection', { type: 'page', private: false, fields: {} }],
    ])('does not warn for %s', (_, collection) => {
      expect(shouldWarnMissingContentSitemapSchema(collection, new Set())).toBe(false)
    })

    it('formats an actionable warning mentioning defineSitemapSchema', () => {
      const message = formatMissingContentSitemapSchemaWarning('docs')
      expect(message).toContain('`docs`')
      expect(message).toContain('defineSitemapSchema()')
      expect(message).toContain('https://nuxtseo.com/sitemap/guides/content')
    })
  })

  describe('filterExcludedSourceUrls', () => {
    it('drops string and object entries matching prerender-excluded URLs while keeping query variants, different origins, and i18n transform seeds', () => {
      const excluded = new Set(['https://example.com/about', '/fr/a-propos', '/en/about'])
      const seed = { loc: '/en/about', _i18nTransform: true }
      const filtered = filterExcludedSourceUrls(
        [
          '/about',
          '/about/',
          '/about?page=1',
          '/pricing',
          { loc: '/fr/a-propos' },
          { loc: 'https://example.com/about' },
          { loc: 'https://other.example/about' },
          { loc: 'https://example.com/about?page=1' },
          seed,
          { loc: '/contact' },
        ],
        excluded,
      )
      expect(filtered).toEqual([
        '/about?page=1',
        '/pricing',
        { loc: 'https://other.example/about' },
        { loc: 'https://example.com/about?page=1' },
        seed,
        { loc: '/contact' },
      ])
    })

    it('returns original array when no paths are excluded', () => {
      const urls = ['/about', { loc: '/contact' }]
      expect(filterExcludedSourceUrls(urls, new Set())).toBe(urls)
    })
  })

  describe('attachPrerenderExclusions', () => {
    it('carries prerender exclusions onto remaining app sources even when nuxt:prerender is excluded', () => {
      const sources = [
        { context: { name: '@nuxt/content@v3:urls' }, fetch: '/__sitemap__/nuxt-content-urls.json', sourceType: 'app' as const },
      ]
      const result = attachPrerenderExclusions(sources, new Set(['https://example.com/secret']))
      expect(result[0]?._excludedPaths).toEqual(['https://example.com/secret'])
    })

    it('does not modify sources when excluded set is empty', () => {
      const sources = [
        { context: { name: 'nuxt:pages' }, urls: ['/'], sourceType: 'app' as const },
      ]
      expect(attachPrerenderExclusions(sources, new Set())).toBe(sources)
    })
  })

  describe('filterPrerenderExcludedUrls', () => {
    it('filters expanded and fetched URLs against prerender-excluded targets while preserving query variants and other origins', () => {
      const entries = [
        { loc: 'https://example.com/base/about', _path: { pathname: '/base/about' } },
        { loc: 'https://example.com/base/about?page=1', _path: { pathname: '/base/about' } },
        { loc: 'https://other.example/base/about', _path: { pathname: '/base/about' } },
        { loc: 'https://example.com/base/fr/a-propos', _path: { pathname: '/base/fr/a-propos' } },
        { loc: 'https://example.com/base/posts/secret', _path: { pathname: '/base/posts/secret' } },
        { loc: 'https://example.com/base/posts/public', _path: { pathname: '/base/posts/public' } },
      ]
      const filtered = filterPrerenderExcludedUrls(entries, ['https://example.com/about', '/posts/secret'], '/base')
      expect(filtered.map(e => e.loc)).toEqual([
        'https://example.com/base/about?page=1',
        'https://other.example/base/about',
        'https://example.com/base/fr/a-propos',
        'https://example.com/base/posts/public',
      ])
    })
  })
})

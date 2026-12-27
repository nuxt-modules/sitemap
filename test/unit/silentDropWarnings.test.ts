import { describe, expect, it } from 'vitest'
import { filterPrerenderExcludedUrls } from '../../src/runtime/utils-pure'
import {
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
          pages: {
            index: { en: '/', de: '/', it: '/' },
            about: { en: '/about', de: '/ueber', it: '/informazioni' },
          },
        },
      )
      expect(dropped).toEqual(['/privacy'])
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
    it('drops string and object entries matching prerender-excluded paths', () => {
      const excluded = new Set(['/about', '/fr/a-propos'])
      const filtered = filterExcludedSourceUrls(
        ['/about', '/about/', '/pricing', { loc: '/fr/a-propos' }, { loc: 'https://example.com/about' }, { loc: '/contact' }],
        excluded,
      )
      expect(filtered).toEqual(['/pricing', { loc: '/contact' }])
    })

    it('returns original array when no paths are excluded', () => {
      const urls = ['/about', { loc: '/contact' }]
      expect(filterExcludedSourceUrls(urls, new Set())).toBe(urls)
    })
  })

  describe('filterPrerenderExcludedUrls', () => {
    it('filters expanded and fetched URLs against prerender-excluded paths with baseURL', () => {
      const entries = [
        { loc: 'https://example.com/base/about', _path: { pathname: '/base/about' } },
        { loc: 'https://example.com/base/fr/a-propos', _path: { pathname: '/base/fr/a-propos' } },
        { loc: 'https://example.com/base/posts/secret', _path: { pathname: '/base/posts/secret' } },
        { loc: 'https://example.com/base/posts/public', _path: { pathname: '/base/posts/public' } },
      ]
      const filtered = filterPrerenderExcludedUrls(entries, ['/about', '/posts/secret'], '/base')
      expect(filtered.map(e => e.loc)).toEqual([
        'https://example.com/base/fr/a-propos',
        'https://example.com/base/posts/public',
      ])
    })
  })
})

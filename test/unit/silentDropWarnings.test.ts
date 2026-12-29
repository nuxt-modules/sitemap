import { describe, expect, it } from 'vitest'
import { filterPrerenderExcludedUrls } from '../../src/runtime/utils-pure'
import {
  collectPrerenderExcludedPaths,
  filterExcludedSourceUrls,
  findDroppedI18nPageRoutes,
  formatI18nPagesDropWarning,
  formatMissingContentSitemapSchemaWarning,
  resolveMissingContentSitemapSchemaCollections,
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

    it('does not mark unprefixed path covered in multiDomainLocales when locale is never default for any domain', () => {
      const dropped = findDroppedI18nPageRoutes(
        [{ loc: '/ueber' }, { loc: '/de/ueber' }],
        [{ loc: '/en/about', _i18nTransform: true }],
        {
          multiDomainLocales: true,
          strategy: 'prefix_except_default',
          locales: [
            { code: 'en', domains: ['english-brand.com'], defaultForDomains: ['english-brand.com'] },
            { code: 'de', domains: ['english-brand.com'], defaultForDomains: [] },
          ],
          pages: {
            about: { en: '/about', de: '/ueber' },
          },
        },
      )
      expect(dropped).toEqual(['/ueber'])
    })

    it('ignores routes explicitly disabled with false in i18n.pages', () => {
      const dropped = findDroppedI18nPageRoutes(
        [{ loc: '/secret' }, { loc: '/en/secret' }, { loc: '/fr/secret' }, { loc: '/en/services' }, { loc: '/fr/offres' }, { loc: '/pricing' }],
        [{ loc: '/fr/offres' }],
        {
          strategy: 'prefix',
          pages: {
            'secret': { en: false, fr: false },
            'services/index': { en: false, fr: '/offres' },
          },
        },
      )
      expect(dropped).toEqual(['/pricing'])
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
    it('lists up to three routes and summarizes the rest without suggesting autoI18n: false', () => {
      const message = formatI18nPagesDropWarning('@nuxtjs/i18n', ['/en', '/en/pricing', '/en/contact', '/en/blog'])
      expect(message).toContain('@nuxtjs/i18n')
      expect(message).toContain('nuxt:pages')
      expect(message).toContain('4 page routes')
      expect(message).toContain('`/en`, `/en/pricing`, `/en/contact` (+1 more)')
      expect(message).toContain('i18n.pages')
      expect(message).toContain('sitemap.urls')
      expect(message).not.toContain('autoI18n: false')
    })

    it('uses singular wording for one dropped route', () => {
      const message = formatI18nPagesDropWarning('@nuxtjs/i18n', ['/privacy'])
      expect(message).toContain('1 page route (`/privacy`)')
    })
  })

  describe('resolveMissingContentSitemapSchemaCollections', () => {
    it('returns missing public page collections when zero public page collections opt in', () => {
      expect(resolveMissingContentSitemapSchemaCollections(new Set(), new Set(['docs', 'blog']))).toEqual(['docs', 'blog'])
    })

    it('returns empty array when at least one public page collection already opted in', () => {
      expect(resolveMissingContentSitemapSchemaCollections(new Set(['docs']), new Set(['partials', 'drafts']))).toEqual([])
    })

    it('formats an actionable warning mentioning defineSitemapSchema', () => {
      const single = formatMissingContentSitemapSchemaWarning(['docs'])
      expect(single).toContain('`docs`')
      expect(single).toContain('defineSitemapSchema()')
      expect(single).toContain('https://nuxtseo.com/sitemap/guides/content')

      const multi = formatMissingContentSitemapSchemaWarning(['docs', 'blog'])
      expect(multi).toContain('`docs`, `blog`')
      expect(multi).toContain('defineSitemapSchema()')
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

  describe('collectPrerenderExcludedPaths', () => {
    it('records both the actual prerendered route and any custom sitemap location', () => {
      const excluded = collectPrerenderExcludedPaths([
        {
          route: '/private',
          _sitemap: {
            loc: 'https://example.com/private',
            _sitemap: false,
            _excludedLocs: ['https://example.com/alias'],
          },
        },
        {
          route: '/public',
          _sitemap: { loc: '/public' },
        },
      ])
      expect(Array.from(excluded)).toEqual([
        'https://example.com/private',
        'https://example.com/alias',
      ])
    })
  })

  describe('filterPrerenderExcludedUrls', () => {
    it('filters expanded and fetched URLs against prerender-excluded targets while preserving query variants and other origins, and prunes excluded hreflang alternatives', () => {
      const entries = [
        { loc: 'https://example.com/base/about', _path: { pathname: '/base/about' } },
        { loc: 'https://example.com/base/about?page=1', _path: { pathname: '/base/about' } },
        { loc: 'https://other.example/base/about', _path: { pathname: '/base/about' } },
        {
          loc: 'https://example.com/base/fr/a-propos',
          _path: { pathname: '/base/fr/a-propos' },
          alternatives: [
            { hreflang: 'en', href: 'https://example.com/base/about' },
            { hreflang: 'fr', href: 'https://example.com/base/fr/a-propos' },
          ],
        },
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
      expect(filtered[2]?.alternatives).toEqual([
        { hreflang: 'fr', href: 'https://example.com/base/fr/a-propos' },
      ])
    })

    it('keeps explicit user-provided entries and normalizes query parameter order', () => {
      const entries = [
        { loc: 'https://example.com/about', _userProvided: true },
        { loc: 'https://example.com/search?b=2&a=1' },
        { loc: 'https://example.com/search?a=1&b=3' },
      ]
      const filtered = filterPrerenderExcludedUrls(entries, [
        'https://example.com/about',
        'https://example.com/search?a=1&b=2',
      ])
      expect(filtered.map(e => e.loc)).toEqual([
        'https://example.com/about',
        'https://example.com/search?a=1&b=3',
      ])
    })
  })
})

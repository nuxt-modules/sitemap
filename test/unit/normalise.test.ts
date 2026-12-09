import type { ModuleRuntimeConfig, NitroUrlResolvers } from '../../src/runtime/types'
import { describe, expect, it } from 'vitest'
import { urlsToXml } from '../../src/runtime/server/sitemap/builder/xml'
import { normaliseEntry, preNormalizeEntry } from '../../src/runtime/server/sitemap/urlset/normalise'

const xmlResolvers: NitroUrlResolvers = {
  canonicalUrlResolver: (url: string) => `https://example.com${url}`,
  relativeBaseUrlResolver: (url: string) => url,
  fixSlashes: (url: string) => url,
}

const xmlConfig = {
  version: '0.0.0',
  xsl: false,
  credits: false,
  minify: false,
} satisfies Pick<ModuleRuntimeConfig, 'version' | 'xsl' | 'credits' | 'minify'>

describe('normalise', () => {
  it('removes generated alternative provenance from final entries', () => {
    const source = preNormalizeEntry({ loc: '/about', alternatives: [{ hreflang: 'en', href: '/about', _i18nGenerated: '/about' }] })
    const result = normaliseEntry(source)
    expect(result.alternatives).toEqual([{ hreflang: 'en', href: '/about' }])
    expect(source.alternatives?.[0]?._i18nGenerated).toBe('/about')
  })

  it('normalises without defaults without mutating the source entry', () => {
    const source = preNormalizeEntry({
      loc: '/page',
      lastmod: '2024-01-01T12:30:00',
      images: [{ loc: '/image.jpg' }],
    })
    const normalized = normaliseEntry(source)

    expect(normalized).not.toBe(source)
    expect(normalized.images).not.toBe(source.images)
    expect(normalized.lastmod).toBe('2024-01-01T12:30:00Z')
    expect(source.lastmod).toBe('2024-01-01T12:30:00')
  })

  it('reuses lastmod normalization while preserving valid and invalid results', () => {
    const cache = {}
    const valid = preNormalizeEntry({ loc: '/valid', lastmod: '2024-01-01T12:30:00' })
    const repeated = preNormalizeEntry({ loc: '/repeated', lastmod: '2024-01-01T12:30:00' })
    const invalid = preNormalizeEntry({ loc: '/invalid', lastmod: 'not-a-date' })
    const repeatedInvalid = preNormalizeEntry({ loc: '/repeated-invalid', lastmod: 'not-a-date' })

    expect(normaliseEntry(valid, undefined, undefined, cache).lastmod).toBe('2024-01-01T12:30:00Z')
    expect(normaliseEntry(repeated, undefined, undefined, cache).lastmod).toBe('2024-01-01T12:30:00Z')
    expect(normaliseEntry(invalid, undefined, undefined, cache).lastmod).toBeUndefined()
    expect(normaliseEntry(repeatedInvalid, undefined, undefined, cache).lastmod).toBeUndefined()
  })

  it('renders Date values in news and video date tags as W3C Datetime', () => {
    const date = new Date('2026-12-01T10:00:00Z')
    const source = preNormalizeEntry({
      loc: 'https://example.com/a',
      news: { title: 'T', publication_date: date, publication: { name: 'N', language: 'en' } },
      videos: [{ title: 'v', description: 'd', thumbnail_loc: 'https://example.com/t.jpg', content_loc: 'https://example.com/v.mp4', publication_date: date, expiration_date: date }],
    })
    const xml = urlsToXml([normaliseEntry(source)], xmlResolvers, xmlConfig)

    expect(xml).toContain('<news:publication_date>2026-12-01T10:00:00Z</news:publication_date>')
    expect(xml).toContain('<video:publication_date>2026-12-01T10:00:00Z</video:publication_date>')
    expect(xml).toContain('<video:expiration_date>2026-12-01T10:00:00Z</video:expiration_date>')
    expect(source.news!.publication_date).toBe(date)
    expect(source.videos![0]!.publication_date).toBe(date)
  })

  it('keeps string dates and drops invalid Date values in news and video date tags', () => {
    const invalid = new Date('not-a-date')
    const normalized = normaliseEntry(preNormalizeEntry({
      loc: 'https://example.com/a',
      news: { title: 'T', publication_date: '2026-12-01T21:00:00+11:00', publication: { name: 'N', language: 'en' } },
      videos: [{ title: 'v', description: 'd', thumbnail_loc: 'https://example.com/t.jpg', content_loc: 'https://example.com/v.mp4', publication_date: invalid, expiration_date: invalid }],
    }))

    expect(normalized.news!.publication_date).toBe('2026-12-01T21:00:00+11:00')
    expect(normalized.videos![0]).not.toHaveProperty('publication_date')
    expect(normalized.videos![0]).not.toHaveProperty('expiration_date')
  })

  it('applies configured defaults', () => {
    const normalized = normaliseEntry(preNormalizeEntry('/page'), { changefreq: 'weekly', priority: 0.5 })
    expect(normalized.changefreq).toBe('weekly')
    expect(normalized.priority).toBe(0.5)
  })

  it('keeps embed-only videos apart and resolves relative video URLs', () => {
    const resolvers = {
      event: {},
      canonicalUrlResolver: (path: string) => new URL(path, 'https://example.com').href,
      relativeBaseUrlResolver: (path: string) => path,
      // trailingSlash: true, so third-party player URLs must not go through this
      fixSlashes: (path: string) => path.endsWith('/') ? path : `${path}/`,
    } as unknown as NitroUrlResolvers
    const entry = preNormalizeEntry({
      loc: '/videos',
      videos: [
        { title: 'A', description: 'a', thumbnail_loc: '/thumb-a.jpg', player_loc: 'https://www.youtube.com/embed/aaa' },
        { title: 'B', description: 'b', thumbnail_loc: '/thumb-b.jpg', player_loc: 'https://www.youtube.com/embed/bbb' },
        { title: 'C', description: 'c', thumbnail_loc: 'https://cdn.example.com/c.jpg', player_loc: '/player?id=c' },
        { title: 'A again', description: 'a', thumbnail_loc: '/thumb-a.jpg', player_loc: 'https://www.youtube.com/embed/aaa' },
      ],
    }, resolvers)
    const videos = normaliseEntry(entry, undefined, resolvers).videos!
    expect(videos.map(v => [v.player_loc, v.thumbnail_loc])).toEqual([
      ['https://www.youtube.com/embed/aaa', 'https://example.com/thumb-a.jpg'],
      ['https://www.youtube.com/embed/bbb', 'https://example.com/thumb-b.jpg'],
      ['https://example.com/player?id=c', 'https://cdn.example.com/c.jpg'],
    ])
    expect(videos.every(v => !('_key' in v))).toBe(true)
  })

  it('query', async () => {
    const normalisedWithoutSlash = preNormalizeEntry({ loc: '/query?foo=bar' })
    expect(normalisedWithoutSlash).toMatchInlineSnapshot(`
      {
        "_abs": false,
        "_key": "/query?foo=bar",
        "_path": {
          "hash": "",
          "pathname": "/query",
          "search": "?foo=bar",
        },
        "_relativeLoc": "/query?foo=bar",
        "loc": "/query?foo=bar",
      }
    `)
    const normalisedWithSlash = preNormalizeEntry({ loc: '/query/?foo=bar' })
    expect(normalisedWithSlash).toMatchInlineSnapshot(`
      {
        "_abs": false,
        "_key": "/query?foo=bar",
        "_path": {
          "hash": "",
          "pathname": "/query",
          "search": "?foo=bar",
        },
        "_relativeLoc": "/query?foo=bar",
        "loc": "/query?foo=bar",
      }
    `)
  })

  it('removes a trailing slash before query strings and fragments', () => {
    expect(preNormalizeEntry('/path/?foo=bar').loc).toBe('/path?foo=bar')
    expect(preNormalizeEntry('/path/#section').loc).toBe('/path')
    expect(preNormalizeEntry('/path/').loc).toBe('/path')
    expect(preNormalizeEntry('/').loc).toBe('/')
  })

  it('encoding', () => {
    const normalisedWithoutSlash = preNormalizeEntry({ loc: '/this/is a test' })
    expect(normalisedWithoutSlash).toMatchInlineSnapshot(`
      {
        "_abs": false,
        "_key": "/this/is%20a%20test",
        "_path": {
          "hash": "",
          "pathname": "/this/is a test",
          "search": "",
        },
        "_relativeLoc": "/this/is%20a%20test",
        "loc": "/this/is%20a%20test",
      }
    `)
    const withQuery = preNormalizeEntry({ loc: '/this/is a test?withAQuery=foo' })
    expect(withQuery).toMatchInlineSnapshot(`
      {
        "_abs": false,
        "_key": "/this/is%20a%20test?withAQuery=foo",
        "_path": {
          "hash": "",
          "pathname": "/this/is a test",
          "search": "?withAQuery=foo",
        },
        "_relativeLoc": "/this/is%20a%20test?withAQuery=foo",
        "loc": "/this/is%20a%20test?withAQuery=foo",
      }
    `)
    const withQueryWeird = preNormalizeEntry({ loc: '/this/is a test?with A some weirdformat=foo' })
    expect(withQueryWeird).toMatchInlineSnapshot(`
      {
        "_abs": false,
        "_key": "/this/is%20a%20test?with+A+some+weirdformat=foo",
        "_path": {
          "hash": "",
          "pathname": "/this/is a test",
          "search": "?with A some weirdformat=foo",
        },
        "_relativeLoc": "/this/is%20a%20test?with+A+some+weirdformat=foo",
        "loc": "/this/is%20a%20test?with+A+some+weirdformat=foo",
      }
    `)
  })

  it('_encoded: true preserves pre-encoded URLs', () => {
    // Test reserved characters - user pre-encoded with encodeURIComponent
    const reservedChars = preNormalizeEntry({ loc: '/%24-%3A%29', _encoded: true })
    expect(reservedChars.loc).toBe('/%24-%3A%29')

    // Test pre-encoded emoji stays intact
    const emoji = preNormalizeEntry({ loc: '/%F0%9F%98%85', _encoded: true })
    expect(emoji.loc).toBe('/%F0%9F%98%85')

    // Test unencoded URL stays as-is when _encoded: true (user's responsibility)
    const unencoded = preNormalizeEntry({ loc: '/😅', _encoded: true })
    expect(unencoded.loc).toBe('/😅')
  })

  it('default encoding behavior', () => {
    // Emoji should be encoded
    const emoji = preNormalizeEntry({ loc: '/😅' })
    expect(emoji.loc).toBe('/%F0%9F%98%85')

    // Space should be encoded
    const space = preNormalizeEntry({ loc: '/hello world' })
    expect(space.loc).toBe('/hello%20world')

    // Reserved chars like $ and : are NOT encoded by encodePath (per RFC-3986)
    const reserved = preNormalizeEntry({ loc: '/$-:)' })
    expect(reserved.loc).toBe('/$-:)')
  })
})

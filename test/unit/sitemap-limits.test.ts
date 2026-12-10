import type { SitemapLimitCheck } from '../../src/runtime/server/sitemap/utils/limits'
import { describe, expect, it, vi } from 'vitest'
import { reportSitemapLimits } from '../../src/runtime/server/sitemap/utils/limits'

const MAX_BYTES = 52_428_800

function check(overrides: Partial<SitemapLimitCheck> = {}): SitemapLimitCheck {
  return { sitemapName: 'sitemap', urlCount: 10, isChunk: false, isMultiSitemap: false, isI18nMapped: false, ...overrides }
}

function run(input: Partial<SitemapLimitCheck>, warned = new Set<string>()) {
  const warn = vi.fn<(message: string) => void>()
  reportSitemapLimits(check(input), warned, warn)
  return warn
}

describe('reportSitemapLimits', () => {
  it('stays silent at 50,000 URLs', () => {
    expect(run({ urlCount: 50_000 })).not.toHaveBeenCalled()
  })

  it('warns above 50,000 URLs and cites the protocol limit', () => {
    const warn = run({ urlCount: 50_001 })
    expect(warn).toHaveBeenCalledTimes(1)
    const message = warn.mock.calls[0]![0]
    expect(message).toContain('50,001 URLs')
    expect(message).toContain('https://www.sitemaps.org/protocol.html')
    expect(message).toContain('https://developers.google.com/search/docs/crawling-indexing/sitemaps/build-sitemap')
  })

  it('points the default sitemap to `sitemaps: true`', () => {
    const message = run({ urlCount: 50_001 }).mock.calls[0]![0]
    expect(message).toContain('`sitemaps: true`')
    expect(message).toContain('https://nuxtseo.com/docs/sitemap/advanced/chunking-sources')
  })

  it('points a named sitemap to `chunks`', () => {
    const message = run({ sitemapName: 'posts', urlCount: 50_001, isMultiSitemap: true }).mock.calls[0]![0]
    expect(message).toContain('`posts`')
    expect(message).toContain('`chunks: true`')
  })

  it('gives no config key for a locale sitemap the module generated', () => {
    const message = run({ sitemapName: 'en-US', urlCount: 50_001, isMultiSitemap: true, isI18nMapped: true }).mock.calls[0]![0]
    expect(message).not.toContain('`chunks: true` on the `en-US` sitemap')
    expect(message).toContain('https://nuxtseo.com/docs/sitemap/advanced/chunking-sources')
  })

  it('skips chunks, which the chunk size already bounds', () => {
    expect(run({ urlCount: 60_000, isChunk: true })).not.toHaveBeenCalled()
  })

  it('stays silent at exactly 50MB of XML', () => {
    expect(run({ xml: 'a'.repeat(MAX_BYTES) })).not.toHaveBeenCalled()
  })

  it('warns above 50MB of XML', () => {
    const warn = run({ xml: 'a'.repeat(MAX_BYTES + 1) })
    expect(warn).toHaveBeenCalledTimes(1)
    expect(warn.mock.calls[0]![0]).toContain('50MB')
  })

  it('measures UTF-8 bytes, not string length', () => {
    // 3-byte characters: under the limit by length, over it by bytes.
    const xml = '€'.repeat(Math.ceil((MAX_BYTES + 1) / 3))
    expect(xml.length).toBeLessThan(MAX_BYTES)
    expect(run({ xml })).toHaveBeenCalledTimes(1)
  })

  it('reports the UTF-8 size when the string is already over the limit', () => {
    // 20MiB of 3-byte characters plus 40MiB of ASCII: 60MiB of chars, 100MiB of bytes.
    const xml = '€'.repeat(20 * 1024 * 1024) + 'a'.repeat(40 * 1024 * 1024)
    expect(run({ xml }).mock.calls[0]![0]).toContain('is 100.0MB uncompressed')
  })

  it('counts a lone high surrogate as 3 bytes', () => {
    // TextEncoder writes U+FFFD (3 bytes) for the lone surrogate, then 3 bytes for '€'.
    const xml = '\uD800€'.repeat(Math.ceil((MAX_BYTES + 1) / 6))
    expect(new TextEncoder().encode(xml).byteLength).toBeGreaterThan(MAX_BYTES)
    expect(run({ xml })).toHaveBeenCalledTimes(1)
  })

  it('warns once per sitemap and limit', () => {
    const warned = new Set<string>()
    const warn = vi.fn<(message: string) => void>()
    reportSitemapLimits(check({ urlCount: 50_001 }), warned, warn)
    reportSitemapLimits(check({ urlCount: 50_002 }), warned, warn)
    reportSitemapLimits(check({ sitemapName: 'posts', urlCount: 50_001, isMultiSitemap: true }), warned, warn)
    expect(warn).toHaveBeenCalledTimes(2)
  })
})

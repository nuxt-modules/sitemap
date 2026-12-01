import type { ModuleRuntimeConfig, SitemapDefinition } from '../../../types'

export interface ChunkInfo {
  isChunked: boolean
  baseSitemapName: string
  chunkIndex?: number
  chunkSize: number
}

// `chunkSize` takes precedence over a numeric `chunks` value. The index and the chunk
// handler must both use this, or the index lists chunks that don't match what is served.
export function resolveChunkSize(sitemap: SitemapDefinition, defaultChunkSize: number): number {
  return sitemap.chunkSize || (typeof sitemap.chunks === 'number' ? sitemap.chunks : defaultChunkSize)
}

const CHUNK_INDEX_RE = /^(?:0|[1-9]\d*)$/

// Only the plain decimal form the index emits; `Number()` would also accept `0x1`, `1e0`
// or `01` and serve the same chunk under several URLs.
export function parseChunkIndex(s: string | undefined): number | undefined {
  return s && CHUNK_INDEX_RE.test(s) ? Number(s) : undefined
}

export function parseChunkInfo(
  sitemapName: string,
  sitemaps: ModuleRuntimeConfig['sitemaps'],
  defaultChunkSize?: number | false,
): ChunkInfo {
  defaultChunkSize = defaultChunkSize || 1000
  // Check if this is an auto-chunked sitemap (numeric name)
  const autoChunkIndex = parseChunkIndex(sitemapName)
  if (typeof sitemaps.chunks !== 'undefined' && autoChunkIndex !== undefined) {
    return {
      isChunked: true,
      baseSitemapName: 'sitemap',
      chunkIndex: autoChunkIndex,
      chunkSize: defaultChunkSize,
    }
  }

  // Check if this is a chunked named sitemap (format: name-number)
  if (sitemapName.includes('-')) {
    const parts = sitemapName.split('-')
    const chunkIndex = parseChunkIndex(parts.pop())

    if (chunkIndex !== undefined) {
      const baseSitemapName = parts.join('-')
      const baseSitemap = sitemaps[baseSitemapName]

      if (baseSitemap && (baseSitemap.chunks || baseSitemap._isChunking)) {
        return {
          isChunked: true,
          baseSitemapName,
          chunkIndex,
          chunkSize: resolveChunkSize(baseSitemap, defaultChunkSize),
        }
      }
    }
  }

  // Not a chunked sitemap
  return {
    isChunked: false,
    baseSitemapName: sitemapName,
    chunkIndex: undefined,
    chunkSize: defaultChunkSize,
  }
}

export function getSitemapConfig(
  sitemapName: string,
  sitemaps: ModuleRuntimeConfig['sitemaps'],
  defaultChunkSize: number = 1000,
): SitemapDefinition {
  const chunkInfo = parseChunkInfo(sitemapName, sitemaps, defaultChunkSize)

  if (chunkInfo.isChunked) {
    // For auto-chunked sitemaps
    if (chunkInfo.baseSitemapName === 'sitemap' && typeof sitemaps.chunks !== 'undefined') {
      return {
        ...sitemaps.chunks,
        sitemapName,
        _isChunking: true,
        _chunkSize: chunkInfo.chunkSize,
      }
    }

    // For named chunked sitemaps
    const baseSitemap = sitemaps[chunkInfo.baseSitemapName]
    if (baseSitemap) {
      return {
        ...baseSitemap,
        sitemapName, // Use the full name with chunk index
        _isChunking: true,
        _chunkSize: chunkInfo.chunkSize,
      }
    }
  }

  // Regular sitemap
  return sitemaps[sitemapName]!
}

export function sliceUrlsForChunk<T>(
  urls: T[],
  sitemapName: string,
  sitemaps: ModuleRuntimeConfig['sitemaps'],
  defaultChunkSize: number = 1000,
): T[] {
  const chunkInfo = parseChunkInfo(sitemapName, sitemaps, defaultChunkSize)

  if (chunkInfo.isChunked && chunkInfo.chunkIndex !== undefined) {
    const startIndex = chunkInfo.chunkIndex * chunkInfo.chunkSize
    const endIndex = (chunkInfo.chunkIndex + 1) * chunkInfo.chunkSize
    return urls.slice(startIndex, endIndex)
  }

  return urls
}

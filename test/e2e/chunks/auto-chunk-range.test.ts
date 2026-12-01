import { createResolver } from '@nuxt/kit'
import { fetch, setup } from '@nuxt/test-utils'
import { describe, expect, it } from 'vitest'

const { resolve } = createResolver(import.meta.url)

// 20 URLs in chunks of 5, so chunks 0-3 exist
await setup({
  rootDir: resolve('../../fixtures/chunks'),
  nuxtConfig: {
    sitemap: {
      sitemaps: undefined,
      chunks: true,
      defaultSitemapsChunkSize: 5,
      cacheMaxAgeSeconds: 0,
    },
  },
})

describe('auto chunk addressing', () => {
  it('serves the chunks listed in the index', async () => {
    const index = await (await fetch('/sitemap_index.xml')).text()
    expect(index.match(/__sitemap__\/\d+\.xml/g)).toEqual([0, 1, 2, 3].map(i => `__sitemap__/${i}.xml`))

    const last = await fetch('/__sitemap__/3.xml')
    expect(last.status).toBe(200)
    expect((await last.text()).match(/<url>/g)).toHaveLength(5)
  })

  it('returns 404 for chunks past the end', async () => {
    expect((await fetch('/__sitemap__/4.xml')).status).toBe(404)
    expect((await fetch('/__sitemap__/99.xml')).status).toBe(404)
  })

  it('returns 404 for non-decimal aliases of a chunk', async () => {
    for (const name of ['0x1', '1e0', '01', '1.0'])
      expect((await fetch(`/__sitemap__/${name}.xml`)).status, name).toBe(404)
  })
})

import { createResolver } from '@nuxt/kit'
import { $fetch, setup } from '@nuxt/test-utils'
import { describe, expect, it } from 'vitest'

const { resolve } = createResolver(import.meta.url)

await setup({
  rootDir: resolve('../../fixtures/i18n'),
  nuxtConfig: {
    sitemap: {
      sitemaps: {
        pages: {
          includeAppSources: true,
          chunks: 2,
        },
      },
    },
  },
})

function extractLocs(xml: string) {
  return [...xml.matchAll(/<loc>([^<]+)<\/loc>/g)].map(m => m[1]!)
}

describe('i18n custom sitemap with chunks', () => {
  it('lists the chunks of every locale sitemap in the index', async () => {
    const index = await $fetch<string>('/sitemap_index.xml')
    expect(extractLocs(index)).toEqual([
      'https://nuxtseo.com/__sitemap__/en-US-pages-0.xml',
      'https://nuxtseo.com/__sitemap__/en-US-pages-1.xml',
      'https://nuxtseo.com/__sitemap__/es-ES-pages-0.xml',
      'https://nuxtseo.com/__sitemap__/es-ES-pages-1.xml',
      'https://nuxtseo.com/__sitemap__/fr-FR-pages-0.xml',
      'https://nuxtseo.com/__sitemap__/fr-FR-pages-1.xml',
    ])
  })

  it('splits each locale\'s urls across its own chunks', async () => {
    const pageLocs = async (name: string) => extractLocs(await $fetch<string>(`/__sitemap__/${name}.xml`))

    expect(await pageLocs('en-US-pages-0')).toEqual(['https://nuxtseo.com/en', 'https://nuxtseo.com/no-i18n'])
    expect(await pageLocs('en-US-pages-1')).toEqual(['https://nuxtseo.com/en/test', 'https://nuxtseo.com/en/__sitemap/url'])
    expect(await pageLocs('es-ES-pages-0')).toEqual(['https://nuxtseo.com/es', 'https://nuxtseo.com/es/test'])
    expect(await pageLocs('es-ES-pages-1')).toEqual(['https://nuxtseo.com/es/__sitemap/url'])
    expect(await pageLocs('fr-FR-pages-0')).toEqual(['https://nuxtseo.com/fr', 'https://nuxtseo.com/fr/test'])
    expect(await pageLocs('fr-FR-pages-1')).toEqual(['https://nuxtseo.com/fr/__sitemap/url'])
  })
}, 60000)

import { createResolver } from '@nuxt/kit'
import { setup } from '@nuxt/test-utils'
import { describe, it } from 'vitest'
import { expectSourceFailureRecovery } from './source-failure-cache'

const { resolve } = createResolver(import.meta.url)

await setup({
  rootDir: resolve('../../fixtures/source-failure-cache'),
  nuxtConfig: {
    sitemap: { experimentalStreaming: true },
  },
})

// Streaming caches the render plan (sitemap:render-plan) instead of the XML.
describe('source failure is not cached (streaming)', () => {
  it('rebuilds the sitemap and index once the source recovers', expectSourceFailureRecovery, 30000)
})

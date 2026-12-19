import { createResolver } from '@nuxt/kit'
import { setup } from '@nuxt/test-utils'
import { describe, it } from 'vitest'
import { expectSourceFailureRecovery } from './source-failure-cache'

const { resolve } = createResolver(import.meta.url)

await setup({
  rootDir: resolve('../../fixtures/source-failure-cache'),
})

describe('source failure is not cached', () => {
  it('rebuilds the sitemap and index once the source recovers', expectSourceFailureRecovery, 30000)
})

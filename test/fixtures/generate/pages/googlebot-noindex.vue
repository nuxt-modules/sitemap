<script setup lang="ts">
import { useHead } from '#imports'

useHead({
  meta: [
    { name: 'googlebot', content: 'noindex' },
  ],
})
</script>

<template>
  <div>This page should not be in the sitemap (googlebot noindex)</div>
</template>

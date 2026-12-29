<script setup lang="ts">
import { useHead } from '#imports'

useHead({
  link: [
    { rel: 'canonical', href: 'https://nuxtseo.com/about' },
  ],
})
</script>

<template>
  <div>This page has a canonical pointing to /about and should not be in the sitemap</div>
</template>

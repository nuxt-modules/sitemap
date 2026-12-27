<script setup lang="ts">
import { useHead } from '#imports'

useHead({
  link: [
    { rel: 'canonical', href: 'https://nuxtseo.com/crawled' },
  ],
})
</script>

<template>
  <div>
    <div>hi</div>
    <NuxtLink to="/dynamic/crawled">
      dynamic crawl
    </NuxtLink>
  </div>
</template>

<template>
  <div
    class="flex flex-col h-[calc(100vh-130px)] max-h-[calc(100vh-130px)] overflow-hidden"
  >
    <ProjectsQualityAcceptanceDetailReviewPage
      :project-id="projectId"
      :form-id="formId"
    />
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { useRoute } from 'vue-router'
import ProjectsQualityAcceptanceDetailReviewPage from '~/components/projects/quality-acceptance/DetailReviewPage.vue'

const route = useRoute()
const projectId = computed(() => route.params.id as string)
const formId = computed(() => route.params.formId as string)
</script>

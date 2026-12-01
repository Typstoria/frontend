<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref } from 'vue';
import { RouterLink, useRouter } from 'vue-router';
import { identitySession } from '../identity/identity-session';
import { finishGithubConnection } from './github-connection-flow';

const controller = new AbortController();
const router = useRouter();
const failed = ref(false);
const returnTo = ref('/settings/account');

onMounted(async () => {
  if (!identitySession.isAuthenticated()) {
    failed.value = true;
    return;
  }
  const result = await finishGithubConnection(controller.signal);
  if (controller.signal.aborted) return;
  returnTo.value = result.returnTo;
  if (result.status === 'connected') await router.replace(result.returnTo);
  else if (result.status === 'failed') failed.value = true;
});
onBeforeUnmount(() => controller.abort());
</script>

<template>
  <section class="page">
    <h1>Підключення GitHub</h1>
    <p v-if="!failed" class="muted" role="status">Завершуємо підключення…</p>
    <template v-else>
      <p role="alert">
        Не вдалося підключити GitHub. Почніть підключення знову після входу в Typstoria.
      </p>
      <RouterLink class="button button-primary" :to="returnTo">Повернутися</RouterLink>
    </template>
  </section>
</template>

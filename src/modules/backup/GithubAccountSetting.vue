<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref } from 'vue';
import ModalDialog from '../../shared/ui/ModalDialog.vue';
import { backupError, githubBackupApi, type Connection } from './github-backup-api';
import { startGithubConnection } from './github-connection-flow';

const controller = new AbortController();
const connection = ref<Connection>();
const busy = ref(false);
const confirm = ref(false);
const error = ref('');
onMounted(async () => {
  try {
    connection.value = await githubBackupApi.connection(controller.signal);
  } catch {
    /* Keep unconfirmed integrations out of account settings. */
  }
});
onBeforeUnmount(() => controller.abort());

async function act(disconnect: boolean) {
  if (busy.value) return;
  busy.value = true;
  error.value = '';
  try {
    if (disconnect) {
      await githubBackupApi.disconnect(controller.signal);
      confirm.value = false;
      connection.value = { configured: true, connected: false, login: null, installationId: null };
    } else await startGithubConnection('/settings/account', controller.signal);
  } catch (cause) {
    if (!controller.signal.aborted) error.value = backupError(cause);
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <section v-if="connection?.configured" class="account-setting" aria-label="GitHub">
    <div class="account-setting-value">
      <h2>GitHub</h2>
      <p v-if="connection.connected" class="muted">{{ connection.login }}</p>
      <p v-if="error && !confirm" class="field-error" role="alert">{{ error }}</p>
    </div>
    <button
      v-if="connection.connected"
      class="button button-secondary"
      @click="
        error = '';
        confirm = true;
      "
    >
      Від’єднати
    </button>
    <button v-else class="button button-secondary" :disabled="busy" @click="act(false)">
      Підключити GitHub
    </button>
    <ModalDialog :open="confirm" title="Від’єднати GitHub?" :busy="busy" @dismiss="confirm = false">
      <p>Резервне копіювання всіх проєктів зупиниться. Наявні коміти залишаться в GitHub.</p>
      <p v-if="error" class="field-error" role="alert">{{ error }}</p>
      <div class="modal-actions">
        <button class="button button-secondary" :disabled="busy" @click="confirm = false">
          Скасувати
        </button>
        <button class="button button-primary" :disabled="busy" @click="act(true)">
          Від’єднати GitHub
        </button>
      </div>
    </ModalDialog>
  </section>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, useId } from 'vue';
import ModalDialog from '../../shared/ui/ModalDialog.vue';
import { identitySession } from '../identity/identity-session';
import { createOAuthConnectionsApi, type OAuthConnection } from '../identity/oauth-connections-api';

const props = defineProps<{
  projectId: number;
  projectTitle: string;
  projectSlug?: string | undefined;
}>();
const api = createOAuthConnectionsApi(identitySession.request);
const controller = new AbortController();
const endpoint = ref('');
const open = ref(false);
const trigger = ref<HTMLButtonElement | null>(null);
const setupInput = ref<HTMLInputElement | HTMLTextAreaElement | null>(null);
const promptInput = ref<HTMLTextAreaElement | null>(null);
const slugInput = ref<HTMLInputElement | null>(null);
const client = ref<'codex' | 'claude-code' | 'other'>('other');
const setupNotice = ref('');
const projectNotice = ref('');
const slugNotice = ref('');
const checking = ref(false);
const accessError = ref(false);
const grants = ref<OAuthConnection[]>([]);
const clientId = useId();
const setupId = useId();
const setupLabel = computed(() => (client.value === 'other' ? 'Адреса MCP-сервера' : 'Команда'));
const setupValue = computed(() => {
  const quotedUrl = `'${endpoint.value.replaceAll("'", "'\\''")}'`;
  switch (client.value) {
    case 'codex':
      return `codex mcp add typstoria --url ${quotedUrl} --oauth-client-registration dcr`;
    case 'claude-code':
      return `claude mcp add --scope user --transport http typstoria ${quotedUrl}`;
    default:
      return endpoint.value;
  }
});
const projectPrompt = computed(() =>
  props.projectSlug
    ? `У MCP Typstoria знайди проєкт за slug «${props.projectSlug}» через get_project_by_slug і покажи список його файлів. У цій розмові працюй лише з цим проєктом.`
    : `Через MCP-сервер Typstoria покажи список файлів проєкту «${props.projectTitle}» (projectId ${props.projectId}). У цій розмові працюй лише з цим проєктом.`,
);

async function refreshAccess() {
  if (!open.value || checking.value) return;
  checking.value = true;
  accessError.value = false;
  try {
    const matching: OAuthConnection[] = [];
    let cursor: number | null = null;
    do {
      const page = await api.list(cursor ?? undefined, controller.signal);
      matching.push(
        ...page.items.filter(
          (connection) =>
            connection.status === 'active' && connection.projectIds.includes(props.projectId),
        ),
      );
      if (cursor !== null && page.nextCursor !== null && page.nextCursor >= cursor)
        throw new Error('Invalid OAuth connection cursor');
      cursor = page.nextCursor;
    } while (cursor !== null);
    if (!controller.signal.aborted) grants.value = matching;
  } catch {
    if (!controller.signal.aborted) accessError.value = true;
  } finally {
    checking.value = false;
  }
}

function show() {
  setupNotice.value = '';
  projectNotice.value = '';
  slugNotice.value = '';
  open.value = true;
  void refreshAccess();
}

function rememberProject() {
  const user = identitySession.user.value;
  if (!user || new URL(endpoint.value).origin !== window.location.origin) return;
  try {
    // A short-lived hint for the consent page. The user still approves the project there.
    localStorage.setItem(
      'typstoria.mcp-project',
      JSON.stringify({ userId: user.id, projectId: props.projectId, createdAt: Date.now() }),
    );
  } catch {
    // Consent also allows manually selecting a project.
  }
}

async function copySetup() {
  rememberProject();
  try {
    await navigator.clipboard.writeText(setupValue.value);
    setupNotice.value = client.value === 'other' ? 'Адресу скопійовано.' : 'Команду скопійовано.';
  } catch {
    setupInput.value?.focus();
    setupInput.value?.select();
    setupNotice.value = 'Текст виділено. Скопіюйте його вручну.';
  }
}

async function copyPrompt() {
  try {
    await navigator.clipboard.writeText(projectPrompt.value);
    projectNotice.value = 'Запит скопійовано.';
  } catch {
    promptInput.value?.focus();
    promptInput.value?.select();
    projectNotice.value = 'Запит виділено. Скопіюйте його вручну.';
  }
}

async function copySlug() {
  if (!props.projectSlug) return;
  try {
    await navigator.clipboard.writeText(props.projectSlug);
    slugNotice.value = 'Slug скопійовано.';
  } catch {
    slugInput.value?.focus();
    slugInput.value?.select();
    slugNotice.value = 'Slug виділено. Скопіюйте його вручну.';
  }
}

onMounted(async () => {
  window.addEventListener('focus', refreshAccess);
  try {
    const availability = await api.availability(controller.signal);
    if (!controller.signal.aborted) endpoint.value = availability.url ?? '';
  } catch {
    // The editor works even when the connection service is temporarily unavailable.
  }
});
onBeforeUnmount(() => {
  controller.abort();
  window.removeEventListener('focus', refreshAccess);
});
</script>

<template>
  <button
    v-if="endpoint"
    ref="trigger"
    type="button"
    class="file-icon-button mcp-trigger"
    aria-label="Підключення MCP"
    aria-haspopup="dialog"
    title="Підключення MCP"
    @click="show"
  >
    MCP
  </button>

  <Teleport to="body">
    <ModalDialog
      :open="open"
      title="Підключення MCP"
      dialog-class="workspace-mcp-dialog"
      :return-focus="trigger"
      @dismiss="open = false"
    >
      <div class="mcp-content">
        <section class="mcp-project" aria-label="Робота з проєктом">
          <h3>{{ projectTitle }}</h3>
          <p v-if="checking" role="status">Перевіряємо доступ…</p>
          <p v-else-if="accessError" role="alert">Не вдалося перевірити доступ.</p>
          <template v-else-if="grants.length">
            <p class="mcp-access">Доступ до проєкту надано</p>
            <ul>
              <li v-for="grant in grants" :key="grant.id">{{ grant.name }}</li>
            </ul>
          </template>
          <p v-else>До цього проєкту ще немає підключень.</p>
          <div class="mcp-access-actions">
            <button
              class="button button-quiet"
              type="button"
              :disabled="checking"
              @click="refreshAccess"
            >
              Оновити доступ
            </button>
            <RouterLink
              v-if="grants.length && !accessError"
              to="/settings/account"
              @click="open = false"
            >
              Керувати підключеннями
            </RouterLink>
          </div>
        </section>

        <details class="mcp-setup" :open="!grants.length">
          <summary>Нове підключення</summary>
          <div class="mcp-setup-fields">
            <div class="mcp-field">
              <label :for="clientId">Ваш застосунок</label>
              <select :id="clientId" v-model="client" @change="setupNotice = ''">
                <option value="other">Інший MCP-клієнт</option>
                <option value="codex">Codex (CLI)</option>
                <option value="claude-code">Claude Code</option>
              </select>
            </div>
            <p v-if="client === 'codex'">
              Виконайте команду в терміналі. Коли відкриється Typstoria, виберіть проєкти й
              підтвердьте доступ.
            </p>
            <p v-else-if="client === 'claude-code'">
              Виконайте команду в терміналі. У Claude Code відкрийте <code>/mcp</code>, виберіть
              <code>typstoria</code> та авторизуйтеся. У браузері виберіть проєкти й підтвердьте
              доступ.
            </p>
            <p v-else>
              У налаштуваннях застосунку додайте віддалений MCP-сервер через HTTP і вставте цю
              адресу. У браузері Typstoria запропонує вибрати проєкти й підтвердити доступ.
            </p>
            <div class="mcp-field">
              <label :for="setupId">{{ setupLabel }}</label>
              <div class="mcp-copy-row" :class="{ 'mcp-command-row': client !== 'other' }">
                <input
                  v-if="client === 'other'"
                  :id="setupId"
                  ref="setupInput"
                  :value="setupValue"
                  readonly
                  @focus="rememberProject"
                />
                <textarea
                  v-else
                  :id="setupId"
                  ref="setupInput"
                  :value="setupValue"
                  rows="2"
                  readonly
                  @focus="rememberProject"
                />
                <button class="button button-secondary" type="button" @click="copySetup">
                  {{ client === 'other' ? 'Скопіювати адресу' : 'Скопіювати команду' }}
                </button>
              </div>
            </div>
            <p v-if="setupNotice" class="mcp-feedback" role="status">{{ setupNotice }}</p>
          </div>
        </details>

        <section class="mcp-project-prompt" aria-label="Перший запит">
          <h3>Перший запит</h3>
          <p>Після підключення вставте цей запит у чат з асистентом.</p>
          <textarea
            ref="promptInput"
            aria-label="Запит для цього проєкту"
            :value="projectPrompt"
            rows="3"
            readonly
          />
          <button class="button button-secondary" type="button" @click="copyPrompt">
            Скопіювати запит
          </button>
          <p v-if="projectNotice" class="mcp-feedback" role="status">{{ projectNotice }}</p>
          <div v-if="projectSlug" class="mcp-field mcp-copy-row">
            <input ref="slugInput" aria-label="Slug проєкту" :value="projectSlug" readonly />
            <button class="button button-secondary" type="button" @click="copySlug">
              Скопіювати slug
            </button>
          </div>
          <p v-if="slugNotice" class="mcp-feedback" role="status">{{ slugNotice }}</p>
        </section>
      </div>
      <div class="modal-actions">
        <button class="button button-quiet" type="button" @click="open = false">Закрити</button>
      </div>
    </ModalDialog>
  </Teleport>
</template>

<style scoped>
.mcp-trigger {
  flex: none;
  width: auto;
  min-width: 44px;
  color: var(--color-primary);
  font-size: 12px;
  font-weight: 700;
}
:global(.modal-dialog.workspace-mcp-dialog) {
  width: min(520px, calc(100% - 32px));
}
.mcp-content,
.mcp-content section,
.mcp-setup-fields,
.mcp-field {
  display: grid;
  gap: 8px;
  min-width: 0;
}
.mcp-content {
  gap: 16px;
}
.mcp-content > * + * {
  padding-top: 16px;
  border-top: 1px solid var(--color-border);
}
.mcp-content h3,
.mcp-content p,
.mcp-content ul {
  margin: 0;
}
.mcp-content h3,
.mcp-setup summary {
  font-size: 14px;
  overflow-wrap: anywhere;
}
.mcp-setup summary {
  font-weight: 700;
  cursor: pointer;
}
.mcp-setup-fields {
  margin-top: 8px;
}
.mcp-content p,
.mcp-content li,
.mcp-content a,
.mcp-content label {
  font-size: 13px;
}
.mcp-content ul {
  padding-inline-start: 20px;
  overflow-wrap: anywhere;
}
.mcp-access {
  color: var(--color-primary);
  font-weight: 600;
}
.mcp-access-actions,
.mcp-copy-row {
  display: flex;
  align-items: center;
  gap: 8px;
}
.mcp-access-actions {
  flex-wrap: wrap;
}
.mcp-access-actions a {
  color: var(--color-primary);
  text-decoration: underline;
  text-underline-offset: 2px;
}
.mcp-copy-row input {
  flex: 1;
  min-width: 0;
}
.mcp-command-row {
  align-items: flex-start;
  flex-direction: column;
}
.mcp-copy-row input,
.mcp-command-row textarea {
  font-family: var(--font-code);
}
.mcp-field input,
.mcp-field select,
.mcp-command-row textarea,
.mcp-project-prompt textarea {
  min-height: 40px;
  padding: 8px 10px;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-control);
  background: var(--color-surface);
  color: var(--color-text);
  font-size: 14px;
}
.mcp-command-row textarea,
.mcp-project-prompt textarea {
  width: 100%;
  field-sizing: content;
  overflow-wrap: anywhere;
  resize: none;
}
.mcp-project-prompt textarea {
  font-family: inherit;
}
.mcp-project-prompt button {
  justify-self: start;
}
.mcp-feedback {
  color: var(--color-primary);
}
@media (max-width: 540px) {
  .mcp-copy-row {
    align-items: stretch;
    flex-direction: column;
  }
}
</style>

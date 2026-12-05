<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { RouterLink, useRoute, useRouter } from 'vue-router';
import { identitySession } from '../identity/identity-session';
import { createProjectsApi } from '../projects/projects-api';
import { projectPath, replaceProjectAddress } from '../projects/project-navigation';
import { validId } from '../workspace/workspace-api';
import { startGithubConnection } from './github-connection-flow';
import {
  backupError,
  commitLink,
  githubBackupApi as api,
  type Connection,
  type Contents,
  type Repository,
  type Run,
  type Target,
} from './github-backup-api';
import './github-backup.css';

const route = useRoute();
const router = useRouter();
const projectId = route.meta.projectAddress!.id;
const ownerId = identitySession.user.value!.id;
const path = computed(() => projectPath(route.meta.projectAddress ?? { id: projectId }));
const projects = createProjectsApi(identitySession.request);
const controller = new AbortController();
const { signal } = controller;
const title = ref('');
const connection = ref<Connection>();
const target = ref<Target | null>(null);
const editing = ref(false);
const loading = ref(true);
const busy = ref(false);
const loadError = ref('');
const actionError = ref('');
const historyError = ref('');
const notice = ref('');
const repositories = ref<Repository[]>([]);
const nextPage = ref<number | null>(1);
const repositoriesBusy = ref(false);
const repositoryError = ref('');
const repositoryId = ref('');
const repositorySearchOpen = ref(false);
const repositoryQuery = ref('');
const activeRepositoryId = ref('');
const branch = ref('');
const newBranch = ref('');
const creatingBranch = ref(false);
const branchSearchOpen = ref(false);
const branchQuery = ref('');
const activeBranchOption = ref<number | null>(null);
const branches = ref<string[]>([]);
const nextBranchPage = ref<number | null>(1);
const branchesBusy = ref(false);
const branchesError = ref('');
let branchRequest: AbortController | undefined;
const includeContext = ref(false);
const includeAnnotations = ref(false);
const acknowledge = ref(false);
const preview = ref<Contents>();
const previewLoading = ref(false);
const previewError = ref('');
const retryPreview = ref(0);
const runs = ref<Run[]>([]);
const nextCursor = ref<number | null>(null);
const runsBusy = ref(false);
const formatDate = new Intl.DateTimeFormat('uk-UA', { dateStyle: 'medium', timeStyle: 'short' });
const runLabel: Record<Run['status'], string> = {
  queued: 'У черзі',
  running: 'Копіюється',
  succeeded: 'Збережено',
  failed: 'Помилка',
  conflict: 'Конфлікт гілки',
  cancelled: 'Скасовано',
};
let poll: ReturnType<typeof setTimeout> | undefined;
let historyGeneration = 0;
let mutationGeneration = 0;
let loadedMore = false;

const selected = computed(() => repositories.value.find((item) => item.id === repositoryId.value));
const selectedRepositoryName = computed(
  () =>
    selected.value?.name ??
    (target.value?.repositoryId === repositoryId.value ? target.value?.repositoryName : '') ??
    '',
);
const matchingRepositories = computed(() => {
  const query = repositoryQuery.value.trim().toLowerCase();
  return repositories.value.filter((repo) => repo.name.toLowerCase().includes(query));
});
const publicRepo = computed(() => selected.value?.private === false);
const matchingBranches = computed(() => {
  const query = branchQuery.value.trim().toLowerCase();
  return branches.value.filter((name) => name.toLowerCase().includes(query));
});
const fullBranch = computed(() =>
  creatingBranch.value ? 'typstoria/' + newBranch.value.trim() : branch.value,
);
const existingBranch = computed(
  () =>
    !creatingBranch.value &&
    (target.value?.repositoryId !== repositoryId.value ||
      target.value.branch !== branch.value ||
      !!target.value.directory),
);
const scopeChanged = computed(
  () =>
    target.value &&
    target.value.repositoryId === repositoryId.value &&
    (target.value.includeContext !== includeContext.value ||
      target.value.includeAnnotations !== includeAnnotations.value),
);
const branchError = computed(() => {
  if (creatingBranch.value) {
    const value = newBranch.value.trim();
    if (
      !/^[a-zA-Z0-9._/-]{1,190}$/.test(value) ||
      value.includes('..') ||
      value.endsWith('.') ||
      value.split('/').some((part) => !part || part.startsWith('.') || part.endsWith('.lock'))
    )
      return 'Вкажіть коректну назву гілки після typstoria/.';
    if (branches.value.includes(fullBranch.value))
      return 'Така гілка вже існує. Виберіть її зі списку або введіть іншу назву.';
  }
  if (scopeChanged.value && fullBranch.value === target.value?.branch)
    return 'Для зміненого складу копії вкажіть нову гілку.';
  return '';
});
const ready = computed(
  () =>
    !!selected.value &&
    !!fullBranch.value &&
    !branchError.value &&
    (!publicRepo.value || acknowledge.value) &&
    !!preview.value &&
    !previewLoading.value,
);
const activeRun = computed(() =>
  runs.value.some(
    (run) =>
      run.targetVersion === target.value?.version && ['queued', 'running'].includes(run.status),
  ),
);
const blocker = computed(() =>
  runs.value.find(
    (run) =>
      run.targetVersion === target.value?.version && ['failed', 'conflict'].includes(run.status),
  ),
);

function resetForm() {
  repositoryId.value = target.value?.repositoryId ?? '';
  closeRepositorySearch();
  resetBranches();
  includeContext.value = target.value?.includeContext ?? false;
  includeAnnotations.value = target.value?.includeAnnotations ?? false;
  acknowledge.value = false;
  actionError.value = '';
}

function closeBranchSearch() {
  branchSearchOpen.value = false;
  branchQuery.value = '';
  activeBranchOption.value = null;
}

function onBranchFocusOut(event: FocusEvent) {
  const picker = event.currentTarget as HTMLElement;
  if (!(event.relatedTarget instanceof Node) || !picker.contains(event.relatedTarget))
    closeBranchSearch();
}

function resetBranches() {
  branchRequest?.abort();
  branchRequest = undefined;
  branchesBusy.value = false;
  branchesError.value = '';
  nextBranchPage.value = 1;
  closeBranchSearch();
  const current = target.value?.repositoryId === repositoryId.value ? target.value : null;
  branch.value = current?.branch ?? selected.value?.defaultBranch ?? '';
  branches.value = [
    ...new Set([branch.value, selected.value?.defaultBranch ?? ''].filter(Boolean)),
  ];
  creatingBranch.value = false;
  newBranch.value = `project-${projectId}`;
}

async function loadBranches() {
  const page = nextBranchPage.value;
  if (!selected.value || !page || branchesBusy.value) return;
  const attempt = new AbortController();
  branchRequest = attempt;
  branchesBusy.value = true;
  branchesError.value = '';
  try {
    const result = await api.branches(selected.value.id, page, attempt.signal);
    if (attempt.signal.aborted) return;
    branches.value = [...new Set([...branches.value, ...result.items])];
    nextBranchPage.value = result.nextPage;
  } catch (error) {
    if (!attempt.signal.aborted)
      branchesError.value = backupError(error, 'Не вдалося завантажити гілки.');
  } finally {
    if (!attempt.signal.aborted) branchesBusy.value = false;
  }
}

function openBranchSearch() {
  branchSearchOpen.value = true;
  if (nextBranchPage.value === 1 && !branchesError.value) void loadBranches();
}

function loadMoreBranches() {
  document.getElementById('backup-branch')?.focus();
  void loadBranches();
}

function selectBranch(name: string) {
  branch.value = name;
  closeBranchSearch();
}

async function changeBranchMode(create: boolean) {
  creatingBranch.value = create;
  closeBranchSearch();
  await nextTick();
  document.getElementById('backup-branch')?.focus();
}

async function moveBranchSelection(direction: number) {
  openBranchSearch();
  const last = matchingBranches.value.length;
  const current = activeBranchOption.value;
  const next = current === null ? (direction > 0 ? 0 : last) : current + direction;
  activeBranchOption.value = Math.max(0, Math.min(last, next));
  await nextTick();
  document
    .getElementById('backup-branch-option-' + activeBranchOption.value)
    ?.scrollIntoView({ block: 'nearest' });
}

function confirmBranch(event: KeyboardEvent) {
  if (!branchSearchOpen.value) return;
  event.preventDefault();
  const option = activeBranchOption.value;
  if (option === 0) {
    void changeBranchMode(true);
  } else if (option !== null) {
    const name = matchingBranches.value[option - 1];
    if (name) selectBranch(name);
  }
}

function closeRepositorySearch() {
  repositorySearchOpen.value = false;
  repositoryQuery.value = '';
  activeRepositoryId.value = '';
}

function searchRepositories(event: Event) {
  repositorySearchOpen.value = true;
  repositoryQuery.value = (event.target as HTMLInputElement).value;
  activeRepositoryId.value = '';
}

function selectRepository(repo: Repository) {
  repositoryId.value = repo.id;
  closeRepositorySearch();
}

async function moveRepositorySelection(direction: number) {
  repositorySearchOpen.value = true;
  const matches = matchingRepositories.value;
  const current = matches.findIndex((repo) => repo.id === activeRepositoryId.value);
  const next = current < 0 && direction < 0 ? matches.length - 1 : current + direction;
  activeRepositoryId.value = matches[Math.max(0, Math.min(matches.length - 1, next))]?.id ?? '';
  if (!activeRepositoryId.value) return;
  await nextTick();
  document.getElementById('backup-repository-' + activeRepositoryId.value)?.scrollIntoView({
    block: 'nearest',
  });
}

function confirmRepository(event: KeyboardEvent) {
  if (!repositorySearchOpen.value) return;
  event.preventDefault();
  const repo = matchingRepositories.value.find((item) => item.id === activeRepositoryId.value);
  if (repo) selectRepository(repo);
}

async function loadRepos() {
  const page = nextPage.value;
  if (!page || repositoriesBusy.value) return;
  repositoriesBusy.value = true;
  repositoryError.value = '';
  try {
    const result = await api.repositories(page, signal);
    const merged = new Map(repositories.value.map((repo) => [repo.id, repo]));
    for (const repo of result.items) merged.set(repo.id, repo);
    repositories.value = [...merged.values()];
    nextPage.value = result.nextPage;
  } catch (error) {
    if (!signal.aborted)
      repositoryError.value = backupError(error, 'Не вдалося завантажити репозиторії.');
  } finally {
    repositoriesBusy.value = false;
  }
}

watch([repositorySearchOpen, repositoryQuery, repositoriesBusy, nextPage], () => {
  if (repositorySearchOpen.value && repositoryQuery.value.trim() && !repositoryError.value)
    void loadRepos();
});

function edit() {
  resetForm();
  editing.value = true;
  if (!repositories.value.length && nextPage.value !== null) void loadRepos();
}

async function loadRuns(append = false, preserve = false) {
  const cursor = append ? nextCursor.value : undefined;
  if ((append && cursor == null) || runsBusy.value) return;
  const generation = ++historyGeneration;
  runsBusy.value = true;
  try {
    const result = await api.runs(projectId, signal, cursor ?? undefined);
    if (generation !== historyGeneration) return;
    const merged = new Map((append || preserve ? runs.value : []).map((run) => [run.id, run]));
    for (const run of result.items) merged.set(run.id, run);
    runs.value = [...merged.values()].sort((a, b) => b.id - a.id);
    if (!preserve) {
      loadedMore = append;
      nextCursor.value = result.nextCursor;
    }
    historyError.value = '';
  } catch (error) {
    if (!signal.aborted && generation === historyGeneration)
      historyError.value = backupError(error, 'Не вдалося оновити історію копій.');
  } finally {
    if (generation === historyGeneration) runsBusy.value = false;
  }
}

function schedulePoll() {
  clearTimeout(poll);
  if (signal.aborted || !connection.value?.connected || !target.value?.enabled) return;
  poll = setTimeout(async () => {
    try {
      if (!document.hidden && !busy.value && !runsBusy.value && !editing.value) {
        const generation = mutationGeneration;
        const current = await api.target(projectId, signal);
        if (generation !== mutationGeneration || busy.value || editing.value) return;
        target.value = current;
        if (current && !current.enabled) {
          const integration = await api.connection(signal);
          if (generation !== mutationGeneration) return;
          connection.value = integration;
        }
        await loadRuns(false, loadedMore);
      }
    } catch (error) {
      if (!signal.aborted)
        historyError.value = backupError(error, 'Не вдалося оновити статус копії.');
    } finally {
      schedulePoll();
    }
  }, 5000);
}

async function load() {
  if (!validId(projectId)) {
    loading.value = false;
    loadError.value = 'Проєкт не знайдено.';
    return;
  }
  loading.value = true;
  loadError.value = '';
  try {
    const [project, integration] = await Promise.all([
      projects.get(projectId, signal),
      api.connection(signal),
    ]);
    title.value = project.title;
    if (!signal.aborted) void replaceProjectAddress(router, route, project, ownerId);
    connection.value = integration;
    if (integration.configured) {
      target.value = await api.target(projectId, signal);
      if (integration.connected && !target.value) edit();
      if (target.value) void loadRuns();
      schedulePoll();
    }
  } catch (error) {
    if (!signal.aborted)
      loadError.value = backupError(error, 'Не вдалося відкрити налаштування копії.');
  } finally {
    loading.value = false;
  }
}

watch(
  repositoryId,
  () => {
    acknowledge.value = false;
  },
  { flush: 'sync' },
);
watch(() => selected.value?.id, resetBranches);
watch([branchQuery, branchSearchOpen, branchesBusy, nextBranchPage], () => {
  if (branchSearchOpen.value && branchQuery.value.trim() && !branchesError.value)
    void loadBranches();
});
watch([editing, includeContext, includeAnnotations, retryPreview], ([open], _, cleanup) => {
  preview.value = undefined;
  previewError.value = '';
  previewLoading.value = open;
  if (!open) return;
  const attempt = new AbortController();
  const scope = {
    includeContext: includeContext.value,
    includeAnnotations: includeAnnotations.value,
  };
  cleanup(() => attempt.abort());
  void api
    .contents(projectId, scope, attempt.signal)
    .then((value) => {
      if (!attempt.signal.aborted) preview.value = value;
    })
    .catch((error) => {
      if (!attempt.signal.aborted)
        previewError.value = backupError(error, 'Не вдалося перевірити склад копії.');
    })
    .finally(() => {
      if (!attempt.signal.aborted) previewLoading.value = false;
    });
});
onMounted(() => void load());
onBeforeUnmount(() => {
  controller.abort();
  branchRequest?.abort();
  clearTimeout(poll);
});

async function perform(action: () => Promise<void>) {
  if (busy.value) return;
  busy.value = true;
  mutationGeneration++;
  historyGeneration++;
  runsBusy.value = false;
  actionError.value = '';
  notice.value = '';
  try {
    await action();
  } catch (error) {
    if (!signal.aborted) actionError.value = backupError(error);
  } finally {
    busy.value = false;
    schedulePoll();
  }
}

function save() {
  if (!ready.value) return;
  void perform(async () => {
    target.value = await api.configure(
      projectId,
      {
        repositoryId: repositoryId.value,
        branch: fullBranch.value,
        ...(existingBranch.value ? { existingBranch: true } : {}),
        includeContext: includeContext.value,
        includeAnnotations: includeAnnotations.value,
        acknowledgePublicRepository: publicRepo.value && acknowledge.value,
        enabled: true,
        ...(target.value ? { expectedVersion: target.value.version } : {}),
      },
      signal,
    );
    editing.value = false;
    notice.value = 'Резервне копіювання увімкнено.';
    await loadRuns();
  });
}

function disable() {
  void perform(async () => {
    await api.disable(projectId, signal);
    if (target.value) target.value = { ...target.value, enabled: false };
    notice.value = 'Резервне копіювання вимкнено.';
    await loadRuns();
  });
}

function runNow(retry?: number) {
  void perform(async () => {
    const item = await api.run(projectId, signal, retry);
    runs.value = [item, ...runs.value.filter((run) => run.id !== item.id)];
    notice.value =
      item.status === 'succeeded'
        ? 'Цю версію вже скопійовано.'
        : item.status === 'failed' || item.status === 'conflict'
          ? 'Копія потребує уваги. Перевірте історію.'
          : 'Копію додано до черги.';
  });
}
</script>

<template>
  <section class="page backup-page" aria-labelledby="backup-title">
    <RouterLink class="backup-back" :to="path">← До проєкту</RouterLink>
    <header class="backup-heading">
      <h1 id="backup-title">Резервна копія в GitHub</h1>
      <p v-if="title" class="muted">{{ title }}</p>
    </header>

    <p v-if="loading" role="status" class="muted">Завантажуємо налаштування…</p>
    <div v-else-if="loadError" class="panel backup-panel">
      <p role="alert" class="field-error">{{ loadError }}</p>
      <button class="button button-secondary" @click="load">Повторити</button>
    </div>
    <p v-else-if="!connection?.configured" class="muted">Резервне копіювання наразі недоступне.</p>
    <template v-else>
      <div v-if="!connection.connected" class="panel backup-panel">
        <button
          class="button button-primary"
          :disabled="busy"
          @click="perform(() => startGithubConnection(path + '/settings/backup', signal))"
        >
          {{ busy ? 'Відкриваємо GitHub…' : 'Підключити GitHub' }}
        </button>
      </div>
      <div v-else class="backup-identity">
        <span>GitHub · {{ connection.login }}</span>
        <RouterLink to="/settings/account" class="button button-secondary">
          Керувати підключенням
        </RouterLink>
      </div>
      <section v-if="target && !editing" class="panel backup-panel" aria-label="Налаштування копії">
        <div class="backup-target">
          <div>
            <h2>{{ target.repositoryName }}</h2>
            <p class="muted backup-branch">{{ target.branch }}</p>
            <p v-if="target.directory" class="muted backup-branch">{{ target.directory }}/</p>
          </div>
          <span class="backup-status" :class="{ 'backup-status-on': target.enabled }">
            {{ target.enabled ? 'Увімкнено' : 'Вимкнено' }}
          </span>
        </div>
        <p class="backup-inclusions">
          Файли документа<span v-if="target.includeContext">, контекст і матеріали</span
          ><span v-if="target.includeAnnotations">, коментарі</span>
        </p>
        <p v-if="target.lastCommitSha" class="backup-inclusions">
          <a
            :href="commitLink(target.repositoryName, target.lastCommitSha)"
            target="_blank"
            rel="noopener noreferrer"
          >
            Остання копія · версія {{ target.lastSyncedRevisionNumber }}
          </a>
        </p>
        <div v-if="connection.connected" class="backup-actions">
          <button
            v-if="target.enabled"
            class="button button-primary"
            :disabled="busy || activeRun || !!blocker"
            @click="runNow()"
          >
            Створити копію зараз
          </button>
          <button
            class="button"
            :class="target.enabled ? 'button-secondary' : 'button-primary'"
            :disabled="busy"
            @click="edit"
          >
            {{ target.enabled ? 'Змінити налаштування' : 'Увімкнути копіювання' }}
          </button>
          <button
            v-if="target.enabled"
            class="button button-quiet"
            :disabled="busy"
            @click="disable"
          >
            Вимкнути
          </button>
        </div>
      </section>

      <form
        v-if="connection.connected && editing"
        class="panel backup-panel backup-form"
        @submit.prevent="save"
      >
        <h2>Налаштування копії</h2>
        <div class="backup-fields">
          <div class="form-field backup-repository-field">
            <label for="backup-repository">Репозиторій</label>
            <input
              id="backup-repository"
              role="combobox"
              autocomplete="off"
              spellcheck="false"
              placeholder="Пошук за назвою"
              :disabled="busy || (!repositories.length && nextPage === null)"
              :value="repositorySearchOpen ? repositoryQuery : selectedRepositoryName"
              :aria-expanded="repositorySearchOpen"
              aria-autocomplete="list"
              aria-controls="backup-repository-results"
              :aria-activedescendant="
                activeRepositoryId ? 'backup-repository-' + activeRepositoryId : undefined
              "
              @focus="repositorySearchOpen = true"
              @click="repositorySearchOpen = true"
              @blur="closeRepositorySearch"
              @input="searchRepositories"
              @keydown.down.prevent="moveRepositorySelection(1)"
              @keydown.up.prevent="moveRepositorySelection(-1)"
              @keydown.enter="confirmRepository"
              @keydown.esc="closeRepositorySearch"
            />
            <div v-show="repositorySearchOpen" class="backup-repository-popup">
              <ul id="backup-repository-results" role="listbox" aria-label="Репозиторії">
                <li
                  v-for="repo in matchingRepositories"
                  :id="'backup-repository-' + repo.id"
                  :key="repo.id"
                  role="option"
                  :aria-selected="repo.id === repositoryId"
                  :class="{ 'is-active': repo.id === activeRepositoryId }"
                  @mousedown.prevent
                  @click="selectRepository(repo)"
                >
                  {{ repo.name }}
                  <span v-if="!repo.private" class="muted"> · Публічний</span>
                </li>
              </ul>
              <p
                v-if="
                  repositoryQuery.trim() &&
                  !matchingRepositories.length &&
                  nextPage === null &&
                  repositories.length
                "
                class="muted backup-repository-empty"
                role="status"
              >
                Репозиторіїв не знайдено.
              </p>
            </div>
            <p v-if="repositoriesBusy" class="muted" role="status">Завантажуємо репозиторії…</p>
            <p v-else-if="repositoryError" class="field-error" role="alert">
              {{ repositoryError }}
            </p>
            <p v-else-if="!repositories.length && nextPage === null" class="muted">
              GitHub не надав доступу до репозиторіїв.
              <RouterLink to="/settings/account">Перевірити підключення</RouterLink>
            </p>
            <button
              v-if="nextPage !== null && !repositoriesBusy"
              type="button"
              class="text-button backup-more"
              :disabled="busy"
              @click="loadRepos"
            >
              {{ repositoryError ? 'Повторити' : 'Більше репозиторіїв' }}
            </button>
          </div>
          <div class="form-field">
            <label for="backup-branch">{{ creatingBranch ? 'Нова гілка' : 'Гілка' }}</label>
            <div v-if="creatingBranch" class="backup-branch-field">
              <span aria-hidden="true">typstoria/</span
              ><input
                id="backup-branch"
                v-model="newBranch"
                :disabled="busy"
                maxlength="190"
                autocomplete="off"
                aria-describedby="backup-branch-hint"
              />
            </div>
            <div
              v-else
              class="backup-branch-picker"
              @focusout="onBranchFocusOut"
              @keydown.esc="closeBranchSearch"
            >
              <input
                id="backup-branch"
                role="combobox"
                autocomplete="off"
                spellcheck="false"
                placeholder="Пошук гілки"
                :disabled="busy || !selected"
                :value="branchSearchOpen ? branchQuery : branch"
                :aria-expanded="branchSearchOpen"
                aria-autocomplete="list"
                aria-controls="backup-branch-results"
                aria-describedby="backup-branch-hint"
                :aria-activedescendant="
                  activeBranchOption !== null
                    ? 'backup-branch-option-' + activeBranchOption
                    : undefined
                "
                @focus="openBranchSearch"
                @click="openBranchSearch"
                @input="
                  branchSearchOpen = true;
                  branchQuery = ($event.target as HTMLInputElement).value;
                  activeBranchOption = null;
                "
                @keydown.down.prevent="moveBranchSelection(1)"
                @keydown.up.prevent="moveBranchSelection(-1)"
                @keydown.enter="confirmBranch"
              />
              <div v-show="branchSearchOpen" class="backup-repository-popup backup-branch-popup">
                <ul id="backup-branch-results" role="listbox" aria-label="Гілки">
                  <li
                    id="backup-branch-option-0"
                    class="backup-branch-create"
                    :class="{ 'is-active': activeBranchOption === 0 }"
                    role="option"
                    aria-selected="false"
                    @mousedown.prevent
                    @click="changeBranchMode(true)"
                  >
                    <span aria-hidden="true" class="backup-branch-plus">+</span>
                    Створити гілку
                  </li>
                  <li
                    v-for="(name, index) in matchingBranches"
                    :id="'backup-branch-option-' + (index + 1)"
                    :key="name"
                    role="option"
                    :aria-selected="name === branch"
                    :class="{ 'is-active': index + 1 === activeBranchOption }"
                    @mousedown.prevent
                    @click="selectBranch(name)"
                  >
                    {{ name }}
                    <span
                      v-if="name === selected?.defaultBranch"
                      class="muted backup-branch-default"
                    >
                      · Основна
                    </span>
                  </li>
                </ul>
                <p
                  v-if="!matchingBranches.length && nextBranchPage === null"
                  class="muted"
                  role="status"
                >
                  Гілок не знайдено.
                </p>
                <p v-if="branchesBusy" class="muted" role="status">Завантажуємо гілки…</p>
                <p v-if="branchesError" class="field-error" role="alert">
                  {{ branchesError }}
                </p>
                <button
                  v-if="
                    !branchesBusy &&
                    (branchesError || (nextBranchPage !== null && nextBranchPage > 1))
                  "
                  class="text-button backup-more"
                  type="button"
                  :disabled="busy"
                  @click="loadMoreBranches"
                >
                  {{ branchesError ? 'Повторити' : 'Більше гілок' }}
                </button>
              </div>
            </div>
            <button
              v-if="creatingBranch"
              class="button button-secondary backup-more"
              type="button"
              :disabled="busy"
              @click="changeBranchMode(false)"
            >
              Вибрати наявну гілку
            </button>
            <p id="backup-branch-hint" :class="branchError ? 'field-error' : 'muted'">
              {{
                branchError ||
                (creatingBranch
                  ? 'Гілка з’явиться після першої копії.'
                  : branch && existingBranch
                    ? `Папка копії: typstoria-project-${projectId}/`
                    : '')
              }}
            </p>
          </div>
        </div>
        <fieldset class="backup-scope" :disabled="busy">
          <legend>Склад копії</legend>
          <p class="muted">Файли документа входять до копії.</p>
          <label><input v-model="includeContext" type="checkbox" /> Контекст і матеріали</label>
          <label><input v-model="includeAnnotations" type="checkbox" /> Коментарі</label>
        </fieldset>
        <p v-if="previewLoading" class="muted" role="status">Перевіряємо склад копії…</p>
        <div v-else-if="previewError">
          <p class="field-error" role="alert">{{ previewError }}</p>
          <button type="button" class="text-button" @click="retryPreview++">Повторити</button>
        </div>
        <details v-else-if="preview" class="backup-preview">
          <summary>Переглянути склад</summary>
          <ul>
            <li v-for="file in preview.files" :key="file">
              {{ file
              }}<span v-if="file === preview.entrypoint" class="muted"> · Головний файл</span>
            </li>
          </ul>
          <p v-if="includeContext">Матеріали · {{ preview.materials.length }}</p>
          <ul v-if="preview.materials.length">
            <li v-for="(material, index) in preview.materials" :key="index">{{ material }}</li>
          </ul>
          <p v-if="includeAnnotations">Коментарі · {{ preview.annotationCount }}</p>
        </details>
        <label v-if="publicRepo" class="backup-public">
          <input v-model="acknowledge" type="checkbox" :disabled="busy" />
          <span>Підтверджую, що всі дані з цієї копії будуть публічними в GitHub.</span>
        </label>
        <div class="backup-actions">
          <button class="button button-primary" :disabled="busy || !ready">
            Увімкнути копіювання
          </button>
          <button
            v-if="target"
            type="button"
            class="button button-secondary"
            :disabled="busy"
            @click="
              editing = false;
              actionError = '';
            "
          >
            Скасувати
          </button>
        </div>
      </form>

      <p v-if="actionError" role="alert" class="field-error">{{ actionError }}</p>
      <p v-if="notice" class="form-message form-success" role="status">{{ notice }}</p>

      <section v-if="target" class="panel backup-panel" aria-labelledby="backup-history">
        <h2 id="backup-history">Історія копій</h2>
        <div v-if="historyError">
          <p class="field-error" role="alert">{{ historyError }}</p>
          <button class="text-button" :disabled="runsBusy" @click="loadRuns()">Повторити</button>
        </div>
        <p v-if="!runs.length && !historyError" class="muted" role="status">
          {{ runsBusy ? 'Завантажуємо історію…' : 'Копій ще немає.' }}
        </p>
        <ul v-if="runs.length" class="backup-runs">
          <li v-for="run in runs" :key="run.id">
            <div>
              <strong>Версія {{ run.revisionNumber }}</strong>
              <span class="muted"> · {{ formatDate.format(new Date(run.createdAt)) }}</span>
              <p
                v-if="run.errorCode && ['failed', 'conflict'].includes(run.status)"
                class="field-error"
              >
                {{ backupError(run.errorCode, 'Не вдалося створити копію в GitHub.') }}
              </p>
            </div>
            <div class="backup-run-actions">
              <span :class="{ 'field-error': ['failed', 'conflict'].includes(run.status) }">{{
                runLabel[run.status]
              }}</span>
              <a
                v-if="run.status === 'succeeded' && run.commitSha"
                :href="commitLink(run.repositoryName, run.commitSha)"
                target="_blank"
                rel="noopener noreferrer"
                >Відкрити коміт</a
              >
              <button
                v-if="
                  connection.connected &&
                  target.enabled &&
                  run.targetVersion === target.version &&
                  ['failed', 'conflict', 'cancelled'].includes(run.status)
                "
                class="button button-secondary"
                :disabled="busy"
                @click="runNow(run.id)"
              >
                Повторити
              </button>
            </div>
          </li>
        </ul>
        <button
          v-if="nextCursor !== null"
          class="button button-secondary backup-more"
          :disabled="runsBusy"
          @click="loadRuns(true)"
        >
          Більше копій
        </button>
      </section>
    </template>
  </section>
</template>

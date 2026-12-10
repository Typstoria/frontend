<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';
import DocumentCover from '../../shared/ui/DocumentCover.vue';
import { createTemplateCovers } from './template-covers';
import LoadError from '../../shared/ui/LoadError.vue';
import { createTemplatesApi, transferError, type TemplateSource } from './templates-api';

export type TemplateOption = {
  source: TemplateSource;
  title: string;
  description: string;
};

defineProps<{ disabled: boolean }>();
const selected = defineModel<TemplateOption | null>({ required: true });
const api = createTemplatesApi();
const controller = new AbortController();
const covers = createTemplateCovers();
const search = ref('');
const categories = [
  { id: 'all', label: 'Усі' },
  { id: 'system', label: 'Системні' },
  { id: 'owned', label: 'Мої шаблони' },
] as const;
const category = ref<(typeof categories)[number]['id']>('all');
const system = ref<TemplateOption[]>([]);
const owned = ref<TemplateOption[]>([]);
const systemLoaded = ref(false);
const ownedLoaded = ref(false);
const loading = ref(false);
const error = ref('');
let cursor: number | undefined;

function searchText(value: string) {
  return value.toLocaleLowerCase('uk').normalize('NFC').replace(/[’ʼ‘]/g, "'");
}
const results = computed(() => {
  const words = searchText(search.value.trim()).split(/\s+/);
  const options =
    category.value === 'all'
      ? [...system.value, ...owned.value]
      : category.value === 'system'
        ? system.value
        : owned.value;
  return options.filter((option) => {
    const text = searchText(option.title + ' ' + option.description);
    return words.every((word) => text.includes(word));
  });
});

async function load() {
  if (loading.value || (ownedLoaded.value && systemLoaded.value)) return;
  loading.value = true;
  error.value = '';
  const signal = controller.signal;
  const results = await Promise.allSettled([
    (async () => {
      if (systemLoaded.value) return;
      const items = await api.systems(signal);
      signal.throwIfAborted();
      system.value = items.map(({ key, title, description }) => ({
        source: { kind: 'system', key },
        title,
        description,
      }));
      systemLoaded.value = true;
    })(),
    (async () => {
      while (!ownedLoaded.value) {
        const page = await api.owned(signal, cursor);
        signal.throwIfAborted();
        owned.value.push(
          ...page.items.map(({ id, title, description }): TemplateOption => ({
            source: { kind: 'owned', id },
            title,
            description,
          })),
        );
        cursor = page.nextCursor ?? undefined;
        ownedLoaded.value = page.nextCursor === null;
      }
    })(),
  ]);
  if (signal.aborted) return;
  loading.value = false;
  const failure = results.find((result) => result.status === 'rejected');
  if (failure)
    error.value = transferError(failure.reason, 'Перевірте з’єднання й повторіть спробу.');
}

function optionKey(option: TemplateOption) {
  const source = option.source;
  return source.kind === 'system' ? `system:${source.key}` : `owned:${source.id}`;
}
onMounted(load);
onBeforeUnmount(() => {
  controller.abort();
  covers.dispose();
});
</script>

<template>
  <div class="picker-catalog form-field">
    <div class="picker-filters">
      <input
        v-model="search"
        type="search"
        autocomplete="off"
        placeholder="Пошук шаблонів"
        aria-label="Пошук шаблонів"
        :disabled="disabled"
        @keydown.enter.prevent
      />
      <div class="picker-categories" role="group" aria-label="Категорії шаблонів">
        <button
          v-for="item in categories"
          :key="item.id"
          type="button"
          class="button button-secondary"
          :aria-pressed="category === item.id"
          :disabled="disabled"
          @click="category = item.id"
        >
          {{ item.label }}
        </button>
      </div>
    </div>
    <p v-if="loading" class="muted picker-status" role="status">Завантажуємо шаблони…</p>
    <LoadError
      v-if="error"
      title="Не вдалося завантажити всі шаблони"
      :message="error"
      retry-label="Повторити"
      :retrying="disabled"
      @retry="load"
    />
    <ul v-if="results.length" class="picker-results" aria-label="Шаблони">
      <li
        v-for="option in results"
        :key="optionKey(option)"
        class="picker-card"
        :class="{ 'picker-card-selected': selected && optionKey(selected) === optionKey(option) }"
      >
        <DocumentCover
          class="picker-cover"
          :load="(signal) => covers.load(option.source, signal)"
          unavailable-label="Прев’ю недоступне"
        />
        <button
          type="button"
          class="picker-option"
          :disabled="disabled"
          :aria-pressed="!!selected && optionKey(selected) === optionKey(option)"
          @click="selected = option"
        >
          <span class="picker-option-title">{{ option.title }}</span>
          <span v-if="option.description" class="picker-description">{{ option.description }}</span>
          <span v-if="category === 'all'" class="picker-source">{{
            option.source.kind === 'system' ? 'Системний' : 'Мій шаблон'
          }}</span>
        </button>
      </li>
    </ul>
    <p v-else-if="!loading && !error" class="muted picker-status" role="status">
      {{ search.trim() ? 'Шаблонів не знайдено' : 'У цій категорії немає шаблонів' }}
    </p>
  </div>
</template>

<style scoped>
.picker-catalog {
  margin: 0;
  padding: 0 4px 4px;
  overflow-y: auto;
  overscroll-behavior: contain;
}
.picker-filters {
  position: sticky;
  z-index: 1;
  top: 0;
  display: grid;
  gap: 12px;
  padding: 4px 0 12px;
  background: var(--color-surface);
}
.picker-categories {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}
.picker-categories .button {
  min-height: 40px;
  padding: 4px 10px;
}
.picker-categories [aria-pressed='true'] {
  border-color: var(--color-focus);
  background: var(--color-surface-selected, var(--color-background));
}
.picker-status {
  margin: 0;
}
.picker-results {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(min(100%, 190px), 1fr));
  gap: 10px;
  margin: 0;
  padding: 0;
  list-style: none;
}
.picker-card {
  position: relative;
  min-width: 0;
  padding: 6px;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-panel);
  scroll-margin-top: 120px;
}
.picker-card:hover:has(button:not(:disabled)) {
  border-color: var(--color-focus);
}
.picker-card-selected {
  background: var(--color-surface-selected, var(--color-background));
  border-color: var(--color-focus);
  box-shadow: inset 0 0 0 1px var(--color-focus);
}
.picker-cover {
  display: grid;
  place-items: center;
  aspect-ratio: 4 / 3;
  overflow: hidden;
  padding: 6px;
  border-radius: var(--radius-control);
  background: var(--color-preview-surround, var(--color-background));
}
.picker-cover :deep(img) {
  display: block;
  width: 100%;
  height: 100%;
  min-height: 0;
  object-fit: contain;
}
.picker-cover :deep(p) {
  margin: 0;
  text-align: center;
}
.picker-option {
  display: grid;
  gap: 3px;
  width: 100%;
  padding: 8px 4px 4px;
  border: 0;
  color: var(--color-text);
  background: transparent;
  text-align: start;
  overflow-wrap: anywhere;
}
.picker-option::after {
  position: absolute;
  inset: 0;
  border-radius: var(--radius-panel);
  content: '';
}
.picker-option:focus-visible {
  outline: none;
}
.picker-option:focus-visible::after {
  outline: 2px solid var(--color-focus);
  outline-offset: 2px;
}
.picker-option-title {
  font-size: 14px;
  font-weight: 650;
}
.picker-description,
.picker-source {
  color: var(--color-muted);
  font-size: 12px;
}
.picker-description {
  display: -webkit-box;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
  overflow: hidden;
}
@media (max-width: 560px) {
  .picker-results {
    grid-template-columns: repeat(auto-fill, minmax(min(100%, 130px), 1fr));
  }
}
</style>

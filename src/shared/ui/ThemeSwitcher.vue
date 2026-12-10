<script setup lang="ts">
import { nextTick, ref, useId, useTemplateRef } from 'vue';
import { setTheme, theme } from '../styles/theme';

const choices = [
  { value: 'system', label: 'Системна' },
  { value: 'light', label: 'Світла' },
  { value: 'dark', label: 'Темна' },
] as const;
const open = ref(false);
const choicesId = useId();
const trigger = useTemplateRef<HTMLButtonElement>('trigger');
const panel = useTemplateRef<HTMLElement>('panel');

function close(returnFocus = false) {
  open.value = false;
  if (returnFocus) trigger.value?.focus();
}

async function toggle() {
  if (open.value) {
    close(true);
    return;
  }
  open.value = true;
  await nextTick();
  panel.value?.querySelector<HTMLButtonElement>('button[aria-pressed="true"]')?.focus();
}

function choose(value: (typeof choices)[number]['value']) {
  setTheme(value);
  close(true);
}

function leave(event: FocusEvent) {
  if (
    event.currentTarget instanceof HTMLElement &&
    (!(event.relatedTarget instanceof Node) || !event.currentTarget.contains(event.relatedTarget))
  )
    close();
}

function escape(event: KeyboardEvent) {
  if (!open.value) return;
  event.preventDefault();
  event.stopPropagation();
  close(true);
}
</script>

<template>
  <div class="theme-switcher" @focusout="leave" @keydown.esc="escape">
    <button
      ref="trigger"
      type="button"
      class="header-icon-button"
      aria-label="Тема інтерфейсу"
      title="Тема інтерфейсу"
      :aria-expanded="open"
      :aria-controls="open ? choicesId : undefined"
      @click="toggle"
    >
      <svg
        class="header-action-icon"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        stroke-width="1.7"
        aria-hidden="true"
      >
        <circle cx="12" cy="12" r="8.5" />
        <path d="M12 3.5a8.5 8.5 0 0 1 0 17Z" fill="currentColor" stroke="none" />
      </svg>
    </button>
    <div
      v-if="open"
      :id="choicesId"
      ref="panel"
      class="theme-choices"
      role="group"
      aria-label="Тема інтерфейсу"
    >
      <button
        v-for="choice in choices"
        :key="choice.value"
        type="button"
        :aria-pressed="theme === choice.value"
        @click="choose(choice.value)"
      >
        {{ choice.label }}
        <svg
          v-if="theme === choice.value"
          width="16"
          height="16"
          viewBox="0 0 16 16"
          fill="none"
          stroke="currentColor"
          stroke-width="1.7"
          stroke-linecap="round"
          stroke-linejoin="round"
          aria-hidden="true"
        >
          <path d="m3 8 3 3 7-7" />
        </svg>
      </button>
    </div>
  </div>
</template>

<style scoped>
.theme-switcher {
  position: relative;
  flex: none;
}
.theme-switcher .header-icon-button[aria-expanded='true'] {
  background: var(--color-background);
}
.theme-choices {
  position: absolute;
  z-index: 5;
  inset-inline-end: 0;
  top: calc(100% + 4px);
  display: grid;
  gap: 2px;
  width: 150px;
  padding: 4px;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-panel);
  background: var(--color-surface);
  box-shadow: var(--shadow-popover);
}
.theme-choices button {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  min-height: 44px;
  padding-inline: 10px;
  border: 0;
  border-radius: var(--radius-control);
  background: transparent;
  color: var(--color-text);
  text-align: start;
}
.theme-choices button[aria-pressed='true'] {
  background: var(--color-surface-selected);
}
.theme-choices button:hover {
  background: var(--color-surface-hover);
}
.theme-choices button:focus-visible {
  outline-offset: -2px;
}
</style>

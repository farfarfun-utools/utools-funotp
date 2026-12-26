<script setup lang="ts">
import { nextTick, onBeforeUnmount, ref } from 'vue'

const dialog = ref<HTMLDialogElement>()
const saving = ref(false)
const password = ref('')
const repeat = ref('')
const error = ref('')
let resolve: ((value: string | null) => void) | undefined

async function ask(mode: 'save' | 'open'): Promise<string | null> {
  if (resolve) return null
  saving.value = mode === 'save'
  await nextTick()
  if (!dialog.value || resolve) return null
  dialog.value.showModal()
  return new Promise(done => { resolve = done })
}

function finish(value: string | null) {
  const done = resolve
  resolve = undefined
  password.value = repeat.value = error.value = ''
  dialog.value?.close()
  done?.(value)
}

function submit() {
  if (saving.value && password.value.trim().length < 12) error.value = '请设置至少 12 个字符的密码'
  else if (saving.value && password.value !== repeat.value) error.value = '两次输入的密码不一致'
  else finish(password.value)
}

function cancel() {
  if (!dialog.value?.open) return false
  finish(null)
  return true
}

onBeforeUnmount(() => finish(null))
defineExpose({ ask, cancel })
</script>

<template>
  <dialog ref="dialog" class="backup-password" aria-labelledby="backup-password-title" @cancel.prevent="cancel" @close="!dialog?.open && finish(null)">
    <form @submit.prevent="submit">
      <h2 id="backup-password-title">{{ saving ? '加密备份' : '解锁备份' }}</h2>
      <p v-if="saving">请单独保管密码。忘记密码将无法恢复这份备份。</p>
      <label>备份密码
        <input v-model="password" type="password" :autocomplete="saving ? 'new-password' : 'current-password'" :placeholder="saving ? '至少 12 个字符' : ''" autofocus required>
      </label>
      <label v-if="saving">再次输入密码
        <input v-model="repeat" type="password" autocomplete="new-password" required>
      </label>
      <p v-if="error" role="alert">{{ error }}</p>
      <footer>
        <button v-if="saving" class="plain" type="button" @click="finish('')">改用明文</button>
        <button type="button" @click="finish(null)">取消</button>
        <button type="submit">{{ saving ? '加密' : '解锁' }}</button>
      </footer>
    </form>
  </dialog>
</template>

<style scoped>
.backup-password { box-sizing: border-box; width: min(360px, calc(100vw - 32px)); margin: auto; padding: 20px; border: 0; border-radius: 16px; color: var(--color-text-1, var(--text, CanvasText)); background: var(--color-bg-3, var(--surface, Canvas)); font-size: 14px; }
.backup-password::backdrop { background: rgb(15 23 42 / 50%); }
form, label { display: grid; gap: 12px; }
label { gap: 5px; }
h2, p { margin: 0; line-height: 1.5; }
h2 { font-size: 17px; }
input { box-sizing: border-box; width: 100%; min-width: 0; padding: 9px; color: inherit; background: transparent; border: 1px solid #8994a5; border-radius: 8px; }
footer { display: flex; align-items: center; gap: 6px; justify-content: flex-end; flex-wrap: wrap; }
button { min-height: 36px; padding: 0 10px; color: inherit; background: transparent; border: 0; border-radius: 8px; cursor: pointer; }
button[type=submit] { background: #2456c5; color: white; }
.plain { margin-right: auto; text-decoration: underline; }
:focus-visible { outline: 2px solid #5684ed; outline-offset: 2px; }
[role=alert] { color: inherit; font-weight: 600; }
</style>

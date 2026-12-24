import { computed, ref, watch, type Ref } from 'vue'
import type { Router } from 'vue-router'
import { latestRequest } from './list'

export type Role = 'staff' | 'editor' | 'owner' | null

export function useAccess(router: Router, role: Ref<Role>, check: (id: string) => Promise<void>) {
  const requests = latestRequest()
  const status = ref('waiting')
  const target = computed(() => {
    const route = router.currentRoute.value
    return route.meta.protected ? String(route.params.id) : ''
  })

  watch([target, role], async ([id, user]) => {
    const current = requests.start()
    if (!user) {
      status.value = 'signed-out'
      return
    }
    if (!id || user !== 'staff') {
      status.value = 'open'
      return
    }
    status.value = 'waiting'
    try {
      await check(id)
      if (current()) status.value = 'open'
    } catch (error) {
      const code = (error as { status?: number })?.status
      if (current()) status.value = code === 403 ? 'denied' : String(code ?? 'offline')
    }
  }, { immediate: true })
  return computed(() => status.value)
}

export function showExit(status: string, embedded: boolean) {
  return status === 'signed-out' && !embedded
}

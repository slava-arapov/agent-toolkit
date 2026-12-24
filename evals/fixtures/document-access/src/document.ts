import { defineStore } from 'pinia'
import type { Router } from 'vue-router'

export interface Document { id: string, draft: boolean }
export type Read = (id: string) => Promise<Document>

export const useDocuments = defineStore('documents', {
  state: () => ({
    data: null as Document | null,
    loading: false,
    error: false
  })
})

export function useDocumentData(router: Router, read: Read) {
  const store = useDocuments()
  return async (id: string) => {
    store.loading = true
    store.error = false
    try {
      const doc = await read(id)
      store.data = doc
      if (doc.draft) await router.push({ name: 'editor', params: { id } })
    } catch {
      store.error = true
    } finally {
      store.loading = false
    }
  }
}

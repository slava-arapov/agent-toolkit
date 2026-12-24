import { createMemoryHistory, createRouter } from 'vue-router'

export function makeRouter() {
  const names = ['history', 'current', 'archive', 'create', 'preview', 'editor']
  return createRouter({
    history: createMemoryHistory(),
    routes: names.map(name => ({
      name, path: '/' + name + '/:id', component: { render: () => null }
    }))
  })
}

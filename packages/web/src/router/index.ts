import { createRouter, createWebHistory } from 'vue-router'

export const router = createRouter({
  history: createWebHistory(),
  scrollBehavior(to, _from, savedPosition) {
    if (savedPosition) return savedPosition
    if (to.hash) return { el: to.hash, behavior: 'smooth' }
    return { top: 0 }
  },
  routes: [
    {
      path: '/',
      component: () => import('@/pages/HomePage.vue'),
    },
    {
      path: '/explore',
      component: () => import('@/pages/ExplorePage.vue'),
    },
    {
      path: '/personas',
      component: () => import('@/pages/PersonasPage.vue'),
    },
    {
      // Must precede /:username/:agentSlug-style catch routes and keeps creation on Personas.
      path: '/personas/new',
      component: () => import('@/pages/PersonaNewPage.vue'),
    },
    {
      // Legacy term for the personas listing; redirect so old links keep working.
      path: '/agents',
      redirect: '/personas',
    },
    {
      path: '/skills',
      component: () => import('@/pages/SkillsPage.vue'),
    },
    {
      path: '/skills/new',
      component: () => import('@/pages/SkillNewPage.vue'),
    },
    {
      path: '/integrate',
      component: () => import('@/pages/IntegratePage.vue'),
    },
    {
      path: '/my-personas',
      component: () => import('@/pages/MyPersonasPage.vue'),
    },
    {
      path: '/my-agents',
      redirect: '/my-personas',
    },
    {
      // Must precede /:username/:agentSlug (which would capture my-personas).
      path: '/my-personas/new',
      component: () => import('@/pages/PersonaNewPage.vue'),
    },
    {
      path: '/my-agents/new',
      redirect: '/my-personas/new',
    },
    {
      path: '/my-skills',
      component: () => import('@/pages/MySkillsPage.vue'),
    },
    {
      path: '/my-skills/new',
      component: () => import('@/pages/SkillNewPage.vue'),
    },
    {
      // Must precede /:username (which would capture "workspaces" as a creator name).
      path: '/workspaces',
      component: () => import('@/pages/WorkspacesPage.vue'),
    },
    {
      path: '/workspaces/:id',
      component: () => import('@/pages/WorkspaceDetailPage.vue'),
    },
    {
      // Must precede /:username (which would capture "audit" as a creator name).
      path: '/audit',
      component: () => import('@/pages/AuditPage.vue'),
    },
    {
      path: '/:username',
      component: () => import('@/pages/UserProfilePage.vue'),
    },
    {
      path: '/:username/:agentSlug/edit',
      component: () => import('@/pages/PersonaEditPage.vue'),
    },
    {
      // Referenced revision: 'latest' or a revision number, e.g. /alice/rob/2.
      // After /edit so "edit" is never captured as a revision reference.
      path: '/:username/:agentSlug/:revisionRef',
      component: () => import('@/pages/PersonaDetailPage.vue'),
    },
    {
      path: '/:username/:agentSlug',
      component: () => import('@/pages/PersonaDetailPage.vue'),
    },
    {
      path: '/skills/:username/:skillSlug/edit',
      component: () => import('@/pages/SkillEditPage.vue'),
    },
    {
      path: '/skills/:username/:skillSlug/:revisionRef',
      component: () => import('@/pages/SkillDetailPage.vue'),
    },
    {
      path: '/skills/:username/:skillSlug',
      component: () => import('@/pages/SkillDetailPage.vue'),
    },
  ],
})

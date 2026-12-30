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
      path: '/personas',
      component: () => import('@/pages/PersonasPage.vue'),
    },
    {
      // Must precede /:username/:personaSlug-style catch routes and keeps creation on Personas.
      path: '/personas/new',
      component: () => import('@/pages/PersonaNewPage.vue'),
    },
    {
      // Legacy term for the personas listing; redirect so old links keep working.
      path: '/agents',
      redirect: '/personas',
    },
    {
      // Legacy My Personas routes -> Personas Mine view or creation page.
      path: '/my-personas',
      redirect: '/personas?filter=mine',
    },
    {
      path: '/my-agents',
      redirect: '/personas?filter=mine',
    },
    {
      path: '/my-personas/new',
      redirect: '/personas/new',
    },
    {
      path: '/my-agents/new',
      redirect: '/personas/new',
    },
    {
      path: '/skills',
      component: () => import('@/pages/SkillsPage.vue'),
    },
    {
      // Must precede /:username/:skillSlug-style catch routes and keeps creation on Skills.
      path: '/skills/new',
      component: () => import('@/pages/SkillNewPage.vue'),
    },
    {
      // Legacy My Skills routes -> Skills Mine view or creation page.
      path: '/my-skills',
      redirect: '/skills?filter=mine',
    },
    {
      path: '/my-skills/new',
      redirect: '/skills/new',
    },
    {
      // Explore -> home (no bookmark-compat requirement beyond avoiding dead links).
      path: '/explore',
      redirect: '/',
    },
    {
      path: '/integrate',
      component: () => import('@/pages/IntegratePage.vue'),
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
      path: '/:username/:personaSlug/edit',
      component: () => import('@/pages/PersonaEditPage.vue'),
    },
    {
      // Referenced revision: 'latest' or a revision number, e.g. /alice/rob/2.
      // After /edit so "edit" is never captured as a revision reference.
      path: '/:username/:personaSlug/:revisionRef',
      component: () => import('@/pages/PersonaDetailPage.vue'),
    },
    {
      path: '/:username/:personaSlug',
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

import type { AuthUser } from '../lib/auth';

export const ADMIN_LOGIN_PATH = '/login/admin';
export const SUPER_ADMIN_PATH = '/superadmin';

const shopeeRoutes = [
  { path: '/adminera', slot: 'adminshp1', aliases: ['adminera', 'era'] },
  { path: '/admincika', slot: 'adminshp2', aliases: ['admincika', 'cika'] },
  { path: '/adminvira', slot: 'adminshp3', aliases: ['adminvira', 'vira'] },
  { path: '/adminarok', slot: 'adminshp4', aliases: ['adminarok', 'arok', 'adminali', 'ali', 'fadhluali'] },
];

const normalizePath = (path: string) => path.replace(/\/+$/, '') || '/';

export function isAdminPortalPath(pathname: string) {
  const path = normalizePath(pathname);
  return path === ADMIN_LOGIN_PATH || path === '/admin' || path.startsWith('/admin/')
    || path === SUPER_ADMIN_PATH || path.startsWith(SUPER_ADMIN_PATH + '/')
    || path === '/adminali' || shopeeRoutes.some(route => route.path === path);
}

export function getShopeeAdminRoute(user: AuthUser | null | undefined) {
  if (user?.role !== 'adminshp') return undefined;
  const identities = [user.inputer, user.username].map(value => value?.trim().toLowerCase().split('@')[0] || '');
  return shopeeRoutes.find(route => route.slot === user.slot)
    ?? shopeeRoutes.find(route => identities.some(identity => route.aliases.includes(identity)));
}

export function getAdminPortalPath(pathname: string, user: AuthUser | null | undefined): string {
  const path = normalizePath(pathname);
  if (path === '/admin') return ADMIN_LOGIN_PATH;
  if (user === undefined) return path;
  if (user?.role === 'admin') {
    if (path.startsWith(SUPER_ADMIN_PATH + '/')) return path;
    if (path.startsWith('/admin/')) return SUPER_ADMIN_PATH + path.slice('/admin'.length);
    return SUPER_ADMIN_PATH;
  }
  return getShopeeAdminRoute(user)?.path ?? ADMIN_LOGIN_PATH;
}

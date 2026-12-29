/** Where a grant applies. A wider grant never opens a narrower one. */
export type GrantLevel = 'network' | 'operator' | 'mosque';

export const ROLES = {
  network_admin: 'network',
  network_support: 'network',
  operator_admin: 'operator',
  site_admin: 'mosque',
  timetable_editor: 'mosque',
  timetable_approver: 'mosque',
  content_editor: 'mosque',
  content_approver: 'mosque',
  coordinator: 'mosque',
  caretaker: 'mosque',
  teacher: 'mosque',
  safeguarding_lead: 'mosque',
  care_lead: 'mosque',
  caseworker: 'mosque',
  care_reviewer: 'mosque',
  treasurer: 'mosque',
  finance_reviewer: 'mosque',
} as const satisfies Record<string, GrantLevel>;
export type Role = keyof typeof ROLES;

export const PERMISSIONS = {
  // Network: registry and health only. No site records.
  'registry:verify': ['network_admin'],
  'registry:suspend': ['network_admin'],
  'registry:status': ['network_admin', 'network_support'],
  // Operator: policy and named administrators only. No site records.
  'operator:policy': ['operator_admin'],
  'operator:admins': ['operator_admin'],
  // Mosque
  'site:read': [
    'site_admin',
    'timetable_editor',
    'timetable_approver',
    'content_editor',
    'content_approver',
    'coordinator',
    'caretaker',
    'teacher',
    'safeguarding_lead',
    'care_lead',
    'caseworker',
    'care_reviewer',
    'treasurer',
    'finance_reviewer',
  ],
  'site:profile': ['site_admin'],
  'site:grants': ['site_admin'],
  'site:audit': ['site_admin'],
  'site:modules': ['site_admin'],
  'timetable:read': ['timetable_editor', 'timetable_approver'],
  'timetable:draft': ['timetable_editor'],
  'timetable:approve': ['timetable_approver'],
  'content:read': ['content_editor', 'content_approver'],
  'content:draft': ['content_editor'],
  'content:approve': ['content_approver'],
  // Taking a notice down is quick on purpose: either role may do it alone.
  'content:withdraw': ['content_editor', 'content_approver'],
  'participation:manage': ['coordinator'],
  'shifts:manage': ['coordinator'],
  'facilities:use': ['caretaker', 'coordinator'],
  'facilities:manage': ['caretaker'],
  'appointments:manage': ['coordinator'],
  'reports:read': ['site_admin'],
  'education:teach': ['teacher'],
  'education:safeguard': ['safeguarding_lead'],
  'care:triage': ['care_lead'],
  'care:work': ['caseworker'],
  'care:review': ['care_reviewer'],
  'finance:read': ['treasurer', 'finance_reviewer'],
  'finance:prepare': ['treasurer'],
  'finance:review': ['finance_reviewer'],
} as const satisfies Record<string, readonly Role[]>;
export type Permission = keyof typeof PERMISSIONS;

export interface Grant {
  role: Role;
  orgId: string | null;
  mosqueId: string | null;
  /** Epoch ms. Every grant expires. */
  expiresAt: number;
  revokedAt: number | null;
}

export type Target =
  | { level: 'network' }
  | { level: 'operator'; orgId: string }
  | { level: 'mosque'; orgId: string; mosqueId: string };

export function grantIsActive(grant: Grant, now: number): boolean {
  return grant.revokedAt === null && now < grant.expiresAt;
}

function covers(grant: Grant, target: Target): boolean {
  const level = ROLES[grant.role];
  if (level !== target.level) return false;
  if (target.level === 'network') return grant.orgId === null && grant.mosqueId === null;
  if (target.level === 'operator') return grant.orgId === target.orgId && grant.mosqueId === null;
  return grant.orgId === target.orgId && grant.mosqueId === target.mosqueId;
}

/** The only place that decides whether a person may do something. */
export function isAllowed(
  grants: readonly Grant[],
  permission: Permission,
  target: Target,
  now: number,
): boolean {
  const roles: readonly Role[] = PERMISSIONS[permission];
  return grants.some((g) => roles.includes(g.role) && covers(g, target) && grantIsActive(g, now));
}

/** Actions that need a recent sign-in, not only a live session. */
export const STEP_UP_PERMISSIONS: ReadonlySet<Permission> = new Set<Permission>([
  'registry:verify',
  'registry:suspend',
  'operator:admins',
  'site:grants',
  'site:modules',
  'finance:review',
]);

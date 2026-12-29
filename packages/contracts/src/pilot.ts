import { z } from 'zod';
import { PERMISSIONS, ROLES, type Permission, type Role } from '@mosque/domain';
import {
  Confirmed,
  DayInput,
  Id,
  Instant,
  Language,
  LocalDate,
  Ok,
  Outward,
  ResolvedDay,
  ResolvedSlot,
  Slug,
  isPlainText,
  text,
} from './common.js';
import { route } from './route.js';

export const params = <T extends z.ZodRawShape>(shape: T) => z.strictObject(shape);
const Site = params({ mosqueId: Id });
export const IdempotencyHeader = z.object({
  'idempotency-key': z
    .string()
    .regex(/^[A-Za-z0-9_-]{16,100}$/)
    .meta({
      description: 'A new random value for each decision. Reuse it only to retry the same request.',
    }),
});

// Optional services
const ModuleName = z
  .enum(['community', 'operations', 'education', 'care', 'finance'])
  .meta({ id: 'ModuleName' });

// Public directory
/** Images a browser shows and never runs. SVG can carry script, so it is not taken. */
export const LOGO_TYPES = ['image/png', 'image/jpeg', 'image/webp'] as const;
/** The largest logo, in bytes. The database refuses anything bigger as well. */
export const LOGO_BYTES = 200 * 1024;
const Logo = z
  .string()
  .nullable()
  .meta({ description: 'Address of the mosque’s logo, or null where it has none.' });
export const Facilities = z
  .strictObject({
    womensSpace: Confirmed,
    familySpace: Confirmed,
    stepFreeAccess: Confirmed,
    accessibleWashroom: Confirmed,
    parking: Confirmed,
    wudu: Confirmed,
  })
  .meta({ id: 'Facilities' });
export const VisitInfo = z
  .strictObject({
    mainEntrance: text(300).optional(),
    womensEntrance: text(300).optional(),
    stepFreeRoute: text(300).optional(),
    parking: text(300).optional(),
    firstVisit: text(1000).optional(),
    urgentContact: text(40).optional(),
    officeHours: text(300).optional().meta({
      description: 'When someone is in the office, and what to do at other times.',
    }),
  })
  .meta({ id: 'VisitInfo' });

export const SlotOnDate = ResolvedSlot.extend({ date: LocalDate }).meta({ id: 'SlotOnDate' });
export const NextCongregation = z
  .strictObject({
    next: SlotOnDate.nullable(),
    unconfirmedBefore: z.array(SlotOnDate),
    reason: z.enum(['found', 'today_not_approved', 'tomorrow_not_approved', 'nothing_scheduled']),
  })
  .meta({ id: 'NextCongregation' });

export const PublicSite = z
  .strictObject({
    slug: Slug,
    name: z.string(),
    operatorName: z.string(),
    locality: z.string(),
    outward: z.string(),
    address: z.string(),
    phone: z.string(),
    zone: z.string(),
    languages: z.array(Language),
    facilities: Facilities,
    visit: VisitInfo,
    services: z
      .array(ModuleName)
      .meta({ description: 'Optional services that this mosque has switched on.' }),
    logo: Logo,
  })
  .meta({ id: 'PublicSite' });
export const DirectoryItem = z
  .strictObject({
    slug: Slug,
    name: z.string(),
    locality: z.string(),
    outward: z.string(),
    zone: z.string(),
    facilities: Facilities,
    localDate: LocalDate,
    congregation: NextCongregation,
  })
  .meta({ id: 'DirectoryItem' });

export const PublicDay = z
  .strictObject({
    slug: Slug,
    siteName: z.string(),
    locality: z.string(),
    phone: z.string(),
    date: LocalDate,
    zone: z.string(),
    revision: z.number().int(),
    publishedAt: Instant,
    sourceExpiresAt: Instant.nullable(),
    day: ResolvedDay,
  })
  .meta({ id: 'PublicDay' });

export const PublicNotice = z
  .strictObject({
    id: Id,
    language: Language,
    title: z.string(),
    body: z.string(),
    urgent: z.boolean(),
    validFrom: Instant,
    validUntil: Instant,
  })
  .meta({ id: 'PublicNotice' });

// Session
const RoleName = z.enum(Object.keys(ROLES) as [Role, ...Role[]]).meta({ id: 'Role' });
const PermissionName = z
  .enum(Object.keys(PERMISSIONS) as [Permission, ...Permission[]])
  .meta({ id: 'Permission' });
export const Me = z
  .strictObject({
    displayName: z.string(),
    mfa: z.boolean(),
    csrfToken: z.string(),
    authenticatedAt: Instant,
    sites: z.array(
      z.strictObject({
        mosqueId: Id,
        orgId: Id,
        name: z.string(),
        slug: Slug,
        permissions: z.array(PermissionName),
        services: z.array(ModuleName).meta({ description: 'Optional services switched on here.' }),
      }),
    ),
    operators: z.array(
      z.strictObject({ orgId: Id, name: z.string(), permissions: z.array(PermissionName) }),
    ),
    network: z.array(PermissionName),
  })
  .meta({ id: 'Me' });

// Registry
const Nation = z.enum(['england_wales', 'scotland', 'northern_ireland']);
export const OperatorInput = z
  .strictObject({
    name: text(120),
    legalName: text(200),
    nation: Nation,
    registerNumber: text(20).optional(),
    privacyContact: z.email().max(200),
  })
  .meta({ id: 'OperatorInput' });
export const Operator = z
  .strictObject({
    id: Id,
    name: z.string(),
    legalName: z.string(),
    nation: Nation,
    registerNumber: z.string().nullable(),
    privacyContact: z.string(),
    status: z.enum(['pending', 'verified', 'suspended']),
    verifiedAt: Instant.nullable(),
    sites: z.array(
      z.strictObject({
        id: Id,
        name: z.string(),
        slug: Slug,
        locality: z.string(),
        status: z.enum(['pending', 'listed', 'suspended']),
        timetable: z
          .strictObject({
            today: z.enum(['approved', 'withdrawn', 'expired', 'missing']),
            approvedThrough: LocalDate.nullable().meta({
              description: 'Last date of the unbroken run of approved days that starts today.',
            }),
          })
          .meta({ id: 'TimetableHealth' }),
      }),
    ),
  })
  .meta({ id: 'Operator' });
export const OperatorSites = z
  .strictObject({
    id: Id,
    name: z.string(),
    status: z.enum(['pending', 'verified', 'suspended']),
    sites: z.array(
      z.strictObject({
        id: Id,
        name: z.string(),
        slug: Slug,
        locality: z.string(),
        status: z.enum(['pending', 'listed', 'suspended']),
      }),
    ),
  })
  .meta({ id: 'OperatorSites', description: 'An operator’s own mosques. No site records.' });
export const SiteInput = z
  .strictObject({
    slug: Slug,
    name: text(120),
    locality: text(80),
    outward: Outward,
    address: text(300),
    phone: text(30),
  })
  .meta({ id: 'SiteInput' });
export const SiteProfile = z
  .strictObject({
    id: Id,
    orgId: Id,
    slug: Slug,
    name: z.string(),
    locality: z.string(),
    outward: z.string(),
    address: z.string(),
    phone: z.string(),
    languages: z.array(Language),
    facilities: Facilities,
    visit: VisitInfo,
    status: z.enum(['pending', 'listed', 'suspended']),
    logo: Logo,
  })
  .meta({ id: 'SiteProfile' });
export const LogoUpload = z
  .strictObject({
    mediaType: z.enum(LOGO_TYPES),
    image: z
      .base64()
      .min(4)
      .max(Math.ceil(LOGO_BYTES / 3) * 4)
      .meta({ description: 'The image file, base64 encoded. At most 200 KB before encoding.' }),
  })
  .meta({ id: 'LogoUpload' });
export const SiteProfileUpdate = z
  .strictObject({
    name: text(120),
    locality: text(80),
    outward: Outward,
    address: text(300),
    phone: text(30),
    languages: z.array(Language).min(1),
    facilities: Facilities,
    visit: VisitInfo,
  })
  .partial()
  .meta({ id: 'SiteProfileUpdate' });
export const InvitationInput = z
  .strictObject({
    role: RoleName,
    email: z.email().max(200),
    reason: text(300),
    grantExpiresAt: Instant,
  })
  .meta({ id: 'InvitationInput' });
export const InvitationCreated = z
  .strictObject({ id: Id, link: z.string(), expiresAt: Instant })
  .meta({
    id: 'InvitationCreated',
    description: 'The link is shown once. Share it privately with the named person.',
  });
export const GrantView = z
  .strictObject({
    id: Id,
    mosqueId: Id.nullable(),
    person: z.string(),
    mine: z.boolean(),
    role: RoleName,
    reason: z.string(),
    grantedAt: Instant,
    expiresAt: Instant,
    revokedAt: Instant.nullable(),
  })
  .meta({ id: 'GrantView' });
export const InvitationView = z
  .strictObject({
    id: Id,
    mosqueId: Id.nullable(),
    role: RoleName,
    email: z.string(),
    reason: z.string(),
    invitedBy: z.string(),
    expiresAt: Instant,
  })
  .meta({ id: 'InvitationView' });
export const AccessList = z
  .strictObject({ grants: z.array(GrantView), invitations: z.array(InvitationView) })
  .meta({ id: 'AccessList', description: 'Who has access, and links that are still unused.' });
export const ModuleUpdate = z
  .discriminatedUnion('enabled', [
    z.strictObject({
      enabled: z.literal(true),
      approvedByName: text(120),
      approvedByRole: text(120),
      evidence: text(1000, 10),
      reviewDue: Instant,
    }),
    z.strictObject({
      enabled: z.literal(false),
      peopleWait: z.boolean().optional().meta({
        description: 'Switch it off although people still wait for private help.',
      }),
    }),
  ])
  .meta({ id: 'ModuleUpdate' });
export const ModuleView = z
  .strictObject({
    module: ModuleName,
    enabled: z.boolean(),
    approvedByName: z.string().nullable(),
    approvedByRole: z.string().nullable(),
    evidence: z.string().nullable(),
    reviewDue: Instant.nullable(),
  })
  .meta({ id: 'ModuleView' });
export const AuditEntry = z
  .strictObject({
    id: Id,
    at: Instant,
    actor: z.string().nullable(),
    action: z.string(),
    subject: z.string(),
    detail: z.record(z.string(), z.unknown()),
  })
  .meta({ id: 'AuditEntry' });

// Timetable
export const DayIssue = z
  .strictObject({
    severity: z.enum(['error', 'warning']),
    code: z.string(),
    path: z.string(),
    message: z.string(),
  })
  .meta({ id: 'DayIssue' });
export const FieldChange = z
  .strictObject({
    path: z.string(),
    kind: z.enum(['added', 'removed', 'changed']),
    before: z.string().nullable(),
    after: z.string().nullable(),
  })
  .meta({ id: 'FieldChange' });
const Source = z
  .strictObject({
    reference: text(300).meta({
      description: 'Where the times came from, such as "Printed timetable, July 2027, p. 3".',
    }),
    expiresAt: Instant.optional().meta({
      description: 'When the source stops being valid. Times are hidden from then on.',
    }),
  })
  .meta({ id: 'Source' });
export const DraftInput = z
  .discriminatedUnion('action', [
    z.strictObject({
      action: z.literal('publish'),
      day: DayInput,
      source: Source,
      note: text(500).optional(),
    }),
    z.strictObject({ action: z.literal('withdraw'), date: LocalDate, note: text(500) }),
  ])
  .meta({ id: 'DraftInput' });
const DraftStatus = z.enum(['submitted', 'published', 'rejected', 'superseded']);
export const DraftSummary = z
  .strictObject({
    id: Id,
    date: LocalDate,
    action: z.enum(['publish', 'withdraw']),
    status: DraftStatus,
    author: z.string(),
    mine: z.boolean(),
    baseRevision: z.number().int(),
    createdAt: Instant,
    warnings: z.number().int(),
  })
  .meta({ id: 'DraftSummary' });
export const Draft = DraftSummary.extend({
  day: ResolvedDay.nullable(),
  source: z.strictObject({ reference: z.string(), expiresAt: Instant.nullable() }).nullable(),
  note: z.string().nullable(),
  rejection: z.string().nullable(),
  issues: z.array(DayIssue),
  changes: z.array(FieldChange),
  liveRevision: z.number().int(),
  upToDate: z.boolean(),
}).meta({ id: 'Draft' });
export const StaffDay = z
  .strictObject({
    date: LocalDate,
    revision: z.number().int(),
    status: z.enum(['empty', 'live', 'withdrawn']),
    day: ResolvedDay.nullable(),
    source: z.strictObject({ reference: z.string(), expiresAt: Instant.nullable() }).nullable(),
    approvedBy: z.string().nullable(),
    publishedAt: Instant.nullable(),
    history: z.array(
      z.strictObject({
        revision: z.number().int(),
        action: z.enum(['publish', 'withdraw']),
        author: z.string(),
        approver: z.string(),
        publishedAt: Instant,
        note: z.string().nullable(),
      }),
    ),
  })
  .meta({ id: 'StaffDay' });
export const StaffDaySummary = z
  .strictObject({
    date: LocalDate,
    revision: z.number().int(),
    status: z.enum(['empty', 'live', 'withdrawn']),
    sourceExpiresAt: Instant.nullable(),
    waiting: z.number().int().meta({ description: 'Drafts waiting for a second person.' }),
  })
  .meta({ id: 'StaffDaySummary' });
export const PublishInput = z.strictObject({ draftId: Id }).meta({ id: 'PublishInput' });
export const PublishResult = z
  .strictObject({
    date: LocalDate,
    revision: z.number().int(),
    status: z.enum(['live', 'withdrawn']),
    etag: z.string(),
    publishedAt: Instant,
  })
  .meta({ id: 'PublishResult' });
export const ImportInput = z
  .strictObject({
    csv: z.string().min(1).max(500_000).refine(isPlainText, 'Remove hidden characters.'),
    source: Source,
    commit: z.boolean(),
  })
  .meta({ id: 'ImportInput' });
export const ImportResult = z
  .strictObject({
    committed: z.boolean(),
    days: z.number().int(),
    unchanged: z.number().int(),
    missingDates: z.array(LocalDate),
    rowErrors: z.array(z.strictObject({ line: z.number().int(), message: z.string() })),
    results: z.array(
      z.strictObject({
        date: LocalDate,
        draftId: Id.nullable(),
        changes: z.number().int(),
        issues: z.array(DayIssue),
      }),
    ),
  })
  .meta({ id: 'ImportResult' });

// Notices
export const NoticeInput = z
  .strictObject({
    title: text(120),
    body: text(2000),
    urgent: z.boolean(),
    validFrom: Instant,
    validUntil: Instant,
    owner: text(120).meta({ description: 'Who is responsible for this notice.' }),
  })
  .meta({ id: 'NoticeInput' });
export const TranslationInput = z
  .strictObject({
    title: text(120),
    body: text(2000),
    from: z.number().int().min(0).meta({
      description: 'The version you started from. 0 when this language has no text yet.',
    }),
  })
  .meta({ id: 'TranslationInput' });
export const Notice = z
  .strictObject({
    id: Id,
    status: z.enum(['draft', 'approved', 'withdrawn']),
    urgent: z.boolean(),
    validFrom: Instant,
    validUntil: Instant,
    owner: z.string(),
    author: z.string(),
    mine: z.boolean(),
    texts: z.array(
      z.strictObject({
        language: Language,
        title: z.string(),
        body: z.string(),
        version: z.number().int(),
        status: z.enum(['draft', 'approved']),
        mine: z.boolean(),
        outdated: z.boolean().meta({
          description: 'The English text changed after this translation was written.',
        }),
      }),
    ),
  })
  .meta({ id: 'Notice' });

export const ok = <S extends z.ZodType>(schema: S, description = 'OK') => ({ description, schema });
const list = <S extends z.ZodType>(item: S) =>
  z.strictObject({ items: z.array(item), nextCursor: z.string().nullable() });
const Page = {
  cursor: z.string().max(200).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
};
export const page = list;
export const pageQuery = Page;

export const pilotRoutes = {
  findMosques: route({
    method: 'get',
    path: '/v1/public/mosques',
    tag: 'Public',
    access: 'public',
    summary: 'Find a mosque by name, town or postcode district',
    query: z.strictObject({
      q: z.string().trim().max(80).optional(),
      womensSpace: z.enum(['yes']).optional(),
      stepFreeAccess: z.enum(['yes']).optional(),
      ...Page,
    }),
    responses: { 200: ok(list(DirectoryItem)) },
  }),
  getMosque: route({
    method: 'get',
    path: '/v1/public/mosques/{slug}',
    tag: 'Public',
    access: 'public',
    summary: 'Visit information for one mosque',
    params: params({ slug: Slug }),
    responses: { 200: ok(PublicSite), 304: { description: 'Unchanged' } },
  }),
  getPublicLogo: route({
    method: 'get',
    path: '/v1/public/mosques/{slug}/logo',
    tag: 'Public',
    access: 'public',
    summary: 'The logo of one mosque',
    params: params({ slug: Slug }),
    responses: {
      200: { description: 'The image', contentType: 'image/*' },
      304: { description: 'Unchanged' },
    },
  }),
  getPublicDay: route({
    method: 'get',
    path: '/v1/public/mosques/{slug}/days/{date}',
    tag: 'Public',
    access: 'public',
    summary:
      'The approved times for one local day. Send If-None-Match to recheck. 404 has no entry; 410 was withdrawn.',
    params: params({ slug: Slug, date: LocalDate }),
    responses: { 200: ok(PublicDay), 304: { description: 'Unchanged' } },
  }),
  getNotices: route({
    method: 'get',
    path: '/v1/public/mosques/{slug}/notices',
    tag: 'Public',
    access: 'public',
    summary: 'Approved notices that are valid now',
    params: params({ slug: Slug }),
    query: z.strictObject({ language: Language.default('en') }),
    responses: {
      200: ok(z.strictObject({ items: z.array(PublicNotice) })),
      304: { description: 'Unchanged' },
    },
  }),

  login: route({
    method: 'get',
    path: '/v1/auth/login',
    tag: 'Session',
    access: 'public',
    summary: 'Start sign-in',
    query: z.strictObject({
      returnTo: z.string().max(300).optional(),
      stepUp: z.enum(['1']).optional(),
      invitation: z.string().max(100).optional(),
    }),
    responses: { 302: { description: 'To the identity provider' } },
  }),
  callback: route({
    method: 'get',
    path: '/v1/auth/callback',
    tag: 'Session',
    access: 'public',
    summary: 'Finish sign-in',
    query: z.looseObject({}),
    responses: { 302: { description: 'Back to the application' } },
  }),
  logout: route({
    method: 'post',
    path: '/v1/auth/logout',
    tag: 'Session',
    access: 'session',
    summary: 'End this session. Follow redirectTo to sign out of the identity provider too.',
    responses: {
      200: ok(z.strictObject({ ok: z.literal(true), redirectTo: z.string().nullable() })),
    },
  }),
  me: route({
    method: 'get',
    path: '/v1/me',
    tag: 'Session',
    access: 'session',
    summary: 'Who is signed in and what they may do',
    responses: { 200: ok(Me) },
  }),

  listOperators: route({
    method: 'get',
    path: '/v1/network/operators',
    tag: 'Network',
    access: 'staff',
    summary: 'Operators and their sites',
    responses: { 200: ok(z.strictObject({ items: z.array(Operator) })) },
  }),
  createOperator: route({
    method: 'post',
    path: '/v1/network/operators',
    tag: 'Network',
    access: 'staff',
    summary: 'Register an operator for checking',
    body: OperatorInput,
    responses: { 201: ok(z.strictObject({ id: Id })) },
  }),
  setOperatorStatus: route({
    method: 'put',
    path: '/v1/network/operators/{orgId}/status',
    tag: 'Network',
    access: 'staff',
    summary: 'Verify, suspend or restore an operator',
    params: params({ orgId: Id }),
    body: z
      .strictObject({ status: z.enum(['verified', 'suspended']), note: text(1000, 10) })
      .meta({ id: 'OperatorStatusInput' }),
    responses: { 200: ok(Ok) },
  }),
  createSite: route({
    method: 'post',
    path: '/v1/network/operators/{orgId}/mosques',
    tag: 'Network',
    access: 'staff',
    summary: 'Add a mosque to an operator',
    params: params({ orgId: Id }),
    body: SiteInput,
    responses: { 201: ok(z.strictObject({ id: Id })) },
  }),
  setSiteStatus: route({
    method: 'put',
    path: '/v1/network/mosques/{mosqueId}/status',
    tag: 'Network',
    access: 'staff',
    summary: 'List, suspend or restore one mosque',
    params: Site,
    body: z
      .strictObject({ status: z.enum(['listed', 'suspended']), note: text(1000, 10) })
      .meta({ id: 'SiteStatusInput' }),
    responses: { 200: ok(Ok) },
  }),
  inviteOperatorAdmin: route({
    method: 'post',
    path: '/v1/network/operators/{orgId}/invitations',
    tag: 'Network',
    access: 'staff',
    summary: 'Invite an operator administrator',
    params: params({ orgId: Id }),
    body: InvitationInput,
    responses: { 201: ok(InvitationCreated) },
  }),
  networkAccess: route({
    method: 'get',
    path: '/v1/network/operators/{orgId}/access',
    tag: 'Network',
    access: 'staff',
    summary: 'Operator administrators and unused invitations',
    params: params({ orgId: Id }),
    responses: { 200: ok(AccessList) },
  }),
  networkRevokeGrant: route({
    method: 'delete',
    path: '/v1/network/operators/{orgId}/grants/{grantId}',
    tag: 'Network',
    access: 'staff',
    summary: 'Remove one of these administrators immediately',
    params: params({ orgId: Id, grantId: Id }),
    responses: { 200: ok(Ok) },
  }),
  networkCancelInvitation: route({
    method: 'delete',
    path: '/v1/network/operators/{orgId}/invitations/{invitationId}',
    tag: 'Network',
    access: 'staff',
    summary: 'Stop an unused invitation',
    params: params({ orgId: Id, invitationId: Id }),
    responses: { 200: ok(Ok) },
  }),
  getOperator: route({
    method: 'get',
    path: '/v1/operators/{orgId}',
    tag: 'Operator',
    summary: 'This operator and its mosques',
    access: 'staff',
    params: params({ orgId: Id }),
    responses: { 200: ok(OperatorSites) },
  }),
  operatorAccess: route({
    method: 'get',
    path: '/v1/operators/{orgId}/access',
    tag: 'Operator',
    access: 'staff',
    summary: 'Site administrators and unused invitations',
    params: params({ orgId: Id }),
    responses: { 200: ok(AccessList) },
  }),
  operatorRevokeGrant: route({
    method: 'delete',
    path: '/v1/operators/{orgId}/grants/{grantId}',
    tag: 'Operator',
    access: 'staff',
    summary: 'Remove one of these administrators immediately',
    params: params({ orgId: Id, grantId: Id }),
    responses: { 200: ok(Ok) },
  }),
  operatorCancelInvitation: route({
    method: 'delete',
    path: '/v1/operators/{orgId}/invitations/{invitationId}',
    tag: 'Operator',
    access: 'staff',
    summary: 'Stop an unused invitation',
    params: params({ orgId: Id, invitationId: Id }),
    responses: { 200: ok(Ok) },
  }),
  inviteSiteAdmin: route({
    method: 'post',
    path: '/v1/operators/{orgId}/mosques/{mosqueId}/invitations',
    tag: 'Operator',
    access: 'staff',
    summary: 'Invite a site administrator',
    params: params({ orgId: Id, mosqueId: Id }),
    body: InvitationInput,
    responses: { 201: ok(InvitationCreated) },
  }),

  getSite: route({
    method: 'get',
    path: '/v1/mosques/{mosqueId}',
    tag: 'Site',
    access: 'staff',
    summary: 'Site profile',
    params: Site,
    responses: { 200: ok(SiteProfile) },
  }),
  updateSite: route({
    method: 'patch',
    path: '/v1/mosques/{mosqueId}',
    tag: 'Site',
    access: 'staff',
    summary: 'Update visit and access information',
    params: Site,
    body: SiteProfileUpdate,
    responses: { 200: ok(SiteProfile) },
  }),
  getSiteLogo: route({
    method: 'get',
    path: '/v1/mosques/{mosqueId}/logo',
    tag: 'Site',
    access: 'staff',
    summary: 'The logo, as staff see it before the mosque is listed',
    params: Site,
    responses: { 200: { description: 'The image', contentType: 'image/*' } },
  }),
  setSiteLogo: route({
    method: 'put',
    path: '/v1/mosques/{mosqueId}/logo',
    tag: 'Site',
    access: 'staff',
    summary: 'Show a new logo on the home page and the hall screen',
    params: Site,
    body: LogoUpload,
    responses: { 200: ok(SiteProfile) },
  }),
  removeSiteLogo: route({
    method: 'delete',
    path: '/v1/mosques/{mosqueId}/logo',
    tag: 'Site',
    access: 'staff',
    summary: 'Stop showing the logo',
    params: Site,
    responses: { 200: ok(SiteProfile) },
  }),
  listGrants: route({
    method: 'get',
    path: '/v1/mosques/{mosqueId}/grants',
    tag: 'Site',
    access: 'staff',
    summary: 'Who can do what here, and unused invitations',
    params: Site,
    responses: { 200: ok(AccessList) },
  }),
  invite: route({
    method: 'post',
    path: '/v1/mosques/{mosqueId}/invitations',
    tag: 'Site',
    access: 'staff',
    summary: 'Invite one person to one role',
    params: Site,
    body: InvitationInput,
    responses: { 201: ok(InvitationCreated) },
  }),
  revokeGrant: route({
    method: 'delete',
    path: '/v1/mosques/{mosqueId}/grants/{grantId}',
    tag: 'Site',
    access: 'staff',
    summary: 'Remove access immediately',
    params: params({ mosqueId: Id, grantId: Id }),
    responses: { 200: ok(Ok) },
  }),
  cancelInvitation: route({
    method: 'delete',
    path: '/v1/mosques/{mosqueId}/invitations/{invitationId}',
    tag: 'Site',
    access: 'staff',
    summary: 'Stop an unused invitation',
    params: params({ mosqueId: Id, invitationId: Id }),
    responses: { 200: ok(Ok) },
  }),
  listAudit: route({
    method: 'get',
    path: '/v1/mosques/{mosqueId}/audit',
    tag: 'Site',
    access: 'staff',
    summary: 'What changed and who did it',
    params: Site,
    query: z.strictObject(Page),
    responses: { 200: ok(list(AuditEntry)) },
  }),
  listModules: route({
    method: 'get',
    path: '/v1/mosques/{mosqueId}/modules',
    tag: 'Site',
    access: 'staff',
    summary: 'Optional services and their approvals',
    params: Site,
    responses: { 200: ok(z.strictObject({ items: z.array(ModuleView) })) },
  }),
  setModule: route({
    method: 'put',
    path: '/v1/mosques/{mosqueId}/modules/{module}',
    tag: 'Site',
    access: 'staff',
    summary: 'Switch an optional service on or off',
    params: params({ mosqueId: Id, module: ModuleName }),
    body: ModuleUpdate,
    responses: { 200: ok(ModuleView) },
  }),

  createDraft: route({
    method: 'post',
    path: '/v1/mosques/{mosqueId}/drafts',
    tag: 'Timetable',
    access: 'staff',
    summary: 'Submit a day, or a withdrawal, for review',
    params: Site,
    headers: IdempotencyHeader,
    body: DraftInput,
    responses: { 201: ok(Draft) },
  }),
  listDrafts: route({
    method: 'get',
    path: '/v1/mosques/{mosqueId}/drafts',
    tag: 'Timetable',
    access: 'staff',
    summary: 'Drafts by status',
    params: Site,
    query: z.strictObject({ status: DraftStatus.default('submitted'), ...Page }),
    responses: { 200: ok(list(DraftSummary)) },
  }),
  getDraft: route({
    method: 'get',
    path: '/v1/mosques/{mosqueId}/drafts/{draftId}',
    tag: 'Timetable',
    access: 'staff',
    summary: 'One draft with its exact differences',
    params: params({ mosqueId: Id, draftId: Id }),
    responses: { 200: ok(Draft) },
  }),
  rejectDraft: route({
    method: 'post',
    path: '/v1/mosques/{mosqueId}/drafts/{draftId}/rejection',
    tag: 'Timetable',
    access: 'staff',
    summary: 'Send a draft back with a reason',
    params: params({ mosqueId: Id, draftId: Id }),
    body: z.strictObject({ reason: text(500) }).meta({ id: 'RejectionInput' }),
    responses: { 200: ok(Ok) },
  }),
  takeBackDraft: route({
    method: 'delete',
    path: '/v1/mosques/{mosqueId}/drafts/{draftId}',
    tag: 'Timetable',
    access: 'staff',
    summary: 'Take back your own waiting draft',
    params: params({ mosqueId: Id, draftId: Id }),
    responses: { 200: ok(Ok) },
  }),
  listStaffDays: route({
    method: 'get',
    path: '/v1/mosques/{mosqueId}/days',
    tag: 'Timetable',
    summary: 'Which days are live, withdrawn or waiting. Every date in the range is listed.',
    access: 'staff',
    params: Site,
    query: z.strictObject({
      from: LocalDate.optional().meta({
        description: 'First date. Today at the mosque if left out.',
      }),
      count: z.coerce.number().int().min(1).max(62).default(42),
    }),
    responses: { 200: ok(z.strictObject({ items: z.array(StaffDaySummary) })) },
  }),
  getStaffDay: route({
    method: 'get',
    path: '/v1/mosques/{mosqueId}/days/{date}',
    tag: 'Timetable',
    access: 'staff',
    summary: 'The live day, its history and its validator',
    params: params({ mosqueId: Id, date: LocalDate }),
    responses: { 200: ok(StaffDay) },
  }),
  publishDay: route({
    method: 'put',
    path: '/v1/mosques/{mosqueId}/days/{date}',
    tag: 'Timetable',
    access: 'staff',
    summary: 'Approve another person’s draft and make it live',
    params: params({ mosqueId: Id, date: LocalDate }),
    headers: IdempotencyHeader.extend({
      'if-match': z
        .string()
        .meta({ description: 'The exact ETag from the staff day. A stale value returns 412.' }),
    }),
    body: PublishInput,
    responses: { 200: ok(PublishResult) },
  }),
  importDays: route({
    method: 'post',
    path: '/v1/mosques/{mosqueId}/imports',
    tag: 'Timetable',
    access: 'staff',
    summary: 'Check a CSV timetable, then submit it as drafts',
    params: Site,
    headers: IdempotencyHeader,
    body: ImportInput,
    responses: { 200: ok(ImportResult) },
  }),

  listNotices: route({
    method: 'get',
    path: '/v1/mosques/{mosqueId}/notices',
    tag: 'Notices',
    access: 'staff',
    summary: 'Notices for staff',
    params: Site,
    query: z.strictObject(Page),
    responses: { 200: ok(list(Notice)) },
  }),
  createNotice: route({
    method: 'post',
    path: '/v1/mosques/{mosqueId}/notices',
    tag: 'Notices',
    access: 'staff',
    summary: 'Draft an English notice',
    params: Site,
    headers: IdempotencyHeader,
    body: NoticeInput,
    responses: { 201: ok(Notice) },
  }),
  putTranslation: route({
    method: 'put',
    path: '/v1/mosques/{mosqueId}/notices/{noticeId}/texts/{language}',
    tag: 'Notices',
    access: 'staff',
    summary: 'Write or correct one language before it is approved',
    params: params({ mosqueId: Id, noticeId: Id, language: Language }),
    body: TranslationInput,
    responses: { 200: ok(Notice) },
  }),
  approveNotice: route({
    method: 'post',
    path: '/v1/mosques/{mosqueId}/notices/{noticeId}/texts/{language}/approval',
    tag: 'Notices',
    access: 'staff',
    summary: 'Approve another person’s text and publish it',
    params: params({ mosqueId: Id, noticeId: Id, language: Language }),
    body: z
      .strictObject({
        version: z.number().int().min(1).meta({ description: 'The version you read.' }),
      })
      .meta({ id: 'NoticeApproval' }),
    responses: { 200: ok(Notice) },
  }),
  withdrawNotice: route({
    method: 'post',
    path: '/v1/mosques/{mosqueId}/notices/{noticeId}/withdrawal',
    tag: 'Notices',
    access: 'staff',
    summary: 'Take a notice down now',
    params: params({ mosqueId: Id, noticeId: Id }),
    responses: { 200: ok(Notice) },
  }),
} as const;

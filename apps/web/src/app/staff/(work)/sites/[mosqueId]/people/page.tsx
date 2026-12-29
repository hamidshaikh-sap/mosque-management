'use client';
import { useQuery } from '@tanstack/react-query';
import { Access, SITE_ROLES, type AccessCalls } from '@/components/staff/access';
import { PageHead } from '@/components/staff/kit';
import { useSite } from '@/components/staff/shell';
import { api, ask } from '@/lib/staff-api';

export default function People() {
  const site = useSite();
  const { mosqueId } = site;
  const path = { mosqueId };
  const calls: AccessCalls = {
    key: ['access', mosqueId],
    invite: (body) =>
      ask(api.POST('/v1/mosques/{mosqueId}/invitations', { params: { path }, body })),
    revoke: (grantId) =>
      ask(
        api.DELETE('/v1/mosques/{mosqueId}/grants/{grantId}', {
          params: { path: { ...path, grantId } },
        }),
      ),
    cancel: (invitationId) =>
      ask(
        api.DELETE('/v1/mosques/{mosqueId}/invitations/{invitationId}', {
          params: { path: { ...path, invitationId } },
        }),
      ),
  };
  const access = useQuery({
    queryKey: calls.key,
    queryFn: () => ask(api.GET('/v1/mosques/{mosqueId}/grants', { params: { path } })),
  });
  return (
    <>
      <PageHead title="People">
        Give each person only what they need. Read this list once a month. The operator appoints
        site administrators.
      </PageHead>
      <Access query={access} calls={calls} roles={SITE_ROLES} inviteTitle="Invite someone" />
    </>
  );
}

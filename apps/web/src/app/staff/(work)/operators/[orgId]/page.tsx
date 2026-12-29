'use client';
import { useParams } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';
import { Access, type AccessCalls } from '@/components/staff/access';
import { Empty, Loaded, Note, PageHead, Panel } from '@/components/staff/kit';
import { Main } from '@/components/staff/shell';
import { SITE_STATUS } from '@/components/staff/status';
import { api, ask } from '@/lib/staff-api';

export default function Operator() {
  const { orgId } = useParams<{ orgId: string }>();
  const path = { orgId };
  const operator = useQuery({
    queryKey: ['operator', orgId],
    queryFn: () => ask(api.GET('/v1/operators/{orgId}', { params: { path } })),
  });
  const calls: AccessCalls = {
    key: ['operator', orgId, 'access'],
    invite: (body, mosqueId) =>
      ask(
        api.POST('/v1/operators/{orgId}/mosques/{mosqueId}/invitations', {
          params: { path: { ...path, mosqueId } },
          body,
        }),
      ),
    revoke: (grantId) =>
      ask(
        api.DELETE('/v1/operators/{orgId}/grants/{grantId}', {
          params: { path: { ...path, grantId } },
        }),
      ),
    cancel: (invitationId) =>
      ask(
        api.DELETE('/v1/operators/{orgId}/invitations/{invitationId}', {
          params: { path: { ...path, invitationId } },
        }),
      ),
  };
  const access = useQuery({
    queryKey: calls.key,
    queryFn: () => ask(api.GET('/v1/operators/{orgId}/access', { params: { path } })),
  });
  return (
    <Main>
      <Loaded query={operator}>
        {(o) => (
          <>
            <PageHead title={o.name}>
              You appoint the site administrators. They give access to everyone else at their
              mosque. You cannot read a mosque’s records from here.
            </PageHead>
            {o.status !== 'verified' && (
              <div className="mb-6">
                <Note tone={o.status === 'suspended' ? 'alert' : 'plain'}>
                  {o.status === 'suspended'
                    ? 'This organisation is suspended. Contact the network team.'
                    : 'The network team is still checking this organisation. Its mosques are not public yet.'}
                </Note>
              </div>
            )}
            <Panel title="Mosques">
              {o.sites.length === 0 ? (
                <Empty>No mosques yet. The network team adds them.</Empty>
              ) : (
                <ul>
                  {o.sites.map((s) => (
                    <li key={s.id} className="border-b border-line py-2.5">
                      <strong>{s.name}</strong>, {s.locality}
                      <span className="block text-quiet">{SITE_STATUS[s.status]}</span>
                    </li>
                  ))}
                </ul>
              )}
            </Panel>
            <Access
              query={access}
              calls={calls}
              roles={['site_admin']}
              places={o.sites}
              inviteTitle="Invite a site administrator"
            />
          </>
        )}
      </Loaded>
    </Main>
  );
}

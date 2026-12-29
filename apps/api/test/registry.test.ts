import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { IDS, startHarness, type Harness } from './harness.js';

let h: Harness;
const note = 'Register entry and trustee letter seen';
beforeAll(async () => {
  h = await startHarness({ listed: false });
  await h.person('network', [{ role: 'network_admin' }]);
  await h.person('support', [{ role: 'network_support' }]);
  await h.person('operator-a', [{ role: 'operator_admin', at: 'orgA' }]);
  await h.person('admin-a1', [{ role: 'site_admin', at: 'a1' }]);
  await h.person('editor-a1', [{ role: 'timetable_editor', at: 'a1' }]);
});
afterAll(() => h.stop());

const publicSites = async () => {
  const client = await h.t.admin.connect();
  try {
    await client.query('begin; set local role mosque_public');
    return (
      await client.query<{ slug: string }>('select slug from pub.site order by slug')
    ).rows.map((r) => r.slug);
  } finally {
    await client.query('rollback');
    client.release();
  }
};
const setSite = (id: string, status: string, as = 'network') =>
  h.call('PUT', `/v1/network/mosques/${id}/status`, { as, body: { status, note } });
const setOrg = (id: string, status: string) =>
  h.call('PUT', `/v1/network/operators/${id}/status`, { as: 'network', body: { status, note } });

describe('network registry', () => {
  it('takes a new operator from pending to a listed mosque, in order', async () => {
    const org = await h.call('POST', '/v1/network/operators', {
      as: 'network',
      body: {
        name: 'Example Trust C',
        legalName: 'Example Trust C (fictional)',
        nation: 'northern_ireland',
        privacyContact: 'c@example.org',
      },
    });
    expect(org.status).toBe(201);
    const orgId = String(org.json.id);
    const body = {
      slug: 'example-south',
      name: 'Example South Mosque',
      locality: 'Southport',
      outward: 'ZZ4',
      address: '4 Example Road',
      phone: '01632 960104',
    };
    const site = await h.call('POST', `/v1/network/operators/${orgId}/mosques`, {
      as: 'network',
      body,
    });
    const siteId = String(site.json.id);
    expect((await setSite(siteId, 'listed')).json.code).toBe('operator_not_verified');
    expect(
      (
        await h.call('POST', `/v1/network/operators/${orgId}/invitations`, {
          as: 'network',
          body: {
            role: 'operator_admin',
            email: 'x@example.org',
            reason: 'r',
            grantExpiresAt: new Date(h.now().getTime() + 1e9).toISOString(),
          },
        })
      ).json.code,
    ).toBe('operator_not_verified');
    expect((await setOrg(orgId, 'verified')).status).toBe(200);
    expect(await publicSites()).toEqual([]);
    expect((await setSite(siteId, 'listed')).status).toBe(200);
    expect(await publicSites()).toEqual(['example-south']);
    expect(
      (await h.call('POST', `/v1/network/operators/${orgId}/mosques`, { as: 'network', body })).json
        .code,
    ).toBe('slug_taken');
  });
  it('hides a suspended operator’s mosques and restores them unchanged', async () => {
    await setSite(IDS.a1, 'listed');
    await setSite(IDS.a2, 'listed');
    await setSite(IDS.b1, 'listed');
    await setOrg(IDS.orgA, 'suspended');
    expect(await publicSites()).toEqual(['example-central', 'example-south']);
    expect(
      (
        await h.call('PATCH', `/v1/mosques/${IDS.a1}`, {
          as: 'admin-a1',
          body: { phone: '01632 960111' },
        })
      ).json.code,
    ).toBe('suspended');
    expect((await h.call('GET', `/v1/mosques/${IDS.a1}`, { as: 'admin-a1' })).status).toBe(200);
    await setOrg(IDS.orgA, 'verified');
    expect(await publicSites()).toEqual([
      'example-central',
      'example-north',
      'example-south',
      'example-west',
    ]);
  });
  it('suspends one mosque without touching its neighbour', async () => {
    await setSite(IDS.a1, 'suspended');
    expect(await publicSites()).toEqual(['example-central', 'example-south', 'example-west']);
    await setSite(IDS.a1, 'listed');
  });
  it('lets support read status but change nothing', async () => {
    const list = await h.call('GET', '/v1/network/operators', { as: 'support' });
    expect((list.json.items as unknown[]).length).toBe(3);
    expect((await setSite(IDS.a1, 'suspended', 'support')).json.code).toBe('forbidden');
  });
  it('asks for a recent sign-in before a sensitive change', async () => {
    await h.person('network-stale', [{ role: 'network_admin' }], {
      authenticatedAt: new Date(h.now().getTime() - 11 * 60_000),
    });
    expect((await setSite(IDS.a1, 'suspended', 'network-stale')).json.code).toBe(
      'step_up_required',
    );
    expect((await h.call('GET', '/v1/network/operators', { as: 'network-stale' })).status).toBe(
      200,
    );
  });
});

describe('site administration', () => {
  it('shows a profile change to visitors in the same moment', async () => {
    const res = await h.call('PATCH', `/v1/mosques/${IDS.a1}`, {
      as: 'admin-a1',
      body: { phone: '01632 960155', languages: ['en', 'ar'] },
    });
    expect(res.json).toMatchObject({
      phone: '01632 960155',
      languages: ['en', 'ar'],
      name: 'Example North Mosque',
    });
    const { rows } = await h.t.admin.query(
      'select phone, languages from pub.site where mosque_id = $1',
      [IDS.a1],
    );
    expect(rows[0]).toEqual({ phone: '01632 960155', languages: ['en', 'ar'] });
  });
  it('refuses fields nobody may set here', async () => {
    for (const body of [{ slug: 'stolen' }, { status: 'listed' }, { orgId: IDS.orgB }]) {
      expect(
        (await h.call('PATCH', `/v1/mosques/${IDS.a1}`, { as: 'admin-a1', body })).status,
      ).toBe(400);
    }
  });
  it('removes access at once, during a live session', async () => {
    expect((await h.call('GET', `/v1/mosques/${IDS.a1}`, { as: 'editor-a1' })).status).toBe(200);
    const grants = await h.call('GET', `/v1/mosques/${IDS.a1}/grants`, { as: 'admin-a1' });
    const grant = (grants.json.grants as { id: string; role: string; person: string }[]).find(
      (g) => g.role === 'timetable_editor',
    );
    expect(grant?.person).toBe('Person editor-a1');
    expect(
      (await h.call('DELETE', `/v1/mosques/${IDS.a1}/grants/${grant?.id}`, { as: 'admin-a1' }))
        .status,
    ).toBe(200);
    expect((await h.call('GET', `/v1/mosques/${IDS.a1}`, { as: 'editor-a1' })).json.code).toBe(
      'forbidden',
    );
    expect(
      (await h.call('DELETE', `/v1/mosques/${IDS.a1}/grants/${grant?.id}`, { as: 'admin-a1' }))
        .status,
    ).toBe(404);
  });
  it('cannot appoint another administrator, or invite across the operator boundary', async () => {
    const body = {
      role: 'site_admin',
      email: 'x@example.org',
      reason: 'r',
      grantExpiresAt: new Date(h.now().getTime() + 1e9).toISOString(),
    };
    expect(
      (await h.call('POST', `/v1/mosques/${IDS.a1}/invitations`, { as: 'admin-a1', body })).json
        .code,
    ).toBe('role_not_yours');
    expect(
      (
        await h.call('POST', `/v1/operators/${IDS.orgA}/mosques/${IDS.a2}/invitations`, {
          as: 'operator-a',
          body,
        })
      ).status,
    ).toBe(201);
    expect(
      (
        await h.call('POST', `/v1/operators/${IDS.orgA}/mosques/${IDS.b1}/invitations`, {
          as: 'operator-a',
          body,
        })
      ).status,
    ).toBe(404);
    expect(
      (
        await h.call('POST', `/v1/operators/${IDS.orgA}/mosques/${IDS.a2}/invitations`, {
          as: 'operator-a',
          body: { ...body, role: 'care_lead' },
        })
      ).json.code,
    ).toBe('role_not_yours');
  });
  it('shows an operator its own mosques and nobody else’s', async () => {
    const mine = await h.call('GET', `/v1/operators/${IDS.orgA}`, { as: 'operator-a' });
    expect(mine.json).toMatchObject({ id: IDS.orgA, status: 'verified' });
    const sites = mine.json.sites as { id: string }[];
    expect(sites.map((s) => s.id).sort()).toEqual([IDS.a1, IDS.a2].sort());
    const other = await h.call('GET', `/v1/operators/${IDS.orgB}`, { as: 'operator-a' });
    expect(other.json.code).toBe('forbidden');
  });
  it('keeps optional services off until evidence is recorded', async () => {
    const url = `/v1/mosques/${IDS.a1}/modules/community`;
    expect((await h.call('PUT', url, { as: 'admin-a1', body: { enabled: true } })).status).toBe(
      400,
    );
    const approval = {
      enabled: true,
      approvedByName: 'A. Trustee',
      approvedByRole: 'Chair',
      evidence: 'Minutes of 1 June, item 4',
      reviewDue: new Date(h.now().getTime() + 1e10).toISOString(),
    };
    expect((await h.call('PUT', url, { as: 'admin-a1', body: approval })).json).toMatchObject({
      enabled: true,
      approvedByRole: 'Chair',
    });
    expect(
      (await h.call('PUT', url, { as: 'admin-a1', body: { enabled: false } })).json,
    ).toMatchObject({ enabled: false });
    const list = await h.call('GET', `/v1/mosques/${IDS.a1}/modules`, { as: 'admin-a1' });
    expect((list.json.items as { enabled: boolean }[]).some((m) => m.enabled)).toBe(false);
  });
  it('records who did what, in pages, without email addresses', async () => {
    const invited = await h.call('POST', `/v1/mosques/${IDS.a1}/invitations`, {
      as: 'admin-a1',
      body: {
        role: 'teacher',
        email: 'teacher@example.org',
        reason: 'Weekend class',
        grantExpiresAt: new Date(h.now().getTime() + 1e9).toISOString(),
      },
    });
    expect(invited.status).toBe(201);
    const seen: string[] = [];
    let cursor: string | null = null;
    do {
      const res = await h.call(
        'GET',
        `/v1/mosques/${IDS.a1}/audit?limit=2${cursor ? `&cursor=${cursor}` : ''}`,
        { as: 'admin-a1' },
      );
      expect(res.text).not.toContain('@');
      seen.push(
        ...(res.json.items as { action: string; id: string }[]).map((a) => `${a.id} ${a.action}`),
      );
      cursor = res.json.nextCursor as string | null;
    } while (cursor);
    expect(new Set(seen).size).toBe(seen.length);
    for (const action of [
      'site.profile_changed',
      'grant.revoked',
      'module.enabled',
      'module.disabled',
      'invitation.created',
    ])
      expect(seen.join()).toContain(action);
    expect(
      (await h.call('GET', `/v1/mosques/${IDS.a1}/audit?cursor=bm9wZQ`, { as: 'admin-a1' })).json
        .code,
    ).toBe('bad_cursor');
  });
});

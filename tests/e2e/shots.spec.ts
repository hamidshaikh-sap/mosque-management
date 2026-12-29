import { fridayInput, ordinaryInput } from '@mosque/domain/testing';
import type { Page } from '@playwright/test';
import { colleague, expect, IDS, sameClock, test } from './world.js';

const OUT = process.env.SHOTS ?? '';
// People look at these, so they are as sharp as a modern screen.
test.use({ deviceScaleFactor: 2 });
test('screenshots', async ({ world, page }) => {
  await sameClock(world, page, '2027-07-09T13:00:00Z');
  await world.publish('a1', fridayInput('14:30', '14:45'));
  await world.notice('a1', {
    title: 'Car park closed on Friday',
    body: 'Please use Mill Street.\nStewards will help.',
    urgent: true,
  });
  const at = (path: string) => `${world.publicOrigin}${path}`;
  const shoot = async (
    name: string,
    path: string,
    size: { width: number; height: number },
    full = true,
  ) => {
    await page.setViewportSize(size);
    const res = await page.goto(at(path));
    expect(res?.status(), path).toBeLessThan(500);
    await page.waitForTimeout(400);
    await page.screenshot({ path: `${OUT}/${name}.png`, fullPage: full });
  };
  const phone = { width: 390, height: 844 };
  const desk = { width: 1280, height: 800 };
  await shoot('find-phone', '/', phone);
  await shoot('find-desk', '/', desk);
  await shoot('results-desk', '/?q=example', desk);
  await shoot('site-phone', '/m/example-north', phone);
  await shoot('site-desk', '/m/example-north', desk);
  await shoot('visit-phone', '/m/example-north/visit', phone);
  await shoot('contact-phone', '/m/example-north/contact', phone);
  await shoot('events-phone', '/m/example-north/events', phone);
  await shoot('tv', '/m/example-north/display', { width: 1920, height: 1080 }, false);
  await shoot('print', '/m/example-north/print', { width: 794, height: 1123 });
  await page.context().addCookies([{ name: 'lang', value: 'ar', url: world.publicOrigin }]);
  await shoot('site-ar', '/m/example-north', phone);
  await shoot('tv-ar', '/m/example-north/display', { width: 1920, height: 1080 }, false);
  await page.context().addCookies([{ name: 'lang', value: 'ur', url: world.publicOrigin }]);
  await shoot('site-ur', '/m/example-north', phone);
  await shoot('tv-ur', '/m/example-north/display', { width: 1080, height: 1920 }, false);
  await page.context().addCookies([
    { name: 'lang', value: 'bn', url: world.publicOrigin },
    { name: 'text', value: 'large', url: world.publicOrigin },
  ]);
  await shoot('site-bn-large', '/m/example-north', { width: 320, height: 640 });
  await page.context().addCookies([{ name: 'lang', value: 'en', url: world.publicOrigin }]);
  await shoot('site-large', '/m/example-north', { width: 320, height: 640 });
});

test('screenshots of the staff workspace', async ({ world, browser }) => {
  const noon = '2027-07-09T11:00:00Z';
  world.setNow(noon);
  await world.publish('a1', fridayInput('14:15', '14:30'));
  for (const date of ['2027-07-10', '2027-07-11', '2027-07-12', '2027-07-13'])
    await world.publish('a1', ordinaryInput(date));
  await world.publish('a1', { withdraw: '2027-07-13' });
  await world.notice('a1', { title: 'Book sale', body: 'After Asr in the side hall.' });
  const editor = await world.person('Edris Editor', [{ role: 'timetable_editor', at: 'a1' }]);
  const lead = await world.person('Hafsa Everything', [
    { role: 'network_admin' },
    { role: 'operator_admin', at: 'orgA' },
    { role: 'site_admin', at: 'a1' },
    { role: 'timetable_approver', at: 'a1' },
    { role: 'content_editor', at: 'a1' },
    { role: 'content_approver', at: 'a1' },
  ]);
  const site = `/sites/${IDS.a1}`;
  const desk = { viewport: { width: 1280, height: 800 }, deviceScaleFactor: 2 };
  const phone = { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 };
  const open = async (token: string, options: object) => {
    const p = await colleague(world, browser, token, noon, options);
    await p.goto('/');
    return p;
  };
  const shoot = async (p: Page, name: string, path?: string) => {
    if (path) await p.goto(path);
    await expect(p.getByText('Loading…')).toHaveCount(0);
    await p.waitForTimeout(250);
    await p.screenshot({ path: `${OUT}/${name}.png`, fullPage: true });
  };
  const e = await open(editor, desk);
  await shoot(e, 'staff-sign-in');
  await e.getByRole('link', { name: 'Sign in' }).click();
  await expect(e.getByText('Edris Editor').first()).toBeVisible();
  await e.goto(`${site}/timetable/2027-07-09/edit`);
  const second = e.getByRole('group', { name: /session .?2/ });
  await second.getByLabel('Khutbah').fill('14:30');
  await second.getByLabel('Iqamah').fill('14:45');
  await shoot(e, 'staff-edit');
  await e.getByLabel('Source', { exact: true }).fill('Printed notice, 9 July 2027');
  await e.getByLabel('Note for your colleague').fill('The imam is delayed.');
  await e.getByRole('button', { name: 'Send for approval' }).click();
  await expect(e.getByText('You prepared this')).toBeVisible();
  await shoot(e, 'staff-mine');
  const l = await open(lead, desk);
  await l.getByRole('link', { name: 'Sign in' }).click();
  await shoot(l, 'staff-home', '/');
  await shoot(l, 'staff-today', site);
  await shoot(l, 'staff-month', `${site}/timetable`);
  await l.getByRole('link', { name: 'Fri 9 Jul 2027' }).click();
  await expect(l.getByRole('heading', { name: 'Approve' })).toBeVisible();
  await shoot(l, 'staff-review');
  for (const page of ['notices', 'details', 'people', 'services', 'record'])
    await shoot(l, `staff-${page}`, `${site}/${page}`);
  await shoot(l, 'staff-operator', `/operators/${IDS.orgA}`);
  await shoot(l, 'staff-network', '/network');
  await shoot(l, 'staff-network-one', `/network/${IDS.orgA}`);
  const m = await open(lead, phone);
  await m.getByRole('link', { name: 'Sign in' }).click();
  await shoot(m, 'staff-phone-month', `${site}/timetable`);
  await m.getByRole('link', { name: 'Fri 9 Jul 2027' }).click();
  await expect(m.getByRole('heading', { name: 'Approve' })).toBeVisible();
  await shoot(m, 'staff-phone-review');
});

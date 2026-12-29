import { fridayInput } from '@mosque/domain/testing';
import { expect, sameClock, test } from './world.js';

const OUT = process.env.SHOTS ?? '';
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

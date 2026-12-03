import { expect, test } from "@playwright/test";
import { expectView, FAR, openView, THRESHOLD, touchscreen } from "./helpers/touch.mjs";

const Y = 600;
const LIMIT = 412 * 0.3; // default drag_limit, % of the screen width
const shiftFor = (along) => LIMIT * (1 - Math.exp(-along / LIMIT));

const container = (page) => page.locator("hui-root #view");

/** How far the view is shifted (px), once it has caught up with the finger. */
const settledShift = async (page) => {
  const read = () =>
    container(page).evaluate((el) => {
      const m = el.lastElementChild.style.transform.match(/translateX\((-?[\d.]+)px\)/);
      return m ? Number(m[1]) : 0;
    });
  let last = NaN;
  await expect
    .poll(async () => {
      const before = last;
      last = await read();
      return last === before;
    })
    .toBe(true);
  return last;
};

test("a long drag moves the view less and less, never past the limit", async ({ page }) => {
  await openView(page, "/test-default/one");
  const ts = await touchscreen(page);
  await ts.down([380, Y]);
  await ts.drag([380, Y], [380 - 100, Y]);
  const near = await settledShift(page);
  expect(near).toBeCloseTo(-shiftFor(100), 0);
  await ts.drag([380 - 100, Y], [380 - 350, Y]);
  const far = await settledShift(page);
  expect(far).toBeCloseTo(-shiftFor(350), 0);
  expect(far).toBeGreaterThan(-LIMIT);
  expect(near - far).toBeLessThan(0.5 * (350 - 100)); // the finger went 250 px further
  await ts.up();
  await expectView(page, "two");
});

test("a fast swipe goes on release, from where the view had got to", async ({ page }) => {
  await openView(page, "/test-default/one");
  // Slow the view's catch-up, so it is still well short of the finger on release
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Animation.enable");
  await cdp.send("Animation.setPlaybackRate", { playbackRate: 0.1 });
  const ts = await touchscreen(page);
  await ts.swipe([330, Y], [330 - FAR, Y], { step: 40 });
  await expectView(page, "two");
  const from = await container(page).evaluate((el) => {
    const old = el.querySelector(":scope > hui-view");
    return old.getAnimations()[0]?.effect.getKeyframes()[0].translate;
  });
  const x = parseFloat(from);
  expect(x).toBeLessThan(0);
  expect(x).toBeGreaterThan(-shiftFor(THRESHOLD)); // short of where the finger let go
});

/** The icon's scale, which follows the ball's size once its wobble is over. */
const iconScale = (page) =>
  page.evaluate(() => {
    const m = document.querySelector(".asn-icon").style.transform.match(/scale\(([\d.]+)/);
    return Number(m[1]);
  });

test("past the threshold the ball swells a little, at most 20%", async ({ page }) => {
  await openView(page, "/test-default/one");
  const ts = await touchscreen(page);
  await ts.down([380, Y]);
  await ts.drag([380, Y], [380 - THRESHOLD - 10, Y]);
  await settledShift(page);
  await page.waitForTimeout(500); // past the wobble
  const near = await iconScale(page);
  await ts.drag([380 - THRESHOLD - 10, Y], [380 - 360, Y]);
  await settledShift(page);
  const far = await iconScale(page);
  expect(near).toBeGreaterThan(1);
  expect(near).toBeLessThan(1.05);
  expect(far).toBeGreaterThan(1.15);
  expect(far).toBeLessThanOrEqual(1.2);
  await ts.up();
});

test("a fast swipe let go before the bubble got there still pops it out", async ({ page }) => {
  await openView(page, "/test-default/one");
  // Slow the view's catch-up, so the bubble is still short of the threshold on release
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Animation.enable");
  await cdp.send("Animation.setPlaybackRate", { playbackRate: 0.1 });
  // the colour set, not the computed one: the fill transition runs on the slowed clock
  const fill = () => page.evaluate(() => document.querySelector(".asn-bubble path").style.fill);
  const ts = await touchscreen(page);
  await ts.down([330, Y]);
  await ts.drag([330, Y], [330 - FAR, Y], { step: 40 });
  expect(await fill()).toBe("rgb(39, 42, 47)"); // bubble_color: not there yet
  await ts.up();
  await expect.poll(fill).toBe("rgb(62, 65, 73)"); // bubble_active_color
  await expectView(page, "two");
});

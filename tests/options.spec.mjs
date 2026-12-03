import { expect, test } from "@playwright/test";
import { FAR, openView, THRESHOLD, touchscreen } from "./helpers/touch.mjs";

const Y = 600;

const look = (page) =>
  page.evaluate(() => {
    const box = document.querySelector(".asn-bubble");
    const ball = box.querySelector("path");
    const icon = document.querySelector(".asn-icon");
    const view = document
      .querySelector("home-assistant")
      .shadowRoot.querySelector("home-assistant-main")
      .shadowRoot.querySelector("partial-panel-resolver ha-panel-lovelace")
      .shadowRoot.querySelector("hui-root")
      .shadowRoot.querySelector("#view hui-view");
    return {
      opacity: getComputedStyle(box).opacity,
      bubble: getComputedStyle(ball).fill,
      icon: getComputedStyle(icon).color,
      viewOpacity: getComputedStyle(view).opacity,
    };
  });

test("every color and opacity option is applied", async ({ page }) => {
  await openView(page, "/test-custom/one");
  const ts = await touchscreen(page);
  await ts.down([330, Y]);
  await ts.drag([330, Y], [330 - THRESHOLD * 0.5, Y]);
  await page.waitForTimeout(300); // let color transitions finish
  const idle = await look(page);
  expect(idle.opacity).toBe("0.5");
  expect(idle.bubble).toBe("rgb(10, 20, 30)");
  expect(idle.icon).toBe("rgb(70, 80, 90)");
  // view_fade 0.5: half the opacity is gone at the drag limit (30% of the screen)
  const limit = 412 * 0.3;
  const shift = limit * (1 - Math.exp(-(THRESHOLD * 0.5) / limit));
  expect(Number(idle.viewOpacity)).toBeCloseTo(1 - 0.5 * (shift / limit), 2);

  await ts.drag([330 - THRESHOLD * 0.5, Y], [330 - FAR, Y]);
  await page.waitForTimeout(300);
  const armed = await look(page);
  expect(armed.bubble).toBe("rgb(40, 50, 60)");
  expect(armed.icon).toBe("rgb(100, 110, 120)");
  await ts.up();
});

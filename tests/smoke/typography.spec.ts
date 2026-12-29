import { test, expect, type ElementHandle, type Page } from "@playwright/test";

// Erik's 2026-10-20 type spec, from Adobe kit noj4tji: FF Good Regular on body
// copy and the footer; Eurostile Extended on the top nav, every .button-text
// and the two page headings, which are all caps. At 19:16Z he asked for the
// Eurostile one weight up (Medium) with 25-50 units of print tracking.
const BODY = "ff-good-web-pro";
const DISPLAY = "eurostile-extended";

// Every helper fails when its selector stops matching anything visible (or, for
// the painted-face check, anything that paints text), so it cannot pass empty.
async function visible(page: Page, selector: string) {
  const handles = await page.locator(selector).elementHandles();
  const shown: ElementHandle<HTMLElement>[] = [];
  for (const h of handles) if (await h.isVisible()) shown.push(h as ElementHandle<HTMLElement>);
  expect(shown.length, `${selector} matches something visible`).toBeGreaterThan(0);
  return shown;
}

async function expectFamily(page: Page, selector: string, family: string) {
  for (const el of await visible(page, selector)) {
    const first = await el.evaluate((e) =>
      getComputedStyle(e)
        .fontFamily.split(",")[0]
        .trim()
        .replace(/^["']|["']$/g, ""),
    );
    expect(first, `font-family of ${selector}`).toBe(family);
  }
}

// Eurostile Extended is in the kit at 400, 500 and 900 only, so a 600 rule would
// render the Black cut. Erik's Medium is the 500 upright face, tracked 0.05em
// (50 units in print, the top of the 25-50 he asked for).
async function expectTracking(page: Page, selector: string, value: string) {
  for (const el of await visible(page, selector)) {
    const spacing = await el.evaluate((e) => getComputedStyle(e).letterSpacing);
    expect(spacing === "normal" ? "0px" : spacing, `tracking of ${selector}`).toBe(value);
  }
}

async function expectDisplay(page: Page, selector: string) {
  for (const el of await visible(page, selector)) {
    const s = await el.evaluate((e) => {
      const cs = getComputedStyle(e);
      const tracking = parseFloat(cs.letterSpacing) / parseFloat(cs.fontSize);
      return `${cs.fontWeight} ${cs.fontStyle} ${tracking.toFixed(3)}em`;
    });
    expect(s, `weight, style and tracking of ${selector}`).toBe("500 normal 0.050em");
  }
}

// The face Chromium actually paints, by PostScript name, from the kit and not a
// local fallback. document.fonts.check() is true for a family with no
// @font-face at all, and a FontFace's "loaded" status can belong to a
// same-named face that never renders, so neither can tell.
const REGULAR = /^GoodPro$/;
const DISPLAY_MEDIUM = /^EurostileExt-Med$/;

async function expectRendered(page: Page, selector: string, face: RegExp) {
  const cdp = await page.context().newCDPSession(page);
  const faces = new Set<string>();
  try {
    await cdp.send("DOM.enable");
    await cdp.send("CSS.enable");
    const { root } = await cdp.send("DOM.getDocument", { depth: -1 });
    const { nodeIds } = await cdp.send("DOM.querySelectorAll", { nodeId: root.nodeId, selector });
    for (const nodeId of nodeIds) {
      const { fonts } = await cdp.send("CSS.getPlatformFontsForNode", { nodeId });
      for (const f of fonts) faces.add(`${f.postScriptName}${f.isCustomFont ? "" : " (local)"}`);
    }
  } finally {
    await cdp.detach();
  }
  expect(faces.size, `${selector} paints text`).toBeGreaterThan(0);
  for (const f of faces) expect(f, `face painted for ${selector}`).toMatch(face);
}

async function open(page: Page, path: string) {
  await page.goto(path, { waitUntil: "networkidle" });
  await page.evaluate(() => document.fonts.ready);
}

async function expectSharedType(page: Page, { paragraphs = true } = {}) {
  await expectFamily(page, "body", BODY);
  if (paragraphs) await expectFamily(page, "main p", BODY);
  await expectFamily(page, "footer, footer div, footer a", BODY);
  await expectFamily(page, 'header a:not([href="/"])', DISPLAY);
  await expectDisplay(page, 'header a:not([href="/"])');
  await expectRendered(page, 'header a:not([href="/"])', DISPLAY_MEDIUM);
  // Erik's tracking is for the Eurostile only: FF Good keeps its own.
  if (paragraphs) await expectTracking(page, "main p", "0px");
  await expectTracking(page, "footer div div, footer a:not(:has(img))", "0.3px");
  await expectRendered(page, "footer a:not(:has(img)), footer div div", REGULAR);
  // Body copy is Regular, upright; only the team titles (p.h5) are italic.
  if (paragraphs) await expectRendered(page, "main p:not(.h5)", REGULAR);
}

async function expectButtons(page: Page) {
  await expectFamily(page, ".button-text", DISPLAY);
  await expectDisplay(page, ".button-text");
  await expectRendered(page, ".button-text", DISPLAY_MEDIUM);
  for (const el of await visible(page, ".button-text")) {
    const fits = await el.evaluate((e) => {
      const range = document.createRange();
      range.selectNodeContents(e);
      return range.getClientRects().length === 1 && e.scrollWidth <= e.clientWidth;
    });
    expect(fits, `"${await el.textContent()}" fits on one line`).toBe(true);
  }
  // Nor may a hover change the cut: the kit has no 600, so a bolder hover would
  // paint the 900 Black.
  for (const el of await visible(page, ".button-text")) {
    await el.hover();
    await expectFamily(page, ".button-text:hover", DISPLAY);
    await expectDisplay(page, ".button-text:hover");
    await expectRendered(page, ".button-text:hover", DISPLAY_MEDIUM);
  }
}

/** Answer the contact form's POST here, so nothing reaches the ingest. */
async function answerContact(page: Page, result: { type: string; status: number; data: string }) {
  await page.route("**/contact", (route) =>
    route.request().method() === "POST" ? route.fulfill({ json: result }) : route.continue(),
  );
}

async function submitContact(page: Page) {
  await page.waitForFunction(() => document.documentElement.hasAttribute("data-hydrated"));
  await page.locator("#name").fill("Ada");
  await page.locator("#email").fill("ada@example.com");
  await page.locator("#phone").fill("000");
  await page.locator("#message").fill("Hello");
  await page.locator("form button[type=submit]").click();
}

// Erik, 19:16Z: "Executive Team" felt cramped in its button. The two home
// buttons share one width with room either side, side by side or stacked,
// and never run off a phone.
async function expectRoomyHomeButtons(page: Page) {
  const boxes = await page.locator("a.button-text").evaluateAll((els) =>
    els
      .filter((el) => (el as HTMLElement).offsetParent)
      .map((el) => el.getBoundingClientRect())
      .map((r) => ({ width: r.width, right: r.right })),
  );
  expect(boxes.length, "two home buttons").toBe(2);
  expect(Math.abs(boxes[0].width - boxes[1].width), "one width for both").toBeLessThan(1);
  const viewport = page.viewportSize()!.width;
  for (const b of boxes) expect(b.right, "on screen").toBeLessThanOrEqual(viewport);
  for (const el of await visible(page, "a.button-text")) {
    const clear = await el.evaluate((e) => {
      const range = document.createRange();
      range.selectNodeContents(e);
      const text = range.getBoundingClientRect();
      const box = e.getBoundingClientRect();
      return Math.min(text.left - box.left, box.right - text.right);
    });
    expect(clear, `room either side of "${await el.textContent()}"`).toBeGreaterThanOrEqual(16);
  }
}

async function expectHeading(page: Page, selector: string) {
  await expectFamily(page, selector, DISPLAY);
  await expectDisplay(page, selector);
  await expectRendered(page, selector, DISPLAY_MEDIUM);
  await expect(page.locator(selector)).toHaveCSS("text-transform", "uppercase");
}

for (const width of [1440, 390]) {
  test.describe(`typography at ${width}px`, () => {
    test.use({ viewport: { width, height: width === 1440 ? 900 : 844 } });

    test("home: body, footer, nav and buttons", async ({ page }) => {
      await open(page, "/");
      await expectSharedType(page);
      await expectButtons(page);
      await expectRoomyHomeButtons(page);
    });

    test("executive team: 'The Team' heading and the Close button", async ({ page }) => {
      await open(page, "/executive-team");
      await expectSharedType(page);
      await expectHeading(page, "main h2");
      // FF Good keeps its own tracking: the team names stay at 0.54px.
      await expectTracking(page, "main .h4", "0.54px");
      await page.locator("button.members").first().click();
      await expectButtons(page);
      const bio = "[data-testid=team-bio] p:not(.h5)";
      await expectFamily(page, bio, BODY);
      await expectTracking(page, bio, "0px");
      await expectRendered(page, bio, REGULAR);
    });

    test("contact: the thank-you message", async ({ page }) => {
      await answerContact(page, { type: "success", status: 200, data: '[{"success":1},true]' });
      await open(page, "/contact");
      await submitContact(page);
      const status = "main p[role=status]";
      await expect(page.locator(status)).toBeVisible();
      await expectFamily(page, status, BODY);
      await expectRendered(page, status, REGULAR);
    });

    test("contact: the error message", async ({ page }) => {
      const data = '[{"error":1},"Something went wrong."]';
      await answerContact(page, { type: "failure", status: 502, data });
      await open(page, "/contact");
      await submitContact(page);
      const alert = "main p[role=alert]";
      await expect(page.locator(alert)).toHaveText("Something went wrong.");
      await expectFamily(page, alert, BODY);
      await expectRendered(page, alert, REGULAR);
    });

    test("contact: 'Contact Us' heading and the submit button", async ({ page }) => {
      await open(page, "/contact");
      // The contact hero's body is empty in Prismic, so the page has no <p>.
      await expectSharedType(page, { paragraphs: false });
      await expectHeading(page, "main h1");
      await expectButtons(page);
      // The form keeps its 600 labels, FF Good's real Medium cut.
      await expectFamily(page, "form label, form input, form textarea", BODY);
      await expectRendered(page, "form label", /^GoodPro-Medium$/);
      // The form's own tracking: 0.54px, or 0.44px under its phone rule.
      await expectTracking(
        page,
        "form label, form input, form textarea",
        width === 1440 ? "0.54px" : "0.44px",
      );
    });
  });
}

// Between the desktop row and the phone stack (the page moves the buttons at
// 1024px), and on the narrowest phones: still one width, roomy and on screen.
for (const width of [1024, 768, 360, 320]) {
  test.describe(`home buttons and page headings at ${width}px`, () => {
    test.use({ viewport: { width, height: 844 } });

    test("one width, with room, on screen", async ({ page }) => {
      await open(page, "/");
      // The nav is Medium at these widths too, not only at 1440 and 390.
      await expectDisplay(page, 'header a:not([href="/"])');
      await expectButtons(page);
      await expectRoomyHomeButtons(page);
    });

    for (const [path, heading] of [
      ["/executive-team", "main h2"],
      ["/contact", "main h1"],
    ] as const) {
      test(`${path}: the heading`, async ({ page }) => {
        await open(page, path);
        await expectHeading(page, heading);
      });
    }
  });
}

test.describe("home buttons at 1440×900", () => {
  test.use({ viewport: { width: 1440, height: 900 } });

  // Erik asked on 08-10 for the home CTAs above the fold. The hero settles
  // after load (the CTAs read 1094px straight after goto), so poll.
  test("stay above the fold in Eurostile Extended", async ({ page }) => {
    await open(page, "/");
    await expect
      .poll(() =>
        page.locator(".button-text").evaluateAll((els) => {
          const bottoms = els
            .filter((el) => (el as HTMLElement).offsetParent)
            .map((el) => el.getBoundingClientRect().bottom);
          return bottoms.length ? Math.max(...bottoms) : Infinity;
        }),
      )
      .toBeLessThanOrEqual(900);
  });
});

// The header is a justify-between row whose logo link can shrink; the wide
// Eurostile nav must leave it room on a phone, and stay on screen itself.
for (const [width, floor] of [
  [390, 140],
  [320, 110],
] as const) {
  test.describe(`header at ${width}px`, () => {
    test.use({ viewport: { width, height: 844 } });

    test(`the logo keeps ${floor}px and the nav stays on screen`, async ({ page }) => {
      await open(page, "/");
      const logo = await page
        .locator("header img")
        .first()
        .evaluate((img) => img.getBoundingClientRect().width);
      expect(logo).toBeGreaterThanOrEqual(floor);
      const { logoRight, links } = await page.evaluate(() => ({
        logoRight: document.querySelector("header img")!.getBoundingClientRect().right,
        links: [...document.querySelectorAll('header a:not([href="/"])')].map((el) => {
          const r = el.getBoundingClientRect();
          return { left: r.left, right: r.right, top: r.top, bottom: r.bottom };
        }),
      }));
      expect(links.length).toBe(2);
      for (const link of links) {
        expect(link.top).toBeGreaterThanOrEqual(0);
        expect(link.bottom).toBeLessThanOrEqual(844);
        expect(link.right).toBeLessThanOrEqual(width);
        // They meet exactly at 320 today; the half pixel is rounding.
        expect(link.left).toBeGreaterThanOrEqual(logoRight - 0.5);
      }
    });
  });
}

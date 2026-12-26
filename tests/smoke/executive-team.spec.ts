import { test, expect, type Page } from "@playwright/test";

const FIXTURE = "/dev/executive-team";
const NAMES = ["Member One", "Member Two", "Member Three", "Member Four Longer Placeholder"];
const PX = 1;

async function openFixture(page: Page, path = FIXTURE) {
  // Not `load`: it waits for fonts, which can outlast a reveal a test must catch.
  await page.goto(path, { waitUntil: "domcontentloaded" });
  await expect(page.getByTestId("team-section")).toHaveAttribute("data-hydrated", "true");
  const members = page.locator("button.members");
  await expect(members).toHaveCount(NAMES.length);
  return members;
}

async function box(page: Page, selector: string) {
  const b = await page.locator(selector).first().boundingBox();
  if (!b) throw new Error(`${selector} has no box`);
  return b;
}

async function expectBioInsideSection(page: Page, lastParagraph: string) {
  const last = page.getByText(lastParagraph);
  await expect(last).toBeVisible();
  const { bioBottom, contentBottom } = await page
    .getByTestId("team-section")
    .evaluate((section, text) => {
      const paragraph = [...section.querySelectorAll("p")].find((p) =>
        p.textContent!.startsWith(text),
      )!;
      const s = section.getBoundingClientRect();
      return {
        bioBottom: paragraph.getBoundingClientRect().bottom,
        contentBottom: s.bottom - parseFloat(getComputedStyle(section).paddingBottom),
      };
    }, lastParagraph);
  expect(bioBottom).toBeLessThanOrEqual(contentBottom + PX);
}

function bioPanel(page: Page) {
  return page.getByTestId("team-bio");
}

async function effectiveOpacity(page: Page, selector: string) {
  return page
    .locator(selector)
    .first()
    .evaluate((el) => {
      let opacity = 1;
      for (let node: Element | null = el; node; node = node.parentElement) {
        opacity *= parseFloat(getComputedStyle(node).opacity);
      }
      return opacity;
    });
}

async function expectBioCoversRow(page: Page) {
  const { alpha, uncovered } = await bioPanel(page).evaluate((panel) => {
    const background = getComputedStyle(panel).backgroundColor;
    const cover = panel.getBoundingClientRect();
    const uncovered = [...document.querySelectorAll("button.members")]
      .map((member) => member.getBoundingClientRect())
      .filter(
        (b) =>
          b.left < cover.left - 1 ||
          b.top < cover.top - 1 ||
          b.right > cover.right + 1 ||
          b.bottom > cover.bottom + 1,
      ).length;
    const context = document.createElement("canvas").getContext("2d")!;
    context.fillStyle = background;
    context.fillRect(0, 0, 1, 1);
    return { alpha: context.getImageData(0, 0, 1, 1).data[3], uncovered };
  });
  expect(alpha).toBe(255);
  expect(uncovered).toBe(0);
}

async function lineOffsets(page: Page, selector: string) {
  return page.locator(selector).evaluateAll((els) =>
    els.map((el) => {
      const range = document.createRange();
      range.selectNodeContents(el);
      const left = el.closest("button")!.getBoundingClientRect().left;
      return [...range.getClientRects()].map((line) => Math.round(line.left - left));
    }),
  );
}

async function expectLinesFromLeftEdge(page: Page, selector: string) {
  const offsets = await lineOffsets(page, selector);
  expect(offsets.length).toBeGreaterThan(0);
  expect(Math.max(...offsets.map((lines) => lines.length))).toBeGreaterThan(1);
  for (const lines of offsets) for (const offset of lines) expect(offset).toBeLessThanOrEqual(PX);
}

for (const width of [1440, 1024]) {
  test.describe(`Executive Team at ${width}px`, () => {
    test.use({ viewport: { width, height: 900 } });

    test("the four members fill one row, from its left edge to its right edge", async ({
      page,
    }) => {
      const members = await openFixture(page);
      await expect(bioPanel(page)).toHaveCSS("opacity", "0");
      const row = await box(page, "#team-top >> xpath=..");
      const boxes = [];
      for (let i = 0; i < NAMES.length; i++) boxes.push((await members.nth(i).boundingBox())!);

      for (const b of boxes) expect(Math.abs(b.y - boxes[0].y)).toBeLessThanOrEqual(PX);
      expect(Math.abs(boxes[0].x - row.x)).toBeLessThanOrEqual(PX);
      const last = boxes[boxes.length - 1];
      expect(Math.abs(last.x + last.width - (row.x + row.width))).toBeLessThanOrEqual(PX);
      for (const b of boxes) expect(Math.abs(b.width - boxes[0].width)).toBeLessThanOrEqual(PX);
    });

    test("each member opens their own bio beside their headshot, and Close returns to the row", async ({
      page,
    }) => {
      const members = await openFixture(page);
      for (const [i, name] of NAMES.entries()) {
        await members.nth(i).click();
        await expect(page.getByText(`${name} bio.`)).toBeVisible();
        await expect(bioPanel(page)).toHaveCSS("opacity", "1");
        await expect(page.locator("#team-top .h4")).toHaveText(name);
        await expect(page.locator("#team-top img")).toHaveAttribute("alt", name);
        await expect.poll(() => effectiveOpacity(page, "#team-top img")).toBe(1);
        await expect.poll(() => effectiveOpacity(page, `p:has-text("${name} bio.")`)).toBe(1);
        await expectBioCoversRow(page);
        for (const other of NAMES.filter((n) => n !== name)) {
          await expect(page.getByText(`${other} bio.`)).toHaveCount(0);
        }

        const selected = await box(page, "#team-top button");
        const firstColumn = await members.first().boundingBox();
        expect(Math.abs(selected.x - firstColumn!.x)).toBeLessThanOrEqual(PX);
        expect(Math.abs(selected.width - firstColumn!.width)).toBeLessThanOrEqual(PX);
        const bio = await page.getByText(`${name} bio.`).boundingBox();
        expect(bio!.x).toBeGreaterThan(selected.x + selected.width);
        expect(bio!.y).toBeGreaterThanOrEqual(selected.y);
        expect(bio!.y).toBeLessThan(selected.y + selected.height);

        await page.locator("#team-top button").click();
        await expect(page.getByText(`${name} bio.`)).toHaveCount(0);
        await expect(bioPanel(page)).toHaveCSS("opacity", "0");
      }
    });

    test("names and titles start at the column's left edge, even when a name wraps", async ({
      page,
    }) => {
      const members = await openFixture(page);
      await expectLinesFromLeftEdge(page, "button.members .h4, button.members .h5");
      await members.nth(3).click();
      await expect(page.locator("#team-top .h4")).toHaveText(NAMES[3]);
      await expectLinesFromLeftEdge(page, "#team-top .h4, #team-top .h5");
    });

    test("a double-click on the first member leaves their bio open", async ({ page }) => {
      const members = await openFixture(page);
      await members.first().dblclick();
      await page.waitForTimeout(500);
      await expect(page.getByText(`${NAMES[0]} bio.`)).toBeVisible();
      await expect(page.locator("#team-top .h4")).toHaveText(NAMES[0]);
    });

    test.describe("with motion allowed", () => {
      // The case is a click landing DURING the card's fade-out. The fade comes
      // from $lib/transitions, which (rightly) skips it under the reduced
      // motion the shared config forces, so this test asks for motion.
      test.use({ contextOptions: { reducedMotion: "no-preference" } });

      test("the first member answers a click straight after Close", async ({ page }) => {
        const members = await openFixture(page);
        const first = (await members.first().boundingBox())!;
        const x = first.x + first.width / 2;
        const y = first.y + first.height / 2;
        await members.nth(2).click();
        await expect(page.getByText(`${NAMES[2]} bio.`)).toBeVisible();
        // Close only once the open card has finished fading in, as a visitor
        // sees it: toBeVisible() above passes at opacity 0. Svelte runs the
        // card's fade-out from wherever its fade-in stands; a Close before the
        // fade-in starts gives a zero-length fade-out, and since svelte 5.59.2
        // (sveltejs/svelte#19444) that removes the card one async step sooner,
        // before the read below. `cardStillFading` means the closing card is
        // still mounted (and inert), which is what the click must get past.
        await expect(page.locator("#team-top button")).toHaveCSS("opacity", "1");
        const duringFade = await page.evaluate(
          async ([px, py]) => {
            document.querySelector<HTMLButtonElement>("#team-top button")!.click();
            await new Promise((resolve) => setTimeout(resolve, 0));
            return {
              cardStillFading: !!document.querySelector("#team-top button"),
              hitsMember: !!document.elementFromPoint(px, py)?.closest("button.members"),
            };
          },
          [x, y],
        );
        expect(duringFade).toEqual({ cardStillFading: true, hitsMember: true });
        await page.mouse.click(x, y);
        await expect(page.getByText(`${NAMES[0]} bio.`)).toBeVisible();
      });
    });

    test("a member under the open bio does not take the click", async ({ page }) => {
      const members = await openFixture(page);
      const third = (await members.nth(2).boundingBox())!;
      await members.first().click();
      await expect(bioPanel(page)).toHaveCSS("opacity", "1");
      await page.mouse.click(third.x + third.width / 2, third.y + third.height / 2);
      await page.waitForTimeout(400);
      await expect(page.locator("#team-top .h4")).toHaveText(NAMES[0]);
      await expect(page.getByText(`${NAMES[0]} bio.`)).toBeVisible();
    });

    test("a double-click on the open card closes it without opening the first member", async ({
      page,
    }) => {
      const members = await openFixture(page);
      await members.nth(2).click();
      await expect(bioPanel(page)).toHaveCSS("opacity", "1");
      await page.locator("#team-top button").dblclick();
      await page.waitForTimeout(500);
      await expect(bioPanel(page)).toHaveCSS("opacity", "0");
      await expect(page.getByText(`${NAMES[0]} bio.`)).toHaveCount(0);
    });

    test("the open card's name sits where the first member's name does", async ({ page }) => {
      const members = await openFixture(page);
      const memberName = (await members.first().locator(".h4").boundingBox())!;
      await members.nth(2).click();
      await expect(page.locator("#team-top .h4")).toHaveText(NAMES[2]);
      const cardName = await box(page, "#team-top .h4");
      expect(Math.abs(cardName.y - memberName.y)).toBeLessThanOrEqual(PX);
      expect(Math.abs(cardName.x - memberName.x)).toBeLessThanOrEqual(PX);
    });

    test("the longest bio stays inside the section instead of running into the footer", async ({
      page,
    }) => {
      const members = await openFixture(page);
      await members.nth(3).click();
      await expectBioInsideSection(page, "Member Four Longer Placeholder paragraph 5.");
    });
  });
}

for (const width of [768, 390]) {
  test.describe(`Executive Team at ${width}px`, () => {
    test.use({ viewport: { width, height: 844 } });

    test("the members stack, one per line, full width", async ({ page }) => {
      const members = await openFixture(page);
      const row = await box(page, "#team-top >> xpath=..");
      let previousBottom = -Infinity;
      for (let i = 0; i < NAMES.length; i++) {
        const b = (await members.nth(i).boundingBox())!;
        expect(Math.abs(b.x - row.x)).toBeLessThanOrEqual(PX);
        expect(Math.abs(b.width - row.width)).toBeLessThanOrEqual(PX);
        expect(b.y).toBeGreaterThanOrEqual(previousBottom);
        previousBottom = b.y + b.height;
      }
    });

    test("the 4th member opens their bio and Close puts it away", async ({ page }) => {
      const members = await openFixture(page);
      await expect(bioPanel(page)).toHaveCSS("opacity", "0");
      await members.nth(3).click();
      await expect(page.getByText("Member Four Longer Placeholder bio.")).toBeVisible();
      await expect(bioPanel(page)).toHaveCSS("opacity", "1");
      await expect
        .poll(() => effectiveOpacity(page, 'p:has-text("Member Four Longer Placeholder bio.")'))
        .toBe(1);
      await expectBioCoversRow(page);
      await expectBioInsideSection(page, "Member Four Longer Placeholder paragraph 5.");
      await page.getByRole("button", { name: "Close", exact: true }).click();
      await expect(page.getByText("Member Four Longer Placeholder bio.")).toHaveCount(0);
      await expect(bioPanel(page)).toHaveCSS("opacity", "0");
    });
  });
}

// The live page reveals each card on scroll; the fixture above has that off.
// `?reveal` turns it on, and every click here lands before the reveal is done.
for (const viewport of [
  { width: 1440, height: 900 },
  { width: 390, height: 844 },
]) {
  test.describe(`a card clicked while it is still revealing (${viewport.width}px)`, () => {
    test.use({ viewport, contextOptions: { reducedMotion: "no-preference" } });

    const revealing = (page: Page, i: number) =>
      page
        .locator("button.members > span")
        .nth(i)
        .evaluate((el) => Number(getComputedStyle(el).opacity));

    const close = (page: Page) =>
      page
        .locator("#team-top button, [data-testid=team-bio] button.button-text")
        .locator("visible=true")
        .click();

    async function expectOpen(page: Page, name: string) {
      await expect(page.getByText(`${name} bio.`)).toBeVisible();
      await expect(bioPanel(page)).toHaveCSS("opacity", "1");
      await expect.poll(() => effectiveOpacity(page, `p:has-text("${name} bio.")`)).toBe(1);
      for (const other of NAMES.filter((n) => n !== name)) {
        await expect(page.getByText(`${other} bio.`)).toHaveCount(0);
      }
    }

    test("a click opens that member, Close returns, and the card still finishes", async ({
      page,
    }) => {
      const members = await openFixture(page, `${FIXTURE}?reveal`);
      expect(await revealing(page, 0), "clicked before the reveal is done").toBeLessThan(1);
      await members.first().click();
      await expectOpen(page, NAMES[0]);
      await close(page);
      await expect(page.getByText(`${NAMES[0]} bio.`)).toHaveCount(0);
      await expect(bioPanel(page)).toHaveCSS("opacity", "0");
      await expect.poll(() => revealing(page, 0), { timeout: 8_000 }).toBe(1);
    });

    test("a double-click leaves the bio open", async ({ page }) => {
      const members = await openFixture(page, `${FIXTURE}?reveal`);
      expect(await revealing(page, 0), "clicked before the reveal is done").toBeLessThan(1);
      await members.first().dblclick();
      await page.waitForTimeout(500);
      await expectOpen(page, NAMES[0]);
    });

    test("the keyboard opens the last card before it has revealed", async ({ page }) => {
      const members = await openFixture(page, `${FIXTURE}?reveal`);
      await members.last().focus();
      expect(await revealing(page, 3), "opened before the reveal is done").toBeLessThan(1);
      await page.keyboard.press("Enter");
      await expectOpen(page, NAMES[3]);
    });
  });
}

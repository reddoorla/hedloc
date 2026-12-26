import { expect, test, type Page } from "@playwright/test";

// THE SCROLL REVEAL'S HIDDEN STATE BELONGS TO THE FIRST PAINT.
//
// animateIn can only hide its targets from JS at hydration, which is 150-850ms
// after the browser has already painted them: content arrived in final
// position, sat there, then dropped and vanished before floating back — a page
// that looks like it is breaking. The fix is a CSS hidden state that
// server-rendered markup carries (`[data-reveal]`), so the element is hidden
// BEFORE the first paint and animateIn's inline write is a no-op re-write.
//
// The price of that fix is that pre-hidden content depends on JS to ever
// appear. These three tests are the bill:
//
//   - the server actually ships a hidden target (without this the other two
//     can pass on a page that has no reveal at all);
//   - with scripting OFF it is fully visible (app.html's <noscript> escape);
//   - with scripting ON it is hidden on the first painted frame and ends
//     visible, with no visible→hidden flash in between.
//
// EVERY test here must set `reducedMotion: "no-preference"`. The shared
// Playwright config (@reddoorla/maintenance/configs/playwright-a11y) forces
// `reduce` on every context, and the hidden state is gated on no-preference —
// so a spec that inherits the default measures a page where the CSS never
// applies and passes no matter what the template ships.
const FIXTURE = "/dev/animate-in";

/** Per-frame opacity of the first server-hidden reveal target, sampled from
 *  before the first script the page ships.
 *
 *  The element reference is captured once and held: animateIn REMOVES
 *  `data-reveal` the moment it reveals, so re-querying each frame would stop
 *  tracking exactly when the interesting part happens. */
async function traceFirstRevealTarget(page: Page) {
  await page.addInitScript(() => {
    const w = window as unknown as { __trace: number[] };
    w.__trace = [];
    let held: Element | null = null;
    const t0 = performance.now();
    const tick = () => {
      held ??= document.querySelector("[data-reveal]");
      if (held) w.__trace.push(Number(getComputedStyle(held).opacity));
      // 10s, not reddoor-starter's 4s: a passing run takes ~3.5s (hydration,
      // then a 2400ms reveal plus its stagger), so a slow dev-server load
      // stopped the trace short of opacity 1 and failed as "never completed".
      if (performance.now() - t0 < 10_000) requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
}

test("the server ships a hidden reveal target in the markup", async ({ page }) => {
  // Asserted on the SSR bytes, not the hydrated DOM: the whole point is that
  // the attribute is in the response, not added by the client.
  const html = await (await page.request.get(FIXTURE)).text();
  expect(
    // The attribute on an element, not the bare word: app.html's <noscript>
    // style names `[data-reveal]` on every page, so counting the word (as
    // reddoor-starter's version does) passes on a page with no target at all.
    (html.match(/<[a-z][^>]*\sdata-reveal[\s=>]/g) ?? []).length,
    `${FIXTURE} server-renders at least one hidden reveal target`,
  ).toBeGreaterThan(0);
});

test(
  "with scripting off, the same markup paints at full opacity",
  { tag: "@smoke" },
  async ({ browser }) => {
    // A browser that will never run the reveal must never be shown less content
    // than a crawler reading the SSR HTML gets. The whole hidden state is gated
    // on the <noscript> style in app.html; without it this content is stranded
    // at opacity 0 forever.
    const context = await browser.newContext({
      javaScriptEnabled: false,
      reducedMotion: "no-preference",
    });
    try {
      const page = await context.newPage();
      await page.goto(FIXTURE, { waitUntil: "domcontentloaded" });

      const states = await page.evaluate(() =>
        Array.from(document.querySelectorAll("[data-reveal]")).map((el) => {
          const cs = getComputedStyle(el);
          return { opacity: cs.opacity, transform: cs.transform };
        }),
      );

      // Non-vacuity guard: with no subject, "every subject is visible" is true
      // and says nothing.
      expect(states.length, "the page ships data-reveal markup").toBeGreaterThan(0);
      for (const s of states) {
        expect(s.opacity, "scripting off: opacity").toBe("1");
        expect(s.transform, "scripting off: transform").toBe("none");
      }
    } finally {
      await context.close();
    }
  },
);

test(
  "with scripting off, /executive-team paints its reveals and images in full",
  { tag: "@smoke" },
  async ({ browser }) => {
    // `.progressive-img` is blurred by CSS and only JS (Img.svelte) ever
    // unblurs it, so without the <noscript> release every headshot stayed at
    // blur(40px) forever on a page that showed them sharp before the port.
    const context = await browser.newContext({
      javaScriptEnabled: false,
      reducedMotion: "no-preference",
    });
    try {
      const page = await context.newPage();
      await page.goto("/executive-team", { waitUntil: "domcontentloaded" });
      // The page's revealed blocks ship data-reveal from the server too.
      const reveals = await page.evaluate(() =>
        Array.from(document.querySelectorAll("[data-reveal]")).map(
          (el) => getComputedStyle(el).opacity,
        ),
      );
      expect(reveals.length, "the page ships data-reveal markup").toBeGreaterThan(0);
      for (const o of reveals) expect(o, "scripting off: opacity").toBe("1");
      const filters = await page.evaluate(() =>
        Array.from(document.querySelectorAll(".progressive-img")).map(
          (el) => getComputedStyle(el).filter,
        ),
      );
      expect(filters.length, "the page ships blur-up images").toBeGreaterThan(0);
      for (const f of filters) expect(f, "scripting off: filter").toBe("none");
    } finally {
      await context.close();
    }
  },
);

test("with scripting on, it is hidden on the first frame and never flashes", async ({
  browser,
}) => {
  const context = await browser.newContext({ reducedMotion: "no-preference" });
  try {
    const page = await context.newPage();
    await traceFirstRevealTarget(page);
    await page.goto(FIXTURE, { waitUntil: "load" });

    await expect
      .poll(
        () =>
          page.evaluate(() => {
            const t = (window as unknown as { __trace: number[] }).__trace;
            return t.length > 5 && t[t.length - 1] === 1;
          }),
        { timeout: 15_000, message: `${FIXTURE}: the reveal never completed` },
      )
      .toBe(true);

    const trace: number[] = await page.evaluate(
      () => (window as unknown as { __trace: number[] }).__trace,
    );

    // Hidden from the very first frame the element exists in — this is the
    // assertion that the CSS hidden state is genuinely in force in the browser,
    // and not merely present in the source file.
    expect(trace[0], "first painted frame").toBe(0);
    // And never the other way round: no visible frame with a hidden frame after
    // it. That single assertion IS the "content paints, then vanishes" bug.
    const flashAt = trace.findIndex((o, i) => i > 0 && trace[i - 1]! > 0.5 && o < 0.5);
    expect(
      flashAt,
      `opacity went ${trace[flashAt - 1]} → ${trace[flashAt]} at frame ${flashAt}`,
    ).toBe(-1);
    expect(trace[trace.length - 1], "ends visible").toBe(1);
  } finally {
    await context.close();
  }
});

// Scripting ON, but the app never runs: a blocked or failed bundle. <noscript>
// does not apply, and no JS will ever lift the hidden state or the blur (#66).
test.describe("with scripting on and no working bundle", () => {
  test.use({ contextOptions: { reducedMotion: "no-preference" } });

  /** The lowest opacity on any reveal target, and whether any image is blurred. */
  const shown = (page: Page) =>
    page.evaluate(() => ({
      reveals: [...document.querySelectorAll("[data-reveal]")].map(
        (el) => getComputedStyle(el).opacity,
      ),
      filters: [...document.querySelectorAll(".progressive-img")].map(
        (el) => getComputedStyle(el).filter,
      ),
    }));

  const inFull = ({ reveals, filters }: Awaited<ReturnType<typeof shown>>) =>
    reveals.length > 0 &&
    filters.length > 0 &&
    reveals.every((o) => o === "1") &&
    filters.every((f) => f === "none" || f === "blur(0px)");

  for (const path of ["/", "/executive-team"]) {
    test(`${path} shows its content anyway`, async ({ page }) => {
      await page.route("**/*", (route) =>
        route.request().resourceType() === "script" ? route.abort() : route.continue(),
      );
      await page.goto(path, { waitUntil: "domcontentloaded" });
      expect(inFull(await shown(page)), "hidden at first").toBe(false);
      await expect.poll(async () => inFull(await shown(page)), { timeout: 12_000 }).toBe(true);
    });
  }

  for (const path of ["/", "/executive-team"]) {
    test(`${path}: a bundle that arrives after the content was shown does not hide it again`, async ({
      page,
    }) => {
      let release = () => {};
      const held = new Promise<void>((resolve) => (release = resolve));
      await page.route("**/*", async (route) => {
        if (route.request().resourceType() === "script") await held;
        await route.continue();
      });
      await page.goto(path, { waitUntil: "commit" });
      await expect.poll(async () => inFull(await shown(page)), { timeout: 12_000 }).toBe(true);

      await page.evaluate(() => {
        const w = window as unknown as { __lowest: number; __blurred: number };
        w.__lowest = 1;
        w.__blurred = 0;
        // Asked afresh each frame, because `/` replaces its blocks as it
        // hydrates, and kept, because animateIn drops the attribute.
        const blocks = new Set<Element>();
        const tick = () => {
          for (const el of document.querySelectorAll("[data-reveal]")) blocks.add(el);
          for (const el of [...blocks].filter((b) => b.isConnected)) {
            w.__lowest = Math.min(w.__lowest, Number(getComputedStyle(el).opacity));
          }
          for (const el of document.querySelectorAll(".progressive-img")) {
            const blur = /blur\(([\d.]+)px\)/.exec(getComputedStyle(el).filter)?.[1];
            w.__blurred = Math.max(w.__blurred, Number(blur ?? 0));
          }
          requestAnimationFrame(tick);
        };
        requestAnimationFrame(tick);
      });
      release();
      await page.waitForFunction(() => document.documentElement.hasAttribute("data-hydrated"));
      await page.waitForTimeout(3_000);
      const seen = await page.evaluate(() => {
        const w = window as unknown as { __lowest: number; __blurred: number };
        return { lowest: w.__lowest, blurred: w.__blurred };
      });
      expect(seen).toEqual({ lowest: 1, blurred: 0 });
    });
  }
});

test.describe("with a working bundle", () => {
  test.use({ contextOptions: { reducedMotion: "no-preference" } });

  test("a working bundle keeps the reveal: below the fold still waits for the reader", async ({
    page,
  }) => {
    await page.goto("/");
    await page.waitForFunction(() => document.documentElement.hasAttribute("data-hydrated"));
    // Past the 5s + 600ms at which the fallback would have shown everything.
    await page.waitForTimeout(6_500);
    const tile = page.locator("[data-reveal-tile]").last();
    expect(await tile.evaluate((el) => getComputedStyle(el).opacity)).toBe("0");
  });
});

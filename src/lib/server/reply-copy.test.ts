// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { RequestEvent } from "@sveltejs/kit";

vi.mock("$env/dynamic/private", () => ({
  env: { FORMS_INGEST_URL: "https://ingest.test/api/forms", FORMS_INGEST_TOKEN: "t" },
}));

import { actions } from "../../routes/[[preview=preview]]/contact/+page.server";
import { createClient } from "$lib/prismicio";
import { replyCopyFor } from "./reply-copy";

const isPrismic = (input: RequestInfo | URL) =>
  String(input instanceof Request ? input.url : input).includes("prismic.io");

const json = (body: unknown) =>
  new Response(JSON.stringify(body), { headers: { "content-type": "application/json" } });

/** The repository endpoint's answer, as far as a query needs it. */
const MASTER = { refs: [{ id: "master", ref: "r", isMasterRef: true }], types: {} };

/** A contact submission as the action receives it. */
function submission(fetch: typeof globalThis.fetch) {
  const form = new FormData();
  form.set("name", "Ada");
  form.set("email", "ada@example.com");
  form.set("phone", "000");
  form.set("message", "Hello");
  form.set("ts", String(Date.now() - 60_000));
  const url = new URL("https://hedloc.test/contact");
  return {
    request: new Request(url, { method: "POST", body: form }),
    url,
    fetch,
    getClientAddress: () => "127.0.0.1",
  } as unknown as RequestEvent;
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
});
afterEach(() => {
  vi.useRealTimers();
});

describe("a Prismic call that hangs while the reply copy is looked up (#88)", () => {
  it("still posts the submission to the ingest", async () => {
    const posted: string[] = [];
    const fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      if (isPrismic(input)) return new Promise<Response>(() => {});
      posted.push(String(init?.body));
      return json({ ok: true, id: "1" });
    }) as unknown as typeof globalThis.fetch;

    const run = (actions as Record<string, (e: RequestEvent) => unknown>).default(
      submission(fetch),
    ) as Promise<unknown>;
    await vi.waitFor(() => expect(fetch).toHaveBeenCalled());
    expect(posted, "waiting on Prismic").toHaveLength(0);

    // Netlify stops the function at 10s, and the ingest call needs its share.
    await vi.advanceTimersByTimeAsync(3000);
    expect(await run).toMatchObject({ success: true });
    expect(posted).toHaveLength(1);
    expect(JSON.parse(posted[0])).toMatchObject({ email: "ada@example.com", message: "Hello" });
  });

  // Prismic's client shares an in-flight request per URL across the process, so
  // a hung lookup could hold up every later read in a warm function.
  it("does not hold up the next read, and ends the hung request", async () => {
    let signal: AbortSignal | null | undefined;
    const hung = vi.fn((_: RequestInfo | URL, init?: RequestInit) => {
      signal = init?.signal;
      return new Promise<Response>(() => {});
    }) as unknown as typeof globalThis.fetch;
    const looked = replyCopyFor(submission(hung), "contact");
    await vi.advanceTimersByTimeAsync(3000);
    expect(await looked).toBeUndefined();
    expect(signal?.aborted, "the hung request is ended").toBe(true);

    let read = false;
    void createClient({ fetch: (async () => json(MASTER)) as unknown as typeof globalThis.fetch })
      .getMasterRef()
      .then(() => (read = true));
    await vi.advanceTimersByTimeAsync(1000);
    expect(read, "the next read answers").toBe(true);
  });
});

describe("a Prismic that answers", () => {
  it("returns the authored copy and leaves no timer running", async () => {
    const fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input instanceof Request ? input.url : input);
      if (url.includes("/documents/search")) {
        return json({
          results: [
            {
              id: "a",
              type: "form_replies",
              data: { replies: [{ form_type: "contact", subject: "We have your message" }] },
            },
          ],
          total_pages: 1,
        });
      }
      return json(MASTER);
    }) as unknown as typeof globalThis.fetch;

    const looked = replyCopyFor(submission(fetch), "contact");
    // Prismic's client spaces its calls with timers of its own.
    await vi.advanceTimersByTimeAsync(1000);
    expect(await looked).toMatchObject({ subject: "We have your message" });
    expect(vi.getTimerCount()).toBe(0);
  });
});

import { createClient } from "$lib/prismicio";
import { resolveReplyCopy } from "@reddoorla/maintenance/forms/prismic";
import type { RequestEvent } from "@sveltejs/kit";

const REPLY_COPY_LIMIT_MS = 2000;

/**
 * Confirmation-email copy for one submission, read from Prismic on the server.
 *
 * Nothing is taken from the request. The form type is fixed by the action, and
 * the copy is looked up in the client's own CMS — so no text a visitor supplies
 * can reach an outbound email. That matters because the autoresponder mails a
 * submitter-supplied address; submitter-authored body copy would turn the
 * sending domain into a phishing relay.
 *
 * `resolveReplyCopy` swallows CMS errors and answers undefined, the caller then
 * omits `_reply`, and the shared package sends its own per-form-type default. A
 * Prismic error costs a tailored confirmation, never the submission. A Prismic
 * call that HANGS costs the same: the lookup is given REPLY_COPY_LIMIT_MS, then
 * dropped, because the caller awaits it before it posts the lead, and a function
 * that times out here loses the lead (reddoorla/hedloc#88).
 *
 * Returns undefined until the `form_replies` type exists in Hedloc's Prismic
 * (pushed by prismic-models.yml on merge) AND a `form replies` document is
 * published. Ported from reddoor-starter; the limit and these comments differ.
 */
export async function replyCopyFor(event: RequestEvent, formType: string) {
  // The signal does two jobs. It ends a hung request, and it keeps this lookup's
  // requests apart from everyone else's: Prismic's client shares one in-flight
  // request per URL and signal across the whole process, so without a signal of
  // its own a hung call would also hold every later read in a warm function,
  // this page's own load included.
  const lookup = new AbortController();
  const client = createClient({
    fetch: event.fetch,
    fetchOptions: { signal: lookup.signal },
  });
  // Hedloc's `createClient` is untyped JS, so these casts are not needed here
  // today; they are kept so this file stays the starter's, whose typed client
  // has a closed document-type union that `form_replies` may be absent from.
  // Safe because the resolver treats a missing document exactly as it treats an
  // unwritten one: nothing authored, fall back.
  const reader = {
    getSingle: (type: string) => client.getSingle(type as never),
    getByUID: (type: string, uid: string) => client.getByUID(type as never, uid),
  };
  // A race as well as the signal: Prismic's client sleeps between retries on a
  // 429, and a signal does not cut that sleep short.
  let timer: ReturnType<typeof setTimeout> | undefined;
  const limit = new Promise<undefined>((resolve) => {
    timer = setTimeout(() => {
      lookup.abort();
      resolve(undefined);
    }, REPLY_COPY_LIMIT_MS);
  });
  try {
    return await Promise.race([resolveReplyCopy(reader, { formType }), limit]);
  } finally {
    clearTimeout(timer);
  }
}

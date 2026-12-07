<script lang="ts">
  import { enhance } from "$app/forms";
  import { env } from "$env/dynamic/public";
  import { loadTurnstile } from "$lib/turnstile";
  import ContentWidth from "$lib/components/ContentWidth/ContentWidth.svelte";
  import ScreenWidthImage from "$lib/components/ScreenWidth/ScreenWidthImage.svelte";

  // `data` carries the Prismic hero + a per-request `formTs` for the bot timing
  // screen; `form` is the ingest action result ({ success } | { error }).
  let { data, form } = $props();

  // Resolved server-side from the `contact` single (see +page.server.ts), which
  // owns this page's hero independently of the About page.
  let hero = $derived(data.hero);

  let submitting = $state(false);

  // Optional Cloudflare Turnstile — dark until PUBLIC_TURNSTILE_SITE_KEY is set;
  // rendered explicitly (works on full load + SPA nav). createIngestAction reads
  // the injected cf-turnstile-response input and forwards it for central verify.
  const turnstileSiteKey = env.PUBLIC_TURNSTILE_SITE_KEY?.trim();
  let turnstileEl = $state<HTMLDivElement>();

  $effect(() => {
    const el = turnstileEl;
    if (!turnstileSiteKey || !el) return;
    let widgetId: string | undefined;
    let cancelled = false;
    loadTurnstile()
      .then((turnstile) => {
        if (cancelled || !el.isConnected) return;
        widgetId = turnstile.render(el, { sitekey: turnstileSiteKey });
      })
      .catch((err) => {
        console.warn("[turnstile] widget did not render:", err);
      });
    return () => {
      cancelled = true;
      if (widgetId !== undefined) {
        try {
          window.turnstile?.remove(widgetId);
        } catch {
          // already torn down (e.g. by navigation)
        }
      }
    };
  });
</script>

<ScreenWidthImage
  darken
  flip
  field={hero.image}
  heightClass="h-[55vh] min-h-[420px]"
  anchor={75}
  class="flex flex-col items-start justify-end pt-12 pb-25 gap-6"
>
  <h1 class="heading-display text-white max-w-screen-lg">{hero.header}</h1>
  {#if hero.body}
    <div class="max-w-screen-lg text-white whitespace-pre-line flex flex-col gap-2">
      <p>{hero.body}</p>
    </div>
  {/if}
</ScreenWidthImage>
<section class="bg-dark py-24" id="contact">
  <ContentWidth>
    {#if form?.success}
      <p role="status" class="w-full border border-gold rounded-xs p-6 text-white">
        Thanks — your message is on its way. We'll be in touch soon.
      </p>
    {:else}
      <!--
        Posts to the central reddoor fleet ingest via createIngestAction (see
        +page.server.ts); the recipient is configured per-site in Airtable and the
        email is sent by the dashboard's Resend integration. Spam is screened by
        the hidden honeypot + a fill-timing token — no Netlify Forms / CAPTCHA.
      -->
      <form
        class="w-full flex flex-col text-white gap-8 lg:gap-10"
        method="POST"
        use:enhance={() => {
          submitting = true;
          return async ({ update }) => {
            await update();
            submitting = false;
          };
        }}
      >
        {#if form?.error}
          <p role="alert" class="w-full border border-red-500 rounded-xs p-4 text-red-400">
            {form.error}
          </p>
        {/if}

        <!-- Anti-bot: per-request timing token + a hidden honeypot. -->
        <input type="hidden" name="ts" value={data.formTs} />
        <input
          type="text"
          name="bot-field"
          tabindex="-1"
          autocomplete="off"
          aria-hidden="true"
          class="hidden"
        />

        <div class="w-full flex flex-col lg:flex-row lg:items-center">
          <label for="name" class="text-gold lg:w-1/12">Name*</label>
          <input
            id="name"
            class="lg:w-11/12 border-[0.5px] rounded-xs normal-case text-white border-gold bg-transparent h-12 px-6"
            name="name"
            autocomplete="name"
            type="text"
            placeholder="First and Last Name"
            required
          />
        </div>

        <div class="w-full flex flex-col lg:flex-row lg:items-center justify-start">
          <label for="email" class="text-gold lg:w-1/12">Email*</label>
          <input
            id="email"
            class="lg:w-4/12 border-[0.5px] rounded-xs normal-case text-white border-gold bg-transparent h-12 px-6"
            name="email"
            autocomplete="email"
            type="email"
            placeholder="Email Address"
            required
          />
          <div class="w-0 h-8 lg:h-0 lg:w-1/6"></div>
          <label for="phone" class="text-gold lg:w-1/12">Phone*</label>
          <input
            id="phone"
            class="lg:w-4/12 border-[0.5px] rounded-xs normal-case text-white border-gold bg-transparent h-12 px-6"
            name="phone"
            autocomplete="tel"
            type="tel"
            placeholder="(000)-000-0000"
            required
          />
        </div>

        <div class="w-full flex flex-col lg:flex-row">
          <label for="message" class="text-gold lg:w-1/12">Message*</label>
          <textarea
            id="message"
            class="lg:w-11/12 border-[0.5px] rounded-xs normal-case text-white border-gold bg-transparent h-56 px-6 pt-2"
            name="message"
            placeholder="Write your message."
            required></textarea>
        </div>

        {#if turnstileSiteKey}
          <!-- Cloudflare Turnstile mount point; the effect renders it explicitly and
               injects a hidden cf-turnstile-response input that createIngestAction forwards. -->
          <div class="cf-turnstile" bind:this={turnstileEl}></div>
        {/if}

        <div class="w-full flex justify-end">
          <button
            type="submit"
            disabled={submitting}
            class="mt-8 button-text bump w-36 h-9 border border-white text-white hover:bg-white active:bg-dark active:text-white hover:text-dark flex items-center justify-center disabled:opacity-60"
          >
            {submitting ? "Sending…" : "Submit"}
          </button>
        </div>
      </form>
    {/if}
  </ContentWidth>
</section>

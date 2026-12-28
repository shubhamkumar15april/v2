/** One included part of a page: its body, or null when the caller may not read it or it failed. */
export interface PagePart {
  key: string;
  body: unknown;
  failed: boolean;
}

/**
 * A page's answer with its included parts, which are read one after the other. `stream` sends each as soon as it is
 * read, so the page shows its figures while the slower parts are still on their way.
 *
 * It is ordinary JSON, the same as `whole`, with a line break after the page's own fields and after every part:
 *
 *   {"checkInsToday":4,…,"included":{
 *   "insights":{…},
 *   "classes":{…},
 *   "unavailable":[]}}
 *
 * JSON text has no line breaks of its own, so a client can read it line by line (shared/api/page-parts.ts) or wait for
 * all of it. Mirrored by `PageInParts` in .NET.
 */
export class PageInParts {
  constructor(
    private readonly page: object,
    private readonly parts: AsyncIterable<PagePart>,
  ) {}

  async whole(): Promise<object> {
    const included: Record<string, unknown> = {};
    const unavailable: string[] = [];
    for await (const { key, body, failed } of this.parts) {
      included[key] = body;
      if (failed) unavailable.push(key);
    }
    return { ...this.page, included: { ...included, unavailable } };
  }

  /** `sent` settles once the last part is out, or the reader has gone; it never rejects. */
  stream(): { body: ReadableStream<Uint8Array>; sent: Promise<void> } {
    const { page, parts } = this;
    const encoder = new TextEncoder();
    let gone = false;
    let finish = () => {};
    const sent = new Promise<void>((resolve) => {
      finish = resolve;
    });
    const body = new ReadableStream<Uint8Array>({
      async start(controller) {
        const send = (text: string) => controller.enqueue(encoder.encode(text));
        try {
          send(`${JSON.stringify(page).slice(0, -1)},"included":{\n`);
          const unavailable: string[] = [];
          for await (const { key, body: part, failed } of parts) {
            // Nobody is reading any more: the parts still to come are not read from the database.
            if (gone) return;
            if (failed) unavailable.push(key);
            send(`${JSON.stringify(key)}:${JSON.stringify(part ?? null)},\n`);
          }
          if (gone) return;
          send(`"unavailable":${JSON.stringify(unavailable)}}}`);
          controller.close();
        } catch (error) {
          // The answer has begun, so it can only be cut off; the client then asks for what it is missing.
          if (!gone) controller.error(error);
        } finally {
          finish();
        }
      },
      cancel() {
        gone = true;
      },
    });
    return { body, sent };
  }
}

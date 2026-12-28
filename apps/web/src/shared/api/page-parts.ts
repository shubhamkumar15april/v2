// Reads a page's answer while it is still arriving. The server sends the reads behind the app start and the gym desk
// part by part (server/api/page-stream.ts): ordinary JSON with a line break after the page's own fields and after every
// included part. An answer that comes in one piece reads the same way, only without steps in between.

/** How the first line of an answer in parts ends. */
const OPENS_PARTS = '"included":{';

interface InParts {
  included?: object;
}

/**
 * The whole answer. `onPart` gets what is in so far, first the page's own fields and then again with every part;
 * `included` then holds only the parts that have arrived. Rejects when the answer is cut off.
 */
export async function readAnswer<T>(response: Response, onPart?: (soFar: T) => void): Promise<T> {
  if (!onPart || !response.body) {
    const text = await response.text();
    return (text ? JSON.parse(text) : {}) as T;
  }
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let text = "";
  let lineStart = 0;
  let inOnePiece = false;
  let page = null as InParts | null;
  for (let done = false; !done;) {
    const chunk = await reader.read();
    done = chunk.done;
    text += chunk.done ? decoder.decode() : decoder.decode(chunk.value, { stream: true });
    for (let end = text.indexOf("\n", lineStart); end >= 0 && !inOnePiece; end = text.indexOf("\n", lineStart)) {
      const line = text.slice(lineStart, end);
      if (page) {
        page = { ...page, included: { ...page.included, ...(JSON.parse(`{${line.slice(0, -1)}}`) as object) } };
      } else if (line.endsWith(OPENS_PARTS)) {
        page = JSON.parse(`${line}}}`) as InParts;
      } else {
        inOnePiece = true;
        break;
      }
      lineStart = end + 1;
      onPart(page as T);
    }
  }
  if (!page) return (text ? JSON.parse(text) : {}) as T;
  const last = JSON.parse(`{${text.slice(lineStart, -1)}`) as object;
  return { ...page, included: { ...page.included, ...last } } as T;
}

/** What is in so far of one answer, for everyone waiting for it. Who joins late hears at once what came before. */
export class Progress {
  private soFar: unknown;
  private readonly listeners = new Set<(soFar: never) => void>();

  readonly report = (soFar: unknown): void => {
    this.soFar = soFar;
    for (const listener of this.listeners) listener(soFar as never);
  };

  follow(listener: ((soFar: never) => void) | undefined): void {
    if (!listener) return;
    this.listeners.add(listener);
    if (this.soFar !== undefined) listener(this.soFar as never);
  }
}

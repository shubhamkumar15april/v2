import { describe, expect, it, vi } from "vitest";
import { Progress, readAnswer } from "@/shared/api/page-parts";

const TEXT = '{"name":"Āśā ₹","included":{\n"classes":{"items":["a\\nb"]},\n"audit":null,\n"unavailable":["audit"]}}';
const WHOLE = JSON.parse(TEXT) as unknown;

/** The text as a network might cut it: every `size` bytes, also inside a character. */
const inChunks = (text: string, size: number, error?: Error) => {
  const bytes = new TextEncoder().encode(text);
  return new Response(
    new ReadableStream<Uint8Array>({
      start(controller) {
        for (let at = 0; at < bytes.length; at += size) controller.enqueue(bytes.slice(at, at + size));
        if (error) controller.error(error);
        else controller.close();
      },
    }),
  );
};

describe("an answer read while it arrives", () => {
  it.each([1, 2, 7, 1000])("gives the page, then each part, then the whole (%i bytes at a time)", async (size) => {
    const seen: unknown[] = [];
    expect(await readAnswer(inChunks(TEXT, size), (soFar) => seen.push(soFar))).toEqual(WHOLE);
    expect(seen).toEqual([
      { name: "Āśā ₹", included: {} },
      { name: "Āśā ₹", included: { classes: { items: ["a\nb"] } } },
      { name: "Āśā ₹", included: { classes: { items: ["a\nb"] }, audit: null } },
    ]);
  });

  it("reads an answer in one piece, laid out over several lines or empty, without steps", async () => {
    const onPart = vi.fn();
    expect(await readAnswer(Response.json(WHOLE), onPart)).toEqual(WHOLE);
    expect(await readAnswer(new Response(JSON.stringify(WHOLE, null, 2)), onPart)).toEqual(WHOLE);
    expect(await readAnswer(new Response(""), onPart)).toEqual({});
    expect(await readAnswer(new Response(TEXT))).toEqual(WHOLE);
    expect(onPart).not.toHaveBeenCalled();
  });

  it("never takes an answer that was cut off for a whole one", async () => {
    for (let length = 1; length < TEXT.length; length += 1) {
      const cut = readAnswer(new Response(TEXT.slice(0, length)), () => {});
      await expect(cut, TEXT.slice(0, length)).rejects.toThrow();
    }
    await expect(readAnswer(inChunks(TEXT.slice(0, 40), 8, new TypeError("gone")), () => {})).rejects.toThrow("gone");
  });

  it("tells who joins late what came before", () => {
    const progress = new Progress();
    const [first, late] = [vi.fn(), vi.fn()];
    progress.follow(first);
    progress.report({ a: 1 });
    progress.follow(late);
    progress.report({ a: 2 });
    expect(first.mock.calls).toEqual([[{ a: 1 }], [{ a: 2 }]]);
    expect(late.mock.calls).toEqual([[{ a: 1 }], [{ a: 2 }]]);
  });
});

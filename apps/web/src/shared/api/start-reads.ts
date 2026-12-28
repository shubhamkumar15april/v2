// The app start (GET /session with its `include` list) answers the reads every page needs. They arrive one by one after
// the session, so a screen can ask for one that is still on its way: it then waits for that part of the answer instead
// of sending a request of its own.
import type { components } from "@/generated/api-schema";
import { HOME_PARTS, HOME_READ } from "./branch-overview";
import type { SessionResponse } from "./client";
import { START_READS } from "./early-session";
import { Progress } from "./page-parts";
import type { ReadCache } from "./read-cache";

type Included = components["schemas"]["SessionIncludedDto"];
/** The app start's answer so far; `unavailable` comes last. */
export type StartAnswer = Omit<SessionResponse, "included"> & { included?: Partial<Included> };

interface Answer {
  data: unknown;
  etag: null;
}

interface ComingRead {
  /** Null when the start does not bring it after all; it is then read on its own. */
  answer: Promise<Answer | null>;
  progress: Progress;
}

export class StartReads {
  private readonly reads = new Map<string, ComingRead & { settle: (answer: Answer | null) => void }>();
  /** A write or a sign-out since then clears the cache; what the start still brings is then out of date. */
  private readonly generation: number;

  constructor(
    private readonly cache: ReadCache,
    private readonly opensHome: boolean,
  ) {
    this.generation = cache.generation;
    for (const path of [...START_READS.map(([, path]) => path), ...(opensHome ? [HOME_READ] : [])]) {
      let settle: (answer: Answer | null) => void = () => {};
      const answer = new Promise<Answer | null>((resolve) => {
        settle = resolve;
      });
      this.reads.set(path, { answer, settle, progress: new Progress() });
    }
  }

  /** The read, if the start is still bringing it. One that is in already is in the cache. */
  coming(path: string): ComingRead | undefined {
    return this.generation === this.cache.generation ? this.reads.get(path) : undefined;
  }

  /** Hands on what is in so far. */
  take(included: Partial<Included>): void {
    for (const [key, path] of START_READS) {
      if (included[key] !== undefined) this.settle(path, included[key]);
    }
    if (!this.opensHome || included.overview === undefined) return;
    if (!included.overview) {
      this.settle(HOME_READ, null);
      return;
    }
    const parts = HOME_PARTS.filter((key) => included[key] !== undefined).map((key) => [key, included[key]]);
    const page = { ...included.overview, included: Object.fromEntries(parts) as Record<string, unknown> };
    if (!included.unavailable) {
      this.reads.get(HOME_READ)?.progress.report(page);
      return;
    }
    page.included.unavailable = included.unavailable.filter((key) => HOME_PARTS.some((part) => part === key));
    this.settle(HOME_READ, page);
  }

  /** Nothing more is coming: whoever still waits asks by itself. */
  end(): void {
    for (const path of [...this.reads.keys()]) this.settle(path, null);
  }

  private settle(path: string, data: unknown): void {
    const read = this.reads.get(path);
    if (!read) return;
    this.reads.delete(path);
    const answer = data ? { data, etag: null } : null;
    if (answer) this.cache.set(path, answer, this.generation);
    read.settle(answer);
  }
}

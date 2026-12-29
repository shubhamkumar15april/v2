// Work that may follow the answer: the save is committed and the desk should not wait for somebody else's device.
import { after } from "next/server";
import { limitTo, sessionScope } from "../platform/data-scope";
import { withDatabase } from "../platform/postgres";
import { systemUserPrefix } from "./audit";
import type { Context } from "../api/context";

type Task = (context: Context) => Promise<void>;

/** All of one request's follow-up work together: Cloudflare ends a request 30 seconds after its answer. */
const BUDGET_MS = 20_000;
/** What each request still has to do after its answer. */
const waiting = new WeakMap<Context["request"], Task[]>();

async function runAll(context: Context, tasks: Task[]) {
  const stopAt = Date.now() + BUDGET_MS;
  // One after another on a connection of its own: the request's own one is gone by now.
  await withDatabase(async (db) => {
    // The new connection knows nothing of the request, so it is told again whose rows it may see.
    await limitTo(db, context.session ? sessionScope(context.session) : { purpose: "sign-in" });
    for (const task of tasks) if (Date.now() < stopAt) await task({ ...context, db });
  });
}

/**
 * Runs `task` once the answer is on its way, with its own database connection. Only for work that something else
 * finishes when it is lost (the process stops, the budget runs out). `task` must not throw. Scheduled jobs have nobody
 * waiting, so there, and wherever no request can outlive its answer, the task runs at once.
 */
export async function afterResponse(context: Context, task: Task): Promise<void> {
  if (context.session?.userId.startsWith(systemUserPrefix)) return task(context);
  const tasks = waiting.get(context.request);
  if (tasks) {
    tasks.push(task);
    return;
  }
  const first = [task];
  try {
    after(async () => {
      waiting.delete(context.request);
      await runAll(context, first).catch(() => undefined);
    });
  } catch {
    return task(context);
  }
  waiting.set(context.request, first);
}

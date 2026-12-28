import { branch } from "../services/branches";
import { desk, management, owners, staff } from "../domain/access";
import { queryKeys, limit, day, integer, json, optional, string, type Data } from "../api/input";
import { decodeKeysetCursor, finalizeKeysetPage } from "../api/pagination";
import { audit } from "../services/audit";
import { created, etag, identify, matchVersion, type Context, type Route } from "../api/context";
import { gymDay } from "../domain/dates";
import { id } from "../platform/crypto";
import { insert } from "../platform/postgres";
import { invalid, missing } from "../domain/problem";

type Trainer = {
  id: string;
  name: string;
  specialty: string;
  phone: string | null;
  email: string | null;
  version: number;
  status: string;
};

async function trainer(context: Context, lock = false): Promise<Trainer> {
  const result = await context.db.one<Trainer>(
    `SELECT id,name,specialty,phone,email,status,version FROM forge.trainers WHERE id=$1 AND branch_id=$2${lock ? " FOR UPDATE" : ""}`,
    [context.params.id, identify(context).branchId],
  );
  if (!result) missing("Trainer not found.");
  return result;
}

async function availability(context: Context) {
  return context.db.rows(
    `
    SELECT id,starts_at AS "startsAt",ends_at AS "endsAt" FROM forge.trainer_availability
    WHERE trainer_id=$1 AND branch_id=$2 ORDER BY starts_at,id
  `,
    [context.params.id, identify(context).branchId],
  );
}

async function createTrainer(context: Context) {
  const a = identify(context);
  const input = await json(context);
  return context.db.transaction(async () => {
    const result = {
      id: id("tr"),
      name: string(input.name, "name"),
      specialty: optional(input.specialty, "specialty") ?? "",
      phone: optional(input.phone, "phone", 40),
      email: optional(input.email, "email", 320),
      status: "active",
      version: 1,
    };
    await insert(context.db, "trainers", { ...result, branch_id: a.branchId, created_at: new Date() });
    await audit(context, "trainer.created", "trainer", result.id);
    etag(context, result.version);
    return created(context, `/trainers/${result.id}`, result);
  });
}

/** Omitted or null fields keep their value; an empty specialty, phone or email clears it. */
async function updateTrainer(context: Context) {
  const input = await json(context);
  return context.db.transaction(async () => {
    const current = await trainer(context, true);
    matchVersion(context, current.version);
    const result = {
      ...current,
      name: input.name == null ? current.name : string(input.name, "name"),
      specialty: input.specialty == null ? current.specialty : (optional(input.specialty, "specialty") ?? ""),
      phone: input.phone == null ? current.phone : optional(input.phone, "phone", 40),
      email: input.email == null ? current.email : optional(input.email, "email", 320),
      version: current.version + 1,
    };
    await context.db.rows("UPDATE forge.trainers SET name=$2,specialty=$3,phone=$4,email=$5,version=$6 WHERE id=$1", [
      result.id,
      result.name,
      result.specialty,
      result.phone,
      result.email,
      result.version,
    ]);
    await audit(context, "trainer.updated", "trainer", result.id);
    etag(context, result.version);
    return result;
  });
}

type Plan = { id: string; name: string; description: string; active: boolean; version: number };
const versionFields = `v.id,v.version_no AS "versionNo",v.duration_days AS "durationDays",
  v.price_minor::float8 AS "priceMinor",v.currency,v.freeze_allowed AS "freezeAllowed",
  v.max_freeze_days AS "maxFreezeDays",v.effective_from AS "effectiveFrom"`;

/** The branch's plan, locked for the write that follows. */
async function lockPlan(context: Context): Promise<Plan> {
  const result = await context.db.one<Plan>(
    `SELECT id,name,description,active,version FROM forge.plans WHERE id=$1 AND branch_id=$2 FOR UPDATE`,
    [context.params.id, identify(context).branchId],
  );
  if (!result) missing("Plan not found.");
  return result;
}

async function listPlans(context: Context) {
  queryKeys(context, ["cursor", "limit"]);
  const { branchId } = identify(context);
  const pageSize = limit(context, 100);
  const filter = JSON.stringify(["plans"]);
  const after = decodeKeysetCursor<{ name: string; id: string }>(context, filter);
  const rows = await context.db.rows<{ name: string; id: string }>(
    `
    SELECT p.id,p.name,p.description,p.active,p.version,
      coalesce((SELECT jsonb_agg(to_jsonb(r) ORDER BY r."versionNo") FROM
        (SELECT ${versionFields} FROM forge.plan_versions v WHERE v.plan_id=p.id) r),'[]') AS versions
    FROM forge.plans p WHERE p.branch_id=$1 AND ($2::text IS NULL OR (p.name,p.id) > ($2::text,$3::text))
    ORDER BY p.name,p.id LIMIT $4
  `,
    [branchId, after?.name ?? null, after?.id ?? null, pageSize + 1],
  );
  return finalizeKeysetPage(rows, pageSize, context, filter, (row) => ({ name: row.name, id: row.id }));
}

async function newPlanVersion(context: Context, d: Data, planId: string, versionNo: number, initial: boolean) {
  const b = await branch(context);
  const currency = d.currency == null && initial ? b.currency : string(d.currency, "currency", 3).toUpperCase();
  if (!/^[A-Z]{3}$/.test(currency)) invalid("Currency must be a 3-letter ISO code.");
  const data = {
    id: id("pv"),
    planId,
    versionNo,
    durationDays: integer(d.durationDays, "durationDays", 1, 36600),
    priceMinor: integer(d.priceMinor, "priceMinor"),
    currency,
    freezeAllowed: d.freezeAllowed === true,
    maxFreezeDays: integer(d.maxFreezeDays ?? 0, "maxFreezeDays", 0, 36600),
    effectiveFrom: initial && !d.effectiveFrom ? gymDay(b.timeZone) : day(d.effectiveFrom, "effectiveFrom"),
  };
  await insert(context.db, "plan_versions", {
    id: data.id,
    plan_id: planId,
    version_no: versionNo,
    duration_days: data.durationDays,
    price_minor: data.priceMinor,
    currency,
    freeze_allowed: data.freezeAllowed,
    max_freeze_days: data.maxFreezeDays,
    effective_from: data.effectiveFrom,
    created_at: new Date(),
  });
  return data;
}

async function createPlan(context: Context) {
  const a = identify(context);
  const input = await json(context);
  const name = string(input.name, "name");
  return context.db.transaction(async () => {
    const planId = id("pl");
    await insert(context.db, "plans", {
      id: planId,
      branch_id: a.branchId,
      name,
      description: optional(input.description, "description", 1000) ?? "",
      active: true,
      version: 1,
      created_at: new Date(),
    });
    const version = await newPlanVersion(context, input, planId, 1, true);
    await audit(context, "plan.created", "plan", planId);
    etag(context, 1);
    return created(context, "/plans", {
      id: planId,
      name,
      active: true,
      version: 1,
      currentVersion: {
        id: version.id,
        versionNo: version.versionNo,
        durationDays: version.durationDays,
        priceMinor: version.priceMinor,
        currency: version.currency,
      },
    });
  });
}

export const catalogRoutes: Route[] = [
  {
    method: "GET",
    path: "/trainers",
    access: desk,
    async handler(context) {
      queryKeys(context, ["cursor", "limit"]);
      const pageSize = limit(context, 100);
      const filter = JSON.stringify(["trainers"]);
      const after = decodeKeysetCursor<{ name: string; id: string }>(context, filter);
      const rows = await context.db.rows<{ name: string; id: string }>(
        `SELECT id,name,specialty,phone,email,status,version FROM forge.trainers
         WHERE branch_id=$1 AND ($2::text IS NULL OR (name,id) > ($2::text,$3::text)) ORDER BY name,id LIMIT $4`,
        [identify(context).branchId, after?.name ?? null, after?.id ?? null, pageSize + 1],
      );
      return finalizeKeysetPage(rows, pageSize, context, filter, (row) => ({ name: row.name, id: row.id }));
    },
  },
  {
    method: "GET",
    path: "/trainers/{id}",
    access: staff,
    async handler(context) {
      const result = await trainer(context);
      etag(context, result.version);
      return { ...result, availability: await availability(context) };
    },
  },
  { method: "POST", path: "/trainers", access: management, handler: createTrainer },
  { method: "PATCH", path: "/trainers/{id}", access: management, handler: updateTrainer },
  { method: "GET", path: "/plans", access: desk, handler: listPlans },
  { method: "POST", path: "/plans", access: owners, handler: createPlan },
  {
    method: "PATCH",
    path: "/plans/{id}",
    access: owners,
    async handler(context) {
      const input = await json(context);
      return context.db.transaction(async () => {
        const p = await lockPlan(context);
        matchVersion(context, p.version);
        const name = input.name == null ? p.name : string(input.name, "name");
        const description =
          input.description == null ? p.description : (optional(input.description, "description", 1000) ?? "");
        // Archiving is one way: a plan is taken off sale, never put back.
        if (input.active != null && input.active !== false) invalid("active can only be set to false.");
        const archive = input.active === false;
        await context.db.rows(
          "UPDATE forge.plans SET name=$2,description=$3,active=active AND NOT $4::bool,version=version+1 WHERE id=$1",
          [p.id, name, description, archive],
        );
        if (!archive || input.name != null || input.description != null)
          await audit(context, "plan.updated", "plan", p.id);
        if (archive) await audit(context, "plan.archived", "plan", p.id);
        etag(context, p.version + 1);
        return { ...p, name, description, active: archive ? false : p.active, version: p.version + 1 };
      });
    },
  },
  {
    method: "POST",
    path: "/plans/{id}/versions",
    access: owners,
    async handler(context) {
      const input = await json(context);
      return context.db.transaction(async () => {
        const p = await lockPlan(context);
        const latest = await context.db.one<{ number: number }>(
          "SELECT coalesce(max(version_no),0) AS number FROM forge.plan_versions WHERE plan_id=$1",
          [p.id],
        );
        const version = await newPlanVersion(context, input, p.id, (latest?.number ?? 0) + 1, false);
        await audit(context, "plan.version_created", "plan", p.id, { versionNo: version.versionNo });
        return created(context, "/plans", version);
      });
    },
  },
];

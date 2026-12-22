import { branch } from "./branches";
import { desk, management, owners, staff } from "../domain/access";
import { queryKeys, limit, choice, day, instant, integer, json, optional, string, type Data } from "../api/input";
import { audit } from "../services/audit";
import { created, etag, identify, matchVersion, type Context, type Route } from "../api/context";
import { gymDay } from "../domain/dates";
import { id } from "../platform/crypto";
import { insert } from "../platform/postgres";
import { invalid, missing } from "../api/problem";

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

async function upsertTrainer(context: Context, update: boolean) {
  const a = identify(context);
  const input = await json(context);
  return context.db.transaction(async () => {
    const existing = update ? await trainer(context, true) : undefined;
    if (existing) matchVersion(context, existing.version);
    const result = {
      id: existing?.id ?? id("tr"),
      name: input.name == null && existing ? existing.name : string(input.name, "name"),
      specialty: input.specialty == null ? (existing?.specialty ?? "") : (optional(input.specialty, "specialty") ?? ""),
      phone: input.phone == null ? (existing?.phone ?? null) : optional(input.phone, "phone", 40),
      email: input.email == null ? (existing?.email ?? null) : optional(input.email, "email", 320),
      status:
        update && input.status != null
          ? choice(input.status, "status", ["active", "inactive"])
          : (existing?.status ?? "active"),
      version: (existing?.version ?? 0) + 1,
    };
    if (existing)
      await context.db.rows(
        `
      UPDATE forge.trainers SET name=$3,specialty=$4,phone=$5,email=$6,status=$7,version=$8 WHERE id=$1 AND branch_id=$2
    `,
        [
          result.id,
          a.branchId,
          result.name,
          result.specialty,
          result.phone,
          result.email,
          result.status,
          result.version,
        ],
      );
    else await insert(context.db, "trainers", { ...result, branch_id: a.branchId, created_at: new Date() });
    await audit(context, update ? "trainer.updated" : "trainer.created", "trainer", result.id);
    etag(context, result.version);
    return update ? result : created(context, `/trainers/${result.id}`, result);
  });
}

type Plan = { id: string; name: string; description: string; active: boolean; version: number };
const versionFields = `v.id,v.version_no AS "versionNo",v.duration_days AS "durationDays",
  v.price_minor::float8 AS "priceMinor",v.currency,v.freeze_allowed AS "freezeAllowed",
  v.max_freeze_days AS "maxFreezeDays",v.effective_from AS "effectiveFrom"`;

async function plan(context: Context, lock = false): Promise<Plan> {
  const result = await context.db.one<Plan>(
    `SELECT id,name,description,active,version FROM forge.plans WHERE id=$1 AND branch_id=$2${lock ? " FOR UPDATE" : ""}`,
    [context.params.id, identify(context).branchId],
  );
  if (!result) missing("Plan not found.");
  return result;
}

async function listPlans(context: Context) {
  queryKeys(context, ["cursor", "limit"]);
  const { branchId } = identify(context);
  const items = await context.db.rows(
    `
    SELECT p.id,p.name,p.description,p.active,p.version,
      coalesce((SELECT jsonb_agg(to_jsonb(r) ORDER BY r."versionNo") FROM
        (SELECT ${versionFields} FROM forge.plan_versions v WHERE v.plan_id=p.id) r),'[]') AS versions
    FROM forge.plans p WHERE p.branch_id=$1 ORDER BY p.name,p.id LIMIT $2
  `,
    [branchId, limit(context, 100)],
  );
  return { items, nextCursor: null };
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
    return created(context, `/plans/${planId}`, {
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
      const items = await context.db.rows(
        "SELECT id,name,specialty,phone,email,status,version FROM forge.trainers WHERE branch_id=$1 ORDER BY name,id LIMIT $2",
        [identify(context).branchId, limit(context, 100)],
      );
      return { items, nextCursor: null };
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
  { method: "POST", path: "/trainers", access: management, handler: (context) => upsertTrainer(context, false) },
  { method: "PATCH", path: "/trainers/{id}", access: management, handler: (context) => upsertTrainer(context, true) },
  {
    method: "GET",
    path: "/trainers/{id}/availability",
    access: staff,
    async handler(context) {
      await trainer(context);
      return { items: await availability(context) };
    },
  },
  {
    method: "POST",
    path: "/trainers/{id}/availability",
    access: management,
    async handler(context) {
      const { branchId } = identify(context);
      const input = await json(context);
      const startsAt = instant(input.startsAt, "startsAt");
      const endsAt = instant(input.endsAt, "endsAt");
      if (endsAt <= startsAt) invalid("Availability must end after it starts.");
      return context.db.transaction(async () => {
        const t = await trainer(context, true);
        const recordId = id("av");
        await insert(context.db, "trainer_availability", {
          id: recordId,
          branch_id: branchId,
          trainer_id: t.id,
          starts_at: startsAt,
          ends_at: endsAt,
          created_at: new Date(),
        });
        return created(context, `/trainers/${t.id}/availability`, { id: recordId, startsAt, endsAt });
      });
    },
  },
  {
    method: "DELETE",
    path: "/trainers/{id}/availability/{availabilityId}",
    access: management,
    async handler(context) {
      const result = await context.db.one(
        "DELETE FROM forge.trainer_availability WHERE id=$1 AND trainer_id=$2 AND branch_id=$3 RETURNING id",
        [context.params.availabilityId, context.params.id, identify(context).branchId],
      );
      if (!result) missing("Availability window not found.");
      return context.respond(undefined, 204);
    },
  },
  { method: "GET", path: "/plans", access: desk, handler: listPlans },
  {
    method: "GET",
    path: "/plans/{id}",
    access: desk,
    async handler(context) {
      const p = await plan(context);
      const versions = await context.db.rows(
        `SELECT ${versionFields} FROM forge.plan_versions v WHERE v.plan_id=$1 ORDER BY v.version_no`,
        [p.id],
      );
      etag(context, p.version);
      return { ...p, versions };
    },
  },
  { method: "POST", path: "/plans", access: owners, handler: createPlan },
  {
    method: "PATCH",
    path: "/plans/{id}",
    access: owners,
    async handler(context) {
      const input = await json(context);
      return context.db.transaction(async () => {
        const p = await plan(context, true);
        matchVersion(context, p.version);
        const name = input.name == null ? p.name : string(input.name, "name");
        const description =
          input.description == null ? p.description : (optional(input.description, "description", 1000) ?? "");
        await context.db.rows("UPDATE forge.plans SET name=$2,description=$3,version=version+1 WHERE id=$1", [
          p.id,
          name,
          description,
        ]);
        etag(context, p.version + 1);
        return { ...p, name, description, version: p.version + 1 };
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
        const p = await plan(context, true);
        const latest = await context.db.one<{ number: number }>(
          "SELECT coalesce(max(version_no),0) AS number FROM forge.plan_versions WHERE plan_id=$1",
          [p.id],
        );
        const version = await newPlanVersion(context, input, p.id, (latest?.number ?? 0) + 1, false);
        await audit(context, "plan.version_created", "plan", p.id, { versionNo: version.versionNo });
        return created(context, `/plans/${p.id}`, version);
      });
    },
  },
  {
    method: "POST",
    path: "/plans/{id}/archive",
    access: owners,
    async handler(context) {
      return context.db.transaction(async () => {
        const p = await plan(context, true);
        await context.db.rows("UPDATE forge.plans SET active=false,version=version+1 WHERE id=$1", [p.id]);
        await audit(context, "plan.archived", "plan", p.id);
        return { id: p.id, active: false };
      });
    },
  },
];

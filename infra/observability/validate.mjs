// Validates the Grafana dashboards and alert rules in this folder (run in CI: node infra/observability/validate.mjs).
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const errors = [];
const read = (file) => {
  try {
    return JSON.parse(readFileSync(file, "utf8"));
  } catch (error) {
    errors.push(`${file}: invalid JSON (${error.message})`);
    return null;
  }
};

for (const name of readdirSync(path.join(here, "dashboards"))) {
  const file = `dashboards/${name}`;
  const d = read(path.join(here, file));
  if (!d) continue;
  if (!d.uid || !d.title || !Array.isArray(d.panels) || d.panels.length === 0)
    errors.push(`${file}: needs uid, title and panels`);
  for (const p of d.panels ?? []) {
    if (!p.targets?.length || p.targets.some((t) => !t.expr || !t.refId))
      errors.push(`${file}: panel "${p.title}" needs targets with refId and expr`);
  }
  if (new Set((d.panels ?? []).map((p) => p.id)).size !== (d.panels ?? []).length)
    errors.push(`${file}: duplicate panel ids`);
}

for (const name of readdirSync(path.join(here, "alerts"))) {
  const file = `alerts/${name}`;
  const a = read(path.join(here, file));
  if (!a) continue;
  if (a.apiVersion !== 1 || !Array.isArray(a.groups)) errors.push(`${file}: needs apiVersion 1 and groups`);
  const uids = new Set();
  for (const rule of (a.groups ?? []).flatMap((g) => g.rules ?? [])) {
    if (!rule.uid || uids.has(rule.uid)) errors.push(`${file}: rule uid missing or duplicated (${rule.uid})`);
    uids.add(rule.uid);
    const refs = new Set((rule.data ?? []).map((d) => d.refId));
    if (!rule.title || !rule.for || !refs.has(rule.condition))
      errors.push(`${file}: rule ${rule.uid} needs title, for and a condition that names a data refId`);
    if (!rule.annotations?.summary) errors.push(`${file}: rule ${rule.uid} needs an annotations.summary`);
  }
}

if (errors.length) {
  console.error(errors.join("\n"));
  process.exit(1);
}
console.log("observability config valid");

import { existsSync } from "node:fs";
import path from "node:path";

// One codebase, two apps (docs/architecture/demo-and-live.md): `live` is the real app with its server; `demo` is a set
// of files that runs in the browser with made-up data. The choice is made here, once, when the app is built. It is
// written into the code, so no setting can change it later, and an unclear setting stops the build.

export type AppTarget = "live" | "demo";

/** Settings that only the live app has. The demo refuses to start while one of them is set. */
const LIVE_SETTINGS =
  /^(SUPABASE_(URL|PUBLISHABLE_KEY|SECRET_KEY|DB_PASSWORD)|FORGE_(APP_SECRET|EDGE_SECRET|IMPORT_SECRET|API_ORIGIN|HYPERDRIVE_ID|RUNTIME_PASSWORD|IMPORT_ROLE_PASSWORD)|FORGE_(\w+_)?DATABASE_URL|FORGE_(MFA|HEALTH|BACKUP)_KEYS?|FORGE_ANALYTICS_\w+)$/;

export function liveSettings(env: Record<string, string | undefined>): string[] {
  return Object.keys(env).filter((name) => LIVE_SETTINGS.test(name) && env[name]);
}

/** Which app `env` asks for: live unless it says demo. Anything unclear is an error, never a guess. */
export function appTarget(env: Record<string, string | undefined>): AppTarget {
  const target = env.FORGE_APP || "live";
  if (target !== "live" && target !== "demo") {
    throw new Error(`FORGE_APP must be "live" or "demo", not "${target}".`);
  }
  const mode = env.NEXT_PUBLIC_FORGE_MODE;
  if (mode && mode !== (target === "demo" ? "demo" : "server")) {
    throw new Error(
      target === "live"
        ? `NEXT_PUBLIC_FORGE_MODE is "${mode}", but this is the live app. Remove it, or use npm run demo:dev for the demo.`
        : `NEXT_PUBLIC_FORGE_MODE is "${mode}", but this is the demo. Remove it.`,
    );
  }
  if (target === "demo") {
    const found = liveSettings(env);
    if (found.length) throw new Error(`The demo must not have the live app's settings. Remove: ${found.join(", ")}.`);
  }
  return target;
}

/** The demo is built only from the copy that scripts/demo.mjs makes, which has no server code. */
export function requireDemoCopy(projectDir: string): void {
  if (existsSync(path.join(projectDir, "src/server")) || existsSync(path.join(projectDir, "src/app/api"))) {
    throw new Error("The demo is built without the server. Use npm run demo:dev or npm run demo:build.");
  }
}

/** Files that must never be part of each app. */
const FOREIGN_FILES: Record<AppTarget, RegExp> = {
  live: /\/src\/demo\/|\/demo-view\.tsx$/,
  demo: /\/src\/(server|app\/api)\/|\/node_modules\/(pg|pg-[\w-]+|@supabase)\//,
};

export function foreignFiles(target: AppTarget, files: Iterable<string>): string[] {
  const found = new Set<string>();
  for (const file of files) {
    const name = file.replaceAll("\\", "/");
    if (FOREIGN_FILES[target].test(name)) found.add(name.replace(/^.*?\/(?=(src|node_modules)\/)/, ""));
  }
  return [...found].sort();
}

// The few parts of webpack used below; Next.js bundles webpack without types.
interface BuiltModule {
  resource?: string;
  modules?: Iterable<BuiltModule>;
}
interface Compilation {
  modules: Iterable<BuiltModule>;
  chunkGraph: { getNumberOfModuleChunks(module: BuiltModule): number };
  errors: Error[];
}
interface Compiler {
  hooks: {
    afterCompile: {
      tap(name: string, run: (compilation: Compilation) => void): void;
    };
  };
}

/** Fails the build when a file of the other app ends up in this one, and names the file. */
export class AppSplitGuard {
  private readonly target: AppTarget;

  constructor(target: AppTarget) {
    this.target = target;
  }

  apply(compiler: Compiler) {
    compiler.hooks.afterCompile.tap("AppSplitGuard", (compilation) => {
      const files: string[] = [];
      for (const built of compilation.modules) {
        if (compilation.chunkGraph.getNumberOfModuleChunks(built) === 0) continue;
        for (const part of built.modules ?? [built]) if (part.resource) files.push(part.resource);
      }
      const found = foreignFiles(this.target, files);
      if (found.length) {
        compilation.errors.push(new Error(`The ${this.target} app must not contain:\n  ${found.join("\n  ")}`));
      }
    });
  }
}

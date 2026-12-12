// Node module resolve hook: lets the vector generator import the real BFF TypeScript sources
// (extensionless relative imports and the "@/" alias), using Node 24's built-in type stripping.
import { existsSync } from "node:fs";
import { fileURLToPath, pathToFileURL } from "node:url";
import path from "node:path";

const clientSrc = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../client/src");

export async function resolve(specifier, context, nextResolve) {
  let candidate = null;
  if (specifier.startsWith("@/")) {
    candidate = path.join(clientSrc, specifier.slice(2));
  } else if ((specifier.startsWith("./") || specifier.startsWith("../")) && context.parentURL?.endsWith(".ts")) {
    candidate = path.resolve(path.dirname(fileURLToPath(context.parentURL)), specifier);
  }
  if (candidate && !path.extname(candidate)) {
    for (const suffix of [".ts", ".tsx", "/index.ts"]) {
      if (existsSync(candidate + suffix)) return nextResolve(pathToFileURL(candidate + suffix).href, context);
    }
  }
  try {
    return await nextResolve(specifier, context);
  } catch (error) {
    // Package subpaths without "exports" (for example "next/server") resolve with an explicit .js in ESM.
    if (error?.code === "ERR_MODULE_NOT_FOUND" && !specifier.startsWith(".") && !path.extname(specifier)) {
      return nextResolve(`${specifier}.js`, context);
    }
    throw error;
  }
}

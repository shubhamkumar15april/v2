import "server-only";

function seconds(name: string, number: number, multiplier: number): number {
  const value = Number(process.env[name] ?? number);
  if (!Number.isSafeInteger(value) || value < 1 || !Number.isSafeInteger(value * multiplier))
    throw new Error(`Invalid ${name}`);
  return value * multiplier;
}

export function idleSeconds(): number {
  return seconds("FORGE_SESSION_IDLE_MINUTES", 30, 60);
}

/** The longest a session, and any cookie that carries it, may live. */
export function absoluteSeconds(): number {
  return seconds("FORGE_SESSION_ABSOLUTE_HOURS", 12, 3600);
}

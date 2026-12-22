import type { Route } from "./context";

export function createRouteMatcher(routes: readonly Route[]) {
  const patterns = routes
    .map((route) => {
      const segments = route.path
        .slice(1)
        .split("/")
        .map((part) => (part.startsWith("{") ? { parameter: part.slice(1, -1) } : { literal: part }));
      return { route, segments, specificity: segments.filter((part) => "literal" in part).length };
    })
    .sort((left, right) => right.specificity - left.specificity);

  const groups = new Map<string, typeof patterns>();
  const allByLength = new Map<number, typeof patterns>();
  for (const pattern of patterns) {
    const key = `${pattern.route.method}:${pattern.segments.length}`;
    const group = groups.get(key);
    if (group) group.push(pattern);
    else groups.set(key, [pattern]);
    const lenGroup = allByLength.get(pattern.segments.length);
    if (lenGroup) lenGroup.push(pattern);
    else allByLength.set(pattern.segments.length, [pattern]);
  }

  return function matchRoute(method: string, segments: readonly string[]) {
    const verb = method === "HEAD" ? "GET" : method;
    const candidates = groups.get(`${verb}:${segments.length}`);
    const match = candidates?.find(({ segments: pattern }) =>
      pattern.every((part, i) => !("literal" in part) || part.literal === segments[i]),
    );
    if (!match) return null;

    const anyMoreSpecific = allByLength
      .get(segments.length)
      ?.find(
        ({ segments: pattern, specificity }) =>
          specificity > match.specificity &&
          pattern.every((part, i) => !("literal" in part) || part.literal === segments[i]),
      );
    if (anyMoreSpecific) return null;

    const params = Object.fromEntries(
      match.segments.flatMap((part, i) => ("parameter" in part ? [[part.parameter, segments[i] ?? ""]] : [])),
    ) as Record<string, string>;
    return { route: match.route, params };
  };
}

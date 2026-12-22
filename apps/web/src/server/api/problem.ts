export class Problem extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    detail: string,
  ) {
    super(detail);
  }
}

export function invalid(detail: string): never {
  throw new Problem(422, "validation-error", detail);
}
export function missing(detail = "Resource not found."): never {
  throw new Problem(404, "not-found", detail);
}
export function conflict(detail: string, code = "conflict"): never {
  throw new Problem(409, code, detail);
}
export function forbidden(detail = "You do not have access to this resource."): never {
  throw new Problem(403, "forbidden", detail);
}

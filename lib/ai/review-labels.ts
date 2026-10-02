/** Reviewable leaf values in a validated parse, addressed by stable field path. */
export interface ReviewableField {
  path: string;
  value: string | number | boolean | null;
}

export function reviewableFields(value: unknown): ReviewableField[] {
  const fields: ReviewableField[] = [];
  function visit(current: unknown, path: string) {
    if (Array.isArray(current)) {
      current.forEach((item, index) => {
        visit(item, path ? `${path}.${index}` : String(index));
      });
    } else if (current !== null && typeof current === "object") {
      for (const [key, child] of Object.entries(current)) {
        if (["__proto__", "prototype", "constructor"].includes(key)) continue;
        visit(child, path ? `${path}.${key}` : key);
      }
    } else if (
      path &&
      (current === null ||
        ["string", "number", "boolean"].includes(typeof current))
    ) {
      fields.push({ path, value: current as ReviewableField["value"] });
    }
  }
  visit(value, "");
  return fields;
}

export function fieldAtPath(
  parsed: unknown,
  path: string,
): ReviewableField | null {
  if (
    !/^[a-zA-Z][a-zA-Z0-9]*(?:\.(?:[a-zA-Z][a-zA-Z0-9]*|\d{1,4}))*$/.test(
      path,
    ) ||
    path.length > 200
  )
    return null;
  const field = reviewableFields(parsed).find(
    (candidate) => candidate.path === path,
  );
  return field ?? null;
}

export function validCorrectValue(
  path: string,
  original: ReviewableField["value"],
  value: unknown,
): value is ReviewableField["value"] {
  if (value === null) return original !== null;
  if (typeof value === "number") {
    return (
      Number.isSafeInteger(value) &&
      (original === null
        ? /(?:Pence|BasisPoints)$/.test(path)
        : typeof original === "number")
    );
  }
  if (typeof value === "string") {
    return (
      value.length <= 500 &&
      (original === null
        ? !/(?:Pence|BasisPoints)$/.test(path)
        : typeof original === "string")
    );
  }
  return typeof value === "boolean" && typeof original === "boolean";
}

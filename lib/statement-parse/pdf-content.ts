/** PDF operands retain bytes: UTF-8/Windows-1252 decoding would change font codes. */
export type PdfOperand =
  | { kind: "number"; value: number }
  | { kind: "name"; value: string }
  | { kind: "string"; bytes: number[] }
  | { kind: "array"; items: PdfOperand[] }
  | { kind: "dictionary"; entries: Record<string, PdfOperand> }
  | { kind: "boolean"; value: boolean }
  | { kind: "null" };
export interface PdfOperation {
  operator: string;
  operands: PdfOperand[];
  start: number;
  end: number;
}
export class PdfContentError extends Error {
  constructor(
    readonly reason: "unsupported_pdf" | "resource_limit" = "unsupported_pdf",
  ) {
    super(reason);
  }
}
const white = (n: number) => [0, 9, 10, 12, 13, 32].includes(n);
const delimiter = (n: number) =>
  white(n) || [40, 41, 60, 62, 91, 93, 123, 125, 47, 37].includes(n);
const hex = (n: number) =>
  (n >= 48 && n <= 57) || (n >= 65 && n <= 70) || (n >= 97 && n <= 102);

/** Strict, bounded content syntax, not a permissive repair of damaged PDF programs. */
export function* readPdfOperations(
  bytes: Uint8Array,
  limits: { maxOperations?: number } = {},
): Generator<PdfOperation> {
  if (bytes.length > 20 * 1024 * 1024)
    throw new PdfContentError("resource_limit");
  let position = 0,
    tokens = 0,
    operations = 0;
  const fail = (): never => {
    throw new PdfContentError();
  };
  const skip = () => {
    while (position < bytes.length) {
      if (white(bytes[position])) position++;
      else if (bytes[position] === 37) {
        while (position < bytes.length && ![10, 13].includes(bytes[position]))
          position++;
      } else break;
    }
  };
  const word = () => {
    const start = position;
    while (position < bytes.length && !delimiter(bytes[position])) position++;
    if (position === start || position - start > 128) return fail();
    return String.fromCharCode(...bytes.subarray(start, position));
  };
  const operand = (depth: number): PdfOperand => {
    if (depth > 24 || ++tokens > 1_000_000)
      throw new PdfContentError("resource_limit");
    skip();
    const first = bytes[position++];
    if (first === 47) {
      let value = "";
      while (position < bytes.length && !delimiter(bytes[position])) {
        let n = bytes[position++];
        if (n === 35) {
          if (!hex(bytes[position]) || !hex(bytes[position + 1])) return fail();
          n = Number.parseInt(
            String.fromCharCode(bytes[position++], bytes[position++]),
            16,
          );
        }
        value += String.fromCharCode(n);
        if (value.length > 256) throw new PdfContentError("resource_limit");
      }
      return { kind: "name", value };
    }
    if (first === 40) {
      const value: number[] = [];
      let nesting = 1;
      while (position < bytes.length) {
        let n = bytes[position++];
        if (n === 92) {
          if (position === bytes.length) return fail();
          n = bytes[position++];
          if (n === 13) {
            if (bytes[position] === 10) position++;
            continue;
          }
          if (n === 10) continue;
          if (n >= 48 && n <= 55) {
            let octal = n - 48;
            for (
              let i = 0;
              i < 2 && bytes[position] >= 48 && bytes[position] <= 55;
              i++
            )
              octal = octal * 8 + bytes[position++] - 48;
            n = octal & 255;
          } else
            n =
              (
                { 110: 10, 114: 13, 116: 9, 98: 8, 102: 12 } as Record<
                  number,
                  number
                >
              )[n] ?? n;
        } else if (n === 40) {
          if (++nesting > 24) throw new PdfContentError("resource_limit");
        } else if (n === 41) {
          if (--nesting === 0) return { kind: "string", bytes: value };
        } else if (n === 13) {
          if (bytes[position] === 10) position++;
          n = 10;
        }
        value.push(n);
        if (value.length > 1_000_000)
          throw new PdfContentError("resource_limit");
      }
      return fail();
    }
    if (first === 60 && bytes[position] !== 60) {
      const value: number[] = [];
      let high: number | null = null;
      while (position < bytes.length) {
        const n = bytes[position++];
        if (white(n)) continue;
        if (n === 62) {
          if (high !== null) value.push(high * 16);
          return { kind: "string", bytes: value };
        }
        if (!hex(n)) return fail();
        const digit = Number.parseInt(String.fromCharCode(n), 16);
        if (high === null) high = digit;
        else {
          value.push(high * 16 + digit);
          high = null;
        }
        if (value.length > 1_000_000)
          throw new PdfContentError("resource_limit");
      }
      return fail();
    }
    if (first === 91) {
      const items: PdfOperand[] = [];
      for (;;) {
        skip();
        if (bytes[position] === 93) {
          position++;
          return { kind: "array", items };
        }
        items.push(operand(depth + 1));
      }
    }
    if (first === 60 && bytes[position] === 60) {
      position++;
      const entries: Record<string, PdfOperand> = Object.create(null);
      for (;;) {
        skip();
        if (bytes[position] === 62 && bytes[position + 1] === 62) {
          position += 2;
          return { kind: "dictionary", entries };
        }
        const key = operand(depth + 1);
        if (key.kind !== "name" || Object.hasOwn(entries, key.value))
          return fail();
        entries[key.value] = operand(depth + 1);
      }
    }
    position--;
    const value = word();
    if (value === "true" || value === "false")
      return { kind: "boolean", value: value === "true" };
    if (value === "null") return { kind: "null" };
    if (!/^[+-]?(?:\d+\.?\d*|\.\d+)$/.test(value)) return fail();
    const number = Number(value);
    if (!Number.isFinite(number) || Math.abs(number) > 1e12) return fail();
    return { kind: "number", value: number };
  };
  for (;;) {
    skip();
    if (position === bytes.length) return;
    const start = position,
      operands: PdfOperand[] = [];
    for (;;) {
      skip();
      if (position === bytes.length) return fail();
      const n = bytes[position];
      if ([47, 40, 60, 91, 43, 45, 46].includes(n) || (n >= 48 && n <= 57)) {
        operands.push(operand(0));
        if (operands.length > 1024) throw new PdfContentError("resource_limit");
        continue;
      }
      const operator = word();
      if (operator === "true" || operator === "false" || operator === "null") {
        position -= operator.length;
        operands.push(operand(0));
        continue;
      }
      // Inline images require a binary image-data parser. Never tokenize their pixels as code.
      if (operator === "BI" || !/^([A-Za-z][A-Za-z0-9*]*|['"])$/.test(operator))
        return fail();
      if (++operations > (limits.maxOperations ?? 250_000))
        throw new PdfContentError("resource_limit");
      yield { operator, operands, start, end: position };
      break;
    }
  }
}

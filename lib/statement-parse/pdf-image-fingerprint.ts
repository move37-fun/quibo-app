import {
  type PDF,
  PdfArray,
  PdfDict,
  type PdfObject,
  PdfStream,
} from "@libpdf/core";
import { PdfContentError } from "./pdf-content";

async function digest(bytes: Uint8Array) {
  return Array.from(
    new Uint8Array(
      await crypto.subtle.digest("SHA-256", bytes as Uint8Array<ArrayBuffer>),
    ),
    (n) => n.toString(16).padStart(2, "0"),
  ).join("");
}

/** Bind compressed pixels AND the entire resolved rendering definition, including ICC/masks. */
export async function fingerprintPdfImage(
  pdf: PDF,
  image: PdfStream,
): Promise<string> {
  let visited = 0,
    totalBytes = 0;
  const active = new Set<PdfObject>();
  const canonical = async (
    object: PdfObject | undefined,
    depth: number,
  ): Promise<unknown> => {
    if (!object) throw new PdfContentError();
    if (depth > 16 || ++visited > 10_000)
      throw new PdfContentError("resource_limit");
    if (object.type === "ref")
      return canonical(pdf.context.resolve(object) ?? undefined, depth + 1);
    if (active.has(object)) throw new PdfContentError();
    if (
      object.type === "name" ||
      object.type === "number" ||
      object.type === "bool"
    )
      return [object.type, object.value];
    if (object.type === "null") return ["null"];
    active.add(object);
    try {
      if (object instanceof PdfArray) {
        const items = [];
        for (const item of object) items.push(await canonical(item, depth + 1));
        return ["array", items];
      }
      if (object instanceof PdfDict) {
        const entries = [];
        for (const [key, value] of [...object].sort((a, b) =>
          a[0].value.localeCompare(b[0].value),
        )) {
          // Length cannot affect pixels independently of the bound encoded stream bytes.
          if (object instanceof PdfStream && key.value === "Length") continue;
          entries.push([key.value, await canonical(value, depth + 1)]);
        }
        if (object instanceof PdfStream) {
          totalBytes += object.data.length;
          if (totalBytes > 16 * 1024 * 1024)
            throw new PdfContentError("resource_limit");
          return ["stream", entries, await digest(object.data)];
        }
        return ["dictionary", entries];
      }
      throw new PdfContentError();
    } finally {
      active.delete(object);
    }
  };
  return digest(
    new TextEncoder().encode(JSON.stringify(await canonical(image, 0))),
  );
}

import {
  type PDF,
  type PDFPage,
  PdfArray,
  type PdfDict,
  type PdfObject,
  PdfStream,
} from "@libpdf/core";
import {
  PdfContentError,
  type PdfOperand,
  readPdfOperations,
} from "./pdf-content";
import { fingerprintPdfImage } from "./pdf-image-fingerprint";

// Inspected gradient fill used in standard FSCS artwork, not a bank/customer identifier. The fingerprint
// binds pixels, dimensions, color profile, decode parameters and masks together.
// Layout validation must additionally classify its page as regulatory information.
const INFORMATION_IMAGE_DEFINITIONS = new Set([
  "0f496a0570516df2690b04aa3bfe7856937584a384ab133495d94f314507998b",
]);

type Box = { x: number; y: number; width: number; height: number };
type Matrix = [number, number, number, number, number, number];
const identity = (): Matrix => [1, 0, 0, 1, 0, 0];
const refuse = (): never => {
  throw new PdfContentError();
};
const resource = (): never => {
  throw new PdfContentError("resource_limit");
};
/** Only typographic Latin ligatures, never arbitrary accessibility replacements. */
export const expandPdfLigatures = (text: string) =>
  text.replace(
    /[\ufb00-\ufb04]/g,
    (c) => ({ ﬀ: "ff", ﬁ: "fi", ﬂ: "fl", ﬃ: "ffi", ﬄ: "ffl" })[c] ?? c,
  );
function accessibilityText(value: PdfOperand): string {
  if (value.kind !== "string") return refuse();
  if (value.bytes[0] === 254 && value.bytes[1] === 255) {
    if (value.bytes.length % 2) return refuse();
    return new TextDecoder("utf-16be", { fatal: true }).decode(
      Uint8Array.from(value.bytes.slice(2)),
    );
  }
  if (value.bytes.some((n) => n < 32 || n > 126)) return refuse();
  return String.fromCharCode(...value.bytes);
}
const multiply = (a: Matrix, b: Matrix): Matrix => [
  a[0] * b[0] + a[2] * b[1],
  a[1] * b[0] + a[3] * b[1],
  a[0] * b[2] + a[2] * b[3],
  a[1] * b[2] + a[3] * b[3],
  a[0] * b[4] + a[2] * b[5] + a[4],
  a[1] * b[4] + a[3] * b[5] + a[5],
];
const point = (m: Matrix, x: number, y: number): [number, number] => [
  m[0] * x + m[2] * y + m[4],
  m[1] * x + m[3] * y + m[5],
];
function bounds(points: [number, number][]): Box {
  if (!points.length) return refuse();
  let minX = Infinity,
    minY = Infinity,
    maxX = -Infinity,
    maxY = -Infinity;
  for (const [x, y] of points) {
    if (
      !Number.isFinite(x) ||
      !Number.isFinite(y) ||
      Math.abs(x) > 1e9 ||
      Math.abs(y) > 1e9
    )
      return refuse();
    minX = Math.min(minX, x);
    maxX = Math.max(maxX, x);
    minY = Math.min(minY, y);
    maxY = Math.max(maxY, y);
  }
  return { x: minX, y: minY, width: maxX - minX, height: maxY - minY };
}
const corners = (b: Box): [number, number][] => [
  [b.x, b.y],
  [b.x + b.width, b.y],
  [b.x + b.width, b.y + b.height],
  [b.x, b.y + b.height],
];
const transform = (m: Matrix, b: Box) =>
  bounds(corners(b).map(([x, y]) => point(m, x, y)));
const intersects = (a: Box, b: Box) =>
  a.x < b.x + b.width - 0.001 &&
  b.x < a.x + a.width - 0.001 &&
  a.y < b.y + b.height - 0.001 &&
  b.y < a.y + a.height - 0.001;
const inside = (a: Box, b: Box) =>
  a.x >= b.x - 0.01 &&
  a.y >= b.y - 0.01 &&
  a.x + a.width <= b.x + b.width + 0.01 &&
  a.y + a.height <= b.y + b.height + 0.01;
const intersection = (a: Box, b: Box): Box => ({
  x: Math.max(a.x, b.x),
  y: Math.max(a.y, b.y),
  width: Math.max(
    0,
    Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x),
  ),
  height: Math.max(
    0,
    Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y),
  ),
});
const num = (v: PdfOperand | undefined) =>
  v?.kind === "number" ? v.value : refuse();
const name = (v: PdfOperand | undefined) =>
  v?.kind === "name" ? v.value : refuse();
const numbers = (values: PdfOperand[], count: number) =>
  values.length === count ? values.map(num) : refuse();
const matrix = (values: number[]): Matrix =>
  values.length === 6 ? (values as Matrix) : refuse();
const expand = (b: Box, n: number): Box => ({
  x: b.x - n,
  y: b.y - n,
  width: b.width + 2 * n,
  height: b.height + 2 * n,
});

/** A coarse spatial index bounds comparisons for PDFs drawing thousands of logo pixels. */
class PaintedRegions {
  private cells = new Map<string, Box[]>();
  private keys(b: Box): string[] {
    const result: string[] = [];
    for (
      let x = Math.floor(b.x / 32);
      x <= Math.floor((b.x + b.width) / 32);
      x++
    )
      for (
        let y = Math.floor(b.y / 32);
        y <= Math.floor((b.y + b.height) / 32);
        y++
      ) {
        if (result.length > 4096) return resource();
        result.push(`${x},${y}`);
      }
    return result;
  }
  add(b: Box) {
    for (const key of this.keys(b)) {
      const list = this.cells.get(key) ?? [];
      list.push(b);
      this.cells.set(key, list);
    }
  }
  overlaps(b: Box, ignored: ReadonlySet<Box> = new Set()) {
    return this.keys(b).some((key) =>
      this.cells
        .get(key)
        ?.some((other) => !ignored.has(other) && intersects(b, other)),
    );
  }
}

function contentBytes(pdf: PDF, object: PdfObject | undefined): Uint8Array {
  const chunks: Uint8Array[] = [];
  let size = 0;
  const visit = (o: PdfObject | undefined, depth: number) => {
    if (depth > 16) return resource();
    if (o?.type === "ref")
      return visit(pdf.context.resolve(o) ?? undefined, depth + 1);
    if (o instanceof PdfArray) {
      for (const item of o) visit(item, depth + 1);
      return;
    }
    if (!(o instanceof PdfStream)) return refuse();
    const bytes = o.getDecodedData();
    size += bytes.length + 1;
    if (size > 20 * 1024 * 1024) return resource();
    chunks.push(bytes);
  };
  visit(object, 0);
  const result = new Uint8Array(size);
  let offset = 0;
  for (const bytes of chunks) {
    result.set(bytes, offset);
    offset += bytes.length;
    result[offset++] = 32;
  }
  return result;
}

const lineArea = (a: [number, number], b: [number, number]) =>
  (a[0] * b[1] - b[0] * a[1]) / 2;
function curveArea(p: [number, number][]) {
  const coefficients = (axis: number) => [
    p[0][axis],
    3 * (p[1][axis] - p[0][axis]),
    3 * (p[2][axis] - 2 * p[1][axis] + p[0][axis]),
    p[3][axis] - 3 * p[2][axis] + 3 * p[1][axis] - p[0][axis],
  ];
  const x = coefficients(0),
    y = coefficients(1);
  let area = 0;
  for (let i = 0; i < 4; i++)
    for (let j = 1; j < 4; j++)
      area += (x[i] * j * y[j] - y[i] * j * x[j]) / (i + j) / 2;
  return area;
}
const closedArea = (p: Path) =>
  p.area + (p.current && p.start ? lineArea(p.current, p.start) : 0);
type Path = {
  area: number;
  points: [number, number][];
  segments: Box[];
  rectangles: Box[];
  rectangleOnly: boolean;
  current: [number, number] | null;
  start: [number, number] | null;
};
const emptyPath = (): Path => ({
  area: 0,
  points: [],
  segments: [],
  rectangles: [],
  rectangleOnly: true,
  current: null,
  start: null,
});
function pathOperation(
  path: Path,
  op: string,
  args: PdfOperand[],
  ctm: Matrix,
): boolean {
  if (op === "re") {
    const [x, y, w, h] = numbers(args, 4),
      ps = corners({ x, y, width: w, height: h }).map(([a, b]) =>
        point(ctm, a, b),
      );
    path.rectangleOnly =
      path.rectangleOnly &&
      ps.every(
        (p, i) => p[0] === ps[(i + 1) % 4][0] || p[1] === ps[(i + 1) % 4][1],
      );
    path.area = closedArea(path);
    for (let i = 0; i < 4; i++) path.area += lineArea(ps[i], ps[(i + 1) % 4]);
    path.points.push(...ps);
    path.rectangles.push(bounds(ps));
    for (let i = 0; i < 4; i++)
      path.segments.push(bounds([ps[i], ps[(i + 1) % 4]]));
    path.current = ps[0];
    path.start = ps[0];
    return true;
  }
  if (op === "m") {
    const [x, y] = numbers(args, 2);
    path.area = closedArea(path);
    path.current = point(ctm, x, y);
    path.start = path.current;
    path.points.push(path.current);
    path.rectangleOnly = false;
    return true;
  }
  if (op === "l") {
    const [x, y] = numbers(args, 2),
      end = point(ctm, x, y);
    if (!path.current) return refuse();
    path.area += lineArea(path.current, end);
    path.segments.push(bounds([path.current, end]));
    path.points.push(end);
    path.current = end;
    path.rectangleOnly = false;
    return true;
  }
  if (["c", "v", "y"].includes(op)) {
    const ns = numbers(args, op === "c" ? 6 : 4);
    if (!path.current) return refuse();
    const ps: [number, number][] = [path.current];
    for (let i = 0; i < ns.length; i += 2)
      ps.push(point(ctm, ns[i], ns[i + 1]));
    const curve =
      op === "c"
        ? ps
        : op === "v"
          ? [ps[0], ps[0], ps[1], ps[2]]
          : [ps[0], ps[1], ps[2], ps[2]];
    path.area += curveArea(curve);
    path.segments.push(bounds(ps));
    path.points.push(...ps.slice(1));
    path.current = ps.at(-1) ?? refuse();
    path.rectangleOnly = false;
    return true;
  }
  if (op === "h") {
    numbers(args, 0);
    if (!path.current || !path.start) return refuse();
    path.area += lineArea(path.current, path.start);
    path.segments.push(bounds([path.current, path.start]));
    path.current = path.start;
    return true;
  }
  return false;
}

/** Type3 glyph programs have their own coordinate system, independent of advance boxes. */
function glyphInk(
  pdf: PDF,
  font: PdfDict,
  code: number,
): { boxes: Box[]; advance: number; matrix: Matrix } {
  const resolve = (ref: Parameters<typeof pdf.context.resolve>[0]) =>
    pdf.context.resolve(ref);
  const encoding = font.getDict("Encoding", resolve),
    differences = encoding?.getArray("Differences", resolve);
  if (!differences) return refuse();
  let at = 0,
    glyphName: string | undefined;
  for (const item of differences) {
    if (item.type === "number") at = item.value;
    else if (item.type === "name") {
      if (at === code) glyphName = item.value;
      at++;
    } else return refuse();
  }
  if (!glyphName) return refuse();
  const proc = font.getDict("CharProcs", resolve)?.get(glyphName, resolve);
  if (!(proc instanceof PdfStream)) return refuse();
  const fm = font.getArray("FontMatrix", resolve);
  if (!fm) return refuse();
  const fontMatrix = matrix(
    [...fm].map((v) => (v.type === "number" ? v.value : refuse())),
  );
  const widths = font.getArray("Widths", resolve),
    first = font.getNumber("FirstChar", resolve)?.value;
  if (!widths || first === undefined) return refuse();
  const width = widths.at(code - first, resolve);
  if (width?.type !== "number") return refuse();
  let path = emptyPath(),
    seenMetrics = false;
  let declared: Box | null = null;
  const boxes: Box[] = [];
  for (const { operator: op, operands: args } of readPdfOperations(
    proc.getDecodedData(),
    { maxOperations: 10_000 },
  )) {
    if (!seenMetrics) {
      if (op !== "d1") return refuse();
      const values = numbers(args, 6);
      if (values[0] !== width.value || values[1] !== 0) return refuse();
      declared = {
        x: values[2],
        y: values[3],
        width: values[4] - values[2],
        height: values[5] - values[3],
      };
      if (declared.width < 0 || declared.height < 0) return refuse();
      seenMetrics = true;
      continue;
    }
    if (pathOperation(path, op, args, identity())) continue;
    if (op === "f") {
      numbers(args, 0);
      if (path.points.length && Math.abs(closedArea(path)) > 1e-8)
        boxes.push(bounds(path.points));
      path = emptyPath();
    } else if (op === "n") {
      numbers(args, 0);
      path = emptyPath();
    } else return refuse();
  }
  if (
    !seenMetrics ||
    path.points.length ||
    !declared ||
    boxes.some((box) => !inside(box, declared))
  )
    return refuse();
  return { boxes, advance: width.value, matrix: fontMatrix };
}

type State = {
  ctm: Matrix;
  clip: Box;
  clipExact: boolean;
  fill: number[];
  stroke: number[];
  lineWidth: number;
  cap: number;
  join: number;
  miter: number;
  font: PdfDict | null;
  fontName: string;
  fontSize: number;
  spacing: number;
  wordSpacing: number;
  hscale: number;
  leading: number;
  rise: number;
  renderMode: number;
};
const dark = (color: number[]) => color.some((n) => n < 0.8);
const light = (color: number[]) => color.every((n) => n >= 0.8);
function color(args: PdfOperand[], kind: string): number[] {
  const v = numbers(args, kind === "g" ? 1 : kind === "rg" ? 3 : 4);
  if (v.some((n) => n < 0 || n > 1)) return refuse();
  return kind === "g"
    ? [v[0], v[0], v[0]]
    : kind === "rg"
      ? v
      : [
          (1 - v[0]) * (1 - v[3]),
          (1 - v[1]) * (1 - v[3]),
          (1 - v[2]) * (1 - v[3]),
        ];
}

/** Interpret supported paint and account for every source code before trusting extracted rows. */
export async function inspectBankSourcePage(pdf: PDF, page: PDFPage) {
  const media = page.getMediaBox(),
    crop = page.getCropBox();
  if (
    page.rotation ||
    !inside(crop, media) ||
    !inside(media, crop) ||
    page.dict.has("Annots") ||
    pdf.getCatalog().has("OCProperties")
  )
    return refuse();
  const bytes = contentBytes(pdf, page.dict.get("Contents"));
  // Bound syntax and operator work before the library allocates extracted records.
  for (const operation of readPdfOperations(bytes)) void operation;
  const extracted = page.extractText();
  const chars = extracted.lines
    .flatMap((l) => l.spans.flatMap((s) => s.chars))
    .filter((c) => Number.isInteger(c.sequenceIndex))
    .sort((a, b) => (a.sequenceIndex ?? -1) - (b.sequenceIndex ?? -1));
  if (chars.length > 1_000_000) return resource();
  if (
    chars.some(
      (c, i) =>
        c.sequenceIndex !== i ||
        !c.char ||
        Array.from(c.char).some(
          (value) => value.charCodeAt(0) < 9 || value === "\uFFFD",
        ),
    )
  )
    return refuse();
  const resources = page.getResources(),
    resolve = (ref: Parameters<typeof pdf.context.resolve>[0]) =>
      pdf.context.resolve(ref);
  let state: State = {
    ctm: identity(),
    clip: crop,
    clipExact: true,
    fill: [0, 0, 0],
    stroke: [0, 0, 0],
    lineWidth: 1,
    cap: 0,
    join: 0,
    miter: 10,
    font: null,
    fontName: "",
    fontSize: 0,
    spacing: 0,
    wordSpacing: 0,
    hscale: 1,
    leading: 0,
    rise: 0,
    renderMode: 0,
  };
  const stack: State[] = [],
    priorText = new PaintedRegions(),
    darkBackground = new PaintedRegions();
  const glyphs = new Map<PdfDict, Map<number, ReturnType<typeof glyphInk>>>();
  let path = emptyPath(),
    pendingClip = false,
    inText = false,
    trackedAdvance = true,
    tm = identity(),
    tlm = identity(),
    index = 0,
    textObject = 0;
  const marked: { start: number; text?: string }[] = [];
  // LibPDF does not restore Tf with Q. Refuse that ambiguous decoder state unless Tf resets it.
  let decoderFont: PdfDict | null = null,
    decoderSize = 0;
  const images: { bounds: Box; fingerprint: string }[] = [];
  const move = (x: number, y: number) => {
    tlm = multiply(tlm, [1, 0, 0, 1, x, y]);
    tm = [...tlm];
    trackedAdvance = true;
  };
  let previousGlyph:
    | {
        index: number;
        textObject: number;
        font: PdfDict | null;
        signature: string;
        baseline: number;
        x: number;
        boxes: Box[];
      }
    | undefined;
  const checkInk = (boxes: Box[]) => {
    const char = chars[index - 1];
    const signature = [
      state.fontSize,
      state.hscale,
      state.rise,
      ...state.fill,
      ...state.ctm,
      ...tm.slice(0, 4),
    ].join(",");
    const adjacent =
      previousGlyph &&
      previousGlyph.index === index - 1 &&
      previousGlyph.textObject === textObject &&
      previousGlyph.font === state.font &&
      previousGlyph.signature === signature &&
      previousGlyph.baseline === char.baseline &&
      previousGlyph.x < char.bbox.x;
    // Normal kerning may intersect adjacent glyph bounds. Only the immediately
    // preceding glyph in the same ordered text object may share an edge; a later
    // glyph must extend to the right and cannot contain earlier evidence.
    for (const box of boxes) {
      const kerned = new Set(
        adjacent && previousGlyph
          ? previousGlyph.boxes.filter(
              (previous) =>
                previous.x < box.x &&
                previous.x + previous.width < box.x + box.width &&
                !inside(previous, box),
            )
          : [],
      );
      if (
        box.width <= 0 ||
        box.height <= 0 ||
        !inside(box, crop) ||
        !inside(box, state.clip) ||
        darkBackground.overlaps(box) ||
        priorText.overlaps(box, kerned)
      )
        return refuse();
    }
    for (const box of boxes) priorText.add(box);
    previousGlyph = {
      index,
      textObject,
      font: state.font,
      signature,
      baseline: char.baseline,
      x: char.bbox.x,
      boxes,
    };
  };
  const show = (bytes: number[]) => {
    if (
      !inText ||
      !state.clipExact ||
      !state.font ||
      state.font !== decoderFont ||
      state.fontSize !== decoderSize ||
      state.fontSize <= 0 ||
      state.renderMode !== 0 ||
      !dark(state.fill)
    )
      return refuse();
    const subtype = state.font.getName("Subtype", resolve)?.value;
    const composite = subtype === "Type0";
    if (
      composite &&
      state.font.getName("Encoding", resolve)?.value !== "Identity-H"
    )
      return refuse();
    if (
      !["Type0", "Type1", "TrueType", "Type3"].includes(subtype ?? "") ||
      (composite && bytes.length % 2)
    )
      return refuse();
    for (let i = 0; i < bytes.length; i += composite ? 2 : 1) {
      const code = composite ? bytes[i] * 256 + bytes[i + 1] : bytes[i],
        char = chars[index++];
      if (!char) return refuse();
      if (subtype === "Type3") {
        if (!trackedAdvance) return refuse();
        let cache = glyphs.get(state.font);
        if (!cache) {
          cache = new Map();
          glyphs.set(state.font, cache);
        }
        let glyph = cache.get(code);
        if (!glyph) {
          glyph = glyphInk(pdf, state.font, code);
          cache.set(code, glyph);
        }
        const trm = multiply(multiply(state.ctm, tm), [
          state.fontSize * state.hscale,
          0,
          0,
          state.fontSize,
          0,
          state.rise,
        ]);
        const m = multiply(trm, glyph.matrix);
        if (Math.abs(m[0] * m[3] - m[1] * m[2]) < 1e-12) return refuse();
        const ink = glyph.boxes.map((box) => transform(m, box));
        if (char.char.trim()) {
          if (!ink.length) return refuse();
          checkInk(ink);
        } else if (ink.length) return refuse();
        // Preserve the extractor's logical advance positions for column assignment; actual ink is checked separately.
        const advance =
          point(glyph.matrix, glyph.advance, 0)[0] - glyph.matrix[4];
        tm = multiply(tm, [
          1,
          0,
          0,
          1,
          (advance * state.fontSize +
            state.spacing +
            (code === 32 ? state.wordSpacing : 0)) *
            state.hscale,
          0,
        ]);
      } else {
        if (char.char.trim()) checkInk([char.bbox]);
        trackedAdvance = false;
      }
    }
  };
  const finishPath = (op: string) => {
    if (inText) return refuse();
    if (pendingClip) {
      if (!path.points.length) return refuse();
      state.clipExact =
        state.clipExact && path.rectangleOnly && path.rectangles.length === 1;
      state.clip = intersection(state.clip, bounds(path.points));
      pendingClip = false;
    }
    if (["s", "b", "b*"].includes(op)) pathOperation(path, "h", [], state.ctm);
    const stroke = ["S", "s", "B", "B*", "b", "b*"].includes(op),
      fill = ["f", "f*", "F", "B", "B*", "b", "b*"].includes(op);
    const paints: Box[] = [];
    if (fill && path.points.length) paints.push(bounds(path.points));
    if (stroke) {
      const scale = Math.max(
        Math.hypot(state.ctm[0], state.ctm[1]),
        Math.hypot(state.ctm[2], state.ctm[3]),
      );
      const radius =
        Math.max(0.5, (state.lineWidth * scale) / 2) *
        (state.join === 0 ? Math.max(1, state.miter) : 1);
      for (const segment of path.segments) paints.push(expand(segment, radius));
    }
    for (const paint of paints) {
      const visible = intersection(paint, state.clip);
      if (!visible.width || !visible.height) continue;
      if (priorText.overlaps(visible)) return refuse();
      if ((fill && !light(state.fill)) || (stroke && !light(state.stroke)))
        darkBackground.add(visible);
    }
    path = emptyPath();
  };
  for (const { operator: op, operands: args } of readPdfOperations(bytes)) {
    if (pathOperation(path, op, args, state.ctm)) {
      if (inText) return refuse();
      continue;
    }
    if (["n", "f", "f*", "F", "S", "s", "B", "B*", "b", "b*"].includes(op)) {
      numbers(args, 0);
      finishPath(op);
      continue;
    }
    if (op === "q") {
      numbers(args, 0);
      if (stack.length >= 32) return resource();
      stack.push({ ...state, ctm: [...state.ctm], clip: { ...state.clip } });
    } else if (op === "Q") {
      numbers(args, 0);
      state = stack.pop() ?? refuse();
    } else if (op === "cm")
      state.ctm = multiply(state.ctm, matrix(numbers(args, 6)));
    else if (op === "W" || op === "W*") {
      numbers(args, 0);
      if (pendingClip) return refuse();
      pendingClip = true;
    } else if (op === "g" || op === "rg" || op === "k")
      state.fill = color(args, op);
    else if (op === "G" || op === "RG" || op === "K")
      state.stroke = color(args, op.toLowerCase());
    else if (op === "w") {
      state.lineWidth = numbers(args, 1)[0];
      if (state.lineWidth < 0) return refuse();
    } else if (op === "J" || op === "j") {
      const v = numbers(args, 1)[0];
      if (![0, 1, 2].includes(v)) return refuse();
      if (op === "J") state.cap = v;
      else state.join = v;
    } else if (op === "M") {
      state.miter = numbers(args, 1)[0];
      if (state.miter < 1 || state.miter > 100) return refuse();
    } else if (op === "d") {
      if (
        args.length !== 2 ||
        args[0].kind !== "array" ||
        args[0].items.some((v) => num(v) < 0) ||
        num(args[1]) < 0
      )
        return refuse();
    } else if (op === "gs") {
      if (args.length !== 1) return refuse();
      const gs = resources
        .getDict("ExtGState", resolve)
        ?.getDict(name(args[0]), resolve);
      if (!gs) return refuse();
      for (const [key, raw] of gs) {
        const v = raw.type === "ref" ? resolve(raw) : raw;
        if (
          key.value === "Type" &&
          v?.type === "name" &&
          v.value === "ExtGState"
        )
          continue;
        if (
          ["ca", "CA"].includes(key.value) &&
          v?.type === "number" &&
          v.value === 1
        )
          continue;
        if (key.value === "BM" && v?.type === "name" && v.value === "Normal")
          continue;
        if (key.value === "SMask" && v?.type === "name" && v.value === "None")
          continue;
        return refuse();
      }
    } else if (op === "BT") {
      numbers(args, 0);
      if (inText) return refuse();
      inText = true;
      textObject++;
      tm = identity();
      tlm = identity();
      trackedAdvance = true;
    } else if (op === "ET") {
      numbers(args, 0);
      if (!inText) return refuse();
      inText = false;
    } else if (op === "Tf") {
      if (args.length !== 2) return refuse();
      state.fontName = name(args[0]);
      state.fontSize = num(args[1]);
      state.font =
        resources.getDict("Font", resolve)?.getDict(state.fontName, resolve) ??
        null;
      decoderFont = state.font;
      decoderSize = state.fontSize;
    } else if (op === "Tm") {
      if (!inText) return refuse();
      tm = matrix(numbers(args, 6));
      tlm = [...tm];
      trackedAdvance = true;
    } else if (op === "Td" || op === "TD") {
      if (!inText) return refuse();
      const [x, y] = numbers(args, 2);
      if (op === "TD") state.leading = -y;
      move(x, y);
    } else if (op === "T*") {
      numbers(args, 0);
      if (!inText) return refuse();
      move(0, -state.leading);
    } else if (["Tc", "Tw", "Tz", "TL", "Ts", "Tr"].includes(op)) {
      const v = numbers(args, 1)[0];
      if (op === "Tc") state.spacing = v;
      else if (op === "Tw") state.wordSpacing = v;
      else if (op === "Tz") state.hscale = v / 100;
      else if (op === "TL") state.leading = v;
      else if (op === "Ts") state.rise = v;
      else state.renderMode = v;
    } else if (op === "Tj" || op === "'" || op === '"') {
      if (args.length !== (op === '"' ? 3 : 1)) return refuse();
      if (op === '"') {
        state.wordSpacing = num(args[0]);
        state.spacing = num(args[1]);
      }
      if (op !== "Tj") move(0, -state.leading);
      const value = args.at(-1);
      if (value?.kind !== "string") return refuse();
      show(value.bytes);
    } else if (op === "TJ") {
      if (args.length !== 1 || args[0].kind !== "array") return refuse();
      for (const item of args[0].items) {
        if (item.kind === "string") show(item.bytes);
        else if (item.kind === "number")
          tm = multiply(tm, [
            1,
            0,
            0,
            1,
            (-item.value / 1000) * state.fontSize * state.hscale,
            0,
          ]);
        else return refuse();
      }
    } else if (op === "BMC" || op === "BDC") {
      if (args.length !== (op === "BMC" ? 1 : 2) || name(args[0]) === "OC")
        return refuse();
      if (
        op === "BDC" &&
        (args[1].kind !== "dictionary" ||
          Object.keys(args[1].entries).some(
            (k) =>
              ![
                "MCID",
                "Type",
                "Subtype",
                "Attached",
                "BBox",
                "ActualText",
              ].includes(k),
          ))
      )
        return refuse();
      const actual =
        args[1]?.kind === "dictionary" ? args[1].entries.ActualText : undefined;
      marked.push({
        start: index,
        text: actual ? accessibilityText(actual) : undefined,
      });
      if (marked.length > 32) return resource();
    } else if (op === "EMC") {
      numbers(args, 0);
      const entry = marked.pop();
      if (!entry) return refuse();
      if (
        entry.text !== undefined &&
        expandPdfLigatures(
          chars
            .slice(entry.start, index)
            .map((c) => c.char)
            .join(""),
        ) !== entry.text
      )
        return refuse();
    } else if (op === "Do") {
      if (inText || args.length !== 1) return refuse();
      const object = resources
        .getDict("XObject", resolve)
        ?.get(name(args[0]), resolve);
      if (
        !(object instanceof PdfStream) ||
        object.getName("Subtype", resolve)?.value !== "Image"
      )
        return refuse();
      const fingerprint = await fingerprintPdfImage(pdf, object);
      if (!INFORMATION_IMAGE_DEFINITIONS.has(fingerprint)) return refuse();
      const imageBounds = intersection(
        transform(state.ctm, { x: 0, y: 0, width: 1, height: 1 }),
        state.clip,
      );
      if (
        !imageBounds.width ||
        !imageBounds.height ||
        priorText.overlaps(imageBounds)
      )
        return refuse();
      // Even known artwork cannot obscure later identity, period or transaction evidence.
      darkBackground.add(imageBounds);
      images.push({ bounds: imageBounds, fingerprint });
    } else return refuse();
  }
  if (
    inText ||
    stack.length ||
    marked.length ||
    pendingClip ||
    path.points.length ||
    index !== chars.length
  )
    return refuse();
  return { ...extracted, images };
}

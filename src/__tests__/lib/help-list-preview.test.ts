import {
  buildHelpArticlePreviewText,
  escapeRegExp,
  splitHighlightParts,
} from "../../lib/help-list-preview";

describe("escapeRegExp", () => {
  it("escapes regex metacharacters", () => {
    expect(escapeRegExp("a.b")).toBe("a\\.b");
    expect(escapeRegExp("(x)")).toBe("\\(x\\)");
    expect(escapeRegExp("[y]")).toBe("\\[y\\]");
  });
});

describe("splitHighlightParts", () => {
  it("returns a single non-highlight segment when query is empty or whitespace", () => {
    expect(splitHighlightParts("Hello world", "")).toEqual([
      { text: "Hello world", highlight: false },
    ]);
    expect(splitHighlightParts("Hello world", "   ")).toEqual([
      { text: "Hello world", highlight: false },
    ]);
  });

  it("returns empty array for empty text", () => {
    expect(splitHighlightParts("", "foo")).toEqual([]);
  });

  it("splits case-insensitively and marks matches", () => {
    expect(splitHighlightParts("Hello HELLO hello", "hello")).toEqual([
      { text: "Hello", highlight: true },
      { text: " ", highlight: false },
      { text: "HELLO", highlight: true },
      { text: " ", highlight: false },
      { text: "hello", highlight: true },
    ]);
  });

  it("treats regex special characters in query as literals", () => {
    const parts = splitHighlightParts("Use (x) for groups", "(x)");
    expect(parts.some((p) => p.highlight && p.text === "(x)")).toBe(true);
  });
});

describe("buildHelpArticlePreviewText", () => {
  const item = (overrides: Partial<{ title: string; description: string; steps?: string[] }> = {}) => ({
    title: "My title",
    description: "First line of body.",
    steps: [] as string[] | undefined,
    ...overrides,
  });

  it("returns full description when query is empty", () => {
    expect(
      buildHelpArticlePreviewText({
        item: item({ description: "Full desc" }),
        sectionTitle: "Section",
        query: "",
      }),
    ).toBe("Full desc");
  });

  it("returns full description when query is only whitespace", () => {
    expect(
      buildHelpArticlePreviewText({
        item: item({ description: "Body" }),
        sectionTitle: "Section",
        query: " \t ",
      }),
    ).toBe("Body");
  });

  it("prefers a snippet from description when it matches", () => {
    const prefix = "x".repeat(50);
    const suffix = "y".repeat(50);
    const description = `${prefix}FINDME${suffix}`;
    const out = buildHelpArticlePreviewText({
      item: item({ description }),
      sectionTitle: "Section",
      query: "FINDME",
    });
    expect(out).toContain("FINDME");
    expect(out.startsWith("…")).toBe(true);
    expect(out.endsWith("…")).toBe(true);
  });

  it("uses first matching step when description does not match", () => {
    const step = `${"z".repeat(45)}STEPMATCH${"z".repeat(45)}`;
    const out = buildHelpArticlePreviewText({
      item: item({
        description: "No query here",
        steps: ["Other", step],
      }),
      sectionTitle: "Section",
      query: "STEPMATCH",
    });
    expect(out).toContain("STEPMATCH");
    expect(out.startsWith("…")).toBe(true);
  });

  it("uses full description when only title matches", () => {
    const out = buildHelpArticlePreviewText({
      item: item({
        title: "UniqueTitleWord",
        description: "Desc body stays whole.",
      }),
      sectionTitle: "Section",
      query: "UniqueTitleWord",
    });
    expect(out).toBe("Desc body stays whole.");
  });

  it("uses full description when only section title matches", () => {
    const out = buildHelpArticlePreviewText({
      item: item({
        title: "T",
        description: "Only this.",
      }),
      sectionTitle: "SectionOnlyMatch",
      query: "SectionOnly",
    });
    expect(out).toBe("Only this.");
  });
});

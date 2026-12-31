import assert from "node:assert/strict";
import { describe, it } from "@effect/vitest";
import {
  markdownText,
  parseMarkdown,
  toggleCheckbox,
} from "../src/lib/markdown.ts";
import type { Block, Inline } from "../src/lib/markdown.ts";

/** Shows how inline content parsed, such as `strong(a emphasis(b))`. */
function inline(nodes: Inline[]): string {
  return nodes
    .map((node) => {
      if (typeof node === "string") return node;
      if (node.type === "url") return `url(${node.href})`;
      if (node.type === "escape") return node.text;
      if (node.type === "code") return `code(${node.text})`;
      const target = node.type === "link" ? `${node.href}, ` : "";
      return `${node.type}(${target}${inline(node.children)})`;
    })
    .join("");
}

function checkboxOffsets(block: Block): number[] {
  if (block.type === "quote") return block.children.flatMap(checkboxOffsets);
  if (block.type !== "list") return [];
  return block.items.flatMap(({ checkbox, children }) => [
    ...(checkbox ? [checkbox.offset] : []),
    ...children.flatMap(checkboxOffsets),
  ]);
}

function show(block: Block): unknown {
  switch (block.type) {
    case "paragraph": {
      return inline(block.children);
    }
    case "heading": {
      return [`h${block.level}`, inline(block.children)];
    }
    case "code": {
      return ["code", block.language, block.text];
    }
    case "quote": {
      return ["quote", ...block.children.map(show)];
    }
    case "table": {
      return [
        "table",
        ...[block.header, ...block.rows].map(({ cells }) =>
          cells.map(({ children }) => inline(children))
        ),
      ];
    }
    case "list": {
      return [
        block.ordered ? "ol" : "ul",
        ...block.items.map(({ number, checkbox, children }) => [
          ...(number === undefined ? [] : [number]),
          ...(checkbox === undefined ? [] : [{ checkbox: checkbox.mark }]),
          ...children.map(show),
        ]),
      ];
    }
  }
}

function parse(body: string) {
  return parseMarkdown(body).map(show);
}

function assertParses(cases: Record<string, unknown[] | string>) {
  for (const [body, expected] of Object.entries(cases)) {
    const blocks = typeof expected === "string" ? [expected] : expected;
    assert.deepEqual(parse(body), blocks, body);
  }
}

function assertAsTyped(bodies: string[]) {
  for (const body of bodies) assert.deepEqual(parse(body), [body], body);
}

describe("parseMarkdown", () => {
  it("styles text", () => {
    assertParses({
      "a **b** *c* _d_ __e__ ~~f~~ ||g||":
        "a strong(b) emphasis(c) emphasis(d) underline(e) strikethrough(f) spoiler(g)",
      "***a***": "strong(emphasis(a))",
      "***a* b**": "strong(emphasis(a) b)",
      "*a**b**c*": "emphasis(astrong(b)c)",
      "**a *b***": "strong(a emphasis(b))",
      "**a\nb**": "strong(a\nb)",
      "**a __b** c__": "strong(a __b) c__",
      // Styles don't reach past blocks
      "||a\n# b\nc||": ["||a", ["h1", "b"], "c||"],
    });
  });

  it("leaves other text as typed", () => {
    assertAsTyped([
      "",
      "a\n\n  b\n",
      "2 * 3 * 4, a ** b, a || b || c",
      "snake_case_name and __a",
      "**a",
      "a** b",
      "f*** and ****",
      "#a ####",
      "#### a",
      ">:( >a",
      "-a *",
      "2024. a",
      "[a] (b) [c](d)",
      "```js\nunclosed",
      String.raw`¯\_(ツ)_/¯`,
      String.raw`C:\Users\a`,
      "<b>a</b> &amp;",
    ]);
  });

  it("escapes marks", () => {
    assertParses({
      "\\*a\\* \\`b\\` \\[c\\]": "*a* `b` [c]",
      "\\# a\n\\- b\n\\> c": "# a\n- b\n> c",
      [String.raw`a\-b\#c`]: String.raw`a\-b\#c`,
      [String.raw`\#a`]: String.raw`\#a`,
      [String.raw`\-# a`]: String.raw`\-# a`,
      "**a\\*\\***": "strong(a**)",
    });
  });

  it("keeps code as typed", () => {
    assertParses({
      "`**a** https://x.com` b": "code(**a** https://x.com) b",
      "``a`b`` ` c": "code(a`b) ` c",
      "`` `a` ``": "code(`a`)",
      "**`a**`": "**code(a**)",
      "a\n```rs\nfn a() {\n\n  *b\n}\n```\nc": [
        "a",
        ["code", "rs", "fn a() {\n\n  *b\n}"],
        "c",
      ],
      "```\na```": [["code", "", "a"]],
      "```a b```": "code(a b)",
    });
  });

  it("parses blocks and drops the blank lines around them", () => {
    assertParses({
      "# a *b*\nc\n\nd\n\n### e": [
        ["h1", "a emphasis(b)"],
        "c\n\nd",
        ["h3", "e"],
      ],
      "> \n> a\n>\nb": [["quote", "a"], "b"],
      "> a\n>\n> - b\nc": [["quote", "a", ["ul", ["b"]]], "c"],
      "a\n- b\n- c\n\nd": ["a", ["ul", ["b"], ["c"]], "d"],
      "3. a\n5. b\n- c": [
        ["ol", [3, "a"], [5, "b"]],
        ["ul", ["c"]],
      ],
    });
  });

  it("nests what is indented in list items", () => {
    assertParses({
      "- a\n  b\n  - c\n    - d\n- e": [
        ["ul", ["a\nb", ["ul", ["c", ["ul", ["d"]]]]], ["e"]],
      ],
      "1. a\n\t- b\n2. c": [["ol", [1, "a", ["ul", ["b"]]], [2, "c"]]],
      "1. a\n   ```\n   b\n\n     c\n   ```\n\nd": [
        ["ol", [1, "a", ["code", "", "b\n\n  c"]]],
        "d",
      ],
    });
  });

  it("parses checklists", () => {
    assertParses({
      "- [ ] a\n  b\n  - [x] *c*\n* [X]  d\n- e": [
        [
          "ul",
          [
            { checkbox: "[ ] " },
            "a\nb",
            ["ul", [{ checkbox: "[x] " }, "emphasis(c)"]],
          ],
          [{ checkbox: "[X]  " }, "d"],
          ["e"],
        ],
      ],
      // Not without a space and text after it, or in numbered lists
      "- [ ]\n- [x]a\n- [y] b\n- [x](https://x.com)": [
        ["ul", ["[ ]"], ["[x]a"], ["[y] b"], ["link(https://x.com, x)"]],
      ],
      "1. [x] a": [["ol", [1, "[x] a"]]],
    });
    assertAsTyped(["[ ] a"]);
  });

  it("finds checkboxes to toggle", () => {
    const body =
      "a\n\n- [ ] [ ] b\r\n  c\r\n\r\n  - [x]  d\n\n> > * [X] e\n> > \n> > \t-  [ ] [x] f";
    const offsets = parseMarkdown(body).flatMap(checkboxOffsets);
    assert.equal(toggleCheckbox(body, 0), body);
    let toggled = body;
    for (const offset of offsets) toggled = toggleCheckbox(toggled, offset);
    assert.equal(
      toggled,
      "a\n\n- [x] [ ] b\r\n  c\r\n\r\n  - [ ]  d\n\n> > * [ ] e\n> > \n> > \t-  [x] [x] f"
    );
    assert.deepEqual(parseMarkdown(toggled).flatMap(checkboxOffsets), offsets);
  });

  it("parses tables", () => {
    assertParses({
      "| a | *b* |\n| --- | :-: |\n| c |  |\nd": [
        ["table", ["a", "emphasis(b)"], ["c", ""]],
        "d",
      ],
      // Outer pipes are optional, and text may be right before the header
      "a\nb | c\n-|-\nd | e\n\nf | g": [
        "a",
        ["table", ["b", "c"], ["d", "e"]],
        "f | g",
      ],
      // Every cell shows, even past the header's
      "|a|b|\n|-|-|\n|c|\n|d|e|f|": [
        ["table", ["a", "b"], ["c"], ["d", "e", "f"]],
      ],
      "|a|\n|-|\n|b|\n- c | d\n> e | f": [
        ["table", ["a"], ["b"]],
        ["ul", ["c | d"]],
        ["quote", "e | f"],
      ],
      "- a\n  |b|\n  |-|\n> |c|\n> |-|": [
        ["ul", ["a", ["table", ["b"]]]],
        ["quote", ["table", ["c"]]],
      ],
      // Escaped pipes are part of a cell
      "|a \\| b|\n|-|\n|`c\\|d` \\|\\|e\\|\\||": [
        ["table", ["a | b"], ["code(c|d) spoiler(e)"]],
      ],
    });
    assertAsTyped([
      "a | b\nc | d",
      "a | b\n--- | --- | ---",
      "a | b\n--- | -a-",
      "a\n---",
    ]);
  });

  it("keeps how tables were written and aligned", () => {
    assert.deepEqual(parseMarkdown(" a|  b  |c \n:-|-:|:-:"), [
      {
        type: "table",
        gap: 0,
        header: {
          cells: [
            { mark: " ", children: ["a"] },
            { mark: "|  ", children: ["b"] },
            { mark: "  |", children: ["c"] },
          ],
          end: " \n:-|-:|:-:",
        },
        alignments: ["left", "right", "center"],
        rows: [],
      },
    ]);
  });

  it("keeps what copying needs to write the Markdown again", () => {
    assert.deepEqual(
      parseMarkdown("a\n\n\n##  b\n\n* _c_\n\n  \\* `` `d` ``"),
      [
        { type: "paragraph", gap: 0, children: ["a"] },
        { type: "heading", gap: 2, level: 2, mark: "##  ", children: ["b"] },
        {
          type: "list",
          gap: 1,
          ordered: false,
          items: [
            {
              number: undefined,
              mark: "* ",
              checkbox: undefined,
              children: [
                {
                  type: "paragraph",
                  gap: 0,
                  children: [
                    { type: "emphasis", mark: "_", children: ["c"] },
                    "\n\n",
                    { type: "escape", text: "*" },
                    " ",
                    { type: "code", mark: "``", text: "`d`" },
                  ],
                },
              ],
            },
          ],
        },
      ]
    );
  });

  it("links URLs in and around styles", () => {
    assertParses({
      "https://x.com/_a_/b*c*": "url(https://x.com/_a_/b*c*)",
      "https://x.com/a__b/~~c||d": "url(https://x.com/a__b/~~c||d)",
      "||x.com|| (_https://x.com/a_) ~~x.com~~.":
        "spoiler(url(http://x.com)) (emphasis(url(https://x.com/a))) strikethrough(url(http://x.com)).",
      "_https://x.com_ __x.com__, **||x.com||**":
        "emphasis(url(https://x.com)) underline(url(http://x.com)), strong(spoiler(url(http://x.com)))",
      "https://x.com/a~~.jpg https://x.com/a~~?b=5 https://x.com/a~~":
        "url(https://x.com/a~~.jpg) url(https://x.com/a~~?b=5) url(https://x.com/a~~)",
      "**a ||https://x.com/b||!**": "strong(a spoiler(url(https://x.com/b))!)",
      "_a ||2*2 https://x.com/b_||_":
        "emphasis(a spoiler(2*2 url(https://x.com/b_)))",
      "**a https://x.com/b.**": "strong(a url(https://x.com/b).)",
      [String.raw`||a https://x.com/b\|| c||`]: String.raw`spoiler(a url(https://x.com/b\||) c)`,
      "||a https://x.com/b||: c": "spoiler(a url(https://x.com/b)): c",
      "https://x.com~ https://x.com/a: _https://x.com/b?: c":
        "url(https://x.com~) url(https://x.com/a:) _url(https://x.com/b?:) c",
      "[a https://x.com/b_]": "[a url(https://x.com/b_)]",
      "**https://x.com/a_ b**": "strong(url(https://x.com/a_) b)",
      "**https://x.com/a**, __x.com/b__":
        "strong(url(https://x.com/a)), underline(url(http://x.com/b))",
      "||https://x.com/a|| _**https://x.com/b_c**_":
        "spoiler(url(https://x.com/a)) emphasis(strong(url(https://x.com/b_c)))",
    });
  });

  it("links text to URLs", () => {
    assertParses({
      "[a **b**](https://x.com/c_(d)_) e":
        "link(https://x.com/c_(d)_, a strong(b)) e",
      "[a [b](https://x.com)": "[a link(https://x.com, b)",
      "[a](https://x.com/a~~)": "link(https://x.com/a~~, a)",
      "**[a](https://x.com)**": "strong(link(https://x.com, a))",
    });
  });

  it("doesn't link text to unsafe or hidden destinations", () => {
    assertAsTyped([
      "[a](javascript:alert(1))",
      "[a](data:text/html,hi)",
      "[a](//x.com)",
      "[a](https://signal.org@evil.com)",
      "[a](https://www.аmazon.com)",
      "[\u202Ea](https://x.com)",
    ]);
    for (const label of [
      "x.com",
      "https://x.com",
      "**x**.com",
      "`x.com`",
      "||x.com||",
      "||a||",
      "x.com👍",
      "x.\u034Fcom",
      "x.\uFE0Fcom",
      "x\u200B.com",
      "x．com",
      "a@x.com",
      "\u200B",
      " ",
    ]) {
      const body = `[${label}](https://evil.com)`;
      assert.doesNotMatch(String(parse(body)), /link\(/u, body);
    }
  });

  it("shows very long messages as typed", () => {
    assertAsTyped(["**a** ".repeat(4000)]);
  });

  it("shows hostile bodies as typed", () => {
    // Anything worse than linear would time out
    for (const unit of ["*", "a * ", "*a ", "_a", "`", "[", "[a]("]) {
      assertAsTyped([unit.repeat(20_000 / unit.length)]);
    }
  });

  it("bounds nesting", () => {
    let depth = 0;
    let blocks = parseMarkdown(`${"> - ".repeat(1000)}a`);
    for (;;) {
      const [block] = blocks;
      if (block?.type === "quote") blocks = block.children;
      else if (block?.type === "list") blocks = block.items[0]?.children ?? [];
      else break;
      depth++;
    }
    assert.equal(depth, 5);
  });

  it("parses each body once", () => {
    assert.equal(parseMarkdown("**a**"), parseMarkdown("**a**"));
  });
});

describe("markdownText", () => {
  it("hides URLs in spoilers within other styles", () => {
    assert.equal(markdownText("_a ||2*2 https://x.com/b_||_"), "a (spoiler)");
  });

  it("drops the marks and hides spoilers", () => {
    assert.equal(
      markdownText("# a\n- **b** ||c||\n> [d](https://x.com)\n```js\ne\n```"),
      "a\nb (spoiler)\nd\ne"
    );
  });

  it("separates the cells of tables", () => {
    assert.equal(
      markdownText("|a|**b**|\n|-|-|\n|c|\\|\\|d\\|\\||"),
      "a | b\nc | (spoiler)"
    );
  });
});

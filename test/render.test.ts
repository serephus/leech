import { afterEach, describe, expect, it } from "vitest";
import {
  buildContext,
  codeBlock,
  configureRender,
  datefmt,
  langExt,
  makeToMarkdown,
  makeToTypst,
  pad,
  regexReplace,
  renderFilename,
  renderTemplate,
  toMarkdown,
  toTypst,
} from "../src/render";
import type { Question, SubmissionDetails } from "../src/types";

const submission: SubmissionDetails = {
  id: 123,
  timestamp: 1704067200, // 2024-01-01T00:00:00Z
  statusDisplay: "Accepted",
  lang: "python3",
  code: "print('hi')\n",
  runtime: "42 ms",
  memory: "13.5 MB",
  runtimePercentile: 88.1,
  memoryPercentile: 75.2,
};

const question: Question = {
  frontendId: "1",
  title: "Two Sum",
  titleSlug: "two-sum",
  difficulty: "Easy",
  tags: ["Array", "Hash Table"],
  contentHtml:
    "<p>Given <code>nums</code>, return <em>indices</em>.</p>" +
    '<pre><code class="language-python">def f(): pass\n</code></pre>' +
    "<p>Up to 10<sup>9</sup>.</p><ul><li>a &lt; b</li></ul>",
  acceptanceRate: 53.2,
  isPaidOnly: false,
};

describe("toMarkdown", () => {
  it("converts common LeetCode HTML", () => {
    const md = toMarkdown(question.contentHtml);
    expect(md).toContain("Given `nums`, return *indices*");
    expect(md).toContain("```python");
    expect(md).toContain("10^9^");
    expect(md).toContain("a < b");
  });

  it("handles empty input", () => {
    expect(toMarkdown("")).toBe("");
  });

  it("does not emit GFM-only syntax", () => {
    const md = toMarkdown(
      "<table><tr><th>a</th><th>b</th></tr><tr><td>1</td><td>2</td></tr></table>"
    );
    expect(md).not.toContain("|");
  });

  it("supports custom sup/sub wrappers", () => {
    const md = toMarkdown("<p>10<sup>9</sup> H<sub>2</sub></p>", {
      superscript: ["<sup>", "</sup>"],
      subscript: ["<sub>", "</sub>"],
    });
    expect(md).toContain("10<sup>9</sup>");
    expect(md).toContain("H<sub>2</sub>");
  });

  it("can disable sup wrapping", () => {
    const md = toMarkdown("<p>10<sup>9</sup></p>", { superscript: false });
    expect(md).toContain("109");
    expect(md).not.toContain("^");
  });

  it("separates non-code pre block lines with blank lines", () => {
    const md = toMarkdown(
      "<pre>\n<strong>Input:</strong> num = 4325\n" +
        "<strong>Output:</strong> 59\n" +
        "<strong>Explanation:</strong> split <code>num1</code>.</pre>"
    );
    expect(md).toContain("**Input:** num = 4325\n\n**Output:** 59\n\n");
    expect(md).toContain("split `num1`.");
  });

  it("keeps standard pre>code blocks fenced in markdown", () => {
    expect(
      toMarkdown('<pre><code class="language-py">x</code></pre>')
    ).toContain("```py");
  });

  it("preserves blank lines inside fenced code blocks", () => {
    const md = toMarkdown(
      '<pre><code class="language-text">a\n\n\nb\n</code></pre>'
    );
    expect(md).toContain("a\n\n\nb");
  });
});

describe("toMarkdown gfm mode", () => {
  it("converts tables to pipe tables", () => {
    const md = toMarkdown(
      "<table><tr><th>a</th><th>b</th></tr><tr><td>1</td><td>2</td></tr></table>",
      { gfm: true }
    );
    expect(md).toContain("| a | b |");
    expect(md).toContain("| 1 | 2 |");
  });

  it("converts strikethrough", () => {
    expect(toMarkdown("<p><del>gone</del></p>", { gfm: true })).toContain(
      "~~gone~~"
    );
  });

  it("handles empty input", () => {
    expect(toMarkdown("", { gfm: true })).toBe("");
  });
});

describe("makeToMarkdown", () => {
  it("applies factory options", () => {
    const md = makeToMarkdown({ headingStyle: "setext" })("<h1>Hi</h1>");
    expect(md).toContain("Hi\n==");
  });

  it("per-call options override factory options", () => {
    const md = makeToMarkdown({ headingStyle: "setext" })("<h1>Hi</h1>", {
      headingStyle: "atx",
    });
    expect(md).toContain("# Hi");
  });

  it("enables gfm from factory options", () => {
    const md = makeToMarkdown({ gfm: true })(
      "<table><tr><th>a</th></tr><tr><td>1</td></tr></table>"
    );
    expect(md).toContain("|");
  });

  it("disables tables in gfm mode", () => {
    const md = makeToMarkdown({ gfm: true, tables: false })(
      "<table><tr><th>a</th></tr><tr><td>1</td></tr></table>"
    );
    expect(md).not.toContain("|");
  });

  it("disables strikethrough in gfm mode", () => {
    const md = makeToMarkdown({ gfm: true, strikethrough: false })(
      "<p><del>gone</del></p>"
    );
    expect(md).not.toContain("~");
  });

  it("preserves indented code blocks and their blank lines", () => {
    const md = makeToMarkdown({ codeBlockStyle: "indented" })(
      "<pre><code>a\n\n\nb\n</code></pre>"
    );
    // The first line keeps its four-space indent (a plain trim() would drop
    // it) and the blank lines inside the block are not collapsed.
    expect(md).toContain("    a\n    \n    \n    b");
  });
});

describe("makeToTypst", () => {
  it("applies custom heading prefixes", () => {
    const ts = makeToTypst({ headingPrefixes: ["", "H1 ", "H2 "] })(
      "<h2>Hi</h2>"
    );
    expect(ts).toContain("H2 Hi");
  });

  it("customizes the code fence", () => {
    const ts = makeToTypst({ codeFence: "~~~" })(
      '<pre><code class="language-python">x\n</code></pre>'
    );
    expect(ts).toContain("~~~python");
  });

  it("disables escaping", () => {
    const ts = makeToTypst({ escape: false })("<p>cost $10</p>");
    expect(ts).toContain("cost $10");
  });

  it("customizes the horizontal rule", () => {
    const ts = makeToTypst({ hr: "#line()" })("<hr>");
    expect(ts).toContain("#line()");
  });

  it("supports custom sup/sub wrappers", () => {
    const ts = makeToTypst({
      superscript: ["#box[#super[", "]]"],
      subscript: ["#box[#sub[", "]]"],
    })("<p>10<sup>9</sup> H<sub>2</sub></p>");
    expect(ts).toContain("10#box[#super[9]]");
    expect(ts).toContain("H#box[#sub[2]]");
  });

  it("can disable sub wrapping", () => {
    const ts = makeToTypst({ subscript: false })("<p>H<sub>2</sub>O</p>");
    expect(ts).toContain("H2O");
  });
});

describe("toTypst", () => {
  it("converts common LeetCode HTML", () => {
    const ts = toTypst(question.contentHtml);
    expect(ts).toContain("Given `nums`, return _indices_.");
    expect(ts).toContain("```python");
    expect(ts).toContain("Up to 10#super[9].");
    expect(ts).toContain("- a < b");
  });

  it("converts sup/sub to native typst syntax", () => {
    const ts = toTypst("<p>H<sub>2</sub>O and 10<sup>9</sup></p>");
    expect(ts).toContain("H#sub[2]O and 10#super[9]");
  });

  it("keeps exponents nested inside inline code", () => {
    // LeetCode wraps each constraint in <code> and puts the exponent in <sup>.
    const ts = toTypst(
      "<ul><li><code>-10<sup>9</sup> &lt;= nums[i] &lt;= 10<sup>9</sup></code></li></ul>"
    );
    expect(ts).toContain("-10#super[9] <= nums\\[i\\] <= 10#super[9]");
    expect(ts).not.toContain("-109");
    // code without sup/sub keeps its raw (monospace) span
    expect(toTypst("<p><code>nums[i]</code></p>")).toContain("`nums[i]`");
  });

  it("separates non-code pre block lines with blank lines", () => {
    const ts = toTypst(
      "<pre>\n<strong>Input:</strong> num = 4325\n" +
        "<strong>Output:</strong> 59\n" +
        "<strong>Explanation:</strong> split <code>num1</code>.</pre>"
    );
    expect(ts).toContain("*Input:* num = 4325\n\n*Output:* 59\n\n");
    expect(ts).toContain("split `num1`.");
    expect(ts).not.toMatch(/```\nnum1/); // the inline code child must not swallow the block
  });

  it("keeps pre line breaks outside inline formatting markers", () => {
    // LeetCode leaves the newline inside the tag (e.g. Example 2 of #2348):
    // <strong>Explanation:\n</strong>. It must not end up inside `*…*`, or
    // the paragraph break in the pre block splits the delimiters.
    const ts = toTypst(
      "<pre><strong>Explanation:\n</strong>There are 5 occurrences.</pre>"
    );
    expect(ts).toBe("*Explanation:*\n\nThere are 5 occurrences.\n");
  });

  it("wraps each line when inline formatting spans pre lines", () => {
    const ts = toTypst("<pre><strong>first\nsecond</strong></pre>");
    expect(ts).toBe("*first*\n\n*second*\n");
  });

  it("keeps standard pre>code blocks fenced", () => {
    expect(toTypst('<pre><code class="language-py">x</code></pre>')).toContain(
      "```py"
    );
  });

  it("preserves blank lines inside fenced code blocks", () => {
    const ts = toTypst(
      '<pre><code class="language-text">a\n\n\nb\n</code></pre>'
    );
    expect(ts).toContain("a\n\n\nb");
  });

  it("converts tables wrapped in thead/tbody/tfoot", () => {
    const ts = toTypst(
      "<table>" +
        "<thead><tr><th>a</th><th>b</th></tr></thead>" +
        "<tbody><tr><td>1</td><td>2</td></tr></tbody>" +
        "<tfoot><tr><td>3</td><td>4</td></tr></tfoot>" +
        "</table>"
    );
    expect(ts).toBe("#table(columns: 2, [a], [b], [1], [2], [3], [4])\n");
  });

  it("escapes typst special characters in text", () => {
    expect(toTypst("<p>cost $10, a * b, #tag</p>")).toContain(
      "cost \\$10, a \\* b, \\#tag"
    );
  });

  it("escapes brackets so unmatched ones do not break the document", () => {
    expect(toTypst('<p>s = "a]b"</p>')).toBe('s = "a\\]b"\n');
    expect(toTypst('<p>s = "a[b"</p>')).toBe('s = "a\\[b"\n');
    // balanced brackets are escaped too, which is harmless in Typst
    expect(toTypst("<p>nums = [1,2,3]</p>")).toBe("nums = \\[1,2,3\\]\n");
    // generated content blocks (links, tables, formatting) stay unescaped
    expect(
      toTypst('<p><a href="https://e.com">a]b</a></p>')
    ).toContain('#link("https://e.com")[a\\]b]');
    expect(toTypst("<p><del>x]y</del></p>")).toContain("#strike[x\\]y]");
  });

  it("escapes backticks, tildes, and line-leading markup", () => {
    // A lone backtick would open an unterminated raw block.
    expect(toTypst("<p>a ` b</p>")).toBe("a \\` b\n");
    // ~ is a non-breaking space in Typst.
    expect(toTypst("<p>a~b</p>")).toBe("a\\~b\n");
    // These would silently become lists/headings/terms at line start.
    expect(toTypst("<p>- item</p>")).toBe("\\- item\n");
    expect(toTypst("<p>+ item</p>")).toBe("\\+ item\n");
    expect(toTypst("<p>= heading</p>")).toBe("\\= heading\n");
    expect(toTypst("<p>/ term: desc</p>")).toBe("\\/ term: desc\n");
    expect(toTypst("<p>1. item</p>")).toBe("1\\. item\n");
  });

  it("falls back to escaped text for inline code containing a backtick", () => {
    expect(toTypst("<p><code>a`b</code></p>")).toBe("a\\`b\n");
  });

  it("nests lists by indentation", () => {
    expect(
      toTypst("<ul><li>a<ul><li>b<ul><li>c</li></ul></li></ul></li></ul>")
    ).toBe("- a\n  - b\n    - c\n");
    // Ordered and unordered lists use different markers.
    expect(toTypst("<ol><li>a</li></ol>")).toContain("+ a");
  });

  it("converts br to a real Typst line break", () => {
    expect(toTypst("<p>a<br>b</p>")).toBe("a#linebreak()b\n");
    // A literal double backslash would render as a backslash character.
    expect(toTypst("<p>a<br>b</p>")).not.toContain("\\\\");
  });

  it("converts links, formatting, and strikethrough", () => {
    expect(
      toTypst('<p><a href="https://e.com">x</a> <strong>b</strong> <del>d</del></p>')
    ).toContain('#link("https://e.com")[x] *b* #strike[d]');
  });

  it("escapes quotes and backslashes in link and image targets", () => {
    expect(toTypst(`<p><a href='https://e.com/a"b'>x</a></p>`)).toContain(
      '#link("https://e.com/a\\"b")[x]'
    );
    expect(toTypst(`<p><img src='https://e.com/a"b.png'></p>`)).toContain(
      '#image("https://e.com/a\\"b.png")'
    );
  });

  it("drops script and style", () => {
    expect(toTypst("<p>x</p><script>alert(1)</script>")).toBe("x\n");
  });

  it("handles empty input", () => {
    expect(toTypst("")).toBe("");
  });
});

describe("templates", () => {
  it("renders variables and filters", () => {
    const ctx = buildContext(submission, question);
    expect(renderTemplate("{{ question.title }} in {{ submission.lang_ext }}", ctx)).toBe(
      "Two Sum in py"
    );
    expect(renderTemplate("{{ submission.timestamp | datefmt('YYYY-MM-DD') }}", ctx)).toBe(
      "2024-01-01"
    );
    expect(renderTemplate("{{ question.tags | join(', ') }}", ctx)).toBe(
      "Array, Hash Table"
    );
    expect(renderTemplate("{{ question.content | toMarkdown }}", ctx)).toContain(
      "Given `nums`, return *indices*"
    );
    expect(renderTemplate("{{ question.content | toMarkdown({ gfm: true }) }}", ctx)).toContain(
      "Given `nums`, return *indices*"
    );
    expect(renderTemplate("{{ question.content | toTypst }}", ctx)).toContain(
      "Given `nums`, return _indices_."
    );
    expect(
      renderTemplate("{{ submission.code | codeBlock(submission.lang_ext) }}", ctx)
    ).toBe("```py\nprint('hi')\n```\n");
    expect(renderTemplate("{{ 'a1b2' | regexReplace('[0-9]', 'X', 'g') }}", ctx)).toBe(
      "aXbX"
    );
    expect(renderTemplate("{{ question.frontend_id | pad(3, '-') }}", ctx)).toBe(
      "--1"
    );
  });

  it("builds site-aware question urls", () => {
    const us = buildContext(submission, question);
    expect(us.question.url).toBe("https://leetcode.com/problems/two-sum/");
    const cn = buildContext(submission, question, "leetcode.cn");
    expect(cn.question.url).toBe("https://leetcode.cn/problems/two-sum/");
  });

  it("passes filter options from templates", () => {
    expect(
      renderTemplate("{{ html | toMarkdown({ headingStyle: 'setext' }) }}", {
        html: "<h1>Hi</h1>",
      })
    ).toContain("Hi\n==");
    expect(
      renderTemplate("{{ html | toMarkdown({ gfm: true }) }}", {
        html: "<table><tr><th>a</th></tr></table>",
      })
    ).toContain("|");
  });

  it("renders undefined variables as empty", () => {
    expect(renderTemplate("a{{ missing }}b", {})).toBe("ab");
  });

  it("sanitizes filenames", () => {
    const ctx = buildContext(submission, question);
    expect(
      renderFilename("solutions/{{ question.title_slug }}/README.md", ctx, "")
    ).toBe("solutions/two-sum/README.md");
    expect(
      renderFilename("{{ question.title }}: {{ submission.lang }}?/f.md", ctx, "")
    ).toBe("Two-Sum-python3/f.md");
    expect(
      renderFilename("solutions/{{ question.title_slug }}/README.md", ctx, "leech")
    ).toBe("leech/solutions/two-sum/README.md");
  });

  it("throws on empty rendered filename", () => {
    expect(() => renderFilename("{{ missing }}", {}, "")).toThrow(/rendered empty/);
  });
});

describe("datefmt", () => {
  it("formats unix seconds in UTC", () => {
    expect(datefmt(1704067200, "YYYY-MM-DD")).toBe("2024-01-01");
    expect(datefmt(1704067200, "YYYY/MM/DD HH:mm:ss")).toBe("2024/01/01 00:00:00");
  });
  it("handles invalid input", () => {
    expect(datefmt(Number.NaN)).toBe("");
  });
});

describe("langExt", () => {
  it("maps languages", () => {
    expect(langExt("python3")).toBe("py");
    expect(langExt("rust")).toBe("rs");
    expect(langExt("typescript")).toBe("ts");
    expect(langExt("brainfuck")).toBe("brainfuck");
  });
});

describe("pad", () => {
  it("pads to at least 4 digits", () => {
    expect(pad("1")).toBe("0001");
    expect(pad(42)).toBe("0042");
    expect(pad("1234")).toBe("1234");
    expect(pad("12345")).toBe("12345");
  });
  it("supports a custom width", () => {
    expect(pad("7", 3)).toBe("007");
  });
  it("supports a custom padding char", () => {
    expect(pad("7", 3, "-")).toBe("--7");
    expect(pad("ab", 5, "-=")).toBe("-=-ab");
    expect(pad("1234", 4, "*")).toBe("1234");
  });
});

describe("codeBlock", () => {
  it("wraps content in a fenced block with a language", () => {
    expect(codeBlock("print('hi')\n", "python")).toBe(
      "```python\nprint('hi')\n```\n"
    );
  });

  it("lengthens the fence to avoid collisions", () => {
    const out = codeBlock("a\n```\nb", "md");
    expect(out).toBe("````md\na\n```\nb\n````\n");
  });

  it("supports a tilde fence", () => {
    expect(codeBlock("x", "python", { fence: "~" })).toBe(
      "~~~python\nx\n~~~\n"
    );
  });

  it("handles empty content", () => {
    expect(codeBlock("")).toBe("```\n\n```\n");
  });
});

describe("regexReplace", () => {
  it("replaces with a regex and flags", () => {
    expect(regexReplace("a1b2", "[0-9]", "X", "g")).toBe("aXbX");
  });

  it("replaces only the first match without the g flag", () => {
    expect(regexReplace("a1b2", "[0-9]", "X")).toBe("aXb2");
  });
});

describe("throwOnUndefined", () => {
  afterEach(() => {
    configureRender({ throwOnUndefined: false });
  });

  it("renders undefined variables empty by default", () => {
    expect(renderTemplate("a{{ missing }}b", {})).toBe("ab");
  });

  it("throws when throwOnUndefined is enabled", () => {
    configureRender({ throwOnUndefined: true });
    expect(() => renderTemplate("a{{ missing }}b", {})).toThrow(
      /null or undefined/
    );
  });
});

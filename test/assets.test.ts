import { afterEach, describe, expect, it, vi } from "vitest";
import {
  assetFilename,
  assetReference,
  assetStoragePath,
  decodeHtmlEntities,
  downloadAsset,
  extractAssetUrls,
  MAX_ASSET_BYTES,
  rewriteAssetUrls,
} from "../src/assets";
import { toMarkdown, toTypst } from "../src/render";

describe("extractAssetUrls", () => {
  it("finds absolute http(s) img srcs only", () => {
    const html =
      '<p>x</p><img src="https://assets.leetcode.com/uploads/2021/07/19/img_1.png" alt=""/>' +
      '<img src="/local.png"/><img src="data:image/png;base64,AAAA"/>';
    expect(extractAssetUrls(html)).toEqual([
      "https://assets.leetcode.com/uploads/2021/07/19/img_1.png",
    ]);
  });

  it("deduplicates repeated urls", () => {
    const html =
      '<img src="https://e.com/a.png"/><img src="https://e.com/a.png"/>';
    expect(extractAssetUrls(html)).toEqual(["https://e.com/a.png"]);
  });

  it("returns an empty list for no images", () => {
    expect(extractAssetUrls("<p>no images</p>")).toEqual([]);
  });

  it("decodes HTML entities in src values", () => {
    const html =
      '<img src="https://e.com/a.png?x=1&amp;y=2"/>';
    expect(extractAssetUrls(html)).toEqual(["https://e.com/a.png?x=1&y=2"]);
  });
});

describe("decodeHtmlEntities", () => {
  it("decodes named and numeric references", () => {
    expect(decodeHtmlEntities("a &amp; b &lt; c &quot;d&quot;")).toBe(
      'a & b < c "d"'
    );
    expect(decodeHtmlEntities("&#65;&#x42;&#x1f600;")).toBe("AB😀");
  });

  it("leaves unknown entities untouched", () => {
    expect(decodeHtmlEntities("a&unknown;b")).toBe("a&unknown;b");
  });
});

describe("assetFilename", () => {
  it("takes the last path segment", () => {
    expect(
      assetFilename("https://assets.leetcode.com/uploads/2021/07/19/img_1.png")
    ).toBe("img_1.png");
  });

  it("strips query and fragment", () => {
    expect(assetFilename("https://e.com/a/b.png?v=2#x")).toBe("b.png");
  });

  it("sanitizes unsafe characters", () => {
    expect(assetFilename("https://e.com/weird name!.png")).toBe(
      "weird-name-.png"
    );
  });

  it("falls back when the url has no filename", () => {
    expect(assetFilename("https://e.com/")).toBe("asset");
  });

  it("never returns a directory reference", () => {
    expect(assetFilename("https://e.com/a/.")).toBe("asset");
    expect(assetFilename("https://e.com/a/..")).toBe("asset");
    expect(assetFilename("https://e.com/a/%2e%2e")).toBe("asset");
    expect(assetFilename("https://e.com/a/...")).toBe("asset");
  });
});

describe("assetStoragePath", () => {
  it("joins the prefix, images folder, slug, and filename", () => {
    expect(assetStoragePath("solutions", "two-sum", "img.png")).toBe(
      "solutions/images/two-sum/img.png"
    );
    expect(assetStoragePath("static", "two-sum", "img.png")).toBe(
      "static/images/two-sum/img.png"
    );
  });

  it("omits an empty prefix so the path stays relative", () => {
    const storage = assetStoragePath("", "two-sum", "img.png");
    expect(storage).toBe("images/two-sum/img.png");
    expect(assetReference("", storage)).toBe("/images/two-sum/img.png");
  });
});

describe("assetReference", () => {
  it("uses the full storage path when assets is empty", () => {
    expect(
      assetReference("", "solutions/images/two-sum/img_1.png")
    ).toBe("/solutions/images/two-sum/img_1.png");
  });

  it("strips the assets value as the storage root", () => {
    expect(
      assetReference("static", "static/images/add-two-numbers/addtwonumber1.jpg")
    ).toBe("/images/add-two-numbers/addtwonumber1.jpg");
    expect(
      assetReference("static/images", "static/images/two-sum/img_1.png")
    ).toBe("/two-sum/img_1.png");
  });

  it("falls back to the whole path when the root does not match", () => {
    expect(assetReference("static", "assets/two-sum/img_1.png")).toBe(
      "/assets/two-sum/img_1.png"
    );
  });
});

describe("rewriteAssetUrls", () => {
  it("replaces exact urls", () => {
    const html = '<p><img src="https://e.com/u/i.png"/></p>';
    const out = rewriteAssetUrls(
      html,
      new Map([["https://e.com/u/i.png", "../assets/two-sum/i.png"]])
    );
    expect(out).toBe('<p><img src="../assets/two-sum/i.png"/></p>');
  });

  it("rewrites longer urls before their prefixes", () => {
    const html = '<img src="https://e.com/a.png?x=1"/>';
    const out = rewriteAssetUrls(
      html,
      new Map([
        ["https://e.com/a.png", "/images/a.png"],
        ["https://e.com/a.png?x=1", "/images/query.png"],
      ])
    );
    expect(out).toBe('<img src="/images/query.png"/>');
  });

  it("rewrites the HTML-escaped form of a decoded url", () => {
    const html = '<img src="https://e.com/a.png?x=1&amp;y=2"/>';
    const out = rewriteAssetUrls(
      html,
      new Map([["https://e.com/a.png?x=1&y=2", "/images/a.png"]])
    );
    expect(out).toBe('<img src="/images/a.png"/>');
  });
});

describe("downloadAsset", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("downloads bytes and passes a timeout signal", async () => {
    let signal: AbortSignal | undefined;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: string, init?: RequestInit) => {
        signal = init?.signal ?? undefined;
        return {
          ok: true,
          status: 200,
          statusText: "OK",
          arrayBuffer: async () => new Uint8Array([1, 2, 3]).buffer,
        };
      })
    );

    const body = await downloadAsset("https://e.com/a.png");
    expect(body.equals(Buffer.from([1, 2, 3]))).toBe(true);
    expect(signal).toBeInstanceOf(AbortSignal);
  });

  it("throws on a non-OK response", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({ ok: false, status: 404, statusText: "Not Found" }))
    );
    await expect(downloadAsset("https://e.com/missing.png")).rejects.toThrow(
      /HTTP 404 Not Found/
    );
  });

  it("rejects assets larger than the limit", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({
        ok: true,
        status: 200,
        statusText: "OK",
        headers: {
          get: () => String(MAX_ASSET_BYTES + 1),
        },
        arrayBuffer: async () => new ArrayBuffer(0),
      }))
    );
    await expect(downloadAsset("https://e.com/huge.png")).rejects.toThrow(
      /asset too large/
    );
  });
});

describe("assets + conversion", () => {
  it("renders local asset references in markdown and typst", () => {
    const html =
      '<p>see</p><img src="https://assets.leetcode.com/uploads/i.png" alt=""/>';
    const map = new Map([
      ["https://assets.leetcode.com/uploads/i.png", "../assets/two-sum/i.png"],
    ]);
    const rewritten = rewriteAssetUrls(html, map);
    expect(toMarkdown(rewritten)).toContain("![](../assets/two-sum/i.png)");
    expect(toTypst(rewritten)).toContain('#image("../assets/two-sum/i.png")');
  });
});

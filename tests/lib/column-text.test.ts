import { describe, it, expect } from "vitest";
import { parseArticle } from "../../src/lib/egov-parser.js";
import { calculateMatchScore } from "../../src/lib/citation-verifier.js";
import type { LawNode } from "../../src/lib/types.js";

const sentence = (text: string): LawNode => ({ tag: "Sentence", attr: {}, children: [text] });
const column = (text: string): LawNode => ({ tag: "Column", attr: {}, children: [sentence(text)] });

// 宅地建物取引業法 第八十四条 第一号: the item lists the articles and the fine in two columns
const law: LawNode = {
  tag: "Law",
  attr: {},
  children: [
    {
      tag: "Article",
      attr: { Num: "84" },
      children: [
        { tag: "ArticleTitle", attr: {}, children: ["第八十四条"] },
        {
          tag: "Paragraph",
          attr: { Num: "1" },
          children: [
            { tag: "ParagraphNum", attr: {}, children: [] },
            { tag: "ParagraphSentence", attr: {}, children: [sentence("次の各号に掲げる規定の違反をした場合は、当該各号に定める罰金刑を科する。")] },
            {
              tag: "Item",
              attr: { Num: "1" },
              children: [
                { tag: "ItemTitle", attr: {}, children: ["一"] },
                {
                  tag: "ItemSentence",
                  attr: {},
                  children: [column("第七十九条又は第七十九条の二"), column("一億円以下の罰金刑")],
                },
              ],
            },
          ],
        },
      ],
    },
  ],
};

describe("columns in a sentence", () => {
  it("separates the columns of an item with a space", () => {
    expect(parseArticle(law, "84")?.text).toContain("第七十九条の二　一億円以下の罰金刑");
  });

  it("verifies a quote of either column", () => {
    const text = parseArticle(law, "84")?.text ?? "";
    expect(calculateMatchScore("第七十九条又は第七十九条の二", text)).toBe(1);
    expect(calculateMatchScore("一億円以下の罰金刑", text)).toBe(1);
  });
});

import { describe, it, expect } from "vitest";
import { parseArticle } from "../../src/lib/egov-parser.js";
import type { LawNode } from "../../src/lib/types.js";

// Each table is [Num attribute or undefined, title]; the body names the table by position.
function lawWithTables(tables: Array<[string | undefined, string]>): LawNode {
  return {
    tag: "Law",
    children: [
      {
        tag: "LawBody",
        children: [
          { tag: "LawTitle", children: ["テスト法"] },
          { tag: "MainProvision", children: [] },
          ...tables.map(([num, title], i): LawNode => ({
            tag: "AppdxTable",
            ...(num !== undefined ? { attr: { Num: num } } : {}),
            children: [
              { tag: "AppdxTableTitle", children: [title] },
              {
                tag: "TableStruct",
                children: [
                  {
                    tag: "Table",
                    children: [
                      {
                        tag: "TableRow",
                        children: [
                          {
                            tag: "TableColumn",
                            children: [{ tag: "Sentence", children: [`表${i}`] }],
                          },
                        ],
                      },
                    ],
                  },
                ],
              },
            ],
          })),
        ],
      },
    ],
  };
}

function tableIndex(law: LawNode, ref: string): number | null {
  const r = parseArticle(law, ref);
  if (!r) return null;
  const m = r.text.match(/表(\d+)/);
  return m ? Number(m[1]) : -1;
}

describe("appendix table title boundary", () => {
  it("does not match a title whose number continues with a digit", () => {
    expect(tableIndex(lawWithTables([[undefined, "別表第十"], [undefined, "別表第一"]]), "別表第一")).toBe(1);
    expect(tableIndex(lawWithTables([[undefined, "別表第一千"]]), "別表第一")).toBeNull();
    expect(tableIndex(lawWithTables([[undefined, "別表第10"]]), "別表第1")).toBeNull();
    expect(tableIndex(lawWithTables([[undefined, "別表第1０"]]), "別表第1")).toBeNull();
    expect(tableIndex(lawWithTables([[undefined, "別表第一〇"]]), "別表第一")).toBeNull();
  });

  it("does not match a subtable for a table reference", () => {
    const law = lawWithTables([[undefined, "別表第二の二"], [undefined, "別表第二"]]);
    expect(tableIndex(law, "別表第二")).toBe(1);
    expect(tableIndex(lawWithTables([[undefined, "別表第二ノ二"]]), "別表第二")).toBeNull();
    expect(tableIndex(lawWithTables([[undefined, "別表第二の２"]]), "別表第二")).toBeNull();
  });

  it("matches a subtable reference to that subtable only", () => {
    const law = lawWithTables([
      [undefined, "別表第二の二十"],
      [undefined, "別表第二"],
      [undefined, "別表第二の二"],
    ]);
    expect(tableIndex(law, "別表第二の二")).toBe(2);
    expect(tableIndex(law, "別表第2の2")).toBe(2);
    expect(tableIndex(law, "別表第二の二十")).toBe(0);
    // A missing subtable is not replaced by its parent table
    expect(tableIndex(lawWithTables([[undefined, "別表第二"]]), "別表第二の二")).toBeNull();
  });

  it("still finds a title with text around the number, as main does", () => {
    for (const title of ["〔別表第一〕", "【参考】別表第一（手数料）", "付録　別表第一", "別表第一（第六条関係）"]) {
      expect(tableIndex(lawWithTables([[undefined, title]]), "別表第一")).toBe(0);
    }
  });

  it("reads a word after の as text, not as a subtable number", () => {
    const law = lawWithTables([[undefined, "別表第一"], [undefined, "別表第一の一"]]);
    expect(tableIndex(law, "別表第一の一つの欄")).toBe(0);
    expect(tableIndex(law, "別表第一の一部")).toBe(0);
    expect(tableIndex(law, "別表第一の一")).toBe(1);
  });

  it("reads の and a numeral followed by a word as text", () => {
    const law = lawWithTables([[undefined, "別表第一"], [undefined, "別表第一の二"]]);
    expect(tableIndex(law, "別表第一の二中")).toBe(0);
    expect(tableIndex(law, "別表第一の二列目")).toBe(0);
    expect(tableIndex(law, "別表第一の二の一部")).toBe(0);
    expect(tableIndex(lawWithTables([[undefined, "別表第一"]]), "別表第一の１つの欄")).toBe(0);
    // The last character is U+F9B5, a CJK compatibility ideograph
    const withSub = lawWithTables([[undefined, "別表第一"], [undefined, "別表第一の一"]]);
    expect(tableIndex(withSub, "別表第一の一例")).toBe(0);
  });

  it("reads ノ and full-width digits in a subtable number", () => {
    const law = lawWithTables([["2", "別表第二ノ二"]]);
    expect(tableIndex(law, "別表第二ノ二")).toBe(0);
    expect(parseArticle(law, "別表第二ノ二")?.article_num).toBe("appdx_2");
    expect(tableIndex(lawWithTables([[undefined, "別表第二ノ二"]]), "別表第二ノ二")).toBe(0);
    expect(tableIndex(lawWithTables([[undefined, "別表第二の２"]]), "別表第二の２")).toBe(0);
    expect(tableIndex(lawWithTables([[undefined, "別表第二の２"]]), "別表第二の二")).toBe(0);
  });

  it("matches a title whose の and numeral start a word", () => {
    expect(tableIndex(lawWithTables([[undefined, "別表第二の一覧"]]), "別表第二")).toBe(0);
    expect(
      tableIndex(lawWithTables([[undefined, "別表第一の一部（抜粋）"]]), "別表第一の一部"),
    ).toBe(0);
  });

  it("does not match a subtable reference inside a word", () => {
    const law = lawWithTables([["7", "別表第二の二列目"], ["2", "別表第二の二"]]);
    expect(tableIndex(law, "別表第二の二")).toBe(1);
  });

  it("does not end a title number at a thousands comma or a large unit", () => {
    const law = lawWithTables([[undefined, "別表第２，０００"], [undefined, "別表第２京"], [undefined, "別表第2"]]);
    expect(tableIndex(law, "別表第2")).toBe(2);
    expect(tableIndex(lawWithTables([[undefined, "別表第2,000"], [undefined, "別表第2"]]), "別表第2")).toBe(1);
  });

  it("converts every full-width digit in a title and a subtable reference", () => {
    expect(tableIndex(lawWithTables([[undefined, "別表第二の十一"]]), "別表第二の１１")).toBe(0);
    const law = lawWithTables([[undefined, "別表第二の２０"]]);
    expect(tableIndex(law, "別表第二の二十")).toBe(0);
    expect(tableIndex(law, "別表第二の二")).toBeNull();
    expect(tableIndex(lawWithTables([[undefined, "別表第１２"]]), "別表第12")).toBe(0);
  });

  it("checks every place the number appears in a title", () => {
    expect(tableIndex(lawWithTables([[undefined, "別表第十（旧別表第一）"]]), "別表第一")).toBe(0);
    expect(
      tableIndex(lawWithTables([[undefined, "別表第二の二列目（旧別表第二の二）"]]), "別表第二の二"),
    ).toBe(0);
  });

  it("rejects a title number followed by a kanji zero", () => {
    expect(tableIndex(lawWithTables([[undefined, "別表第1〇〇"]]), "別表第1")).toBeNull();
  });

  it("does not read a reference whose number continues with a numeral", () => {
    expect(tableIndex(lawWithTables([[undefined, "別表第二"]]), "別表第二百")).toBeNull();
    expect(tableIndex(lawWithTables([["200", "別表（料金）"]]), "別表第二百")).toBeNull();
    expect(tableIndex(lawWithTables([[undefined, "別表第1"]]), "別表第1１")).toBeNull();
    expect(tableIndex(lawWithTables([["11", "別表（料金）"]]), "別表第1１")).toBeNull();
  });

  it("compares Num before the title, as main does", () => {
    const law = lawWithTables([["2", "別表第一"], ["1", "別表（料金）"]]);
    expect(tableIndex(law, "別表第一")).toBe(1);
    expect(parseArticle(law, "別表第一")?.article_num).toBe("appdx_1");
    expect(tableIndex(law, "別表")).toBe(1);
  });

  it("reports Num as article_num, or nothing when the table has none", () => {
    expect(parseArticle(lawWithTables([["8", "別表第一"]]), "別表第一")?.article_num).toBe("appdx_8");
    expect(parseArticle(lawWithTables([[undefined, "別表第二"]]), "別表第二")?.article_num).toBe("appdx_");
  });
});

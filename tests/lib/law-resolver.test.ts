import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("../../src/lib/egov-client.js", () => ({
  searchLaws: vi.fn(),
  getLawData: vi.fn(),
}));

import { resolveLawId } from "../../src/lib/law-resolver.js";
import { getLawData, searchLaws } from "../../src/lib/egov-client.js";
import { invokeTool } from "../../src/lib/tool-invoker.js";
import type { EgovLawEntry } from "../../src/lib/types.js";

function entry(law_id: string, law_title: string, law_num: string, abbrev: string | null = null) {
  const revision = { law_title, abbrev };
  return {
    law_info: { law_id, law_num },
    revision_info: revision,
    current_revision_info: revision,
  } as EgovLawEntry;
}

function searchPage(laws: EgovLawEntry[], total_count = laws.length) {
  return { laws, count: laws.length, total_count };
}

function serveLaw(law: EgovLawEntry) {
  vi.mocked(searchLaws).mockResolvedValue(searchPage([law]));
  vi.mocked(getLawData).mockImplementation(async (id) => {
    if (id !== law.law_info.law_id) throw new Error(`Unexpected law ID: ${id}`);
    const body = {
      tag: "LawBody",
      children: [
        { tag: "LawTitle", children: [law.revision_info.law_title] },
        {
          tag: "MainProvision",
          children: [{
            tag: "Article",
            attr: { Num: "1" },
            children: [{ tag: "ArticleTitle", children: ["第一条"] }],
          }],
        },
      ],
    };
    return {
      law_info: law.law_info,
      revision_info: law.revision_info,
      attached_files_info: null,
      law_full_text: { tag: "Law", children: [body] },
    };
  });
}

describe("resolveLawId", () => {
  beforeEach(() => {
    vi.resetAllMocks();
  });

  it("retrieves 民法 from its search_law label", async () => {
    const law = entry("129AC0000000089", "民法", "明治二十九年法律第八十九号");
    serveLaw(law);
    const search = await invokeTool("search_law", { keyword: "民法" });
    const label = search.content[0].text?.match(/^  - (民法（明治二十九年法律第八十九号）)$/m)?.[1];
    expect(label).toBe("民法（明治二十九年法律第八十九号）");

    const result = await invokeTool("get_full_law", { law_name: label });
    expect(result.content[0].text).toContain("【民法】全文");
    expect(searchLaws).toHaveBeenLastCalledWith("民法");
    expect(getLawData).toHaveBeenCalledWith(law.law_info.law_id);
  });

  it("retrieves 道路交通法 article 1 using the e-Gov abbreviation 道交法", async () => {
    const law = entry("335AC0000000105", "道路交通法", "昭和三十五年法律第百五号", "道交法");
    serveLaw(law);
    const result = await invokeTool("get_law", { law_name: "道交法", article_number: "1" });
    expect(result.content[0].text).toContain("【道路交通法】第一条");
    expect(getLawData).toHaveBeenCalledWith(law.law_info.law_id);
  });

  it("requires the law number to distinguish laws with the same title", async () => {
    const first = entry("A", "同名法", "第一号");
    const second = entry("B", "同名法", "第二号");
    vi.mocked(searchLaws).mockResolvedValue(searchPage([first, second]));
    expect.soft(await resolveLawId("同名法")).toBeNull();
    expect.soft(await resolveLawId("同名法（第二号）")).toMatchObject({ law_id: "B", title: "同名法" });
    expect.soft(await resolveLawId("同名法（第三号）")).toBeNull();
    expect.soft(await resolveLawId("別の法律（第二号）")).toBeNull();
  });

  it("only accepts an e-Gov abbreviation identifying one law", async () => {
    const law = entry("A", "甲法律", "第一号", "甲法, 共通法");
    vi.mocked(searchLaws).mockResolvedValue(searchPage([law, entry("B", "乙法律", "第二号", "共通法")]));
    expect.soft(await resolveLawId("甲法")).toMatchObject({ law_id: "A", title: "甲法律" });
    expect.soft(await resolveLawId("共通法")).toBeNull();
    expect.soft(await resolveLawId("共通")).toBeNull();
  });

  it("checks later search pages before resolving a title", async () => {
    const law = entry("A", "同名法", "第一号");
    const other = entry("B", "同名法", "第二号");
    vi.mocked(searchLaws)
      .mockResolvedValueOnce(searchPage([law], 2))
      .mockResolvedValueOnce(searchPage([other], 2));
    expect(await resolveLawId("同名法")).toBeNull();
    expect(searchLaws).toHaveBeenLastCalledWith("同名法", 1);
  });

  it("retrieves a unique exact title on a later page", async () => {
    vi.mocked(searchLaws)
      .mockResolvedValueOnce(searchPage([entry("A", "同名法施行令", "第一号")], 2))
      .mockResolvedValueOnce(searchPage([entry("B", "同名法", "第二号")], 2));
    expect(await resolveLawId("同名法")).toMatchObject({ law_id: "B", title: "同名法" });
  });

  it("rejects incomplete or repeated search pages", async () => {
    const first = searchPage([entry("A", "同名法", "第一号")], 2);
    for (const next of [searchPage([], 2), first]) {
      vi.mocked(searchLaws).mockResolvedValueOnce(first).mockResolvedValueOnce(next);
      expect(await resolveLawId("同名法")).toBeNull();
    }
  });

  it("uses e-Gov as the source for an abbreviation outside the registry", async () => {
    vi.mocked(searchLaws).mockResolvedValue(searchPage([entry("A", "建築基準法", "第一号", "試験略称")]));
    expect(await resolveLawId("試験略称")).toMatchObject({ title: "建築基準法", source: "egov_search" });
  });

  it("preserves a literal parenthetical in an exact title", async () => {
    const title = "事務規程（抄）";
    vi.mocked(searchLaws).mockResolvedValue(searchPage([entry("A", title, "第一号")]));
    expect(await resolveLawId(title)).toMatchObject({ law_id: "A", title });
    expect(await resolveLawId(title + "（第一号）")).toMatchObject({ law_id: "A", title });
  });

  it("expands alias and searches with official title", async () => {
    vi.mocked(searchLaws).mockResolvedValue({
      total_count: 1,
      count: 1,
      laws: [
        {
          law_info: {
            law_id: "325AC0000000201",
            law_num: "昭和二十五年法律第二百一号",
          },
          revision_info: { law_title: "建築基準法" },
          current_revision_info: { law_title: "建築基準法" },
        },
      ],
    } as any);

    const result = await resolveLawId("建基法");
    expect(result).not.toBeNull();
    expect(result!.law_id).toBe("325AC0000000201");
    expect(result!.title).toBe("建築基準法");
    expect(result!.source).toBe("alias");
    // Should search with the expanded title, not the abbreviation
    expect(searchLaws).toHaveBeenCalledWith("建築基準法");
  });

  it("searches with original name when no alias exists", async () => {
    vi.mocked(searchLaws).mockResolvedValue({
      total_count: 1,
      count: 1,
      laws: [
        {
          law_info: {
            law_id: "SHOBO001",
            law_num: "昭和二十三年法律第百八十六号",
          },
          revision_info: { law_title: "何かの法律" },
          current_revision_info: { law_title: "何かの法律" },
        },
      ],
    } as any);

    const result = await resolveLawId("何かの法律");
    expect(result).not.toBeNull();
    expect(result!.source).toBe("egov_search");
    expect(searchLaws).toHaveBeenCalledWith("何かの法律");
  });

  it("returns null when search returns no results", async () => {
    vi.mocked(searchLaws).mockResolvedValue({
      total_count: 0,
      count: 0,
      laws: [],
    } as any);

    const result = await resolveLawId("存在しない法律");
    expect(result).toBeNull();
  });

  it("rejects an ambiguous implementing law name", async () => {
    const prefix = "宅地建物取引業法施行";
    const laws = ["規則", "令"].map((suffix) => ({
      law_info: { law_id: suffix },
      revision_info: { law_title: prefix + suffix },
    }));
    vi.mocked(searchLaws).mockResolvedValue({ count: 2, total_count: 2, laws } as any);
    expect(await resolveLawId(prefix)).toBeNull();
  });

  it("rejects a sole search result for a different statute", async () => {
    vi.mocked(searchLaws).mockResolvedValue({
      count: 1, total_count: 1,
      laws: [{ law_info: {}, revision_info: { law_title: "借地借家法" } }],
    } as any);
    expect(await resolveLawId("借家法")).toBeNull();
  });

  it("searches e-Gov with the given name when it only contains a registered title", async () => {
    vi.mocked(searchLaws).mockResolvedValue({
      total_count: 1,
      count: 1,
      laws: [
        {
          law_info: { law_id: "325M50004000040", law_num: "昭和二十五年建設省令第四十号" },
          revision_info: { law_title: "建築基準法施行規則" },
          current_revision_info: { law_title: "建築基準法施行規則" },
        },
      ],
    } as any);

    const result = await resolveLawId("建築基準法施行規則");
    expect(searchLaws).toHaveBeenCalledWith("建築基準法施行規則");
    expect(result!.title).toBe("建築基準法施行規則");
    expect(result!.source).toBe("egov_search");
  });

  it.each(["", "  "])("returns null for a blank name %j without searching", async (name) => {
    expect(await resolveLawId(name)).toBeNull();
    expect(searchLaws).not.toHaveBeenCalled();
  });

  it("returns null when search throws an error", async () => {
    vi.mocked(searchLaws).mockRejectedValue(new Error("API error"));

    const result = await resolveLawId("建築基準法");
    expect(result).toBeNull();
  });

  it("selects correct law from multiple search results (バリアフリー法)", async () => {
    const correctTitle = "高齢者、障害者等の移動等の円滑化の促進に関する法律";
    vi.mocked(searchLaws).mockResolvedValue({
      total_count: 3,
      count: 3,
      laws: [
        {
          law_info: {
            law_id: "WRONG001",
            law_num: "昭和二十九年省令第百号",
          },
          revision_info: { law_title: "土地区画整理事業に関する省令" },
          current_revision_info: {
            law_title: "土地区画整理事業に関する省令",
          },
        },
        {
          law_info: {
            law_id: "CORRECT",
            law_num: "平成十八年法律第九十一号",
          },
          revision_info: { law_title: correctTitle },
          current_revision_info: { law_title: correctTitle },
        },
        {
          law_info: {
            law_id: "WRONG002",
            law_num: "平成十八年政令第三百七十九号",
          },
          revision_info: { law_title: correctTitle + "施行令" },
          current_revision_info: { law_title: correctTitle + "施行令" },
        },
      ],
    } as any);

    const result = await resolveLawId("バリアフリー法");
    expect(result).not.toBeNull();
    expect(result!.law_id).toBe("CORRECT");
    expect(result!.title).toBe(correctTitle);
  });

  it("uses revision_info.law_title for title", async () => {
    vi.mocked(searchLaws).mockResolvedValue({
      total_count: 1,
      count: 1,
      laws: [
        {
          law_info: {
            law_id: "TEST001",
            law_num: "テスト法令番号",
          },
          revision_info: { law_title: "正式名称A" },
          current_revision_info: { law_title: "正式名称B" },
        },
      ],
    } as any);

    const result = await resolveLawId("正式名称A");
    expect(result!.title).toBe("正式名称A");
  });
});

import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("../../src/lib/egov-client.js", () => ({
  searchLaws: vi.fn(),
}));

import { resolveLawId } from "../../src/lib/law-resolver.js";
import { searchLaws } from "../../src/lib/egov-client.js";

function entry(
  lawId: string,
  title: string,
  lawNum: string,
  abbrev: string | null = null,
) {
  const rev = { law_title: title, abbrev };
  return {
    law_info: { law_id: lawId, law_num: lawNum },
    revision_info: rev,
    current_revision_info: rev,
  };
}

function results(...laws: ReturnType<typeof entry>[]) {
  return { total_count: laws.length, count: laws.length, laws } as any;
}

const MINPO = entry("129AC0000000089", "民法", "明治二十九年法律第八十九号");
const TAKKEN = entry(
  "327AC1000000176",
  "宅地建物取引業法",
  "昭和二十七年法律第百七十六号",
  "宅建業法",
);
const KENCHIKU = entry(
  "325AC0000000201",
  "建築基準法",
  "昭和二十五年法律第二百一号",
);

describe("resolveLawId never substitutes a different law", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("returns null for a name that is only contained in another title", async () => {
    vi.mocked(searchLaws).mockResolvedValue(
      results(entry("403AC0000000090", "借地借家法", "平成三年法律第九十号")),
    );
    expect(await resolveLawId("借家法")).toBeNull();
    expect(searchLaws).toHaveBeenCalledTimes(1);
  });

  it("returns null for a truncated name that two laws share", async () => {
    vi.mocked(searchLaws).mockResolvedValue(
      results(
        entry("332M50004000012", "宅地建物取引業法施行規則", "昭和三十二年建設省令第十二号"),
        entry("339CO0000000383", "宅地建物取引業法施行令", "昭和三十九年政令第三百八十三号"),
      ),
    );
    expect(await resolveLawId("宅地建物取引業法施行")).toBeNull();
  });

  it("returns null when e-Gov returns only unrelated laws", async () => {
    vi.mocked(searchLaws).mockResolvedValue(
      results(entry("323AC1000000186", "消防法", "昭和二十三年法律第百八十六号")),
    );
    expect(await resolveLawId("何かの法律")).toBeNull();
  });

  it("returns null for a label whose law number names another law", async () => {
    vi.mocked(searchLaws).mockResolvedValue(results(MINPO));
    expect(await resolveLawId("民法（平成二年法律第一号）")).toBeNull();
  });

  it("returns null for a [group] that is not the registry's group", async () => {
    vi.mocked(searchLaws).mockResolvedValue(results(MINPO));
    expect(await resolveLawId("民法 [刑法]")).toBeNull();
    expect(await resolveLawId("民法（民法） [別の分類]")).toBeNull();
  });

  it("does not depend on result order when another law lists the title as an abbreviation", async () => {
    const other = entry("OTHER0000000001", "試験用別法", "令和元年法律第二号", "建築基準法");
    for (const laws of [[other, KENCHIKU], [KENCHIKU, other]]) {
      vi.mocked(searchLaws).mockResolvedValue(results(...laws));
      const r = await resolveLawId(
        "建築基準法（建基法、基準法） [重説・法令上の制限（建築）]",
      );
      expect(r?.law_id).toBe("325AC0000000201");
    }
  });

  it("returns null for an abbreviation shared by two laws", async () => {
    vi.mocked(searchLaws).mockResolvedValue(
      results(
        entry("A00000000000001", "法令甲", "令和元年法律第三号", "共通略称"),
        entry("B00000000000001", "法令乙", "令和元年法律第四号", "共通略称"),
      ),
    );
    expect(await resolveLawId("共通略称")).toBeNull();
  });

  it("does not trust an abbreviation found on an incomplete page", async () => {
    vi.mocked(searchLaws).mockResolvedValue({
      total_count: 2,
      count: 1,
      laws: [entry("A00000000000001", "法令甲", "令和元年法律第三号", "共通略称")],
    } as any);
    expect(await resolveLawId("共通略称")).toBeNull();
  });

  it("prefers the law in force over a repealed law with the same title", async () => {
    const repealed = {
      ...entry("132AC0000000039", "著作権法", "明治三十二年法律第三十九号"),
    };
    repealed.revision_info = { ...repealed.revision_info, repeal_status: "Repeal" } as any;
    const current = entry("345AC0000000048", "著作権法", "昭和四十五年法律第四十八号");
    for (const laws of [[repealed, current], [current, repealed]]) {
      vi.mocked(searchLaws).mockResolvedValue(results(...laws));
      expect((await resolveLawId("著作権法"))?.law_id).toBe("345AC0000000048");
    }
  });

  it("returns null when two laws in force share the exact title", async () => {
    vi.mocked(searchLaws).mockResolvedValue(
      results(
        entry("A00000000000002", "同名法", "令和元年法律第五号"),
        entry("B00000000000002", "同名法", "令和二年法律第六号"),
      ),
    );
    expect(await resolveLawId("同名法")).toBeNull();
  });

  it("does not fall through to an abbreviation when two laws share the exact title", async () => {
    vi.mocked(searchLaws).mockResolvedValue(
      results(
        entry("A00000000000002", "同名法", "令和元年法律第五号"),
        entry("B00000000000002", "同名法", "令和二年法律第六号"),
        entry("C00000000000002", "別法", "令和三年法律第七号", "同名法"),
      ),
    );
    expect(await resolveLawId("同名法")).toBeNull();
  });

  it("does not apply a registry label to a law that only has the title as an abbreviation", async () => {
    vi.mocked(searchLaws).mockResolvedValue(
      results(entry("OTHER0000000001", "試験用別法", "令和元年法律第二号", "建築基準法")),
    );
    expect(
      await resolveLawId("建築基準法（建基法、基準法） [重説・法令上の制限（建築）]"),
    ).toBeNull();
  });

  it("returns null when the search page does not hold every result", async () => {
    vi.mocked(searchLaws).mockResolvedValue({
      total_count: 2,
      count: 1,
      laws: [entry("A00000000000002", "同名法", "令和元年法律第五号")],
    } as any);
    expect(await resolveLawId("同名法")).toBeNull();
  });

  it("returns null for a malformed kanji law number", async () => {
    vi.mocked(searchLaws).mockResolvedValue(results(KENCHIKU));
    expect(await resolveLawId("建築基準法（昭和二十五年法律第二三百一号）")).toBeNull();
  });

  it("returns null for a [group] after a name search_law does not print", async () => {
    vi.mocked(searchLaws).mockResolvedValue(results(KENCHIKU));
    expect(await resolveLawId("建基法 [重説・法令上の制限（建築）]")).toBeNull();
    expect(
      await resolveLawId("建基法（建基法、建基法） [重説・法令上の制限（建築）]"),
    ).toBeNull();
  });

  it("resolves a whole abbreviation that ends in parentheses", async () => {
    vi.mocked(searchLaws).mockImplementation(async (q: string) =>
      q === "共通略称（特例）"
        ? results(entry("AB0000000000001", "特例法", "令和元年法律第八号", "共通略称（特例）"))
        : results(),
    );
    expect((await resolveLawId("共通略称（特例）"))?.law_id).toBe("AB0000000000001");
  });

  it("returns null for a blank name without searching", async () => {
    expect(await resolveLawId("")).toBeNull();
    expect(await resolveLawId("  ")).toBeNull();
    expect(searchLaws).not.toHaveBeenCalled();
  });
});

describe("resolveLawId follows the registry and the printed label exactly", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("resolves a registry title with one search and reports it as a registry hit", async () => {
    vi.mocked(searchLaws).mockResolvedValue(results(MINPO));
    const law = await resolveLawId("民法");
    expect(law?.law_id).toBe("129AC0000000089");
    expect(law?.source).toBe("alias");
    expect(searchLaws).toHaveBeenCalledTimes(1);
  });

  it("resolves the printed registry line to the registry law, not a law titled like the line", async () => {
    const other = entry("OTHER0000000003", "民法（民法）", "令和元年法律第九号");
    vi.mocked(searchLaws).mockResolvedValue(results(other, MINPO));
    expect((await resolveLawId("民法（民法） [契約・民事]"))?.law_id).toBe("129AC0000000089");
  });

  it("finds a whole label that is another law's abbreviation when the parenthesis is not a registry abbreviation", async () => {
    const special = entry("SPECIAL000000001", "試験用特例法", "令和元年法律第三号", "建基法（特例）");
    vi.mocked(searchLaws).mockImplementation(async (q: string) =>
      q === "建基法（特例）" ? results(special) : results(KENCHIKU),
    );
    expect((await resolveLawId("建基法（特例）"))?.law_id).toBe("SPECIAL000000001");
  });

  it("reads a registry abbreviation before a parenthesis as the registry law only", async () => {
    const exact = entry("EXACT0000000002", "建基法", "令和元年法律第一号");
    vi.mocked(searchLaws).mockImplementation(async (q: string) =>
      q === "建築基準法" ? results(KENCHIKU) : q === "建基法" ? results(exact) : results(),
    );
    expect(await resolveLawId("建基法（令和元年法律第一号）")).toBeNull();
  });

  it("uses the parenthesis to pick one of two laws in force that share a title", async () => {
    const a = entry("SAME00000000000A", "同名法", "令和元年法律第一号", "甲略");
    const b = entry("SAME00000000000B", "同名法", "令和二年法律第二号", "乙略");
    vi.mocked(searchLaws).mockResolvedValue(results(a, b));
    expect((await resolveLawId("同名法（甲略）"))?.law_id).toBe("SAME00000000000A");
    expect((await resolveLawId("同名法（令和二年法律第二号）"))?.law_id).toBe("SAME00000000000B");
    expect(await resolveLawId("同名法（丙略）")).toBeNull();
  });

  it("uses the law number to pick one of two laws sharing an abbreviation", async () => {
    const a = entry("COMMON0000000000A", "甲法", "令和元年法律第一号", "共通略");
    const b = entry("COMMON0000000000B", "乙法", "令和二年法律第二号", "共通略");
    vi.mocked(searchLaws).mockResolvedValue(results(a, b));
    expect((await resolveLawId("共通略（令和元年法律第一号）"))?.law_id).toBe("COMMON0000000000A");
  });

  it("goes on to abbreviations when no law with the title fits the parenthesis", async () => {
    const b = entry("NAMEB0000000000B", "乙法", "令和二年法律第二号", "共通名,乙略");
    const a = entry("NAMEA0000000000A", "共通名", "令和元年法律第一号", "甲略");
    vi.mocked(searchLaws).mockResolvedValue(results(b, a));
    expect((await resolveLawId("共通名（乙略）"))?.law_id).toBe("NAMEB0000000000B");
  });

  it("finds the law the law number names among the abbreviations when the titled law does not fit", async () => {
    const b = entry("OTHERB000000000B", "別法", "令和二年法律第二号", "同名法");
    const a = entry("SAMEA0000000000A", "同名法", "令和元年法律第一号");
    vi.mocked(searchLaws).mockResolvedValue(results(b, a));
    expect((await resolveLawId("同名法（令和二年法律第二号）"))?.law_id).toBe("OTHERB000000000B");
  });

  it("reads an abbreviation that itself holds a parenthesis", async () => {
    const t = entry("NESTED0000000001", "試験法", "令和元年法律第五号", "試験（特例）");
    vi.mocked(searchLaws).mockResolvedValue(results(t));
    expect((await resolveLawId("試験法（試験（特例））"))?.law_id).toBe("NESTED0000000001");
  });

  it("reads repeal_status none in any case as in force", async () => {
    const current = entry("345AC0000000048", "著作権法", "昭和四十五年法律第四十八号");
    const old = entry("132AC0000000039", "著作権法", "明治三十二年法律第三十九号");
    (current.revision_info as any).repeal_status = "none";
    (old.revision_info as any).repeal_status = "Repeal";
    vi.mocked(searchLaws).mockResolvedValue(results(current, old));
    expect((await resolveLawId("著作権法"))?.law_id).toBe("345AC0000000048");
    for (const status of ["None", "NONE"]) {
      (current.revision_info as any).repeal_status = status;
      expect((await resolveLawId("著作権法"))?.law_id).toBe("345AC0000000048");
    }
  });

  it("prefers the law the law number names over a law whose abbreviation spells that number", async () => {
    const old = entry("132AC0000000039", "著作権法", "明治三十二年法律第三十九号");
    (old.revision_info as any).repeal_status = "Repeal";
    const current = entry("345AC0000000048", "著作権法", "昭和四十五年法律第四十八号", "明治三十二年法律第三十九号");
    vi.mocked(searchLaws).mockResolvedValue(results(old, current));
    expect((await resolveLawId("著作権法（明治三十二年法律第三十九号）"))?.law_id).toBe("132AC0000000039");
  });

  it("accepts a registry abbreviation in the parenthesis of an e-Gov abbreviation", async () => {
    const kokaku = entry(
      "347AC0000000066",
      "公有地の拡大の推進に関する法律",
      "昭和四十七年法律第六十六号",
      "公有地拡大推進法",
    );
    vi.mocked(searchLaws).mockResolvedValue(results(kokaku));
    expect((await resolveLawId("公有地拡大推進法（公拡法）"))?.law_id).toBe("347AC0000000066");
  });

  it("reads 元年 only right after an era name", async () => {
    const kenpo = entry("321CONSTITUTION", "日本国憲法", "昭和二十一年憲法");
    vi.mocked(searchLaws).mockImplementation(async (q: string) =>
      q === "日本国憲法" ? results(kenpo) : results(),
    );
    expect(await resolveLawId("日本国憲法（昭和2元年憲法）")).toBeNull();
    const reiwa = entry("REIWA0000000001", "令和法", "令和元年法律第一号");
    vi.mocked(searchLaws).mockImplementation(async (q: string) =>
      q === "令和法" ? results(reiwa) : results(),
    );
    expect((await resolveLawId("令和法（令和元年法律第一号）"))?.law_id).toBe("REIWA0000000001");
  });

  it("refuses a [group] in any spacing other than the printed line", async () => {
    const other = entry("OTHER0000000004", "試験用別法", "令和元年法律第九号", "民法（民法）[契約・民事]");
    vi.mocked(searchLaws).mockResolvedValue(results(other, MINPO));
    expect(await resolveLawId("民法（民法）[契約・民事]")).toBeNull();
    expect(await resolveLawId("民法（民法） [契約・民事] ")).toBeNull();
    expect((await resolveLawId("  - 民法（民法） [契約・民事]"))?.law_id).toBe("129AC0000000089");
  });

  it("does not accept a title holding 、 in the parenthesis", async () => {
    const t = entry("COMMA0000000001", "甲、乙に関する法律", "令和元年法律第六号", "甲、乙に関する法律");
    vi.mocked(searchLaws).mockImplementation(async (q: string) =>
      q === "甲、乙に関する法律" ? results(t) : results(),
    );
    expect(await resolveLawId("甲、乙に関する法律（甲、乙に関する法律）")).toBeNull();
  });

  it("resolves a whole name that is any one of a law's e-Gov abbreviations", async () => {
    const a = entry("LISTW0000000000A", "列挙全体法", "令和元年法律第七号", "甲全略,乙全略");
    vi.mocked(searchLaws).mockResolvedValue(results(a));
    expect((await resolveLawId("乙全略"))?.law_id).toBe("LISTW0000000000A");
  });

  it("resolves a registry abbreviation whose search overflows one page to the registry law", async () => {
    const sozei = entry("332AC0000000026", "租税特別措置法", "昭和三十二年法律第二十六号");
    vi.mocked(searchLaws).mockImplementation(async (q: string) =>
      q !== "租税特別措置法"
        ? { total_count: 571, count: 1, laws: [entry("321AC0000000006", "金融機関経理応急措置法", "昭和二十一年法律第六号")] } as any
        : results(sozei),
    );
    expect((await resolveLawId("措置法"))?.law_id).toBe("332AC0000000026");
    // A name that is not a registry name still decides nothing on an overflowing page
    expect(await resolveLawId("応急措置法")).toBeNull();
    const t = entry("LABEL0000000001", "試験法", "令和元年法律第八号", "試験略");
    vi.mocked(searchLaws).mockImplementation(async (q: string) =>
      q === "試験法"
        ? results(t)
        : ({ total_count: 571, count: 1, laws: [t] } as any),
    );
    expect(await resolveLawId("試験法（試験略）")).toBeNull();
  });

  it("reads every abbreviation in a comma-separated list", async () => {
    const a = entry("LIST00000000000A", "列挙法", "令和元年法律第一号", "甲略,乙略");
    vi.mocked(searchLaws).mockResolvedValue(results(a));
    expect((await resolveLawId("列挙法（乙略）"))?.law_id).toBe("LIST00000000000A");
  });

  it("accepts the printed line only with its exact spacing", async () => {
    vi.mocked(searchLaws).mockResolvedValue(results(MINPO));
    expect(await resolveLawId("民法（民法）  [契約・民事]")).toBeNull();
    expect(await resolveLawId("民法（民法） [ 契約・民事 ]")).toBeNull();
  });

  it("rejects a mixed numeral split by a space or written with 元年", async () => {
    vi.mocked(searchLaws).mockResolvedValue(results(KENCHIKU));
    expect(await resolveLawId("建築基準法（昭和二 5年法律第二百一号）")).toBeNull();
    const showa = entry("SHOWA0000000001", "昭和法", "昭和二十一年法律第一号");
    vi.mocked(searchLaws).mockResolvedValue(results(showa));
    expect(await resolveLawId("昭和法（昭和二元年法律第一号）")).toBeNull();
  });

  it("does not accept the title in the parenthesis even when e-Gov lists it as an abbreviation", async () => {
    const k = entry("325AC0000000201", "建築基準法", "昭和二十五年法律第二百一号", "建築基準法");
    vi.mocked(searchLaws).mockResolvedValue(results(k));
    expect(await resolveLawId("建築基準法（建築基準法）")).toBeNull();
    const k2 = entry("325AC0000000201", "建築基準法", "昭和二十五年法律第二百一号", "建基法,建築基準法");
    vi.mocked(searchLaws).mockResolvedValue(results(k2));
    expect(await resolveLawId("建築基準法（建基法、建築基準法）")).toBeNull();
  });

  it("prefers the registry law over another law whose abbreviation is the whole label", async () => {
    const other = entry("OTHER0000000002", "試験用別法", "令和元年法律第九号", "民法（民法）");
    for (const laws of [[other, MINPO], [MINPO, other]]) {
      vi.mocked(searchLaws).mockResolvedValue(results(...laws));
      expect((await resolveLawId("民法（民法） [契約・民事]"))?.law_id).toBe("129AC0000000089");
      expect((await resolveLawId("民法（民法）"))?.law_id).toBe("129AC0000000089");
    }
  });

  it("accepts a printed line copied with its list bullet", async () => {
    vi.mocked(searchLaws).mockResolvedValue(results(MINPO));
    expect((await resolveLawId("  - 民法（民法） [契約・民事]"))?.law_id).toBe("129AC0000000089");
    expect((await resolveLawId("・民法"))?.law_id).toBe("129AC0000000089");
  });

  it("requires the space search_law prints before the group", async () => {
    vi.mocked(searchLaws).mockResolvedValue(results(MINPO));
    expect(await resolveLawId("民法（民法）[契約・民事]")).toBeNull();
  });

  it("uses the law number to pick a repealed law that shares the title", async () => {
    const repealed = entry("132AC0000000039", "著作権法", "明治三十二年法律第三十九号");
    repealed.revision_info = { ...repealed.revision_info, repeal_status: "Repeal" } as any;
    const current = entry("345AC0000000048", "著作権法", "昭和四十五年法律第四十八号");
    for (const laws of [[repealed, current], [current, repealed]]) {
      vi.mocked(searchLaws).mockResolvedValue(results(...laws));
      expect((await resolveLawId("著作権法（明治三十二年法律第三十九号）"))?.law_id).toBe(
        "132AC0000000039",
      );
      expect((await resolveLawId("著作権法（昭和四十五年法律第四十八号）"))?.law_id).toBe(
        "345AC0000000048",
      );
    }
  });

  it("looks for a law titled like a registry abbreviation before the registry title", async () => {
    vi.mocked(searchLaws).mockImplementation(async (q: string) =>
      q === "建基法"
        ? results(entry("EXACT0000000001", "建基法", "令和元年法律第十号"))
        : results(KENCHIKU),
    );
    expect((await resolveLawId("建基法"))?.law_id).toBe("EXACT0000000001");
  });

  it("does not read a law number that mixes kanji and digits", async () => {
    vi.mocked(searchLaws).mockResolvedValue(results(KENCHIKU));
    expect(await resolveLawId("建築基準法（昭和25年法律第二0一号）")).toBeNull();
    expect(await resolveLawId("建築基準法（昭和二5年法律第二百一号）")).toBeNull();
  });

  it("does not accept the title itself in the parentheses", async () => {
    vi.mocked(searchLaws).mockResolvedValue(results(KENCHIKU));
    expect(await resolveLawId("建築基準法（建築基準法）")).toBeNull();
  });
});

describe("resolveLawId accepts the names users copy", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("resolves an e-Gov abbreviation that the registry lacks", async () => {
    vi.mocked(searchLaws).mockResolvedValue(
      results(
        entry("335AC0000000105", "道路交通法", "昭和三十五年法律第百五号", "道交法"),
        entry("335CO0000000270", "道路交通法施行令", "昭和三十五年政令第二百七十号", "道交法施行令"),
      ),
    );
    const r = await resolveLawId("道交法");
    expect(r?.law_id).toBe("335AC0000000105");
    expect(r?.title).toBe("道路交通法");
    expect(searchLaws).toHaveBeenCalledTimes(1);
  });

  it("resolves one of several comma-separated e-Gov abbreviations", async () => {
    vi.mocked(searchLaws).mockResolvedValue(
      results(entry("347AC0000000066", "公有地の拡大の推進に関する法律", "昭和四十七年法律第六十六号", "公有地拡大推進法,公拡法")),
    );
    expect((await resolveLawId("公有地拡大推進法"))?.law_id).toBe("347AC0000000066");
  });

  it("resolves the title（law number） label that search_law prints", async () => {
    vi.mocked(searchLaws).mockResolvedValue(results(MINPO));
    const r = await resolveLawId("民法（明治二十九年法律第八十九号）");
    expect(r?.law_id).toBe("129AC0000000089");
    // The whole label first, then the title
    expect(searchLaws).toHaveBeenCalledTimes(2);
    expect(searchLaws).toHaveBeenLastCalledWith("民法");
  });

  it("resolves a law number written in arabic numerals", async () => {
    vi.mocked(searchLaws).mockResolvedValue(results(KENCHIKU));
    const r = await resolveLawId("建築基準法（昭和25年法律第201号）");
    expect(r?.law_id).toBe("325AC0000000201");
  });

  it("resolves the title（abbreviation） [group] label that search_law prints", async () => {
    vi.mocked(searchLaws).mockResolvedValue(results(TAKKEN));
    const r = await resolveLawId("宅地建物取引業法（宅建業法） [コア（宅建業）]");
    expect(r?.law_id).toBe("327AC1000000176");
    expect(searchLaws).toHaveBeenCalledTimes(1);
  });

  it("resolves 民法（民法） [契約・民事]", async () => {
    vi.mocked(searchLaws).mockResolvedValue(results(MINPO));
    expect((await resolveLawId("民法（民法） [契約・民事]"))?.law_id).toBe(
      "129AC0000000089",
    );
  });

  it("resolves a title that itself ends in parentheses by searching it whole", async () => {
    const target = entry("999AC0000000001", "テスト法（抄）", "令和元年法律第一号");
    vi.mocked(searchLaws).mockImplementation(async (q: string) =>
      q === "テスト法（抄）"
        ? results(target)
        : ({ total_count: 101, count: 100, laws: [] } as any),
    );
    expect((await resolveLawId("テスト法（抄）"))?.law_id).toBe("999AC0000000001");
    expect(searchLaws).toHaveBeenCalledWith("テスト法（抄）");
  });

  it("resolves the constitution label with its law number", async () => {
    vi.mocked(searchLaws).mockResolvedValue(
      results(entry("321CONSTITUTION", "日本国憲法", "昭和二十一年憲法")),
    );
    expect((await resolveLawId("日本国憲法（昭和二十一年憲法）"))?.law_id).toBe(
      "321CONSTITUTION",
    );
    expect(searchLaws).toHaveBeenCalledTimes(2);
  });

  it("resolves a registry abbreviation to the registered title", async () => {
    vi.mocked(searchLaws).mockResolvedValue(results(KENCHIKU));
    expect((await resolveLawId("建基法"))?.law_id).toBe("325AC0000000201");
    expect(searchLaws).toHaveBeenCalledWith("建築基準法");
  });
});

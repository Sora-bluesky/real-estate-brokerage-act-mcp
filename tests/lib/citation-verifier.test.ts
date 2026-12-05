import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("../../src/lib/egov-client.js", () => ({
  getLawData: vi.fn(),
  searchLaws: vi.fn(),
}));

vi.mock("../../src/lib/egov-parser.js", () => ({
  parseArticle: vi.fn(),
}));

vi.mock("../../src/lib/law-resolver.js", () => ({
  resolveLawId: vi.fn(),
}));

import {
  normalizeText,
  calculateMatchScore,
  verifyCitation,
} from "../../src/lib/citation-verifier.js";
import { getLawData } from "../../src/lib/egov-client.js";
import { parseArticle } from "../../src/lib/egov-parser.js";
import { resolveLawId } from "../../src/lib/law-resolver.js";

const MOCK_RESOLVED = {
  law_id: "325AC0000000201",
  title: "建築基準法",
  law_num: "昭和二十五年法律第二百一号",
  source: "alias" as const,
};

const MOCK_LAW_DATA = {
  law_full_text: { tag: "Law", children: [] },
  law_info: { law_id: "325AC0000000201" },
  revision_info: {},
};

const MOCK_ARTICLE = {
  article_num: "20",
  article_caption: "（構造耐力）",
  article_title: "第二十条",
  text: "建築物は、自重、積載荷重、積雪荷重、風圧、土圧及び水圧並びに地震その他の振動及び衝撃に対して安全な構造のものとして、次の各号に掲げる建築物の区分に応じ、それぞれ当該各号に定める基準に適合するものでなければならない。",
};

describe("normalizeText", () => {
  it("collapses whitespace", () => {
    expect(normalizeText("建築物 は  自重")).toBe("建築物は自重");
  });

  it("removes punctuation", () => {
    expect(normalizeText("建築物は、自重。")).toBe("建築物は自重");
  });

  it("removes brackets", () => {
    expect(normalizeText("（構造耐力）")).toBe("構造耐力");
  });

  it("handles empty string", () => {
    expect(normalizeText("")).toBe("");
  });

  it("keeps the decimal point between numerals", () => {
    expect(normalizeText("一・五メートル")).not.toBe(normalizeText("一五メートル"));
    expect(normalizeText("一．五")).toBe(normalizeText("一・五"));
  });
});

describe("calculateMatchScore", () => {
  it("keeps a spaced sign with its number", () => {
    for (const sign of ["−", "－", "-", "+", "＋"]) {
      const source = "気温" + sign + " 5度以下";
      expect.soft(calculateMatchScore("5度以下", source)).toBeLessThan(1);
      expect.soft(calculateMatchScore(sign + "5度以下", source)).toBe(1);
      expect.soft(calculateMatchScore(sign + " 5度以下", sign + "5度以下")).toBe(1);
    }
  });

  it("matches 零・五 only as a whole decimal", () => {
    const source = "高さ零・五メートル以下";
    expect.soft(calculateMatchScore("五メートル以下", source)).toBeLessThan(1);
    expect.soft(calculateMatchScore("高さ零", source)).toBeLessThan(1);
    expect.soft(calculateMatchScore("零・五メートル以下", source)).toBe(1);
  });

  it.each([
    ["1/2", "2", "以下"],
    ["百分の五", "五", "以下"],
    ["二分の一", "一", "メートル以下"],
  ])("matches %s only as a whole fraction", (fraction, suffix, unit) => {
    const source = "限度は" + fraction + unit;
    expect.soft(calculateMatchScore(suffix + unit, source)).toBeLessThan(1);
    expect.soft(calculateMatchScore("限度は" + fraction[0], source)).toBeLessThan(1);
    expect.soft(calculateMatchScore(fraction + unit, source)).toBe(1);
    expect.soft(calculateMatchScore(suffix + unit, source + "又は" + suffix + unit)).toBe(1);
  });

  it("compares every number inside a claim as a whole token", () => {
    expect.soft(calculateMatchScore("額は12円", "額は1 2円")).toBeLessThan(1);
    expect.soft(calculateMatchScore("額は1 2円", "額は12円")).toBeLessThan(1);
    expect.soft(calculateMatchScore("率は1/2、温度は−5度", "率は1 / 2、温度は− 5度")).toBe(1);
  });

  it("rejects a citation cut at any interior boundary of a number", () => {
    for (const number of ["− 5", "零・五", "二分の一", "百分の五", "1 / 2", "３，０００", "0.25", ".25"]) {
      expect(calculateMatchScore(number, number)).toBe(1);
      for (let split = 1; split < number.length; split++) {
        for (const part of [number.slice(0, split), number.slice(split)]) {
          expect(calculateMatchScore(part, number), `${part} in ${number}`).toBeLessThan(1);
        }
      }
    }
  });

  it("keeps list labels separate from amounts", () => {
    expect.soft(calculateMatchScore("５００円以下", "２　５００円以下")).toBe(1);
    expect.soft(calculateMatchScore("２５００円以下", "２　５００円以下")).toBeLessThan(1);
    expect.soft(calculateMatchScore("百万円以下", "一　百万円以下")).toBe(1);
  });

  it("keeps comma-separated item numbers distinct", () => {
    const actual = "第１、２号に掲げるもの";
    expect(calculateMatchScore("第１２号に掲げるもの", actual)).toBeLessThan(1);
    expect(calculateMatchScore("２号に掲げるもの", actual)).toBe(1);
  });

  it("keeps the minus sign with a temperature", () => {
    for (const sign of ["−", "－", "-"]) {
      const actual = sign + "5度以下";
      expect.soft(calculateMatchScore("5度以下", actual)).toBeLessThan(1);
      expect.soft(calculateMatchScore(actual, actual)).toBe(1);
    }
  });

  it("ignores middle dots in words", () => {
    expect(calculateMatchScore("エレベーターホール", "エレベーター・ホール")).toBe(1);
  });

  it("returns 1.0 for exact match after normalization", () => {
    const score = calculateMatchScore("建築物は、自重", "建築物は、自重");
    expect(score).toBe(1.0);
  });

  it("returns 1.0 when claimed is substring of actual", () => {
    const score = calculateMatchScore(
      "自重積載荷重",
      "建築物は自重積載荷重積雪荷重",
    );
    expect(score).toBe(1.0);
  });

  it("penalizes claimed text that adds content beyond the actual text", () => {
    // Actual is 4 of the 9 claimed chars → over half the claim is not in the law.
    const score = calculateMatchScore("建築物は木造に限る", "建築物は");
    expect(score).toBeCloseTo(4 / 9);
  });

  it("does not give 1.0 to a claim that drops the decimal point", () => {
    expect(calculateMatchScore("高さ一五メートル", "高さ一・五メートル以下")).toBeLessThan(1);
  });

  it.each([
    ["starts inside a number", "百万円", "三百万円以下の罰金"],
    ["ends inside a number", "罰金三百", "三年以下の懲役又は罰金三百万円"],
    ["starts after an arabic decimal point", "5メートル", "高さ1.5メートル以下"],
    ["starts after a thousands separator", "000円", "1,000円以下"],
  ])("does not give 1.0 to a claim that %s", (_, claim, actual) => {
    expect(calculateMatchScore(claim, actual)).toBeLessThan(1);
  });

  it("gives 1.0 when another occurrence of the claim has clean boundaries", () => {
    expect(calculateMatchScore("百万円", "三百万円又は百万円以下")).toBe(1);
  });

  it("gives 1.0 to a whole number at a word boundary", () => {
    expect(calculateMatchScore("三百万円以下", "罰金三百万円以下")).toBe(1);
  });

  it("returns 0 for completely different texts", () => {
    const score = calculateMatchScore("あいうえお", "かきくけこ");
    expect(score).toBe(0);
  });

  it("returns 0 for empty claimed text", () => {
    expect(calculateMatchScore("", "テスト")).toBe(0);
  });

  it("returns 0 for empty actual text", () => {
    expect(calculateMatchScore("テスト", "")).toBe(0);
  });

  it("returns partial score for partially matching texts", () => {
    const score = calculateMatchScore(
      "建築物は自重積載荷重に対して安全",
      "建築物は自重積載荷重積雪荷重風圧に対して安全な構造",
    );
    expect(score).toBeGreaterThan(0.3);
    expect(score).toBeLessThan(1.0);
  });
});

describe("verifyCitation", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("returns law_not_found for unknown law", async () => {
    vi.mocked(resolveLawId).mockResolvedValue(null);

    const result = await verifyCitation("存在しない法律", "1");
    expect(result.status).toBe("law_not_found");
  });

  it("returns article_not_found when article does not exist", async () => {
    vi.mocked(resolveLawId).mockResolvedValue(MOCK_RESOLVED);
    vi.mocked(getLawData).mockResolvedValue(MOCK_LAW_DATA as any);
    vi.mocked(parseArticle).mockReturnValue(null);

    const result = await verifyCitation("建築基準法", "9999");
    expect(result.status).toBe("article_not_found");
  });

  it("returns verified when article exists (no claimed_text)", async () => {
    vi.mocked(resolveLawId).mockResolvedValue(MOCK_RESOLVED);
    vi.mocked(getLawData).mockResolvedValue(MOCK_LAW_DATA as any);
    vi.mocked(parseArticle).mockReturnValue(MOCK_ARTICLE as any);

    const result = await verifyCitation("建築基準法", "20");
    expect(result.status).toBe("verified");
    expect(result.actual_text).toBeDefined();
  });

  it("returns verified when claimed_text matches", async () => {
    vi.mocked(resolveLawId).mockResolvedValue(MOCK_RESOLVED);
    vi.mocked(getLawData).mockResolvedValue(MOCK_LAW_DATA as any);
    vi.mocked(parseArticle).mockReturnValue(MOCK_ARTICLE as any);

    const result = await verifyCitation(
      "建築基準法",
      "20",
      "建築物は、自重、積載荷重、積雪荷重",
    );
    expect(result.status).toBe("verified");
    expect(result.match_score).toBeGreaterThanOrEqual(0.8);
  });

  it("returns mismatch for completely wrong text", async () => {
    vi.mocked(resolveLawId).mockResolvedValue(MOCK_RESOLVED);
    vi.mocked(getLawData).mockResolvedValue(MOCK_LAW_DATA as any);
    vi.mocked(parseArticle).mockReturnValue(MOCK_ARTICLE as any);

    const result = await verifyCitation(
      "建築基準法",
      "20",
      "この法律は全く関係のないテキストです。",
    );
    expect(result.status).toBe("mismatch");
    expect(result.match_score).toBeLessThan(0.8);
    expect(result.mismatch_detail).toBeDefined();
  });

  it("returns mismatch when a false sentence is appended to the real article", async () => {
    vi.mocked(resolveLawId).mockResolvedValue(MOCK_RESOLVED);
    vi.mocked(getLawData).mockResolvedValue(MOCK_LAW_DATA as any);
    vi.mocked(parseArticle).mockReturnValue(MOCK_ARTICLE as any);

    const result = await verifyCitation(
      "建築基準法",
      "20",
      MOCK_ARTICLE.text +
        "ただし、木造の建築物については、この限りでなく、構造計算を一切要しないものとする。",
    );
    expect(result.status).toBe("mismatch");
    expect(result.match_score).toBeLessThan(0.8);
  });

  it.each([
    ["a short false sentence", MOCK_ARTICLE.text + "ただし、免許は不要とする。"],
    ["a false ending", MOCK_ARTICLE.text.replace("なければならない。", "よい。")],
  ])("returns mismatch for %s despite a score above 0.8", async (_, claim) => {
    vi.mocked(resolveLawId).mockResolvedValue(MOCK_RESOLVED);
    vi.mocked(getLawData).mockResolvedValue(MOCK_LAW_DATA as any);
    vi.mocked(parseArticle).mockReturnValue(MOCK_ARTICLE);

    const score = calculateMatchScore(claim, MOCK_ARTICLE.text);
    expect(score).toBeGreaterThan(0.8);
    expect(score).toBeLessThan(1);

    const result = await verifyCitation("建築基準法", "20", claim);
    expect(result.status).toBe("mismatch");
    expect(result.match_score).toBe(Math.round(score * 100) / 100);
  });

  it("caps a mismatch at 0.99 when its score would round to 1", async () => {
    const text = MOCK_ARTICLE.text.repeat(10);
    const claim = text + "不要。";
    vi.mocked(resolveLawId).mockResolvedValue(MOCK_RESOLVED);
    vi.mocked(getLawData).mockResolvedValue(MOCK_LAW_DATA as any);
    vi.mocked(parseArticle).mockReturnValue({ ...MOCK_ARTICLE, text });

    const score = calculateMatchScore(claim, text);
    expect(score).toBeLessThan(1);
    expect(Math.round(score * 100) / 100).toBe(1);

    const result = await verifyCitation("建築基準法", "20", claim);
    expect(result.status).toBe("mismatch");
    expect(result.match_score).toBe(0.99);
  });

  it("returns verified for empty claimed_text", async () => {
    vi.mocked(resolveLawId).mockResolvedValue(MOCK_RESOLVED);
    vi.mocked(getLawData).mockResolvedValue(MOCK_LAW_DATA as any);
    vi.mocked(parseArticle).mockReturnValue(MOCK_ARTICLE as any);

    const result = await verifyCitation("建築基準法", "20", "");
    expect(result.status).toBe("verified");
  });

  it("returns error on API failure", async () => {
    vi.mocked(resolveLawId).mockResolvedValue(MOCK_RESOLVED);
    vi.mocked(getLawData).mockRejectedValue(new Error("timeout"));

    const result = await verifyCitation("建築基準法", "20");
    expect(result.status).toBe("error");
    expect(result.error_message).toContain("timeout");
  });

  it("handles whitespace/punctuation differences as match", async () => {
    vi.mocked(resolveLawId).mockResolvedValue(MOCK_RESOLVED);
    vi.mocked(getLawData).mockResolvedValue(MOCK_LAW_DATA as any);
    vi.mocked(parseArticle).mockReturnValue({
      ...MOCK_ARTICLE,
      text: "建築物は、自重に対して安全。",
    } as any);

    const result = await verifyCitation(
      "建築基準法",
      "20",
      "建築物は 自重に対して安全",
    );
    expect(result.status).toBe("verified");
  });
});

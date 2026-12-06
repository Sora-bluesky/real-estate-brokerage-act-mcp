import { describe, it, expect } from "vitest";
import { calculateMatchScore, normalizeText } from "../../src/lib/citation-verifier.js";

// [claimed, actual]: the claim quotes the law's own wording and must score 1.
const VERBATIM: Array<[string, string]> = [
  ["10円", "1点10円"],
  ["２号", "第１，２号"],
  ["第１，２号", "第１，２号"],
  ["２号に掲げるもの", "第１、２号に掲げるもの"],
  ["別表第一", "（別表第一参照）"],
  ["百万円以下", "一　百万円以下"],
  ["一　百万円以下", "一　百万円以下"],
  ["５００円以下", "２　５００円以下"],
  ["一割五分以下", "一割五分以下"],
  ["エレベーターホール", "エレベーター・ホール"],
  ["１５００円", "１，５００円"],
  ["１，５００円", "１，５００円"],
  ["１５００万円", "１，５００万円"],
  ["１００００００円", "１，０００，０００円"],
  ["７９８４００円", "７９８，４００円"],
  ["二階建て", "平屋・二階建て"],
  ["10メートル", "5 - 10メートル"],
  ["10メートル", "5-10メートル"],
  ["一部を", "処分の一部を"],
  ["分な", "十分な"],
  ["区分", "区分二"],
  ["2号", "第1・2号"],
  ["二号", "第一・二号"],
  ["第一", "第一・二号"],
  ["30円", "1分30円"],
  ["分譲住宅", "２　分譲住宅"],
  ["1.5メートル", "1.5メートル"],
  ["１．５メートル", "１．５メートル"],
  // A period or a dropped mark next to only one numeral does not touch a number
  ["見出し1.", "見出し1. 総則"],
  ["第五及び第六", "第五、及び第六"],
  // One occurrence cuts a number, another does not
  ["5円", "15円又は5円"],
  ["二条", "第二条及び第六百二条"],
];

// [claimed, actual]: the claim changes a number in the law and must score below 1.
const CHANGED_NUMBER: Array<[string, string]> = [
  // Starts or ends inside a number
  ["5円", "15円"],
  ["第1", "第15号"],
  ["万円", "百万円"],
  ["二十円", "百二十円"],
  ["５００円", "１，５００円"],
  ["１", "１，５００円"],
  ["５メートル", "１．５メートル"],
  ["5メートル", "1.5メートル"],
  ["第1.", "第1.5号"],
  // Joins two numbers the law separates
  ["第１２号", "第１，２号"],
  ["第１２号に掲げるもの", "第１、２号に掲げるもの"],
  ["一百万円以下", "一　百万円以下"],
  ["２５００円", "２　５００円"],
  ["第一二号", "第一・二号"],
  ["第12号", "第1・2号"],
  ["１５メートル", "１．５メートル"],
  ["２十年間", "２　十年間"],
];

describe("calculateMatchScore at number boundaries", () => {
  it.each(VERBATIM)("verifies %s in %s", (claimed, actual) => {
    expect(calculateMatchScore(claimed, actual)).toBe(1);
  });

  it.each(CHANGED_NUMBER)("does not verify %s in %s", (claimed, actual) => {
    expect(calculateMatchScore(claimed, actual)).toBeLessThan(1);
  });

  it("scores a quote that joins numbers at most (n - 1) / n", () => {
    // 一六親等内の血族 is 8 characters after normalization
    expect(calculateMatchScore("一六親等内の血族", "一　六親等内の血族")).toBe(7 / 8);
  });

  it("keeps the normalization unchanged", () => {
    expect(normalizeText("第１，２号　一・五（参照）")).toBe("第１２号一五参照");
    expect(normalizeText(" \t\n　、。，．・（）()「」『』【】甲")).toBe("甲");
    expect(normalizeText("1.5,2/3−4-5|〔〕［］")).toBe("1.5,2/3−4-5|〔〕［］");
  });
});

import { getLawTitle } from "./best-match.js";
import { LawRegistry } from "./law-registry.js";
import { searchLaws } from "./egov-client.js";
import type { EgovLawEntry, ResolvedLaw } from "./types.js";

const registry = new LawRegistry();

async function searchAllPages(name: string): Promise<EgovLawEntry[]> {
  const first = await searchLaws(name);
  if (!first.laws.length || first.laws.length === first.total_count) return first.laws;

  // An incomplete or overlapping result set cannot establish uniqueness.
  const laws = new Map(first.laws.map((law) => [law.law_info.law_id, law]));
  while (laws.size < first.total_count) {
    const page = await searchLaws(name, laws.size);
    if (!page.laws.length || page.total_count !== first.total_count) return [];
    for (const law of page.laws) {
      const id = law.law_info.law_id;
      if (laws.has(id)) return [];
      laws.set(id, law);
    }
  }
  return laws.size === first.total_count ? [...laws.values()] : [];
}

function hasAbbreviation(law: EgovLawEntry, name: string): boolean {
  return [law.revision_info?.abbrev, law.current_revision_info?.abbrev].some(
    (list) => list?.split(/[,，、]/).some((abbreviation) => abbreviation.trim() === name),
  );
}

/** Resolve only names that identify a single e-Gov law. */
export async function resolveLawId(
  lawName: string,
): Promise<ResolvedLaw | null> {
  const name = lawName.trim();
  if (!name) return null;
  const label = /^(.+)（([^（）]+)）$/u.exec(name);
  const alias = registry.findByName(label?.[1] ?? name);
  const searchName = label?.[1] ?? alias?.title ?? name;
  const exactTitle = label ? name : searchName;

  try {
    const laws = await searchAllPages(searchName);
    let matches = laws.filter((law) => {
      const title = getLawTitle(law);
      return (
        title === exactTitle ||
        (label !== null && title === label[1] && law.law_info.law_num === label[2])
      );
    });
    if (!matches.length && !alias && !label) {
      matches = laws.filter((law) => getLawTitle(law) && hasAbbreviation(law, name));
    }
    const [match] = matches;
    if (!match?.law_info.law_id) return null;
    if (matches.some((law) => law.law_info.law_id !== match.law_info.law_id)) return null;
    const title = getLawTitle(match);
    return {
      law_id: match.law_info.law_id,
      title,
      law_num: match.law_info.law_num,
      source: alias?.title === title ? "alias" : "egov_search",
    };
  } catch {
    return null;
  }
}

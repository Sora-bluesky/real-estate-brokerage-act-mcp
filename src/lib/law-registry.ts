import type { LawAlias } from "./types.js";
import { ALL_LAW_ALIASES } from "../data/law-aliases.js";

/**
 * Registry for looking up law aliases by name, abbreviation, group, or keyword.
 *
 * This is an abbreviation map — it does NOT contain law_id values.
 * Law IDs are resolved dynamically via e-Gov API search (see law-resolver.ts).
 *
 * Alias data is maintained in src/data/law-aliases.ts.
 */
export class LawRegistry {
  private readonly aliases: LawAlias[];

  constructor() {
    this.aliases = ALL_LAW_ALIASES;
  }

  /**
   * Find a single alias by exact title or abbreviation.
   * A partial name is not matched: it can name a different law (借家法 is not 借地借家法).
   */
  findByName(name: string): LawAlias | undefined {
    return (
      this.aliases.find((a) => a.title === name) ??
      this.aliases.find((a) => a.abbrev.includes(name))
    );
  }

  /**
   * Search aliases by keyword across title, abbreviations, and group.
   */
  search(keyword: string): LawAlias[] {
    return this.aliases.filter(
      (a) =>
        a.title.includes(keyword) ||
        a.abbrev.some((ab) => ab.includes(keyword)) ||
        a.group.includes(keyword),
    );
  }

  /**
   * Get all aliases belonging to a specific chapter group.
   */
  getByGroup(group: string): LawAlias[] {
    return this.aliases.filter((a) => a.group.includes(group));
  }

  /**
   * Get a defensive copy of all aliases.
   */
  getAll(): LawAlias[] {
    return [...this.aliases];
  }
}

import type { PromptSettings } from '@/config.js';

export interface PromptSection {
  name: string;
  order: number;
  text: string;
  interpolate: false;
}

const CONTRACT_TEXT = `## Sideroom quality gate

Before the first \`write\` or \`edit\` in a run, call \`sideroom_guidelines\` with the target file path.
It returns the 20 canonical coding rules plus the guide for that language, and it is what unlocks
mutations: \`write\`/\`edit\` are denied until the matching guide is loaded in the current run.

After you change code, re-read the changed lines against the loaded guide — guard clauses, fail
fast, explicit errors, immutability, decomposition — and run the project formatter, linter, type
checks, and tests before you call the work done. Report the exact commands you ran.`;

const EXPLAIN_TEXT = `## Explaining the work

After meaningful work, once the review and the checks are done, you may close your final response
with one short invitation to explain the changes or how to test them. Skip it for trivial work, when
you already explained, or when the user asked for no follow-up. Clarify the scope only when it is
genuinely unclear; otherwise explain directly.`;

export const CONTRACT_SECTION_ORDER = 9500;
export const EXPLAIN_SECTION_ORDER = 9501;

export function promptSections(settings: PromptSettings): PromptSection[] {
  const sections: PromptSection[] = [];
  if (settings.contract) {
    sections.push({
      name: 'sideroom.contract',
      order: CONTRACT_SECTION_ORDER,
      text: CONTRACT_TEXT,
      interpolate: false,
    });
  }
  if (settings.explain) {
    sections.push({
      name: 'sideroom.explain',
      order: EXPLAIN_SECTION_ORDER,
      text: EXPLAIN_TEXT,
      interpolate: false,
    });
  }
  return sections;
}

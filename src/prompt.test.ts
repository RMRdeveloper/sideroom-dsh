import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  CONTRACT_SECTION_ORDER,
  EXPLAIN_SECTION_ORDER,
  PERSONA_HEADING,
  PERSONA_SECTION_ORDER,
  promptSections,
} from '@/prompt.js';

test('all three prompt sections are registered in order', () => {
  const sections = promptSections({
    contract: true,
    explain: true,
    persona: true,
  });
  assert.deepEqual(
    sections.map((section) => [section.name, section.order]),
    [
      ['sideroom.contract', CONTRACT_SECTION_ORDER],
      ['sideroom.explain', EXPLAIN_SECTION_ORDER],
      ['sideroom.persona', PERSONA_SECTION_ORDER],
    ],
  );
  assert.equal(CONTRACT_SECTION_ORDER, 9500);
  assert.equal(EXPLAIN_SECTION_ORDER, 9501);
  assert.equal(PERSONA_SECTION_ORDER, 9502);
  assert.match(sections[0].text, /Reuse loaded\nguides across the session/);
  assert.match(sections[0].text, /Documentation and configuration files/);
  assert.match(sections[1].text, /^## Explaining the work/);
  assert.ok(sections[2].text.startsWith(PERSONA_HEADING));
  for (const section of sections) {
    assert.equal(section.interpolate, false);
  }
});

test('disabled prompt sections are omitted independently', () => {
  const explainOnly = promptSections({
    contract: false,
    explain: true,
    persona: false,
  });
  assert.deepEqual(
    explainOnly.map((section) => section.name),
    ['sideroom.explain'],
  );
  assert.deepEqual(
    promptSections({ contract: false, explain: false, persona: false }),
    [],
  );
  assert.deepEqual(
    promptSections({ contract: true, explain: false, persona: true }).map(
      (section) => section.name,
    ),
    ['sideroom.contract', 'sideroom.persona'],
  );
});

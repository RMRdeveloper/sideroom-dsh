import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import yaml from 'js-yaml';

const PACKAGE_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const SKILLS_ROOT = join(PACKAGE_ROOT, 'assets', 'skills');
const LANGUAGES_ROOT = join(
  SKILLS_ROOT,
  'sideroom-guidelines',
  'references',
  'languages',
);
const KEBAB_CASE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const EXTERNAL_SIDEROOM_NAMES = new Set(['sideroom-dsh', 'sideroom-pi']);
const EXPECTED_RULE_COUNT = 20;
const MAX_LANGUAGE_GUIDE_LINES = 140;

const failures = [];
const notes = [];

function fail(message) {
  failures.push(message);
}

function check(condition, message) {
  if (!condition) {
    fail(message);
  }
}

function collectMarkdownFiles(directory) {
  const files = [];
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const fullPath = join(directory, entry.name);
    if (entry.isDirectory()) {
      files.push(...collectMarkdownFiles(fullPath));
      continue;
    }
    if (entry.isFile() && entry.name.endsWith('.md')) {
      files.push(fullPath);
    }
  }
  return files;
}

function parseYamlFrontmatter(text, label) {
  const match = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?/.exec(text);
  if (match === null) {
    fail(`${label}: missing YAML frontmatter`);
    return null;
  }
  let frontmatter;
  try {
    frontmatter = yaml.load(match[1]);
  } catch (error) {
    fail(
      `${label}: invalid YAML frontmatter (${error instanceof Error ? error.message : String(error)})`,
    );
    return null;
  }
  if (
    frontmatter === null
    || typeof frontmatter !== 'object'
    || Array.isArray(frontmatter)
  ) {
    fail(`${label}: frontmatter must be a YAML mapping`);
    return null;
  }
  return {
    frontmatter,
    body: text.slice(match[0].length).trim(),
  };
}

function verifyLinks(filePath, content) {
  const label = relative(PACKAGE_ROOT, filePath);
  const linkPattern = /\[[^\]]+\]\(([^)]+)\)/g;
  for (const match of content.matchAll(linkPattern)) {
    const rawTarget = match[1].trim();
    if (
      rawTarget === ''
      || rawTarget.startsWith('#')
      || rawTarget.startsWith('http://')
      || rawTarget.startsWith('https://')
      || rawTarget.startsWith('mailto:')
    ) {
      continue;
    }
    const [targetPath] = rawTarget.split('#');
    if (targetPath === '') {
      continue;
    }
    const resolved = resolve(dirname(filePath), targetPath);
    check(
      existsSync(resolved),
      `${label}: broken relative link "${rawTarget}"`,
    );
  }
}

function verifySkillReferences({ filePath, content, knownSkills }) {
  const label = relative(PACKAGE_ROOT, filePath);
  const referencePattern = /`(sideroom-[a-z0-9-]+)`/g;
  for (const match of content.matchAll(referencePattern)) {
    const target = match[1];
    if (EXTERNAL_SIDEROOM_NAMES.has(target)) {
      continue;
    }
    check(
      knownSkills.has(target),
      `${label}: references unknown skill "${target}"`,
    );
  }
}

function verifyCodeExamples(filePath, content) {
  const label = relative(PACKAGE_ROOT, filePath);
  const blockPattern = /```[^\n]*\n([\s\S]*?)```/g;
  let blockIndex = 0;
  for (const match of content.matchAll(blockPattern)) {
    blockIndex += 1;
    const lines = match[1].split(/\r?\n/);
    const badIndex = lines.findIndex((line) => /^\s*(?:\/\/|#)\s*bad\b/i.test(line));
    const goodIndex = lines.findIndex((line) => /^\s*(?:\/\/|#)\s*good\b/i.test(line));
    if (badIndex === -1 || goodIndex === -1 || goodIndex <= badIndex) {
      continue;
    }
    const badSnippet = lines.slice(badIndex + 1, goodIndex).join('\n').trim();
    const goodSnippet = lines.slice(goodIndex + 1).join('\n').trim();
    check(
      badSnippet !== '',
      `${label} (code block ${blockIndex}): empty bad example`,
    );
    check(
      goodSnippet !== '',
      `${label} (code block ${blockIndex}): empty good example`,
    );
    check(
      badSnippet !== goodSnippet,
      `${label} (code block ${blockIndex}): bad and good examples are identical`,
    );
  }
}

function verifyLanguageGuides() {
  if (!existsSync(LANGUAGES_ROOT)) {
    fail('assets/skills/sideroom-guidelines/references/languages is missing');
    return;
  }
  const guides = collectMarkdownFiles(LANGUAGES_ROOT).sort();
  check(guides.length > 0, 'no language guides found');
  for (const guidePath of guides) {
    const label = relative(PACKAGE_ROOT, guidePath);
    const content = readFileSync(guidePath, 'utf8');
    const lineCount = content.split(/\r?\n/).length;
    check(
      /^## Language-specific idioms$/m.test(content),
      `${label}: missing "## Language-specific idioms" heading`,
    );
    check(
      lineCount <= MAX_LANGUAGE_GUIDE_LINES,
      `${label}: expected compact language delta (<= ${MAX_LANGUAGE_GUIDE_LINES} lines, found ${lineCount})`,
    );
    verifyCodeExamples(guidePath, content);
  }
  notes.push(`${guides.length} compact language guides verified`);
}

function verifyHostAlignment({ skillName, frontmatter, body, label }) {
  if (skillName === 'sideroom-guidelines') {
    check(
      frontmatter['disable-model-invocation'] === true,
      `${label}: sideroom-guidelines must set disable-model-invocation: true so models call the sideroom_guidelines tool`,
    );
    check(
      !/full `read` of the packaged files also counts/i.test(body),
      `${label}: must not claim reading packaged files unlocks mutations in sideroom-dsh`,
    );
    for (let number = 1; number <= EXPECTED_RULE_COUNT; number += 1) {
      const rulePattern = new RegExp(`^${number}\\.\\s+\\*\\*`, 'm');
      check(
        rulePattern.test(body),
        `${label}: missing canonical rule ${number}`,
      );
    }
  }
  if (skillName === 'sideroom-persona') {
    check(
      !/Blocked on `write`\/`edit`/i.test(body),
      `${label}: must not claim active write/edit blocking while persona runtime enforcement is unported`,
    );
  }
  if (skillName === 'sideroom-grill') {
    check(
      !/index of the option/i.test(body),
      `${label}: must match ask_user_question (recommended option first) instead of sideroom_ask numeric index`,
    );
  }
}

function verifySkills() {
  if (!existsSync(SKILLS_ROOT)) {
    fail('assets/skills directory is missing');
    return;
  }
  const directories = readdirSync(SKILLS_ROOT, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort();
  check(directories.length > 0, 'assets/skills contains no skill directories');
  const knownSkills = new Set(directories);

  for (const directoryName of directories) {
    const skillDirectory = join(SKILLS_ROOT, directoryName);
    const skillFile = join(skillDirectory, 'SKILL.md');
    const label = relative(PACKAGE_ROOT, skillFile);
    if (!existsSync(skillFile)) {
      fail(`${label}: missing SKILL.md`);
      continue;
    }
    const raw = readFileSync(skillFile, 'utf8');
    const parsed = parseYamlFrontmatter(raw, label);
    if (parsed !== null) {
      const { frontmatter, body } = parsed;
      check(
        typeof frontmatter.name === 'string'
        && KEBAB_CASE.test(frontmatter.name),
        `${label}: frontmatter "name" must be valid kebab-case`,
      );
      check(
        frontmatter.name === directoryName,
        `${label}: frontmatter "name" (${String(frontmatter.name)}) must match directory "${directoryName}"`,
      );
      check(
        typeof frontmatter.description === 'string'
        && frontmatter.description.trim() !== '',
        `${label}: frontmatter "description" must be a non-empty string`,
      );
      check(
        typeof frontmatter.whenToUse === 'string'
        && frontmatter.whenToUse.trim() !== '',
        `${label}: frontmatter "whenToUse" must be a non-empty string`,
      );
      check(
        typeof frontmatter.license === 'string'
        && frontmatter.license.trim() !== '',
        `${label}: frontmatter "license" must be a non-empty string`,
      );
      check(
        typeof frontmatter.metadata?.author === 'string'
        && frontmatter.metadata.author.trim() !== '',
        `${label}: frontmatter "metadata.author" must be a non-empty string`,
      );
      check(body !== '', `${label}: skill body must not be empty`);
      verifyHostAlignment({
        skillName: directoryName,
        frontmatter,
        body,
        label,
      });
    }

    for (const markdownPath of collectMarkdownFiles(skillDirectory)) {
      const content = readFileSync(markdownPath, 'utf8');
      verifyLinks(markdownPath, content);
      verifySkillReferences({
        filePath: markdownPath,
        content,
        knownSkills,
      });
    }
  }
  notes.push(`${directories.length} packaged skills verified`);
}

verifySkills();
verifyLanguageGuides();

if (failures.length > 0) {
  console.error('check-skills: packaged skills failed validation:');
  for (const failure of failures) {
    console.error(`  - ${failure}`);
  }
  process.exit(1);
}
console.log('check-skills: packaged skills are valid');
for (const note of notes) {
  console.log(`  ${note}`);
}

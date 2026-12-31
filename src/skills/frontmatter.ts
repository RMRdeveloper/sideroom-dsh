export interface ParsedFrontmatter {
  fields: Record<string, string>;
  metadata?: Record<string, string>;
  body: string;
}

const SKILL_NAME = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

export function isSkillName(name: string): boolean {
  return SKILL_NAME.test(name);
}

function unquote(value: string): string {
  return value.trim().replace(/^['"]/, '').replace(/['"]$/, '');
}

function readBlockScalar({
  lines,
  startIndex,
  folded,
}: {
  lines: readonly string[];
  startIndex: number;
  folded: boolean;
}): { value: string; nextIndex: number } {
  const collected: string[] = [];
  let index = startIndex;
  while (index < lines.length) {
    const line = lines[index];
    if (line.trim() === '') {
      collected.push('');
      index += 1;
      continue;
    }
    if (!/^\s+/.test(line)) {
      break;
    }
    collected.push(line.trim());
    index += 1;
  }
  const raw = folded
    ? collected.join('\n').replace(/(?<!\n)\n(?!\n)/g, ' ')
    : collected.join('\n');
  return {
    value: raw.trim(),
    nextIndex: index,
  };
}

function readNestedMap({
  lines,
  startIndex,
}: {
  lines: readonly string[];
  startIndex: number;
}): { entries: Record<string, string>; count: number; nextIndex: number } {
  const entries: Record<string, string> = {};
  let count = 0;
  let index = startIndex;
  while (index < lines.length) {
    const line = lines[index];
    const nested = /^\s+([A-Za-z0-9_-]+)\s*:\s*(.*)$/.exec(line);
    if (nested === null) {
      break;
    }
    entries[nested[1]] = unquote(nested[2]);
    count += 1;
    index += 1;
  }
  return { entries, count, nextIndex: index };
}

export function parseFrontmatter(text: string): ParsedFrontmatter {
  const match = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?/.exec(text);
  if (match === null) {
    return { fields: {}, body: text };
  }
  const fields: Record<string, string> = {};
  let metadata: Record<string, string> | undefined;
  const lines = match[1].split(/\r?\n/);
  let index = 0;
  while (index < lines.length) {
    const pair = /^([A-Za-z0-9_-]+)\s*:\s*(.*)$/.exec(lines[index]);
    if (pair === null) {
      index += 1;
      continue;
    }
    const key = pair[1];
    const rawValue = pair[2].trim();
    if (rawValue === '|' || rawValue === '|-' || rawValue === '>' || rawValue === '>-') {
      const block = readBlockScalar({
        lines,
        startIndex: index + 1,
        folded: rawValue.startsWith('>'),
      });
      fields[key] = block.value;
      index = block.nextIndex;
      continue;
    }
    if (rawValue === '') {
      const nested = readNestedMap({ lines, startIndex: index + 1 });
      if (nested.count > 0) {
        if (key === 'metadata') {
          metadata = nested.entries;
        }
        index = nested.nextIndex;
        continue;
      }
    }
    fields[key] = unquote(rawValue);
    index += 1;
  }
  const body = text.slice(match[0].length);
  return metadata === undefined
    ? { fields, body }
    : { fields, metadata, body };
}

export function booleanField({
  fields,
  key,
  fallback,
}: {
  fields: Record<string, string>;
  key: string;
  fallback: boolean;
}): boolean {
  const raw = fields[key];
  if (raw === undefined) {
    return fallback;
  }
  const normalized = raw.trim().toLowerCase();
  if (normalized === 'true' || normalized === 'yes' || normalized === 'on') {
    return true;
  }
  if (normalized === 'false' || normalized === 'no' || normalized === 'off') {
    return false;
  }
  if (normalized === '1') {
    return true;
  }
  if (normalized === '0') {
    return false;
  }
  return fallback;
}

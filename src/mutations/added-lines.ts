const MAX_LCS_CELLS = 250_000;

export interface AddedDiff {
  added: string[];
  contextLines: string[];
  addedIndices: number[];
}

function splitLines(text: string): string[] {
  return text.split(/\r?\n/);
}

function lcsMatchedAfterIndices(
  beforeTrimmed: readonly string[],
  afterTrimmed: readonly string[],
): Set<number> {
  const rows = beforeTrimmed.length;
  const cols = afterTrimmed.length;
  const width = cols + 1;
  const table = new Uint32Array((rows + 1) * width);

  for (let row = rows - 1; row >= 0; row -= 1) {
    for (let col = cols - 1; col >= 0; col -= 1) {
      const cell = row * width + col;
      if (beforeTrimmed[row] === afterTrimmed[col]) {
        table[cell] = table[(row + 1) * width + (col + 1)] + 1;
      } else {
        const down = table[(row + 1) * width + col];
        const right = table[row * width + (col + 1)];
        table[cell] = down >= right ? down : right;
      }
    }
  }

  const matched = new Set<number>();
  let row = 0;
  let col = 0;
  while (row < rows && col < cols) {
    if (beforeTrimmed[row] === afterTrimmed[col]) {
      matched.add(col);
      row += 1;
      col += 1;
    } else if (
      table[(row + 1) * width + col] >= table[row * width + (col + 1)]
    ) {
      row += 1;
    } else {
      col += 1;
    }
  }
  return matched;
}

function multisetMatchedAfterIndices(
  beforeTrimmed: readonly string[],
  afterTrimmed: readonly string[],
): Set<number> {
  const counts = new Map<string, number>();
  for (const line of beforeTrimmed) {
    counts.set(line, (counts.get(line) ?? 0) + 1);
  }
  const matched = new Set<number>();
  for (let index = 0; index < afterTrimmed.length; index += 1) {
    const line = afterTrimmed[index];
    const remaining = counts.get(line) ?? 0;
    if (remaining > 0) {
      counts.set(line, remaining - 1);
      matched.add(index);
    }
  }
  return matched;
}

export function diffAdded(before: string | null, after: string): AddedDiff {
  const afterLines = splitLines(after);
  if (before === null) {
    const added: string[] = [];
    const addedIndices: number[] = [];
    for (let index = 0; index < afterLines.length; index += 1) {
      const line = afterLines[index];
      if (line.trim() !== '') {
        added.push(line);
        addedIndices.push(index);
      }
    }
    return { added, contextLines: afterLines, addedIndices };
  }

  const beforeLines = splitLines(before);
  const beforeTrimmed = beforeLines.map((line) => line.trim());
  const afterTrimmed = afterLines.map((line) => line.trim());

  let prefix = 0;
  const maxPrefix = Math.min(beforeTrimmed.length, afterTrimmed.length);
  while (
    prefix < maxPrefix
    && beforeTrimmed[prefix] === afterTrimmed[prefix]
  ) {
    prefix += 1;
  }

  let beforeEnd = beforeTrimmed.length - 1;
  let afterEnd = afterTrimmed.length - 1;
  while (
    beforeEnd >= prefix
    && afterEnd >= prefix
    && beforeTrimmed[beforeEnd] === afterTrimmed[afterEnd]
  ) {
    beforeEnd -= 1;
    afterEnd -= 1;
  }

  const beforeMid = beforeTrimmed.slice(prefix, beforeEnd + 1);
  const afterMid = afterTrimmed.slice(prefix, afterEnd + 1);
  const matchedMid
    = beforeMid.length * afterMid.length <= MAX_LCS_CELLS
      ? lcsMatchedAfterIndices(beforeMid, afterMid)
      : multisetMatchedAfterIndices(beforeMid, afterMid);

  const added: string[] = [];
  const addedIndices: number[] = [];
  for (let offset = 0; offset < afterMid.length; offset += 1) {
    if (matchedMid.has(offset)) {
      continue;
    }
    const index = prefix + offset;
    const line = afterLines[index];
    if (line.trim() !== '') {
      added.push(line);
      addedIndices.push(index);
    }
  }
  return { added, contextLines: afterLines, addedIndices };
}

export function addedLines(before: string | null, after: string): string[] {
  return diffAdded(before, after).added;
}

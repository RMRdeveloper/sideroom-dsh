export function isBlank(line) {
    return line.trim() === '';
}
export function isLineComment(line) {
    return line.startsWith('//') || line.startsWith('#');
}
export function addedIndexSet(indices) {
    return indices === undefined ? null : new Set(indices);
}
export function isAddedLine(index, added) {
    return added === null || added.has(index);
}
function advanceParenDepth({ text, from, depth, }) {
    let nextDepth = depth;
    for (let column = from; column < text.length; column += 1) {
        const character = text[column];
        if (character === '(') {
            nextDepth += 1;
            continue;
        }
        if (character !== ')') {
            continue;
        }
        nextDepth -= 1;
        if (nextDepth === 0) {
            return { depth: nextDepth, column };
        }
    }
    return { depth: nextDepth, column: -1 };
}
export function closingParen(text, open) {
    return advanceParenDepth({ text, from: open, depth: 0 }).column;
}
export function closingParenAcrossLines({ lines, startLine, openColumn, }) {
    let depth = 0;
    for (let lineIndex = startLine; lineIndex < lines.length; lineIndex += 1) {
        const text = lines[lineIndex] ?? '';
        const from = lineIndex === startLine ? openColumn : 0;
        const scan = advanceParenDepth({ text, from, depth });
        if (scan.column >= 0) {
            return { lineIndex, column: scan.column };
        }
        depth = scan.depth;
    }
    return null;
}
export function nextMeaningful(lines, from) {
    for (let index = from; index < lines.length; index += 1) {
        const text = lines[index].trim();
        if (text !== '') {
            return text;
        }
    }
    return null;
}
function scanBraces({ text, depth }) {
    let nextDepth = depth;
    for (let position = 0; position < text.length; position += 1) {
        const character = text[position];
        if (character === '{') {
            nextDepth += 1;
            continue;
        }
        if (character !== '}') {
            continue;
        }
        nextDepth -= 1;
        if (nextDepth === 0) {
            return { depth: nextDepth, closedAtStart: position === 0 };
        }
    }
    return { depth: nextDepth, closedAtStart: false };
}
export function blockBody(lines, from) {
    const body = [];
    let depth = 1;
    for (let index = from; index < lines.length; index += 1) {
        const trimmed = lines[index].trim();
        if (trimmed === '' || trimmed.startsWith('//') || trimmed.startsWith('*')) {
            continue;
        }
        const scan = scanBraces({ text: trimmed, depth });
        if (scan.depth === 0) {
            const beforeClose = scan.closedAtStart ? '' : trimmed.split('}')[0].trim();
            if (beforeClose !== '') {
                body.push(beforeClose);
            }
            return body;
        }
        depth = scan.depth;
        body.push(trimmed);
    }
    return body;
}
function indentationWidth(line) {
    let width = 0;
    for (const character of line) {
        if (character === ' ') {
            width += 1;
        }
        else if (character === '\t') {
            width += 4;
        }
        else {
            break;
        }
    }
    return width;
}
export function indentedBlockBody({ rawLines, maskedLines, headerIndex, }) {
    const headerIndent = indentationWidth(rawLines[headerIndex] ?? '');
    const body = [];
    for (let index = headerIndex + 1; index < rawLines.length; index += 1) {
        const masked = (maskedLines[index] ?? '').trim();
        if (masked === '') {
            continue;
        }
        if (indentationWidth(rawLines[index] ?? '') <= headerIndent) {
            break;
        }
        body.push(masked);
    }
    return body;
}

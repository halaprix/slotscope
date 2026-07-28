export class SourceMapDecodeError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SourceMapDecodeError';
  }
}

export interface SourceMapEntry {
  readonly byteStart: number;
  readonly byteLength: number;
  readonly fileIndex: number;
  readonly jump: '-' | 'i' | 'o';
  readonly modifierDepth: number;
}

/**
 * Decodes a solc source map (`s:l:f:j:m` segments, `;`-separated) with
 * empty-field carry-forward semantics: every omitted field inherits the value
 * of the previous entry. `-1` file indexes are preserved (compiler-generated
 * code), never dropped.
 */
export function decodeSourceMap(sourceMap: string): SourceMapEntry[] {
  const entries: SourceMapEntry[] = [];
  let byteStart = 0;
  let byteLength = 0;
  let fileIndex = 0;
  let jump: '-' | 'i' | 'o' = '-';
  let modifierDepth = 0;

  const segments = sourceMap.split(';');
  for (const [segmentIndex, segment] of segments.entries()) {
    const fields = segment.split(':');
    if (fields.length > 5) {
      throw new SourceMapDecodeError(
        `segment ${segmentIndex} has ${fields.length} fields (max 5): "${segment}"`,
      );
    }
    const [s, l, f, j, m] = fields;
    if (s !== undefined && s !== '') byteStart = parseIntField(s, segmentIndex, 's');
    if (l !== undefined && l !== '') byteLength = parseIntField(l, segmentIndex, 'l');
    if (f !== undefined && f !== '') fileIndex = parseIntField(f, segmentIndex, 'f');
    if (j !== undefined && j !== '') {
      if (j !== '-' && j !== 'i' && j !== 'o') {
        throw new SourceMapDecodeError(`segment ${segmentIndex} has invalid jump "${j}"`);
      }
      jump = j;
    }
    if (m !== undefined && m !== '') modifierDepth = parseIntField(m, segmentIndex, 'm');
    entries.push({ byteStart, byteLength, fileIndex, jump, modifierDepth });
  }
  return entries;
}

function parseIntField(raw: string, segmentIndex: number, field: string): number {
  if (!/^-?\d+$/.test(raw)) {
    throw new SourceMapDecodeError(
      `segment ${segmentIndex} field ${field} is not an integer: "${raw}"`,
    );
  }
  return parseInt(raw, 10);
}

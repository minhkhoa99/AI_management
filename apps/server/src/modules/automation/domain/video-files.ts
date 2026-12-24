const VIDEO_TYPES: ReadonlyMap<string, string> = new Map([
  ['.mp4', 'video/mp4'],
  ['.m4v', 'video/mp4'],
  ['.mov', 'video/quicktime'],
  ['.webm', 'video/webm'],
  ['.mkv', 'video/x-matroska'],
]);
export const VIDEO_EXTENSIONS = [...VIDEO_TYPES.keys()];

/** Content type of a video by its extension; undefined: not a video. */
export function findVideoType(filePath: string): string | undefined {
  return VIDEO_TYPES.get(/\.[a-z0-9]+$/.exec(filePath.trim().toLowerCase())?.[0] ?? '');
}

/** One "bytes=a-b" range, as video players ask for; null: send the whole file. */
export function parseByteRange(
  header: string | undefined,
  size: number,
): { start: number; end: number } | null {
  const match = /^bytes=(\d+)-(\d*)$/.exec(header ?? '');
  if (match === null) return null;
  const start = Number(match[1]);
  const end = match[2] === '' ? size - 1 : Math.min(Number(match[2]), size - 1);
  return start <= end ? { start, end } : null;
}

/**
 * Column classes for a run of small tiles that follows the notices (two columns wide, two rows
 * tall on a large screen) and the save tile (two columns wide). Tiles are counted per mosque,
 * because each mosque switches services on and off, so the last row is widened to leave no gap.
 *
 * Small screens have two columns: an odd last tile takes both. Large screens have four: the
 * first row beside the notices has room for two, every row after it for four.
 */
// Written out whole so the style builder finds them.
const LARGE = ['', 'lg:col-span-1', 'lg:col-span-2', 'lg:col-span-3', 'lg:col-span-4'];

export function tileSpans(count: number): string[] {
  const small = Array.from({ length: count }, (_, i) =>
    count % 2 === 1 && i === count - 1 ? 'col-span-2' : '',
  );
  const large = Array.from({ length: count }, () => 1);
  let start = 0;
  let room = 2;
  while (start < count) {
    const inRow = Math.min(room, count - start);
    // Hand out the spare columns from the first tile of a short row onwards.
    for (let spare = room - inRow, i = 0; spare > 0; i = (i + 1) % inRow, spare -= 1) {
      large[start + i] = (large[start + i] ?? 1) + 1;
    }
    start += inRow;
    room = 4;
  }
  return small.map((wide, i) => {
    const span = large[i] ?? 1;
    const lg = span === 1 && !wide ? '' : (LARGE[span] ?? '');
    return [wide, lg].filter(Boolean).join(' ');
  });
}

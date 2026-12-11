/** A reused household widget must never silently become a distributable build. */
export function assertGenericTizenConfig(source) {
  const assignments = [...source.matchAll(/window\.FCC_DEFAULT_SERVER\s*=\s*("(?:[^"\\]|\\.)*")\s*;/g)];
  if (assignments.length !== 1 || JSON.parse(assignments[0][1]) !== '') {
    throw new Error('The Tizen widget contains a preset server address. Build the generic widget without --server before packaging a distributable release.');
  }
}

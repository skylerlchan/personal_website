/**
 * Whether the triangle whose corners begin at a, b and c turns its back on its own normals. A small function that runs
 * once per triangle: a browser compiles that after a few hundred, but would crawl through one long loop.
 */
function astray(v: number[], a: number, b: number, c: number) {
  const ux = v[b] - v[a];
  const uy = v[b + 1] - v[a + 1];
  const uz = v[b + 2] - v[a + 2];
  const wx = v[c] - v[a];
  const wy = v[c + 1] - v[a + 1];
  const wz = v[c + 2] - v[a + 2];
  const x = v[a + 3] + v[b + 3] + v[c + 3];
  const y = v[a + 4] + v[b + 4] + v[c + 4];
  const z = v[a + 5] + v[b + 5] + v[c + 5];
  return (uy * wz - uz * wy) * x + (uz * wx - ux * wz) * y + (ux * wy - uy * wx) * z > 0;
}
/**
 * Make every triangle of a mesh in the kit's layout, from index `first` on, run the way Geo's lofts do: clockwise, seen
 * from the side its normals point to. Then a draw call can leave out all that faces away from us, which is half of any
 * solid thing. The last corner stays the last: flat colours come from there.
 */
export function wind<T extends { v: number[]; i: number[] }>(o: T, first = 0): T {
  const { v, i } = o;
  for (let t = first; t < i.length; t += 3) {
    const [a, b] = [i[t], i[t + 1]];
    if (astray(v, a * 10, b * 10, i[t + 2] * 10)) [i[t], i[t + 1]] = [b, a];
  }
  return o;
}

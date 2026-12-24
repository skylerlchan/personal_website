/**
 * Make every triangle of a mesh in the kit's layout run the way Geo's lofts do: clockwise, seen from the side its
 * normals point to. Then a draw call can leave out all that faces away from us, which is half of any solid thing.
 * The last corner stays the last: flat colours come from there.
 */
export function wind<T extends { v: number[]; i: number[] }>(o: T): T {
  const { v, i } = o;
  for (let t = 0; t < i.length; t += 3) {
    const [a, b, c] = [i[t] * 10, i[t + 1] * 10, i[t + 2] * 10];
    const [ux, uy, uz] = [v[b] - v[a], v[b + 1] - v[a + 1], v[b + 2] - v[a + 2]];
    const [wx, wy, wz] = [v[c] - v[a], v[c + 1] - v[a + 1], v[c + 2] - v[a + 2]];
    const n = (k: number) => v[a + 3 + k] + v[b + 3 + k] + v[c + 3 + k];
    if ((uy * wz - uz * wy) * n(0) + (uz * wx - ux * wz) * n(1) + (ux * wy - uy * wx) * n(2) > 0) [i[t], i[t + 1]] = [i[t + 1], i[t]];
  }
  return o;
}

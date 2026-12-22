// Places a GPS position on the old map of Galloway (the group's photo of a 17th-century map).
// The old map isn't drawn to modern accuracy, so the position is fitted between known places
// (towns, headlands and harbours matched by hand). Expect pins to be within a km or two.
const G = {"lat0": 54.8, "pts": [[-35.838, 23.032], [-30.737, 18.852], [-27.4, 18.686], [-33.207, 4.699], [-27.4, 11.61], [-22.01, -3.317], [-22.074, -7.298], [-22.908, -8.403], [-18.705, -11.997], [-16.511, -18.222], [-14.502, 7.298], [3.016, -7.629], [10.074, 7.475], [16.555, -0.719], [15.08, -11.223], [11.743, -7.342], [13.315, -13.379], [14.181, 11.168], [35.248, 4.18]], "uv": [[0.075, 0.1219], [0.12143, 0.2219], [0.18429, 0.22476], [0.04107, 0.46667], [0.15179, 0.38333], [0.18214, 0.57333], [0.16036, 0.63571], [0.15357, 0.65524], [0.24286, 0.75524], [0.28214, 0.80667], [0.30179, 0.51429], [0.46286, 0.67333], [0.61929, 0.48095], [0.62143, 0.58286], [0.57571, 0.7381], [0.57357, 0.67333], [0.57857, 0.77143], [0.73036, 0.49405], [0.95857, 0.7019]], "tris": [[16, 11, 9], [11, 8, 9], [2, 17, 0], [10, 8, 11], [8, 10, 5], [2, 10, 17], [17, 13, 18], [3, 7, 5], [7, 3, 9], [8, 7, 9], [3, 1, 0], [1, 2, 0], [4, 3, 5], [10, 4, 5], [4, 10, 2], [4, 1, 3], [1, 4, 2], [12, 13, 17], [12, 10, 11], [10, 12, 17], [16, 15, 11], [15, 12, 11], [12, 15, 13], [6, 8, 5], [7, 6, 5], [6, 7, 8], [14, 15, 16], [15, 14, 13], [14, 16, 18], [13, 14, 18]]};
const RAD = Math.PI / 180;

function xy(lat, lng) {
  return [(lng + 4.6) * 111.32 * Math.cos(G.lat0 * RAD), (lat - G.lat0) * 110.57];
}

function bary(p, a, b, c) {
  const v0 = [b[0] - a[0], b[1] - a[1]], v1 = [c[0] - a[0], c[1] - a[1]], v2 = [p[0] - a[0], p[1] - a[1]];
  const d = v0[0] * v1[1] - v1[0] * v0[1];
  const l1 = (v2[0] * v1[1] - v1[0] * v2[1]) / d, l2 = (v0[0] * v2[1] - v2[0] * v0[1]) / d;
  return [1 - l1 - l2, l1, l2];
}

// Returns {u, v} (0–1 across and down the photo), or null if the place is off this map.
export function oldMapPosition(lat, lng) {
  if (lat == null || lng == null) return null;
  const p = xy(lat, lng);
  let best = null;
  for (const t of G.tris) {
    const w = bary(p, G.pts[t[0]], G.pts[t[1]], G.pts[t[2]]);
    const out = -Math.min(...w);
    if (!best || out < best.out) best = { out, w, t };
    if (out <= 1e-9) break;
  }
  if (!best || best.out > 0.35) return null;
  const u = best.w.reduce((s, wi, i) => s + wi * G.uv[best.t[i]][0], 0);
  const v = best.w.reduce((s, wi, i) => s + wi * G.uv[best.t[i]][1], 0);
  if (u < 0.01 || u > 0.99 || v < 0.01 || v > 0.99) return null;
  return { u, v };
}

export const OLD_MAP = { src: 'img/old-map.jpg', width: 2400, height: 1800 };

// Weather, sea and tide conditions from Open-Meteo (free, no key), plus moon phase.
// Tide heights are modelled, not from a harbour tide table — fine for spotting
// patterns (flooding / ebbing, hours after low), not for navigation.

const DAY = 86400000;

const isoDate = (ms) => new Date(ms).toISOString().slice(0, 10);

async function getJSON(url) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), 15000);
  try {
    const r = await fetch(url, { signal: ctrl.signal });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    return await r.json();
  } finally {
    clearTimeout(t);
  }
}

// Value of an hourly series nearest to time t (ms).
function nearest(times, values, t) {
  if (!times || !values) return null;
  let best = -1, bestD = Infinity;
  for (let i = 0; i < times.length; i++) {
    const d = Math.abs(times[i] * 1000 - t);
    if (d < bestD && values[i] != null) { bestD = d; best = i; }
  }
  return best >= 0 && bestD <= 2 * 3600000 ? values[best] : null;
}

// Find high and low waters in an hourly sea-level series, refined with a parabola fit.
export function findTideTurns(times, heights) {
  const turns = [];
  for (let i = 1; i < heights.length - 1; i++) {
    const a = heights[i - 1], b = heights[i], c = heights[i + 1];
    if (a == null || b == null || c == null) continue;
    const isHigh = b >= a && b > c;
    const isLow = b <= a && b < c;
    if (!isHigh && !isLow) continue;
    const denom = a - 2 * b + c;
    const offset = denom !== 0 ? 0.5 * (a - c) / denom : 0; // in hours, -0.5..0.5
    const h = b - 0.25 * (a - c) * offset;
    turns.push({ type: isHigh ? 'high' : 'low', time: (times[i] + offset * 3600) * 1000, height: +h.toFixed(2) });
  }
  // Drop tiny wobbles (surge noise) that are not real tide turns.
  return turns.filter((tn, i, arr) => {
    const prev = arr[i - 1], next = arr[i + 1];
    const range = Math.max(prev ? Math.abs(tn.height - prev.height) : 0, next ? Math.abs(tn.height - next.height) : 0);
    return range >= 0.15;
  });
}

export function tideAt(times, heights, t) {
  const turns = findTideTurns(times, heights);
  let prev = null, next = null;
  for (const tn of turns) {
    if (tn.time <= t) prev = tn;
    else if (!next) next = tn;
  }
  if (!prev && !next) return null;
  const height = nearest(times, heights, t);
  const out = { height_m: height != null ? +height.toFixed(2) : null };
  if (prev) { out.last = prev; out.hours_since = +((t - prev.time) / 3600000).toFixed(1); }
  if (next) { out.next = next; out.hours_to = +((next.time - t) / 3600000).toFixed(1); }
  const near = (tn) => tn && Math.abs(tn.time - t) <= 45 * 60000;
  if (near(prev) || near(next)) {
    const tn = near(prev) ? prev : next;
    out.state = tn.type === 'high' ? 'High water' : 'Low water';
  } else if (prev) {
    out.state = prev.type === 'low' ? 'Flooding' : 'Ebbing';
  } else {
    out.state = next.type === 'high' ? 'Flooding' : 'Ebbing';
  }
  // A simple bucket for stats, e.g. "Flood 2–3h" (hours after low water).
  if (prev) {
    const h = Math.min(6, Math.floor(out.hours_since));
    out.phase = `${prev.type === 'low' ? 'Flood' : 'Ebb'} ${h}–${h + 1}h`;
  }
  return out;
}

export function moonPhase(t) {
  const synodic = 29.530588853;
  const knownNew = Date.UTC(2000, 0, 6, 18, 14);
  let age = ((t - knownNew) / DAY) % synodic;
  if (age < 0) age += synodic;
  const illum = Math.round((1 - Math.cos((2 * Math.PI * age) / synodic)) / 2 * 100);
  const names = ['New moon', 'Waxing crescent', 'First quarter', 'Waxing gibbous',
    'Full moon', 'Waning gibbous', 'Last quarter', 'Waning crescent'];
  const idx = Math.floor(((age / synodic) * 8) + 0.5) % 8;
  // Spring tides fall around new and full moon.
  const springs = Math.min(age, Math.abs(age - synodic / 2), synodic - age) <= 2.5;
  return { name: names[idx], illum, age: +age.toFixed(1), springs };
}

const WEATHER = {
  0: 'Clear', 1: 'Mostly clear', 2: 'Partly cloudy', 3: 'Overcast', 45: 'Fog', 48: 'Fog',
  51: 'Light drizzle', 53: 'Drizzle', 55: 'Heavy drizzle', 56: 'Freezing drizzle', 57: 'Freezing drizzle',
  61: 'Light rain', 63: 'Rain', 65: 'Heavy rain', 66: 'Freezing rain', 67: 'Freezing rain',
  71: 'Light snow', 73: 'Snow', 75: 'Heavy snow', 77: 'Snow grains',
  80: 'Showers', 81: 'Showers', 82: 'Heavy showers', 85: 'Snow showers', 86: 'Snow showers',
  95: 'Thunderstorm', 96: 'Thunderstorm', 99: 'Thunderstorm'
};

export function compass(deg) {
  if (deg == null) return '';
  const pts = ['N', 'NNE', 'NE', 'ENE', 'E', 'ESE', 'SE', 'SSE', 'S', 'SSW', 'SW', 'WSW', 'W', 'WNW', 'NW', 'NNW'];
  return pts[Math.round(deg / 22.5) % 16];
}

// Look up conditions at a place (lat, lng) and time (ms). Never throws: returns what it could get.
export async function fetchConditions(lat, lng, t) {
  const out = { fetched_at: new Date().toISOString(), moon: moonPhase(t) };
  if (lat == null || lng == null) return out;
  const start = isoDate(t - DAY), end = isoDate(t + DAY);
  const ageDays = (Date.now() - t) / DAY;
  const loc = `latitude=${lat.toFixed(4)}&longitude=${lng.toFixed(4)}`;
  const common = `&start_date=${start}&end_date=${end}&timezone=GMT&timeformat=unixtime`;
  const wVars = 'temperature_2m,wind_speed_10m,wind_direction_10m,wind_gusts_10m,pressure_msl,cloud_cover,weather_code';
  const weatherUrl = (ageDays > 80
    ? 'https://archive-api.open-meteo.com/v1/archive?'
    : 'https://api.open-meteo.com/v1/forecast?') + loc + common + '&wind_speed_unit=mph&hourly=' + wVars;
  const marineUrl = 'https://marine-api.open-meteo.com/v1/marine?' + loc + common +
    '&hourly=sea_level_height_msl,wave_height,sea_surface_temperature';

  const [w, m] = await Promise.allSettled([getJSON(weatherUrl), getJSON(marineUrl)]);
  if (w.status === 'fulfilled' && w.value.hourly) {
    const h = w.value.hourly;
    const code = nearest(h.time, h.weather_code, t);
    const dir = nearest(h.time, h.wind_direction_10m, t);
    out.weather = {
      air_c: nearest(h.time, h.temperature_2m, t),
      wind_mph: nearest(h.time, h.wind_speed_10m, t),
      gust_mph: nearest(h.time, h.wind_gusts_10m, t),
      wind_deg: dir, wind_from: compass(dir),
      pressure_hpa: nearest(h.time, h.pressure_msl, t),
      cloud_pct: nearest(h.time, h.cloud_cover, t),
      summary: code != null ? (WEATHER[code] || '') : null
    };
    // Pressure trend over the previous 3 hours (rising pressure is often talked about for bass).
    const p0 = nearest(h.time, h.pressure_msl, t - 3 * 3600000);
    if (p0 != null && out.weather.pressure_hpa != null) {
      const d = out.weather.pressure_hpa - p0;
      out.weather.pressure_trend = d > 1 ? 'Rising' : d < -1 ? 'Falling' : 'Steady';
    }
  }
  if (m.status === 'fulfilled' && m.value.hourly) {
    const h = m.value.hourly;
    out.sea = {
      wave_m: nearest(h.time, h.wave_height, t),
      sea_c: nearest(h.time, h.sea_surface_temperature, t)
    };
    if (h.sea_level_height_msl && h.sea_level_height_msl.some((v) => v != null)) {
      out.tide = tideAt(h.time, h.sea_level_height_msl, t);
    }
  }
  return out;
}

// One-line summary for lists.
export function conditionsLine(c) {
  if (!c) return '';
  const bits = [];
  if (c.tide && c.tide.state) {
    let s = c.tide.state;
    if (c.tide.last && c.tide.hours_since != null && !/water/.test(s)) {
      s += ` (${c.tide.hours_since}h after ${c.tide.last.type})`;
    }
    bits.push(s);
  }
  if (c.weather) {
    if (c.weather.wind_mph != null) bits.push(`${c.weather.wind_from || ''} ${Math.round(c.weather.wind_mph)}mph`.trim());
    if (c.weather.summary) bits.push(c.weather.summary);
  }
  return bits.join(' · ');
}

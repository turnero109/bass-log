// Quick-add lures and simple drawings of each kind of lure.
// The drawings are generic shapes for the lure TYPE (not pictures of any brand's product):
// add a photo of your own lure to replace the drawing.

export const LURE_PRESETS = [
  { name: 'Savage Gear Seeker ISP', brand: 'Savage Gear', type: 'Metal / jig', art: 'seeker', weight: 28,
    colours: ['White Pearl', 'Black Pearl', 'Silver'], weights: [28, 30], body: '#f4f1ec', back: '#d7cfe4' },
  { name: 'Savage Gear Surf Seeker', brand: 'Savage Gear', type: 'Metal / jig', art: 'surfseeker', weight: 30,
    colours: ['White Pearl', 'Black Pearl', 'Silver'], weights: [28, 30], body: '#e9e6ee', back: '#23272f' },
  { name: 'IMA Komomo SF-125', brand: 'IMA', type: 'Hard minnow / diver', body: '#eef2f7', back: '#e58db0' },
  { name: 'IMA Komomo II 110', brand: 'IMA', type: 'Hard minnow / diver', weight: 15, body: '#f3f1e7', back: '#5f7f62' },
  { name: 'Duo Tide Minnow 120 Slim', brand: 'Duo', type: 'Hard minnow / diver', weight: 13, body: '#e9eef3', back: '#3d6e9c' },
  { name: 'Tackle House Feed Shallow 128', brand: 'Tackle House', type: 'Hard minnow / diver', body: '#f5f5f5', back: '#2c2c2c' },
  { name: 'Daiwa Shoreline Shiner', brand: 'Daiwa', type: 'Hard minnow / diver', body: '#f4ead2', back: '#b0883b' },
  { name: 'Rapala X-Rap Saltwater', brand: 'Rapala', type: 'Hard minnow / diver', body: '#eef5f7', back: '#2f7f8f' },
  { name: 'Xorus Patchinko', brand: 'Xorus', type: 'Surface / topwater', body: '#f4eef2', back: '#e58db0',
    colours: ['Candy', 'White', 'White / Red', 'Mackerel'],
    sizes: [{ label: '100', length: '10cm', weight: 11 }, { label: '125', length: '12.5cm', weight: 18 }, { label: '140', length: '14cm', weight: 25 }] },
  { name: 'Fiiish Black Minnow 120', brand: 'Fiiish', type: 'Paddletail', body: '#b9a77a', back: '#6d5c37' },
  { name: 'Savage Gear Sandeel V2 Weedless', brand: 'Savage Gear', type: 'Weedless soft plastic', body: '#d9e3c9', back: '#6f8a54' },
  { name: 'Berkley Gulp Sandeel', brand: 'Berkley', type: 'Soft plastic', body: '#e8e3d6', back: '#7a7366' },
  { name: 'Lunker City Slug-Go', brand: 'Lunker City', type: 'Weedless soft plastic', body: '#f2f2f2', back: '#c9c9c9' },
  { name: 'Daiwa Morethan Switch Hitter', brand: 'Daiwa', type: 'Sinking pencil', body: '#eef0f4', back: '#4a5f8c' },
  { name: 'Duo Drag Metal Cast 20g', brand: 'Duo', type: 'Metal / jig', weight: 20, body: '#d9dde2', back: '#3a7bd5' },
  { name: 'Ragworm', type: 'Bait', art: 'worm', body: '#c8705a', back: '#8f3f30' },
  { name: 'Peeler crab', type: 'Bait', art: 'crab', body: '#a3713e', back: '#6e4a26' },
  { name: 'Mackerel strip', type: 'Bait', art: 'strip', body: '#dfe6ea', back: '#2f5d6b' }
];

const ART_FOR_TYPE = {
  'Hard minnow / diver': 'minnow', 'Surface / topwater': 'surface', 'Sinking pencil': 'pencil',
  'Paddletail': 'paddle', 'Soft plastic': 'eel', 'Weedless soft plastic': 'weedless',
  'Metal / jig': 'metal', 'Spinner': 'spinner', 'Bait': 'worm', 'Fly': 'fly', 'Other': 'minnow'
};

const DEFAULT = { body: '#e8eef3', back: '#5d84a8' };

// Colours the drawing can show, matched from the lure's colour name.
const TINTS = [
  [/black\s*pearl/i, { body: '#ece9f1', back: '#20242c' }],
  [/white\s*(\/|and|&)?\s*red|red\s*head/i, { body: '#f7f7f4', back: '#e9e9e4', redHead: true }],
  [/mackerel/i, { body: '#eef3f2', back: '#2e6f74', stripes: true }],
  [/white\s*pearl|pearl/i, { body: '#f6f3ee', back: '#d9d0e6' }],
  [/silver|chrome/i, { body: '#dfe4ea', back: '#8995a3' }],
  [/ghost/i, { body: '#eef3f6', back: '#b8c6d1' }],
  [/^\s*white\s*$|cotton|bone/i, { body: '#fbfbf8', back: '#e4e4de' }],
  [/black/i, { body: '#3a3d44', back: '#16181c' }],
  [/pink|candy/i, { body: '#f4eef2', back: '#e58db0' }],
  [/green|mackerel/i, { body: '#e6efe6', back: '#3f7a52' }],
  [/blue/i, { body: '#e6eef6', back: '#2f63a8' }],
  [/red/i, { body: '#f2e9e6', back: '#c0392b' }],
  [/gold|yellow/i, { body: '#f6ecc9', back: '#c79a2e' }]
];

const hook = (x, y) => `<path d="M${x} ${y} v7 a3 3 0 0 0 6 0 M${x} ${y + 7} a3 3 0 0 1 -6 0 l1.5 -2" fill="none" stroke="#c9d2da" stroke-width="1.4"/>`;
const eye = (x, y, r = 3) => `<circle cx="${x}" cy="${y}" r="${r}" fill="#f4d35e"/><circle cx="${x + 0.4}" cy="${y}" r="${r * 0.5}" fill="#111"/>`;

function shape(kind, body, back, opts = {}) {
  switch (kind) {
    case 'surface': return `
      <defs><clipPath id="sc"><path d="M20 30 C34 20 82 20 102 27 Q108 30 102 33 C82 40 34 40 20 30 Z"/></clipPath></defs>
      <path d="M8 46 q8 -4 16 0 t16 0 t16 0" fill="none" stroke="#4fd1c5" stroke-width="1.5" opacity=".7"/>
      <path d="M20 30 C34 20 82 20 102 27 Q108 30 102 33 C82 40 34 40 20 30 Z" fill="${body}"/>
      <path d="M20 30 C34 20 82 20 102 27 L100 29 C80 25 36 25 20 30 Z" fill="${back}"/>
      ${opts.stripes ? `<g clip-path="url(#sc)" stroke="#1d4a4e" stroke-width="2.2" fill="none">${[34, 44, 54, 64, 74, 84].map((x) => `<path d="M${x} 22 q3 4 -1 7"/>`).join('')}</g>` : ''}
      ${opts.redHead ? '<path d="M86 22 C96 23 104 26 106 30 C104 34 96 37 86 38 Z" fill="#d8262f" clip-path="url(#sc)"/>' : ''}
      <path d="M8 30 L20 26 L20 34 Z" fill="${opts.redHead ? '#e9e9e4' : back}"/>${eye(94, 29)}${hook(48, 37)}${hook(84, 36)}`;
    case 'pencil': return `
      <path d="M14 30 C30 22 84 22 104 29 Q107 31 104 33 C84 38 30 38 14 30 Z" fill="${body}"/>
      <path d="M14 30 C30 22 84 22 104 29 L103 30 C84 27 30 27 14 30 Z" fill="${back}"/>
      <path d="M6 30 L14 27 L14 33 Z" fill="${back}"/>${eye(96, 30, 2.6)}${hook(50, 35)}${hook(86, 34)}`;
    case 'paddle': return `
      <path d="M30 30 C46 18 78 20 96 26 L96 34 C78 40 46 42 30 30 Z" fill="${body}"/>
      <path d="M30 30 C46 18 78 20 96 26 L95 29 C78 25 46 23 30 30 Z" fill="${back}"/>
      <circle cx="98" cy="30" r="7" fill="#7b8794"/>${eye(100, 28, 2.4)}
      <path d="M32 30 L18 30" stroke="${back}" stroke-width="5"/><ellipse cx="14" cy="30" rx="4" ry="9" fill="${back}"/>
      <path d="M100 37 v6 a4 4 0 0 1 -8 0" fill="none" stroke="#c9d2da" stroke-width="1.5"/>`;
    case 'eel': return `
      <path d="M22 30 C40 24 84 24 106 29 Q109 30 106 31 C84 36 40 36 22 30 Z" fill="${body}"/>
      <path d="M22 30 C40 24 84 24 106 29 L105 30 C84 27 40 27 22 30 Z" fill="${back}"/>
      <path d="M22 30 L8 22 L12 30 L8 38 Z" fill="${back}"/>${eye(100, 29.5, 2.2)}`;
    case 'weedless': return `
      <path d="M18 32 C38 26 84 26 106 31 Q109 32 106 33 C84 38 38 38 18 32 Z" fill="${body}"/>
      <path d="M18 32 C38 26 84 26 106 31 L105 32 C84 29 38 29 18 32 Z" fill="${back}"/>
      <path d="M18 32 L8 26 L11 32 L8 38 Z" fill="${back}"/>${eye(100, 31.5, 2.2)}
      <path d="M100 30 L100 22 L62 22 Q56 22 56 28" fill="none" stroke="#c9d2da" stroke-width="1.6"/>`;
    case 'metal': return `
      <defs><linearGradient id="mg" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#ffffff"/><stop offset=".5" stop-color="${body}"/><stop offset="1" stop-color="#8b96a3"/></linearGradient></defs>
      <path d="M22 30 L56 20 L102 28 L102 32 L56 40 Z" fill="url(#mg)"/><path d="M56 20 L102 28 L56 30 Z" fill="${back}" opacity=".85"/>
      <circle cx="104" cy="30" r="2" fill="none" stroke="#c9d2da"/>${hook(18, 32)}`;
    case 'seeker': return `
      <defs><linearGradient id="sk${back.slice(1)}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${back}"/><stop offset=".45" stop-color="${body}"/><stop offset="1" stop-color="#ffffff"/></linearGradient></defs>
      <path d="M20 31 C30 24 52 20 78 22 C92 23 100 26 104 29 C100 33 90 37 76 38 C52 40 30 37 20 31 Z" fill="url(#sk${back.slice(1)})" stroke="#9aa6b2" stroke-width=".6"/>
      <circle cx="30" cy="30" r="1.6" fill="#ff4fa3"/><circle cx="35" cy="28.6" r="1.4" fill="#7fffd4"/><circle cx="35" cy="32" r="1.4" fill="#ff4fa3"/>
      <circle cx="98" cy="29" r="2.4" fill="#111"/><circle cx="106" cy="29" r="2" fill="none" stroke="#c9d2da"/>${hook(14, 31)}`;
    case 'surfseeker': return `
      <defs><linearGradient id="ss${back.slice(1)}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${back}"/><stop offset=".5" stop-color="${body}"/><stop offset="1" stop-color="#ffffff"/></linearGradient></defs>
      <path d="M16 31 C22 25 40 22 60 22 L96 25 L108 29 L96 34 C70 39 36 40 16 31 Z" fill="url(#ss${back.slice(1)})" stroke="#9aa6b2" stroke-width=".6"/>
      <path d="M60 22 L96 25 L60 30 Z" fill="#ffffff" opacity=".25"/>
      <circle cx="26" cy="30" r="1.7" fill="#ff4fa3"/><circle cx="31" cy="28.5" r="1.5" fill="#7fffd4"/><circle cx="31" cy="32.2" r="1.5" fill="#ff4fa3"/>
      <circle cx="99" cy="28.5" r="2.3" fill="#111"/><circle cx="110" cy="29" r="2" fill="none" stroke="#c9d2da"/>${hook(10, 31)}`;
    case 'spinner': return `
      <path d="M20 30 H96" stroke="#c9d2da" stroke-width="1.5"/><ellipse cx="80" cy="24" rx="12" ry="7" fill="${body}" stroke="${back}"/>
      <rect x="48" y="26" width="22" height="8" rx="4" fill="${back}"/>${hook(24, 30)}`;
    case 'worm': return `
      <path d="M12 34 C24 20 34 44 48 30 S72 18 84 32 S104 40 110 26" fill="none" stroke="${body}" stroke-width="7" stroke-linecap="round"/>
      <path d="M12 34 C24 20 34 44 48 30 S72 18 84 32 S104 40 110 26" fill="none" stroke="${back}" stroke-width="1.4" stroke-dasharray="2 4" stroke-linecap="round"/>`;
    case 'crab': return `
      <ellipse cx="60" cy="32" rx="24" ry="15" fill="${body}"/><ellipse cx="60" cy="28" rx="20" ry="9" fill="${back}" opacity=".5"/>
      ${[-1, 1].map((s) => [0, 1, 2].map((i) => `<path d="M${60 + s * 22} ${34 + i * 4} l${s * 14} ${4 + i * 3}" stroke="${back}" stroke-width="3" stroke-linecap="round"/>`).join('') +
        `<path d="M${60 + s * 18} 22 l${s * 10} -8" stroke="${back}" stroke-width="4" stroke-linecap="round"/><circle cx="${60 + s * 30}" cy="12" r="5" fill="${back}"/>`).join('')}
      <circle cx="54" cy="21" r="2" fill="#111"/><circle cx="66" cy="21" r="2" fill="#111"/>`;
    case 'strip': return `
      <path d="M16 30 C30 22 90 22 106 28 L106 32 C90 38 30 38 16 30 Z" fill="${body}"/>
      <path d="M16 30 C30 22 90 22 106 28 L106 29 C90 26 30 26 16 30 Z" fill="${back}"/>
      ${[30, 44, 58, 72, 86].map((x) => `<path d="M${x} 25 q4 2 0 4" stroke="#1d3a44" stroke-width="1.6" fill="none"/>`).join('')}`;
    case 'fly': return `
      <path d="M30 30 L96 30" stroke="#c9d2da" stroke-width="1.5"/><path d="M90 30 C70 14 40 18 20 26 C40 30 70 32 90 30 Z" fill="${body}"/>
      <path d="M90 30 C70 40 40 40 22 36 C40 32 70 30 90 30 Z" fill="${back}"/>${eye(92, 29, 2.4)}`;
    default: // minnow with diving lip
      return `
      <path d="M22 30 C36 18 80 18 100 26 Q106 30 100 34 C80 42 36 42 22 30 Z" fill="${body}"/>
      <path d="M22 30 C36 18 80 18 100 26 L98 28 C80 23 38 23 22 30 Z" fill="${back}"/>
      <path d="M10 30 L22 25 L22 35 Z" fill="${back}"/>
      <path d="M101 32 L114 38 L111 41 L99 35 Z" fill="#cfe6ef" opacity=".85"/>${eye(92, 28)}${hook(48, 38)}${hook(80, 37)}`;
  }
}

// An SVG drawing for a lure. `lure` can be a preset, or a saved lure ({ lure_type, colour, name }).
export function lureArt(lure = {}) {
  const preset = presetByName(lure.name) || {};
  const kind = preset.art || ART_FOR_TYPE[lure.type || lure.lure_type] || 'minnow';
  const tint = lure.colour && (TINTS.find(([re]) => re.test(lure.colour)) || [])[1];
  const body = (tint || preset).body || DEFAULT.body, back = (tint || preset).back || DEFAULT.back;
  return `<svg viewBox="0 0 120 60" class="lure-svg" role="img" aria-label="Drawing of a ${kind} lure">${shape(kind, body, back, tint || {})}</svg>`;
}

export function presetByName(name) {
  const n = (name || '').trim().toLowerCase();
  // "Xorus Patchinko 125" matches the "Xorus Patchinko" preset (a size of it).
  return LURE_PRESETS.find((p) => p.name.toLowerCase() === n) ||
    LURE_PRESETS.find((p) => p.sizes && n.startsWith(p.name.toLowerCase() + ' ')) || null;
}

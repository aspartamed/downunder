import type { GarmentShape, PackingItem } from '../types';
import type { TempBandId } from '../utils/formatters';

function safeColor(hex?: string, fallback = '#457B9D'): string {
  if (!hex) return fallback;
  return /^#[0-9a-fA-F]{3,8}$/.test(hex) ? hex : fallback;
}

/**
 * Renders a crisp 32x32 colored SVG garment thumbnail for wardrobe/closet cards.
 */
export function renderGarmentIcon(item: Pick<PackingItem, 'shape' | 'color' | 'accentColor'>): string {
  const c = safeColor(item.color);
  const a = safeColor(item.accentColor, '#ffffff');
  const stroke = 'rgba(15, 23, 42, 0.35)';

  let body = '';
  const shape: GarmentShape = item.shape || 'tee';

  switch (shape) {
    case 'tee':
      body = `<path d="M10 6 L13 8 Q16 10 19 8 L22 6 L28 11 L25 16 L22 14 L22 27 L10 27 L10 14 L7 16 L4 11 Z" fill="${c}" stroke="${stroke}" stroke-width="1.2" stroke-linejoin="round"/>`;
      break;
    case 'longsleeve':
    case 'thermal_top':
      body = `<path d="M10 6 L13 8 Q16 10 19 8 L22 6 L29 12 L27 25 L23 24 L22 15 L22 27 L10 27 L10 15 L9 24 L5 25 L3 12 Z" fill="${c}" stroke="${stroke}" stroke-width="1.2" stroke-linejoin="round"/>
      ${shape === 'thermal_top' ? `<path d="M12 13 H20 M12 18 H20 M12 23 H20" stroke="${a}" stroke-width="1" opacity="0.65"/>` : ''}`;
      break;
    case 'dressy':
      body = `<path d="M10 6 L16 10 L22 6 L29 12 L27 25 L23 24 L22 15 L22 27 L10 27 L10 15 L9 24 L5 25 L3 12 Z" fill="${c}" stroke="${stroke}" stroke-width="1.2" stroke-linejoin="round"/>
      <path d="M12 6 L16 11 L20 6" fill="none" stroke="${a}" stroke-width="1.4"/>
      <line x1="16" y1="11" x2="16" y2="26" stroke="${a}" stroke-width="1.2"/>
      <circle cx="16" cy="15" r="0.9" fill="${a}"/><circle cx="16" cy="19" r="0.9" fill="${a}"/><circle cx="16" cy="23" r="0.9" fill="${a}"/>`;
      break;
    case 'puffer':
      body = `<path d="M10 5 H22 L29 12 L27 25 L23 24 L22 15 L22 27 L10 27 L10 15 L9 24 L5 25 L3 12 Z" fill="${c}" stroke="${stroke}" stroke-width="1.2" stroke-linejoin="round"/>
      <path d="M10 12 H22 M10 17 H22 M10 22 H22" stroke="${a}" stroke-width="1.1" opacity="0.7"/>
      <line x1="16" y1="6" x2="16" y2="27" stroke="${a}" stroke-width="1.2"/>`;
      break;
    case 'rain_jacket':
      body = `<path d="M11 7 Q16 2 21 7 L29 12 L27 25 L23 24 L22 15 L22 28 L10 28 L10 15 L9 24 L5 25 L3 12 Z" fill="${c}" stroke="${stroke}" stroke-width="1.2" stroke-linejoin="round"/>
      <line x1="16" y1="7" x2="16" y2="28" stroke="${a}" stroke-width="1.3"/>
      <rect x="11" y="19" width="3.5" height="2" rx="0.5" fill="${a}" opacity="0.7"/>
      <rect x="17.5" y="19" width="3.5" height="2" rx="0.5" fill="${a}" opacity="0.7"/>`;
      break;
    case 'fleece':
      body = `<path d="M11 6 H21 L28 12 L26 25 L22 24 L22 15 L22 27 L10 27 L10 15 L10 24 L6 25 L4 12 Z" fill="${c}" stroke="${stroke}" stroke-width="1.2" stroke-linejoin="round"/>
      <line x1="16" y1="6" x2="16" y2="15" stroke="${a}" stroke-width="1.4"/>`;
      break;
    case 'pants':
    case 'waterproof_pants':
    case 'sleep_pants':
    case 'thermal_bottom':
      body = `<path d="M9 5 H23 L24 28 H18 L16 15 L14 28 H8 Z" fill="${c}" stroke="${stroke}" stroke-width="1.2" stroke-linejoin="round"/>
      ${shape === 'sleep_pants' ? `<path d="M10 10 H22 M10 15 H15 M17 15 H22 M9 21 H14 M18 21 H23" stroke="${a}" stroke-width="1" opacity="0.65"/>` : ''}
      ${shape === 'waterproof_pants' ? `<line x1="11" y1="9" x2="11" y2="14" stroke="${a}" stroke-width="1.3"/><line x1="21" y1="9" x2="21" y2="14" stroke="${a}" stroke-width="1.3"/>` : ''}
      ${shape === 'thermal_bottom' ? `<path d="M10 10 H22 M10 19 H14 M18 19 H22" stroke="${a}" stroke-width="1" opacity="0.6"/>` : ''}`;
      break;
    case 'shorts':
    case 'swimsuit':
      body = `<path d="M8 7 H24 L25 22 H18 L16 16 L14 22 H7 Z" fill="${c}" stroke="${stroke}" stroke-width="1.2" stroke-linejoin="round"/>
      ${shape === 'swimsuit' ? `<path d="M9 11 H23" stroke="${a}" stroke-width="1.8" opacity="0.85"/>` : ''}`;
      break;
    case 'underwear':
      body = `<path d="M7 9 H25 V17 L20 23 L16 20 L12 23 L7 17 Z" fill="${c}" stroke="${stroke}" stroke-width="1.2" stroke-linejoin="round"/>
      <rect x="7" y="9" width="18" height="3" fill="${a}" opacity="0.45"/>`;
      break;
    case 'socks':
      body = `<path d="M10 5 H16 V17 L23 21 Q25 23 23 26 Q20 28 16 25 L10 21 Z" fill="${c}" stroke="${stroke}" stroke-width="1.2" stroke-linejoin="round"/>
      <line x1="10" y1="9" x2="16" y2="9" stroke="${a}" stroke-width="1.6"/>`;
      break;
    case 'shoes':
      body = `<path d="M5 18 L10 12 L17 14 L26 19 Q28 21 27 24 H5 Z" fill="${c}" stroke="${stroke}" stroke-width="1.2" stroke-linejoin="round"/>
      <rect x="5" y="22.5" width="22" height="2.2" rx="1" fill="${a}"/>`;
      break;
    case 'sandals':
      body = `<path d="M5 21 H27 Q28 24 25 25 H7 Q4 24 5 21 Z" fill="${a}" stroke="${stroke}" stroke-width="1.1"/>
      <path d="M10 21 Q15 13 21 21" fill="none" stroke="${c}" stroke-width="3" stroke-linecap="round"/>`;
      break;
    case 'beanie':
      body = `<path d="M7 21 Q7 9 16 9 Q25 9 25 21 Z" fill="${c}" stroke="${stroke}" stroke-width="1.2"/>
      <rect x="6" y="19" width="20" height="5" rx="2" fill="${c}" stroke="${stroke}" stroke-width="1.2"/>
      <circle cx="16" cy="7" r="2.6" fill="${a}" stroke="${stroke}" stroke-width="1"/>`;
      break;
    case 'sunhat':
      body = `<ellipse cx="16" cy="20" rx="13" ry="3.5" fill="${c}" stroke="${stroke}" stroke-width="1.2"/>
      <path d="M10 19 Q10 10 16 10 Q22 10 22 19 Z" fill="${c}" stroke="${stroke}" stroke-width="1.2"/>
      <path d="M10 17 H22" stroke="${a}" stroke-width="2"/>`;
      break;
  }

  return `<svg class="garment-svg-icon" viewBox="0 0 32 32" width="28" height="28" aria-hidden="true">${body}</svg>`;
}

export type CharacterMood = 'happy' | 'frown' | 'cold' | 'hot';

/**
 * Renders the visual paper-doll traveler wearing every equipped item in its exact color,
 * with expressive facial moods (happy, frown, shivering cold, sweating hot) and equip animations.
 */
export function renderCharacterDoll(
  wornItems: PackingItem[],
  mode: 'daytime' | 'change' | 'sleep',
  weatherBandId?: TempBandId,
  mood: CharacterMood = 'happy',
  animatedItemId?: string | null
): string {
  const findByShape = (shapes: GarmentShape[]) => wornItems.find((i) => shapes.includes(i.shape));

  const underwear = findByShape(['underwear']);
  const thermalTop = findByShape(['thermal_top']);
  const thermalBot = findByShape(['thermal_bottom']);
  const socks = findByShape(['socks']);
  const bottom = findByShape(['waterproof_pants', 'pants', 'sleep_pants', 'shorts', 'swimsuit']);
  const top = findByShape(['dressy', 'longsleeve', 'tee']);
  const midlayer = findByShape(['fleece']);
  const outer = findByShape(['rain_jacket', 'puffer']);
  const footwear = findByShape(['shoes', 'sandals']);
  const beanie = findByShape(['beanie']);
  const sunhat = findByShape(['sunhat']);

  const skin = '#F2C9A5';
  const skinShadow = '#DFB08A';
  const hair = '#3D2B1F';
  const outline = '#1E293B';

  // Scenic backdrop tint by weather or sleep mode
  let bgGradTop = '#E0F2FE';
  let bgGradBot = '#F8FAFC';
  let skyDecor = '';

  if (mode === 'sleep') {
    bgGradTop = '#1E293B';
    bgGradBot = '#334155';
    skyDecor = `<circle cx="178" cy="36" r="12" fill="#FDE68A" opacity="0.9"/>
      <circle cx="183" cy="33" r="10" fill="#1E293B"/>
      <circle cx="38" cy="40" r="1.8" fill="#F8FAFC"/><circle cx="62" cy="24" r="1.4" fill="#F8FAFC"/>
      <circle cx="145" cy="52" r="1.5" fill="#F8FAFC"/>`;
  } else if (weatherBandId === 'warm') {
    bgGradTop = '#FEF3C7';
    bgGradBot = '#FFFBEB';
    skyDecor = `<circle cx="176" cy="36" r="15" fill="#F59E0B" opacity="0.85"/>`;
  } else if (weatherBandId === 'cold') {
    bgGradTop = '#DBEAFE';
    bgGradBot = '#EFF6FF';
    skyDecor = `<text x="166" y="42" font-size="18" opacity="0.8">❄️</text>
      <text x="26" y="54" font-size="13" opacity="0.6">❄️</text>`;
  } else if (weatherBandId === 'cooler') {
    bgGradTop = '#E0F2F1';
    bgGradBot = '#F1F5F9';
    skyDecor = `<ellipse cx="168" cy="36" rx="18" ry="8" fill="#FFFFFF" opacity="0.85"/>`;
  }

  // Layers
  const underwearLayer = underwear
    ? `<path d="M84 174 H136 V195 L118 206 L110 198 L102 206 L84 195 Z" fill="${safeColor(underwear.color)}" stroke="${outline}" stroke-width="1.3"/>
       <rect x="84" y="174" width="52" height="5" fill="#FFFFFF" opacity="0.3"/>`
    : '';

  const thermalTopLayer = thermalTop
    ? `<path d="M82 95 H138 L162 114 L156 172 L142 170 L138 122 V176 H82 V122 L78 170 L64 172 L58 114 Z" fill="${safeColor(thermalTop.color)}" stroke="${outline}" stroke-width="1.2"/>
       <path d="M86 118 H134 M86 136 H134 M86 154 H134" stroke="${safeColor(thermalTop.accentColor, '#60A5FA')}" stroke-width="1" opacity="0.45"/>`
    : '';

  const thermalBotLayer = thermalBot
    ? `<path d="M84 174 H136 L134 294 H114 L110 212 L106 294 H86 Z" fill="${safeColor(thermalBot.color)}" stroke="${outline}" stroke-width="1.2"/>`
    : '';

  const socksLayer = socks
    ? `<rect x="87" y="274" width="18" height="28" rx="3" fill="${safeColor(socks.color)}" stroke="${outline}" stroke-width="1.2"/>
       <rect x="115" y="274" width="18" height="28" rx="3" fill="${safeColor(socks.color)}" stroke="${outline}" stroke-width="1.2"/>
       <line x1="87" y1="281" x2="105" y2="281" stroke="${safeColor(socks.accentColor, '#FFFFFF')}" stroke-width="2"/>
       <line x1="115" y1="281" x2="133" y2="281" stroke="${safeColor(socks.accentColor, '#FFFFFF')}" stroke-width="2"/>`
    : '';

  let bottomLayer = '';
  if (bottom) {
    const bc = safeColor(bottom.color);
    const ba = safeColor(bottom.accentColor, '#FFFFFF');
    if (bottom.shape === 'shorts' || bottom.shape === 'swimsuit') {
      bottomLayer = `<path d="M83 174 H137 L141 232 H114 L110 208 L106 232 H79 Z" fill="${bc}" stroke="${outline}" stroke-width="1.4" stroke-linejoin="round"/>
      ${bottom.shape === 'swimsuit' ? `<path d="M84 185 H136" stroke="${ba}" stroke-width="3.5" opacity="0.85"/>` : ''}`;
    } else {
      bottomLayer = `<path d="M83 174 H137 L136 292 H114 L110 210 L106 292 H84 Z" fill="${bc}" stroke="${outline}" stroke-width="1.4" stroke-linejoin="round"/>
      ${bottom.shape === 'sleep_pants' ? `<path d="M86 196 H134 M86 220 H106 M114 220 H134 M86 248 H105 M115 248 H134 M86 274 H105 M115 274 H134" stroke="${ba}" stroke-width="1.5" opacity="0.55"/>` : ''}
      ${bottom.shape === 'waterproof_pants' ? `<line x1="92" y1="186" x2="92" y2="205" stroke="${ba}" stroke-width="2"/><line x1="128" y1="186" x2="128" y2="205" stroke="${ba}" stroke-width="2"/>` : ''}`;
    }
  }

  let topLayer = '';
  if (top) {
    const tc = safeColor(top.color);
    const ta = safeColor(top.accentColor, '#FFFFFF');
    if (top.shape === 'tee') {
      topLayer = `<path d="M82 94 L98 100 Q110 105 122 100 L138 94 L163 114 L154 136 L138 127 V178 H82 V127 L66 136 L57 114 Z" fill="${tc}" stroke="${outline}" stroke-width="1.4" stroke-linejoin="round"/>`;
    } else if (top.shape === 'longsleeve') {
      topLayer = `<path d="M82 94 L98 100 Q110 105 122 100 L138 94 L164 114 L157 174 L142 172 L138 124 V178 H82 V124 L78 172 L63 174 L56 114 Z" fill="${tc}" stroke="${outline}" stroke-width="1.4" stroke-linejoin="round"/>`;
    } else if (top.shape === 'dressy') {
      topLayer = `<path d="M82 94 L110 108 L138 94 L164 114 L157 174 L142 172 L138 124 V178 H82 V124 L78 172 L63 174 L56 114 Z" fill="${tc}" stroke="${outline}" stroke-width="1.4" stroke-linejoin="round"/>
        <path d="M95 93 L110 112 L125 93" fill="${ta}" stroke="${outline}" stroke-width="1.1"/>
        <line x1="110" y1="112" x2="110" y2="177" stroke="${ta}" stroke-width="1.5"/>
        <circle cx="110" cy="126" r="1.8" fill="${ta}"/><circle cx="110" cy="144" r="1.8" fill="${ta}"/><circle cx="110" cy="162" r="1.8" fill="${ta}"/>`;
    }
  }

  let midLayerSvg = '';
  if (midlayer) {
    const mc = safeColor(midlayer.color);
    midLayerSvg = `<path d="M80 93 H140 L166 114 L158 175 L142 173 L139 124 V180 H81 V124 L78 173 L62 175 L54 114 Z" fill="${mc}" stroke="${outline}" stroke-width="1.4" stroke-linejoin="round"/>
      <line x1="110" y1="93" x2="110" y2="132" stroke="#FFFFFF" stroke-width="2" opacity="0.7"/>`;
  }

  let outerLayerSvg = '';
  if (outer) {
    const oc = safeColor(outer.color);
    const oa = safeColor(outer.accentColor, '#FFFFFF');
    if (outer.shape === 'puffer') {
      outerLayerSvg = `<path d="M77 92 H143 L170 114 L160 176 L143 174 L140 124 V182 H80 V124 L77 174 L60 176 L50 114 Z" fill="${oc}" stroke="${outline}" stroke-width="1.5" stroke-linejoin="round"/>
        <path d="M80 112 H140 M80 130 H140 M80 148 H140 M80 166 H140" stroke="${oa}" stroke-width="1.5" opacity="0.65"/>
        <line x1="110" y1="92" x2="110" y2="182" stroke="${oa}" stroke-width="2"/>`;
    } else {
      // Hooded rain jacket
      outerLayerSvg = `<path d="M84 94 Q110 82 136 94 L169 114 L160 176 L143 174 L140 124 V186 H80 V124 L77 174 L60 176 L51 114 Z" fill="${oc}" stroke="${outline}" stroke-width="1.5" stroke-linejoin="round"/>
        <line x1="110" y1="90" x2="110" y2="186" stroke="${oa}" stroke-width="2"/>
        <rect x="86" y="150" width="14" height="6" rx="1.5" fill="${oa}" opacity="0.75"/>
        <rect x="120" y="150" width="14" height="6" rx="1.5" fill="${oa}" opacity="0.75"/>`;
    }
  }

  let footwearLayer = '';
  if (footwear) {
    const fc = safeColor(footwear.color);
    const fa = safeColor(footwear.accentColor, '#FFFFFF');
    if (footwear.shape === 'sandals') {
      footwearLayer = `<rect x="81" y="302" width="27" height="7" rx="3" fill="${fa}" stroke="${outline}" stroke-width="1.2"/>
        <rect x="112" y="302" width="27" height="7" rx="3" fill="${fa}" stroke="${outline}" stroke-width="1.2"/>
        <path d="M86 303 Q95 294 103 303 M117 303 Q125 294 134 303" fill="none" stroke="${fc}" stroke-width="3.2" stroke-linecap="round"/>`;
    } else {
      footwearLayer = `<path d="M83 292 H105 L108 304 Q108 310 101 310 H80 Q77 308 79 301 Z" fill="${fc}" stroke="${outline}" stroke-width="1.4"/>
        <path d="M115 292 H137 L141 301 Q143 308 140 310 H119 Q112 310 112 304 Z" fill="${fc}" stroke="${outline}" stroke-width="1.4"/>
        <rect x="79" y="306" width="29" height="4" rx="1.5" fill="${fa}"/>
        <rect x="112" y="306" width="29" height="4" rx="1.5" fill="${fa}"/>`;
    }
  }

  const beanieLayer = beanie
    ? `<path d="M86 48 Q86 24 110 24 Q134 24 134 48 Z" fill="${safeColor(beanie.color)}" stroke="${outline}" stroke-width="1.4"/>
       <rect x="84" y="44" width="52" height="10" rx="4" fill="${safeColor(beanie.color)}" stroke="${outline}" stroke-width="1.4"/>
       <circle cx="110" cy="21" r="5" fill="${safeColor(beanie.accentColor, '#E2E8F0')}" stroke="${outline}" stroke-width="1.2"/>
       <circle cx="67" cy="182" r="8" fill="${safeColor(beanie.color)}" stroke="${outline}" stroke-width="1.2"/>
       <circle cx="153" cy="182" r="8" fill="${safeColor(beanie.color)}" stroke="${outline}" stroke-width="1.2"/>`
    : '';

  const sunhatLayer = sunhat
    ? `<ellipse cx="110" cy="46" rx="34" ry="7" fill="${safeColor(sunhat.color)}" stroke="${outline}" stroke-width="1.3"/>
       <path d="M90 45 Q90 28 110 28 Q130 28 130 45 Z" fill="${safeColor(sunhat.color)}" stroke="${outline}" stroke-width="1.3"/>
       <line x1="90" y1="42" x2="130" y2="42" stroke="${safeColor(sunhat.accentColor, '#1F2937')}" stroke-width="3"/>
       <rect x="95" y="56" width="12" height="7" rx="2" fill="#111827"/>
       <rect x="113" y="56" width="12" height="7" rx="2" fill="#111827"/>
       <line x1="107" y1="59" x2="113" y2="59" stroke="#111827" stroke-width="2"/>`
    : '';

  const animCls = (item?: PackingItem) =>
    item && animatedItemId && item.id === animatedItemId ? 'garment-anim-on' : '';

  const wrapLayer = (svg: string, item?: PackingItem) =>
    svg ? `<g class="${animCls(item)}">${svg}</g>` : '';

  // Expressive facial features based on mood
  let faceExpr = '';
  let bodyMoodFx = '';
  if (mood === 'cold') {
    faceExpr = `
      <ellipse cx="96" cy="64" rx="4.5" ry="2.5" fill="#93C5FD" opacity="0.7"/>
      <ellipse cx="124" cy="64" rx="4.5" ry="2.5" fill="#93C5FD" opacity="0.7"/>
      <path d="M97 53 L105 55 M123 53 L115 55" stroke="${outline}" stroke-width="1.4" stroke-linecap="round"/>
      <circle cx="102" cy="59" r="2.2" fill="${outline}"/>
      <circle cx="118" cy="59" r="2.2" fill="${outline}"/>
      <path d="M101 70 L104 68 L107 70 L110 68 L113 70 L116 68 L119 70" fill="none" stroke="${outline}" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/>
    `;
    bodyMoodFx = `
      <path d="M44 106 Q40 116 44 126 M38 110 Q34 116 38 122" fill="none" stroke="#60A5FA" stroke-width="2" stroke-linecap="round" opacity="0.85"/>
      <path d="M176 106 Q180 116 176 126 M182 110 Q186 116 182 122" fill="none" stroke="#60A5FA" stroke-width="2" stroke-linecap="round" opacity="0.85"/>
    `;
  } else if (mood === 'hot') {
    faceExpr = `
      <ellipse cx="96" cy="64" rx="5" ry="2.8" fill="#F87171" opacity="0.55"/>
      <ellipse cx="124" cy="64" rx="5" ry="2.8" fill="#F87171" opacity="0.55"/>
      <path d="M126 47 Q130 53 126 56 Q122 53 126 47 Z" fill="#38BDF8"/>
      <circle cx="102" cy="59" r="2.2" fill="${outline}"/>
      <circle cx="118" cy="59" r="2.2" fill="${outline}"/>
      <path d="M103 70 Q110 66 117 70" fill="none" stroke="${outline}" stroke-width="1.7" stroke-linecap="round"/>
    `;
    bodyMoodFx = `
      <path d="M168 62 Q173 56 168 50 M176 66 Q181 60 176 54" fill="none" stroke="#F97316" stroke-width="1.8" stroke-linecap="round" opacity="0.7"/>
    `;
  } else if (mood === 'frown') {
    faceExpr = `
      <path d="M97 54 L105 52 M123 54 L115 52" stroke="${outline}" stroke-width="1.4" stroke-linecap="round"/>
      <circle cx="102" cy="59" r="2.2" fill="${outline}"/>
      <circle cx="118" cy="59" r="2.2" fill="${outline}"/>
      <path d="M102 72 Q110 66 118 72" fill="none" stroke="${outline}" stroke-width="1.8" stroke-linecap="round"/>
    `;
  } else {
    faceExpr = `
      <circle cx="102" cy="59" r="2.2" fill="${outline}"/>
      <circle cx="118" cy="59" r="2.2" fill="${outline}"/>
      <path d="M102 67 Q110 74 118 67" fill="none" stroke="${outline}" stroke-width="1.8" stroke-linecap="round"/>
    `;
  }

  return `
    <svg class="character-doll-svg mood-${mood}" viewBox="0 0 220 330" role="img" aria-label="Traveler dressed in selected outfit">
      <defs>
        <linearGradient id="dollBg" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stop-color="${bgGradTop}"/>
          <stop offset="100%" stop-color="${bgGradBot}"/>
        </linearGradient>
      </defs>
      <rect width="220" height="330" rx="14" fill="url(#dollBg)"/>
      ${skyDecor}
      ${bodyMoodFx}
      <ellipse cx="110" cy="312" rx="54" ry="9" fill="rgba(15, 23, 42, 0.12)"/>

      <!-- Base body -->
      <rect x="102" y="78" width="16" height="18" rx="5" fill="${skinShadow}"/>
      <!-- Arms -->
      <path d="M82 98 L61 116 L65 180 L76 180 L77 126" fill="${skin}" stroke="${outline}" stroke-width="1.3" stroke-linejoin="round"/>
      <path d="M138 98 L159 116 L155 180 L144 180 L143 126" fill="${skin}" stroke="${outline}" stroke-width="1.3" stroke-linejoin="round"/>
      <!-- Hands -->
      <circle cx="70" cy="183" r="6.5" fill="${skin}" stroke="${outline}" stroke-width="1.2"/>
      <circle cx="150" cy="183" r="6.5" fill="${skin}" stroke="${outline}" stroke-width="1.2"/>
      <!-- Torso -->
      <rect x="83" y="94" width="54" height="84" rx="12" fill="${skin}" stroke="${outline}" stroke-width="1.3"/>
      <!-- Legs -->
      <rect x="87" y="176" width="19" height="122" rx="7" fill="${skin}" stroke="${outline}" stroke-width="1.3"/>
      <rect x="114" y="176" width="19" height="122" rx="7" fill="${skin}" stroke="${outline}" stroke-width="1.3"/>
      <!-- Bare feet -->
      <ellipse cx="94" cy="303" rx="12" ry="6" fill="${skinShadow}" stroke="${outline}" stroke-width="1.2"/>
      <ellipse cx="126" cy="303" rx="12" ry="6" fill="${skinShadow}" stroke="${outline}" stroke-width="1.2"/>

      <!-- Head & Expressive Face -->
      <circle cx="110" cy="59" r="23" fill="${skin}" stroke="${outline}" stroke-width="1.4"/>
      <path d="M88 54 Q90 34 110 34 Q130 34 132 54 Q124 44 110 44 Q96 44 88 54 Z" fill="${hair}"/>
      ${faceExpr}

      <!-- Clothing Layers in Realistic Order -->
      ${wrapLayer(underwearLayer, underwear)}
      ${wrapLayer(thermalBotLayer, thermalBot)}
      ${wrapLayer(thermalTopLayer, thermalTop)}
      ${wrapLayer(socksLayer, socks)}
      ${wrapLayer(bottomLayer, bottom)}
      ${wrapLayer(topLayer, top)}
      ${wrapLayer(midLayerSvg, midlayer)}
      ${wrapLayer(outerLayerSvg, outer)}
      ${wrapLayer(footwearLayer, footwear)}
      ${wrapLayer(beanieLayer, beanie)}
      ${wrapLayer(sunhatLayer, sunhat)}
    </svg>
  `;
}

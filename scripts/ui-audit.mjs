#!/usr/bin/env node
/**
 * VERANTH UI static audit — zero-dependency, re-runnable.
 *
 * Usage:
 *   node scripts/ui-audit.mjs                 # markdown report to stdout
 *   node scripts/ui-audit.mjs --json          # JSON report to stdout
 *   node scripts/ui-audit.mjs --json=out.json # markdown to stdout + JSON file
 *   node scripts/ui-audit.mjs --strict        # exit 1 when any "high" issue exists
 *   node scripts/ui-audit.mjs home.html ...   # audit specific files instead of the 4 pages
 *
 * Static analysis only: no browser, no rendering. Touch-target heights and
 * 320px risks are estimates from CSS declarations; contrast is computed from
 * CSS variables. Line numbers refer to the audited HTML files.
 */
import { readFileSync, writeFileSync, existsSync, statSync } from 'node:fs';
import { dirname, resolve, relative, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const DEFAULT_PAGES = ['home.html', 'index.html', 'simulation/index.html', 'launch.html'];
const args = process.argv.slice(2);
const STRICT = args.includes('--strict');
const JSON_STDOUT = args.includes('--json');
const jsonArg = args.find((a) => a.startsWith('--json='));
const fileArgs = args.filter((a) => !a.startsWith('--'));
const PAGES = fileArgs.length ? fileArgs : DEFAULT_PAGES;

/* ---------------------------------------------------------------- helpers */
const kb = (n) => `${(n / 1024).toFixed(1)} KB`;
const esc = (s) => String(s).replace(/\|/g, '\\|').replace(/\s+/g, ' ').trim();
const trunc = (s, n = 110) => (s.length > n ? s.slice(0, n - 1) + '…' : s);
function lineOf(text, index) {
  let line = 1;
  for (let i = 0; i < index && i < text.length; i++) if (text[i] === '\n') line++;
  return line;
}
function blankRange(text, start, end) {
  // Replace a range with spaces, preserving newlines (keeps offsets/lines valid).
  return text.slice(0, start) + text.slice(start, end).replace(/[^\n]/g, ' ') + text.slice(end);
}
function stripTags(html) {
  return html
    .replace(/<[^>]*>/g, ' ')
    .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'")
    .replace(/\s+/g, ' ').trim();
}
function attr(attrs, name) {
  const m = attrs.match(new RegExp(`\\b${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i'));
  return m ? (m[1] ?? m[2] ?? m[3] ?? '') : null;
}
const hasAttr = (attrs, name) => new RegExp(`\\b${name}(\\s*=|\\s|$)`, 'i').test(attrs);

/* ------------------------------------------------------------- CSS parser */
/** Extract <style>/<script> blocks with offsets. */
function extractBlocks(html, tag) {
  const blocks = [];
  const re = new RegExp(`<${tag}\\b([^>]*)>([\\s\\S]*?)</${tag}\\s*>`, 'gi');
  let m;
  while ((m = re.exec(html))) {
    const contentStart = m.index + m[0].indexOf('>') + 1;
    blocks.push({
      attrs: m[1], content: m[2], start: m.index, contentStart,
      contentEnd: contentStart + m[2].length, line: lineOf(html, m.index),
      contentLine: lineOf(html, contentStart),
    });
  }
  return blocks;
}

/** Parse CSS into flat rules. Handles @media/@supports nesting and @keyframes. */
function parseCSS(cssRaw, baseLine) {
  // Blank comments but preserve length/newlines so line numbers stay true.
  const css = cssRaw.replace(/\/\*[\s\S]*?\*\//g, (c) => c.replace(/[^\n]/g, ' '));
  const rules = [], mediaQueries = [], keyframes = [], imports = [];
  const lineAt = (i) => baseLine + (css.slice(0, i).match(/\n/g) || []).length;

  function matchBrace(openIdx, end) {
    let depth = 0, str = null;
    for (let i = openIdx; i < end; i++) {
      const c = css[i];
      if (str) { if (c === str && css[i - 1] !== '\\') str = null; continue; }
      if (c === '"' || c === "'") str = c;
      else if (c === '{') depth++;
      else if (c === '}' && --depth === 0) return i;
    }
    return end - 1;
  }
  function parseDecls(start, end) {
    const decls = [];
    let i = start;
    while (i < end) {
      let j = i, depth = 0, str = null;
      while (j < end) {
        const c = css[j];
        if (str) { if (c === str && css[j - 1] !== '\\') str = null; }
        else if (c === '"' || c === "'") str = c;
        else if (c === '(') depth++;
        else if (c === ')') depth--;
        else if (c === ';' && depth === 0) break;
        j++;
      }
      const chunk = css.slice(i, j);
      const colon = chunk.indexOf(':');
      if (colon > 0) {
        const prop = chunk.slice(0, colon).trim().toLowerCase();
        const value = chunk.slice(colon + 1).trim().replace(/\s*!important\s*$/, '');
        const important = /!important\s*$/.test(chunk.slice(colon + 1));
        if (/^(--[\w-]+|[a-z-]+)$/.test(prop)) {
          const lead = chunk.length - chunk.trimStart().length;
          decls.push({ prop, value, important, line: lineAt(i + lead) });
        }
      }
      i = j + 1;
    }
    return decls;
  }
  function parseScope(start, end, mediaStack, inKeyframes) {
    let i = start;
    while (i < end) {
      while (i < end && /[\s;]/.test(css[i])) i++;
      if (i >= end) break;
      const preludeStart = i;
      let j = i, depth = 0, str = null;
      while (j < end) {
        const c = css[j];
        if (str) { if (c === str && css[j - 1] !== '\\') str = null; }
        else if (c === '"' || c === "'") str = c;
        else if (c === '(') depth++;
        else if (c === ')') depth--;
        else if ((c === '{' || c === ';' || c === '}') && depth === 0) break;
        j++;
      }
      const prelude = css.slice(preludeStart, j).trim().replace(/\s+/g, ' ');
      if (j >= end || css[j] === '}') break;
      if (css[j] === ';') {
        if (/^@import/i.test(prelude)) imports.push({ text: prelude, line: lineAt(preludeStart) });
        i = j + 1; continue;
      }
      const close = matchBrace(j, end);
      const at = prelude.match(/^@([\w-]+)\s*(.*)$/);
      if (at && /^(media|supports|layer|container)$/i.test(at[1])) {
        if (/^media$/i.test(at[1])) mediaQueries.push({ query: at[2].trim(), line: lineAt(preludeStart) });
        parseScope(j + 1, close, [...mediaStack, `@${at[1]} ${at[2].trim()}`], inKeyframes);
      } else if (at && /keyframes$/i.test(at[1])) {
        keyframes.push({ name: at[2].trim(), line: lineAt(preludeStart) });
        parseScope(j + 1, close, mediaStack, at[2].trim());
      } else if (prelude) {
        rules.push({
          selector: prelude, line: lineAt(preludeStart), media: mediaStack,
          keyframes: inKeyframes || null, decls: parseDecls(j + 1, close),
        });
      }
      i = close + 1;
    }
  }
  parseScope(0, css.length, [], null);
  return { rules, mediaQueries, keyframes, imports };
}

/* --------------------------------------------------------- value parsing */
function lengthPx(value) {
  if (!value) return null;
  const v = value.trim().toLowerCase();
  const clamp = v.match(/^clamp\(\s*([^,]+),/);
  if (clamp) { const inner = lengthPx(clamp[1]); return inner ? { ...inner, kind: 'clamp-min' } : null; }
  const m = v.match(/^(-?[\d.]+)(px|rem|em|pt|vw|vh|%)$/);
  if (!m) return null;
  const n = parseFloat(m[1]);
  if (m[2] === 'px') return { px: n, kind: 'px' };
  if (m[2] === 'rem' || m[2] === 'em') return { px: n * 16, kind: m[2] };
  if (m[2] === 'pt') return { px: n * 1.333, kind: 'pt' };
  return { px: null, kind: m[2], raw: n };
}
function declMap(rule) {
  const map = {};
  for (const d of rule.decls) map[d.prop] = d;
  return map;
}
function paddingVertical(map) {
  const top = map['padding-top'] ? lengthPx(map['padding-top'].value) : null;
  const bottom = map['padding-bottom'] ? lengthPx(map['padding-bottom'].value) : null;
  if (top?.px != null || bottom?.px != null) return (top?.px ?? 0) + (bottom?.px ?? 0);
  const block = map['padding-block'] ? lengthPx(map['padding-block'].value.split(/\s+/)[0]) : null;
  if (block?.px != null) return block.px * 2;
  if (map.padding) {
    const parts = map.padding.value.split(/\s+/).map((p) => lengthPx(p)?.px);
    if (parts.some((p) => p == null)) return null;
    if (parts.length === 1) return parts[0] * 2;
    if (parts.length === 2 || parts.length === 3) return parts[0] * 2;
    return parts[0] + parts[2];
  }
  return null;
}
function fontSizePx(map) {
  if (map['font-size']) return lengthPx(map['font-size'].value)?.px ?? null;
  if (map.font) {
    const m = map.font.value.match(/([\d.]+)(px|rem|em|pt)\b/);
    if (m) return lengthPx(m[1] + m[2])?.px ?? null;
  }
  return null;
}

/* ---------------------------------------------------------------- colors */
function parseColor(raw, vars, depth = 0) {
  if (!raw || depth > 5) return null;
  let v = raw.trim().toLowerCase();
  const varM = v.match(/^var\(\s*(--[\w-]+)\s*(?:,([\s\S]*))?\)$/);
  if (varM) return parseColor(vars[varM[1]] ?? varM[2] ?? '', vars, depth + 1);
  const named = { white: '#ffffff', black: '#000000', red: '#ff0000', transparent: 'rgba(0,0,0,0)' };
  if (named[v]) v = named[v];
  let m = v.match(/^#([0-9a-f]{3,8})$/);
  if (m) {
    let h = m[1];
    if (h.length === 3 || h.length === 4) h = [...h].map((c) => c + c).join('');
    if (h.length === 6) h += 'ff';
    if (h.length !== 8) return null;
    return { r: parseInt(h.slice(0, 2), 16), g: parseInt(h.slice(2, 4), 16), b: parseInt(h.slice(4, 6), 16), a: parseInt(h.slice(6, 8), 16) / 255 };
  }
  m = v.match(/^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)(?:\s*[/,]\s*([\d.]+%?))?\s*\)$/);
  if (m) return { r: +m[1], g: +m[2], b: +m[3], a: m[4] ? (m[4].endsWith('%') ? parseFloat(m[4]) / 100 : +m[4]) : 1 };
  m = v.match(/^hsla?\(\s*([\d.]+)(?:deg)?[\s,]+([\d.]+)%[\s,]+([\d.]+)%(?:\s*[/,]\s*([\d.]+%?))?\s*\)$/);
  if (m) {
    const h = (+m[1] % 360) / 360, s = +m[2] / 100, l = +m[3] / 100;
    const f = (p, q, t) => { if (t < 0) t += 1; if (t > 1) t -= 1; if (t < 1 / 6) return p + (q - p) * 6 * t; if (t < 1 / 2) return q; if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6; return p; };
    const q = l < 0.5 ? l * (1 + s) : l + s - l * s, p = 2 * l - q;
    return { r: Math.round(f(p, q, h + 1 / 3) * 255), g: Math.round(f(p, q, h) * 255), b: Math.round(f(p, q, h - 1 / 3) * 255), a: m[4] ? (m[4].endsWith('%') ? parseFloat(m[4]) / 100 : +m[4]) : 1 };
  }
  return null;
}
function luminance({ r, g, b }) {
  const f = (c) => { c /= 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
  return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
}
function contrastRatio(fg, bg) {
  let f = fg;
  if (fg.a < 1) f = { r: fg.r * fg.a + bg.r * (1 - fg.a), g: fg.g * fg.a + bg.g * (1 - fg.a), b: fg.b * fg.a + bg.b * (1 - fg.a), a: 1 };
  const [l1, l2] = [luminance(f), luminance(bg)].sort((a, b) => b - a);
  return (l1 + 0.05) / (l2 + 0.05);
}

/* ------------------------------------------------------------ page audit */
const JARGON = [
  { term: '覆寫', re: /覆寫/g, note: '工程詞，使用者看不懂' },
  { term: '處置', re: /處置/g, note: '名詞標籤偏工程/公文語' },
  { term: 'fail-open', re: /fail[-\s]?open/gi, note: '英文工程詞' },
  { term: 'fail-closed', re: /fail[-\s]?closed/gi, note: '英文工程詞' },
  { term: 'shadow（模式）', re: /(?<!box-)(?<!text-)(?<!drop-)\bshadow\b(?!\s*:)/gi, note: '英文工程詞（已排除 box-shadow 等 CSS）' },
  { term: '閾值', re: /閾值/g, note: '工程詞' },
  { term: '啟發式', re: /啟發式/g, note: '工程詞' },
  { term: '誤殺', re: /誤殺/g, note: '行話' },
  { term: '放行', re: /放行/g, note: '半工程詞，檢查是否可白話化' },
];

function auditPage(relPath) {
  const abs = resolve(ROOT, relPath);
  const html = readFileSync(abs, 'utf8');
  const bytes = Buffer.byteLength(html);
  const lines = html.split('\n');
  const issues = [];
  const add = (severity, category, line, message) => issues.push({ page: relPath, line, severity, category, message });

  const styleBlocks = extractBlocks(html, 'style');
  const scriptBlocks = extractBlocks(html, 'script');
  const inlineScripts = scriptBlocks.filter((b) => !attr(b.attrs, 'src'));
  const externalScripts = scriptBlocks.map((b) => attr(b.attrs, 'src')).filter(Boolean);
  const cssBytes = styleBlocks.reduce((s, b) => s + Buffer.byteLength(b.content), 0);
  const jsBytes = inlineScripts.reduce((s, b) => s + Buffer.byteLength(b.content), 0);

  // Static HTML = original with script/style bodies blanked (offsets preserved).
  let staticHtml = html;
  for (const b of [...styleBlocks, ...scriptBlocks].sort((a, b2) => b2.contentStart - a.contentStart)) {
    staticHtml = blankRange(staticHtml, b.contentStart, b.contentEnd);
  }
  const scriptText = inlineScripts.map((b) => b.content).join('\n');

  /* CSS aggregate */
  const rules = [], mediaQueries = [], keyframes = [], imports = [];
  for (const b of styleBlocks) {
    const parsed = parseCSS(b.content, b.contentLine);
    rules.push(...parsed.rules); mediaQueries.push(...parsed.mediaQueries);
    keyframes.push(...parsed.keyframes); imports.push(...parsed.imports);
  }
  const styleRules = rules.filter((r) => !r.keyframes);

  /* ---- basics ---- */
  const lang = (staticHtml.match(/<html\b[^>]*\blang\s*=\s*"([^"]*)"/i) || [])[1] || null;
  const title = stripTags((staticHtml.match(/<title[^>]*>([\s\S]*?)<\/title>/i) || [])[1] || '');
  const viewport = attr((staticHtml.match(/<meta\b[^>]*name\s*=\s*"viewport"[^>]*>/i) || [''])[0], 'content');
  if (!lang) add('medium', 'basic', 1, 'html 缺 lang');
  if (!viewport) add('high', 'basic', 1, '缺 meta viewport');
  else if (/user-scalable\s*=\s*no|maximum-scale\s*=\s*1(\.0)?\b/.test(viewport)) add('high', 'basic', 1, `viewport 禁止縮放：${viewport}`);

  /* ---- breakpoints & 320px risks ---- */
  const breakpoints = [];
  for (const mq of mediaQueries) {
    for (const m of mq.query.matchAll(/\b(min|max)-width\s*:\s*([\d.]+)(px|rem|em)/g)) {
      breakpoints.push({ kind: m[1], px: lengthPx(m[2] + m[3]).px, query: mq.query, line: mq.line });
    }
  }
  const scrollContainers = [];
  for (const r of styleRules) {
    const map = declMap(r);
    const ox = map['overflow-x']?.value || map.overflow?.value || '';
    if (/\b(auto|scroll)\b/.test(ox)) scrollContainers.push({ selector: r.selector, line: r.line, value: ox });
  }
  // tables first (static + JS-template) so fixed-width severity can account for scroll wrapping
  const tables = [];
  const checkTable = (source, idx, zone, fileLine) => {
    const before = source.slice(Math.max(0, idx - 900), idx);
    const wrapped = /overflow(-x)?\s*:\s*(auto|scroll)/.test(before) ||
      /(table-wrap|table-scroll|scroll-x|overflow|mini-scroll)/.test(before.slice(-400));
    tables.push({ line: fileLine, zone, wrapped });
    if (!wrapped) add('medium', '320px', fileLine, `table（${zone}）前 900 字元內未見 overflow 包裹，320px 可能撐爆版面`);
  };
  for (const m of staticHtml.matchAll(/<table\b/gi)) checkTable(staticHtml, m.index, 'static', lineOf(html, m.index));
  for (const b of inlineScripts) {
    for (const m of b.content.matchAll(/<table\b/gi)) {
      checkTable(b.content, m.index, 'js-template', lineOf(html, b.contentStart + m.index));
    }
  }
  const hasWrappedTable = tables.some((t) => t.wrapped);
  // mobile overrides that neutralise a fixed width (e.g. table{min-width:0} under max-width)
  const mobileNeutralised = new Set();
  for (const r of styleRules) {
    if (!r.media.some((m) => /max-width/.test(m))) continue;
    const map = declMap(r);
    if (/^0(px)?$/.test(map['min-width']?.value.trim() || '') || map.width?.value.trim() === 'auto') {
      mobileNeutralised.add(r.selector);
    }
  }
  const fixedWidths = [], nowrapRules = [];
  for (const r of styleRules) {
    const map = declMap(r);
    for (const prop of ['width', 'min-width', 'flex-basis']) {
      const d = map[prop]; if (!d) continue;
      const len = lengthPx(d.value);
      if (len?.kind === 'vw' && len.raw >= 100) {
        fixedWidths.push({ selector: r.selector, prop, value: d.value, line: d.line, media: r.media.join(' '), risk: '100vw 含捲軸寬，可能水平溢出' });
        add('low', '320px', d.line, `${r.selector} ${prop}:${d.value}（100vw 含捲軸寬）`);
      } else if (len?.px != null && ((prop === 'width' && len.px > 300) || prop === 'min-width' || (prop === 'flex-basis' && len.px > 300))) {
        const mitigated = /100%|min\(/.test(map['max-width']?.value || '') || /min\(/.test(d.value)
          || (/\btable\b/.test(r.selector) && hasWrappedTable)
          || mobileNeutralised.has(r.selector);
        const mitigation = mobileNeutralised.has(r.selector) ? '手機斷點已歸零' : (/\btable\b/.test(r.selector) && hasWrappedTable) ? '表格有 overflow 捲動包裹' : mitigated ? 'max-width 緩解' : null;
        const entry = { selector: r.selector, prop, value: d.value, px: len.px, line: d.line, media: r.media.join(' '), mitigated, mitigation };
        fixedWidths.push(entry);
        if (!mitigated && len.px > 300) add('high', '320px', d.line, `${r.selector} ${prop}:${d.value} >300px 且無捲動包裹/max-width 緩解，320px 螢幕溢出`);
        else if (!mitigated && prop === 'min-width' && len.px > 260) add('medium', '320px', d.line, `${r.selector} min-width:${d.value}，320px 扣 padding 後可能溢出`);
      }
    }
    const gtc = map['grid-template-columns'];
    if (gtc) {
      const tracks = [...gtc.value.matchAll(/([\d.]+)px/g)].map((m) => +m[1]);
      const sum = tracks.reduce((a, b) => a + b, 0);
      if (tracks.length > 1 && sum > 300) {
        fixedWidths.push({ selector: r.selector, prop: 'grid-template-columns', value: gtc.value, px: sum, line: gtc.line, media: r.media.join(' '), mitigated: false });
        add('medium', '320px', gtc.line, `${r.selector} grid 固定軌總寬 ${sum}px >300px`);
      }
    }
    const ws = map['white-space'];
    if (ws && ws.value.trim() === 'nowrap') {
      const selfScroll = /\b(auto|scroll|hidden)\b/.test(map['overflow-x']?.value || map.overflow?.value || '');
      const ellipsis = /ellipsis/.test(map['text-overflow']?.value || '');
      const srOnly = /sr-only|visually-hidden/.test(r.selector);
      // ancestor named in the selector is itself a scroll container (e.g. nav a, nav.main-nav a)
      const ancestorScroll = scrollContainers.some((s) => {
        const anc = s.selector.split(',').map((x) => x.trim());
        return anc.some((a) => r.selector.startsWith(a + ' ') || r.selector.startsWith(a + '>'));
      }) || (/\btable\b/.test(r.selector) && hasWrappedTable);
      nowrapRules.push({ selector: r.selector, line: ws.line, selfScroll, ellipsis, ancestorScroll, srOnly, media: r.media.join(' ') });
      if (!selfScroll && !ellipsis && !ancestorScroll && !srOnly) {
        const shortLabel = /\.(pill|tag|action|badge|chip|demo-tab)\b/.test(r.selector);
        add(shortLabel ? 'low' : 'medium', '320px', ws.line,
          `${r.selector} white-space:nowrap 且無 overflow/ellipsis/捲動祖先${shortLabel ? '（短標籤，風險低，確認最長文案）' : '，需確認祖先有捲動容器'}`);
      }
    }
  }

  /* ---- touch targets ---- */
  const INTERACTIVE = /(^|[\s>+~])(button|a|select|input|textarea|summary)(?=[\s>+~:.\[#]|$)|(\.[\w-]*btn\b|\.button\b|\.decision\b|\.demo-tab\b|\.skip\b|\[role\s*=\s*["']?button)/;
  const merged = new Map(); // baseSelector|media -> {map, line}
  for (const r of styleRules) {
    for (const part of r.selector.split(',').map((s) => s.trim())) {
      if (!INTERACTIVE.test(part) || /::(placeholder|before|after|[\w-]*marker|selection)/.test(part)) continue;
      const base = part.replace(/:(hover|active|focus-visible|focus|visited|disabled|checked|first-child|last-child)\b(\([^)]*\))?/g, '').trim();
      const key = `${base}|${r.media.join(' ')}`;
      if (!merged.has(key)) merged.set(key, { selector: base, media: r.media.join(' '), line: r.line, map: {} });
      Object.assign(merged.get(key).map, declMap(r));
    }
  }
  // Cascade approximation: media variants inherit the no-media base; compound
  // variants (.btn.ghost, .seg button.active, .btn[disabled]) inherit the
  // less-specific selector; extra ancestors (.cluster-card .cluster-members
  // button) inherit the suffix selector. Inherited decls go *under* own decls.
  for (const t of merged.values()) {
    const inheritFrom = [];
    if (t.media) inheritFrom.push(merged.get(`${t.selector}|`));
    const stripped = t.selector.replace(/(\.[\w-]+|\[[^\]]*\])$/, '').trim();
    if (stripped && stripped !== t.selector) inheritFrom.push(merged.get(`${stripped}|${t.media}`), merged.get(`${stripped}|`));
    const parts = t.selector.split(/\s+/);
    if (parts.length > 1) inheritFrom.push(merged.get(`${parts.slice(1).join(' ')}|`));
    if (parts.length > 2) inheritFrom.push(merged.get(`${parts[0]} ${parts[parts.length - 1]}|`)); // .brand nav a also matches .brand a
    inheritFrom.push(merged.get(`${t.selector.replace(/\[[^\]]*\]/g, '').replace(/\s+/g, ' ').trim()}|`));
    if (/^\.btn-/.test(t.selector)) inheritFrom.push(merged.get('.btn|'));
    const lastCompound = parts[parts.length - 1];
    const elem = (lastCompound.match(/^(button|a|select|input|textarea|summary)\b/) || [])[1];
    if (elem && t.selector !== elem) inheritFrom.push(merged.get(`${elem}|`));
    const under = {};
    for (const src of inheritFrom) if (src && src !== t) Object.assign(under, src.map);
    t.map = { ...under, ...t.map };
    t.inherited = Object.keys(under).length > 0;
  }
  const touch = [];
  for (const t of merged.values()) {
    const map = t.map;
    const minH = map['min-height'] ? lengthPx(map['min-height'].value)?.px : null;
    const h = map.height ? lengthPx(map.height.value)?.px : null;
    const padV = paddingVertical(map);
    const fs = fontSizePx(map);
    const lhRaw = map['line-height']?.value;
    const lh = lhRaw ? (lengthPx(lhRaw)?.px ?? (parseFloat(lhRaw) * (fs ?? 16) || null)) : null;
    let est = null, basis = '無尺寸宣告（繼承/內容決定，靜態無法推估）';
    if (minH != null) { est = minH; basis = `min-height:${map['min-height'].value}`; }
    else if (h != null) { est = h; basis = `height:${map.height.value}`; }
    else if (padV != null) { est = padV + (lh ?? (fs ?? 16) * 1.25); basis = `padding 上下共 ${padV}px + 行高約 ${(lh ?? (fs ?? 16) * 1.25).toFixed(0)}px`; }
    const inlineLink = /(^|[\s>+~])a(?=[\s>+~:.\[#]|$)/.test(t.selector) && padV == null && minH == null && h == null;
    const entry = { selector: t.selector, media: t.media, line: t.line, estPx: est == null ? null : Math.round(est), basis, inlineLink };
    touch.push(entry);
    if (est != null && est < 44) add(est < 36 ? 'medium' : 'low', 'touch', t.line, `${t.selector}${t.media ? `（${t.media}）` : ''} 推估高度 ${Math.round(est)}px <44px（${basis}）${/checkbox|radio|toggle input/.test(t.selector) ? '；若外層 label 本身 ≥44px 且可點，有效目標以 label 計' : ''}`);
    else if (est == null && !inlineLink) add('info', 'touch', t.line, `${t.selector} 無 min-height/padding 宣告，觸控高度靜態無法推估`);
  }
  touch.sort((a, b) => (a.estPx ?? 999) - (b.estPx ?? 999));

  /* ---- font sizes < 12px ---- */
  const smallFonts = [];
  for (const r of styleRules) {
    const map = declMap(r);
    const d = map['font-size'];
    const px = fontSizePx(map);
    if (px != null && px < 12) {
      smallFonts.push({ selector: r.selector, value: d?.value || map.font?.value, px, line: (d || map.font).line, media: r.media.join(' ') });
      add(px < 11 ? 'medium' : 'low', 'font', (d || map.font).line, `${r.selector} font-size ${px}px <12px`);
    }
  }

  /* ---- focus styles ---- */
  const focusVisible = styleRules.filter((r) => r.selector.includes(':focus-visible'))
    .map((r) => ({ selector: r.selector, line: r.line, decls: r.decls.map((d) => `${d.prop}:${d.value}`).join(';') }));
  const focusPlain = styleRules.filter((r) => /:focus(?![-\w])/.test(r.selector))
    .map((r) => ({ selector: r.selector, line: r.line }));
  const outlineNone = [];
  for (const r of styleRules) {
    for (const d of r.decls) {
      if (d.prop === 'outline' && /^(none|0)\b/.test(d.value.trim())) {
        const map = declMap(r);
        const alt = ['box-shadow', 'border', 'border-color', 'background', 'background-color'].filter((p) => map[p]);
        const baseSel = r.selector.replace(/:focus(-visible)?\b/g, '').trim();
        const sibling = styleRules.find((x) => x !== r && x.selector.includes(':focus-visible') && x.selector.replace(/:focus-visible\b/g, '').trim().startsWith(baseSel));
        if (sibling) alt.push(`同元素 :focus-visible 規則 L${sibling.line}`);
        // tabindex=-1 programmatic focus target (skip-link landing): outline:none is acceptable
        const idM = baseSel.match(/^#([\w-]+)$/);
        const tabTarget = (baseSel === 'main' && /<main[^>]*tabindex\s*=\s*"-1"/.test(staticHtml))
          || (idM && new RegExp(`id\\s*=\\s*"${idM[1]}"[^>]*tabindex\\s*=\\s*"-1"|tabindex\\s*=\\s*"-1"[^>]*id\\s*=\\s*"${idM[1]}"`).test(staticHtml));
        if (tabTarget) alt.push('tabindex=-1 程式焦點跳轉目標');
        outlineNone.push({ selector: r.selector, line: d.line, alternative: alt.join(',') || null });
        if (!alt.length) add('medium', 'focus', d.line, `${r.selector} outline:${d.value} 且同規則無替代焦點樣式`);
      }
    }
  }
  if (!focusVisible.length) add('high', 'focus', 1, '整頁無 :focus-visible 樣式');

  /* ---- aria / semantics (static + dynamic counts) ---- */
  const countIn = (text, re) => (text.match(re) || []).length;
  const ariaLiveStatic = [...staticHtml.matchAll(/aria-live\s*=\s*"([^"]*)"/gi)].map((m) => ({ value: m[1], line: lineOf(html, m.index) }));
  const ariaLiveDynamic = countIn(scriptText, /aria-live/g);
  const roles = {};
  for (const m of staticHtml.matchAll(/\brole\s*=\s*"([^"]+)"/gi)) roles[m[1]] = (roles[m[1]] || 0) + 1;
  const rolesDynamic = countIn(scriptText, /\brole\s*=\s*["']/g);
  const imgs = [...staticHtml.matchAll(/<img\b([^>]*)>/gi)].map((m) => ({ line: lineOf(html, m.index), alt: attr(m[1], 'alt'), src: trunc(attr(m[1], 'src') || '', 60) }));
  for (const img of imgs) if (img.alt === null) add('medium', 'aria', img.line, `img 缺 alt（src=${img.src}）`);
  const svgs = [...staticHtml.matchAll(/<svg\b([^>]*)>/gi)].map((m) => ({
    line: lineOf(html, m.index),
    hidden: /aria-hidden\s*=\s*"true"/i.test(m[1]), labelled: /aria-label|role\s*=\s*"img"/i.test(m[1]),
  }));
  for (const s of svgs) if (!s.hidden && !s.labelled) add('low', 'aria', s.line, 'svg 無 aria-hidden 也無 aria-label/role=img');
  const buttonsStatic = [...staticHtml.matchAll(/<button\b([^>]*)>([\s\S]*?)<\/button>/gi)]
    .map((m) => ({ line: lineOf(html, m.index), text: stripTags(m[2]), label: attr(m[1], 'aria-label') || attr(m[1], 'aria-labelledby') || attr(m[1], 'title') }));
  const buttonsDynamic = inlineScripts.flatMap((blk) =>
    [...blk.content.matchAll(/<button\b([^>]*)>([\s\S]*?)<\/button>/gi)]
      .map((m) => ({ line: lineOf(html, blk.contentStart + m.index), text: stripTags(m[2].replace(/\$\{[^}]*\}/g, 'X').replace(/'\s*\+[^<]*/g, 'X')), label: attr(m[1], 'aria-label') })));
  for (const b of buttonsStatic) if (!b.text && !b.label) add('high', 'aria', b.line, 'button 無文字也無 aria-label');
  for (const b of buttonsDynamic) if (!b.text && !b.label) add('medium', 'aria', b.line, 'JS 模板 button 無文字也無 aria-label');
  const linksStatic = [...staticHtml.matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a>/gi)]
    .map((m) => ({ line: lineOf(html, m.index), attrs: m[1], href: attr(m[1], 'href'), text: stripTags(m[2]), label: attr(m[1], 'aria-label') }));
  for (const l of linksStatic) if (!l.text && !l.label) add('medium', 'aria', l.line, `a 無文字也無 aria-label（href=${l.href}）`);
  // form controls labelling
  const labelFors = new Set([...staticHtml.matchAll(/<label\b[^>]*\bfor\s*=\s*"([^"]+)"/gi)].map((m) => m[1]));
  const controls = [...staticHtml.matchAll(/<(input|select|textarea)\b([^>]*)>/gi)]
    .filter((m) => !/type\s*=\s*"hidden"/i.test(m[2]))
    .map((m) => {
      // wrapped in a <label>…</label> also counts as labelled
      const before = staticHtml.slice(Math.max(0, m.index - 600), m.index);
      const wrappedInLabel = before.lastIndexOf('<label') > before.lastIndexOf('</label>');
      return { tag: m[1], line: lineOf(html, m.index), id: attr(m[2], 'id'), type: attr(m[2], 'type') || '',
        labelled: !!(attr(m[2], 'aria-label') || attr(m[2], 'aria-labelledby') || wrappedInLabel || (attr(m[2], 'id') && labelFors.has(attr(m[2], 'id')))) };
    });
  // ARIA pattern spot-checks (static)
  for (const m of staticHtml.matchAll(/<[^>]*\brole\s*=\s*"tab"[^>]*>/gi)) {
    if (!/aria-selected/.test(m[0])) add('medium', 'aria', lineOf(html, m.index), 'role=tab 缺 aria-selected');
  }
  for (const m of staticHtml.matchAll(/<[^>]*\brole\s*=\s*"progressbar"[^>]*>/gi)) {
    if (!/aria-valuenow/.test(m[0])) add('medium', 'aria', lineOf(html, m.index), 'role=progressbar 缺 aria-valuenow');
  }
  for (const m of staticHtml.matchAll(/<[^>]*\brole\s*=\s*"(dialog|alertdialog)"[^>]*>/gi)) {
    if (!/aria-label|aria-labelledby/.test(m[0])) add('medium', 'aria', lineOf(html, m.index), `role=${m[1]} 缺 aria-label/labelledby`);
  }
  for (const c of controls) if (!c.labelled) add('medium', 'aria', c.line, `${c.tag}${c.type ? `[type=${c.type}]` : ''} 無 label/aria-label（id=${c.id || '無'}）`);

  /* ---- animation ---- */
  const reducedRules = styleRules.filter((r) => r.media.some((m) => /prefers-reduced-motion\s*:\s*reduce/.test(m)));
  const reducedDecls = reducedRules.flatMap((r) => r.decls.map((d) => `${r.selector} ${d.prop}:${d.value}`));
  const reducedCovers = {
    transition: reducedDecls.some((x) => /transition\s*:\s*none/.test(x)),
    animation: reducedDecls.some((x) => /animation\s*:\s*none/.test(x)),
    scroll: reducedDecls.some((x) => /scroll-behavior\s*:\s*auto/.test(x)),
  };
  const animations = [];
  const timingRe = /(cubic-bezier\([^)]*\)|steps\([^)]*\)|var\(--ease\)|ease-in-out|ease-in|ease-out|ease|linear)/g;
  const splitTop = (v) => { // split on commas outside parens
    const parts = []; let depth = 0, cur = '';
    for (const c of v) { if (c === '(') depth++; if (c === ')') depth--; if (c === ',' && depth === 0) { parts.push(cur); cur = ''; } else cur += c; }
    if (cur.trim()) parts.push(cur);
    return parts;
  };
  for (const r of styleRules) {
    for (const d of r.decls) {
      if (!/^(transition|animation)(-duration)?$/.test(d.prop)) continue;
      if (/^(none|0s|0ms)$/.test(d.value.trim())) continue;
      // per comma-segment: first time = duration, second = delay
      const segments = splitTop(d.value).map((seg) => {
        const times = [...seg.matchAll(/([\d.]+)(ms|s)\b/g)].map((m) => (m[2] === 's' ? +m[1] * 1000 : +m[1]));
        const curves = [...seg.matchAll(timingRe)].map((m) => m[1]);
        return { durationMs: times[0] ?? null, delayMs: times[1] ?? 0, curve: curves[0] || 'ease(預設)' };
      });
      const durations = segments.map((s) => s.durationMs).filter((t) => t != null);
      animations.push({ selector: r.selector, prop: d.prop, value: trunc(d.value, 90), durationsMs: durations, segments,
        curves: [...new Set(segments.map((s) => s.curve))], line: d.line, media: r.media.join(' '), infinite: /\binfinite\b/.test(d.value) });
      if (durations.some((t) => t > 1000) && !reducedCovers.animation) add('low', 'motion', d.line, `${r.selector} ${d.prop} 時長 ${Math.max(...durations)}ms >1000ms 且 reduced-motion 未覆蓋`);
      if (/\binfinite\b/.test(d.value) && !reducedCovers.animation) add('low', 'motion', d.line, `${r.selector} 無限循環動畫且 reduced-motion 未覆蓋`);
    }
  }
  const reducedJs = countIn(scriptText, /prefers-reduced-motion/g);
  if (animations.length && !reducedRules.length) add('high', 'motion', 1, `有 ${animations.length} 條 transition/animation 但無 prefers-reduced-motion 覆蓋`);
  else if (animations.length && !(reducedCovers.transition && reducedCovers.animation)) {
    add('medium', 'motion', reducedRules[0]?.line || 1, `reduced-motion 覆蓋不完整：transition=${reducedCovers.transition} animation=${reducedCovers.animation} scroll=${reducedCovers.scroll}`);
  }

  /* ---- contrast from CSS variables ---- */
  const vars = {}, varsContrastMedia = {};
  for (const r of styleRules) {
    if (!/^(:root|html)\b/.test(r.selector)) continue;
    const inContrast = r.media.some((m) => /prefers-contrast/.test(m));
    for (const d of r.decls) if (d.prop.startsWith('--')) (inContrast ? varsContrastMedia : vars)[d.prop] = d.value;
  }
  const FG = ['--text', '--muted', '--faint', '--allow', '--ok', '--challenge', '--warn', '--review', '--block', '--bad', '--accent', '--line', '--line2', '--line-strong'];
  const BG = ['--bg', '--bg2', '--panel', '--panel2', '--panel-2', '--panel3'];
  const contrast = [];
  for (const fgName of FG) {
    if (!vars[fgName]) continue;
    for (const bgName of BG) {
      if (!vars[bgName]) continue;
      const fg = parseColor(vars[fgName], vars), bg = parseColor(vars[bgName], vars);
      if (!fg || !bg) continue;
      const ratio = contrastRatio(fg, bg);
      const isLine = /line/.test(fgName);
      contrast.push({ fg: fgName, fgValue: vars[fgName], bg: bgName, bgValue: vars[bgName], ratio: +ratio.toFixed(2),
        aaNormal: ratio >= 4.5, aaLarge: ratio >= 3, kind: isLine ? 'non-text' : 'text' });
      if (!isLine && ratio < 4.5) add(ratio < 3 ? 'high' : 'medium', 'contrast', 1, `${fgName}(${vars[fgName]}) on ${bgName}(${vars[bgName]}) 對比 ${ratio.toFixed(2)}:1 <4.5（AA 一般文字）`);
    }
  }
  const contrastImproved = {};
  for (const [name, value] of Object.entries(varsContrastMedia)) {
    const fg = parseColor(value, vars), bg = parseColor(vars['--bg'] || '#000', vars);
    if (fg && bg) contrastImproved[name] = { value, onBg: +contrastRatio(fg, bg).toFixed(2) };
  }
  const hasPrefersContrast = mediaQueries.some((m) => /prefers-contrast/.test(m.query));
  if (!hasPrefersContrast) add('low', 'contrast', 1, '無 prefers-contrast:more 覆寫（其他頁有，本頁不一致）');
  const hardHex = countIn(styleBlocks.map((b) => b.content).join(''), /#[0-9a-fA-F]{3,8}\b/g);
  const varUses = countIn(styleBlocks.map((b) => b.content).join(''), /var\(--/g);

  /* ---- jargon ---- */
  const zoneOf = (idx) => {
    for (const b of scriptBlocks) if (idx >= b.contentStart && idx < b.contentEnd) return 'script';
    for (const b of styleBlocks) if (idx >= b.contentStart && idx < b.contentEnd) return 'style';
    return 'html';
  };
  const jargon = [];
  for (const j of JARGON) {
    for (const m of html.matchAll(j.re)) {
      const line = lineOf(html, m.index);
      const lineText = lines[line - 1];
      const col = m.index - (html.lastIndexOf('\n', m.index - 1) + 1);
      if (zoneOf(m.index) === 'style' && lineText[col - 1] === '.') continue; // CSS class name, not user text
      // snippet centred on the match
      const start = Math.max(0, col - 45);
      const snippet = (start > 0 ? '…' : '') + trunc(lineText.slice(start).trim(), 115);
      const disclaimer = /誠實|聲明|限制|不是|不會|僅供|說明|注意|提醒/.test(lineText);
      let zone = zoneOf(m.index);
      if (zone === 'script') {
        // inside quotes on this line -> likely user-visible string; else code/comment/identifier
        const before = lineText.slice(0, col);
        const inString = ((before.match(/'/g) || []).length % 2 === 1) || ((before.match(/"/g) || []).length % 2 === 1) || ((before.match(/`/g) || []).length % 2 === 1);
        zone = inString ? 'script-string(使用者可見)' : 'script-code/comment';
      }
      jargon.push({ term: j.term, line, zone, disclaimer, snippet });
    }
  }
  jargon.sort((a, b) => a.line - b.line);

  /* ---- links / anchors / headings ---- */
  const ids = [...staticHtml.matchAll(/\bid\s*=\s*"([^"]+)"/gi)].map((m) => ({ id: m[1], line: lineOf(html, m.index) }));
  const idSet = new Set(ids.map((i) => i.id));
  const dynamicIds = new Set([...scriptText.matchAll(/\bid\s*=\s*["']([^"']+)["']/g)].map((m) => m[1]));
  for (const m of staticHtml.matchAll(/\baria-(controls|labelledby|describedby)\s*=\s*"([^"]+)"/gi)) {
    for (const target of m[2].split(/\s+/)) {
      if (target && !idSet.has(target) && !dynamicIds.has(target)) {
        add('medium', 'aria', lineOf(html, m.index), `aria-${m[1]}="${target}" 找不到對應 id`);
      }
    }
  }
  const dupIds = ids.filter((v, i) => ids.findIndex((x) => x.id === v.id) !== i);
  for (const d of dupIds) add('medium', 'links', d.line, `重複 id="${d.id}"`);
  const links = [];
  for (const l of linksStatic) {
    const href = l.href;
    if (href === null) { links.push({ ...l, kind: 'no-href' }); continue; }
    if (/^(https?:)?\/\//.test(href)) {
      const blank = /target\s*=\s*"_blank"/i.test(l.attrs);
      const rel = attr(l.attrs, 'rel') || '';
      links.push({ line: l.line, href, kind: 'external', blank, rel });
      if (blank && !/noopener/.test(rel)) add('low', 'links', l.line, `target=_blank 無 rel=noopener：${trunc(href, 70)}`);
    } else if (href.startsWith('#')) {
      const target = decodeURIComponent(href.slice(1));
      const ok = target === '' || idSet.has(target) || dynamicIds.has(target);
      links.push({ line: l.line, href, kind: 'anchor', ok });
      if (href === '#') add('low', 'links', l.line, 'href="#" 空錨點');
      else if (!ok) add('high', 'links', l.line, `錨點 ${href} 找不到對應 id`);
    } else if (/^(mailto:|tel:|data:)/.test(href)) links.push({ line: l.line, href, kind: 'protocol' });
    else if (/^javascript:/i.test(href)) { links.push({ line: l.line, href, kind: 'javascript' }); add('medium', 'links', l.line, 'javascript: 連結'); }
    else {
      const [pathPart, hash] = href.split('#');
      const clean = decodeURIComponent(pathPart.split('?')[0]);
      const targetAbs = resolve(dirname(abs), clean || '.');
      const exists = clean === '' || existsSync(targetAbs);
      let hashOk = null;
      if (exists && hash && /\.html?$/.test(clean)) {
        const targetHtml = clean === '' ? html : readFileSync(targetAbs, 'utf8');
        hashOk = new RegExp(`\\bid\\s*=\\s*"${hash.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}"`).test(targetHtml);
        if (!hashOk) add('medium', 'links', l.line, `連結 ${href} 目標頁無 id="${hash}"`);
      }
      links.push({ line: l.line, href, kind: 'file', exists, hashOk });
      if (!exists) add('high', 'links', l.line, `連結檔案不存在：${href}`);
    }
  }
  const headings = [...staticHtml.matchAll(/<h([1-6])\b[^>]*>([\s\S]*?)<\/h\1>/gi)]
    .map((m) => ({ level: +m[1], line: lineOf(html, m.index), text: trunc(stripTags(m[2]), 50) }));
  const h1s = headings.filter((h) => h.level === 1);
  if (h1s.length !== 1) add(h1s.length === 0 ? 'high' : 'medium', 'headings', h1s[0]?.line || 1, `h1 數量 ${h1s.length}（應為 1）`);
  for (let i = 1; i < headings.length; i++) {
    if (headings[i].level > headings[i - 1].level + 1) {
      add('medium', 'headings', headings[i].line, `標題跳級 h${headings[i - 1].level} → h${headings[i].level}「${headings[i].text}」`);
    }
  }

  /* ---- misc inventory ---- */
  const inlineStyleAttrs = countIn(staticHtml, /\sstyle\s*=/gi);
  const inlineHandlers = countIn(staticHtml, /\son(click|change|input|submit|keydown)\s*=/gi);
  const externalRes = [...staticHtml.matchAll(/<(?:link|img|script)\b[^>]*(?:href|src)\s*=\s*"(https?:\/\/[^"]+)"/gi)].map((m) => m[1]);
  const importantCount = styleRules.reduce((s, r) => s + r.decls.filter((d) => d.important).length, 0);
  const zIndexes = styleRules.flatMap((r) => r.decls.filter((d) => d.prop === 'z-index').map((d) => ({ selector: r.selector, value: d.value, line: d.line })));
  const elementCount = countIn(staticHtml, /<[a-z][^>]*>/gi);

  return {
    page: relPath, bytes, gzipBytes: gzipSync(html).length, lines: lines.length,
    cssBytes, cssGzip: gzipSync(styleBlocks.map((b) => b.content).join('')).length,
    jsBytes, jsGzip: gzipSync(scriptText).length,
    styleBlocks: styleBlocks.length, scriptBlocks: inlineScripts.length, externalScripts,
    lang, title, viewport, elementCount,
    breakpoints, mediaQueries, scrollContainers, fixedWidths, nowrapRules, tables,
    touch, smallFonts, focusVisible, focusPlain, outlineNone,
    aria: { liveStatic: ariaLiveStatic, liveDynamic: ariaLiveDynamic, roles, rolesDynamic,
      imgs, svgs, buttonsStatic: buttonsStatic.length, buttonsDynamic: buttonsDynamic.length,
      linksStatic: linksStatic.length, controls },
    animations, keyframes, reduced: { rules: reducedRules.length, covers: reducedCovers, jsRefs: reducedJs, decls: reducedDecls },
    vars, contrast, contrastImproved, hasPrefersContrast, hardHex, varUses,
    jargon, links, headings, dupIds,
    inlineStyleAttrs, inlineHandlers, externalRes, importantCount, zIndexes, imports,
    issues,
  };
}

/* ---------------------------------------------------------------- report */
const results = PAGES.map(auditPage);
const allIssues = results.flatMap((r) => r.issues);
const sevCount = (s) => allIssues.filter((i) => i.severity === s).length;

if (JSON_STDOUT) {
  console.log(JSON.stringify({ generatedAt: new Date().toISOString(), pages: results, issueCounts: { high: sevCount('high'), medium: sevCount('medium'), low: sevCount('low'), info: sevCount('info') } }, null, 2));
} else {
  const out = [];
  const p = (s = '') => out.push(s);
  p('# VERANTH UI 靜態稽核報告');
  p();
  p(`產生時間：${new Date().toISOString()}　頁面：${PAGES.join('、')}`);
  p(`問題總計：high ${sevCount('high')} / medium ${sevCount('medium')} / low ${sevCount('low')} / info ${sevCount('info')}`);
  p();
  p('## 1. 檔案與 inline 資源大小');
  p();
  p('| 頁面 | 檔案 | gzip | 行數 | inline CSS | inline JS | style 區塊 | script 區塊 | 靜態元素數 |');
  p('|---|---|---|---|---|---|---|---|---|');
  for (const r of results) p(`| ${r.page} | ${kb(r.bytes)} | ${kb(r.gzipBytes)} | ${r.lines} | ${kb(r.cssBytes)}（gzip ${kb(r.cssGzip)}） | ${kb(r.jsBytes)}（gzip ${kb(r.jsGzip)}） | ${r.styleBlocks} | ${r.scriptBlocks} | ${r.elementCount} |`);
  p();
  p(`外部 script：${results.map((r) => `${r.page}=${r.externalScripts.length}`).join('、')}；外部資源（link/img/script http）：${results.map((r) => `${r.page}=${r.externalRes.length}`).join('、')}；@import：${results.reduce((s, r) => s + r.imports.length, 0)}`);
  p(`inline style 屬性：${results.map((r) => `${r.page}=${r.inlineStyleAttrs}`).join('、')}；inline 事件處理器：${results.map((r) => `${r.page}=${r.inlineHandlers}`).join('、')}；!important：${results.map((r) => `${r.page}=${r.importantCount}`).join('、')}`);
  p(`CSS 硬編碼色票：${results.map((r) => `${r.page}=${r.hardHex}`).join('、')}；var() 使用：${results.map((r) => `${r.page}=${r.varUses}`).join('、')}`);
  for (const r of results) p(`- ${r.page}：lang=${r.lang} title=「${esc(r.title)}」viewport=「${r.viewport}」z-index 最大=${r.zIndexes.length ? Math.max(...r.zIndexes.map((z) => parseInt(z.value) || 0)) : '無'}（共 ${r.zIndexes.length} 處）`);

  p(); p('## 2. 斷點與 320px 風險'); p();
  for (const r of results) {
    const bps = [...new Set(r.breakpoints.map((b) => `${b.kind}-width:${b.px}px`))].join('、') || '無寬度斷點';
    p(`### ${r.page}`);
    p(`- 寬度斷點：${bps}（@media 共 ${r.mediaQueries.length} 條：${r.mediaQueries.map((m) => `${esc(m.query)}@L${m.line}`).join('；')}）`);
    p(`- 捲動容器（overflow auto/scroll）：${r.scrollContainers.length} 處${r.scrollContainers.length ? '：' + r.scrollContainers.map((s) => `${esc(s.selector)}@L${s.line}`).join('、') : ''}`);
    p(`- 固定寬度/min-width 宣告：${r.fixedWidths.length} 處`);
    for (const f of r.fixedWidths) p(`  - L${f.line} \`${esc(f.selector)}\` ${f.prop}:${f.value}${f.media ? `（${esc(f.media)}）` : ''}${f.mitigation ? `［緩解：${f.mitigation}］` : ''}${f.risk ? `［${f.risk}］` : ''}`);
    p(`- white-space:nowrap：${r.nowrapRules.length} 處`);
    for (const n of r.nowrapRules) p(`  - L${n.line} \`${esc(n.selector)}\`${n.media ? `（${esc(n.media)}）` : ''} 同規則 overflow=${n.selfScroll} ellipsis=${n.ellipsis} 捲動祖先=${n.ancestorScroll}${n.srOnly?' sr-only':''}`);
    p(`- table：${r.tables.length} 個（${r.tables.map((t) => `${t.zone}@L${t.line} 包裹=${t.wrapped}`).join('、') || '無'}）`);
  }

  p(); p('## 3. 觸控目標推估（<44px 列出；高度為 CSS 推估，非實測）'); p();
  for (const r of results) {
    const under = r.touch.filter((t) => t.estPx != null && t.estPx < 44);
    const ok = r.touch.filter((t) => t.estPx != null && t.estPx >= 44);
    const unknown = r.touch.filter((t) => t.estPx == null);
    p(`### ${r.page}：互動選擇器 ${r.touch.length} 個，達標 ${ok.length}、不足 ${under.length}、無法推估 ${unknown.length}`);
    for (const t of under) p(`- L${t.line} \`${esc(t.selector)}\`${t.media ? `（${esc(t.media)}）` : ''} ≈${t.estPx}px（${t.basis}）`);
    for (const t of unknown) p(`- L${t.line} \`${esc(t.selector)}\`${t.media ? `（${esc(t.media)}）` : ''} 無法推估${t.inlineLink ? '（行內連結，WCAG 目標尺寸有例外）' : ''}（${t.basis}）`);
  }

  p(); p('## 4. 字級 <12px'); p();
  for (const r of results) {
    p(`### ${r.page}：${r.smallFonts.length} 處`);
    for (const f of r.smallFonts) p(`- L${f.line} \`${esc(f.selector)}\` font-size:${f.value}（=${f.px}px）${f.media ? `（${esc(f.media)}）` : ''}`);
  }

  p(); p('## 5. 焦點樣式'); p();
  for (const r of results) {
    p(`### ${r.page}：:focus-visible ${r.focusVisible.length} 條、:focus ${r.focusPlain.length} 條、outline:none/0 ${r.outlineNone.length} 處`);
    for (const f of r.focusVisible) p(`- L${f.line} \`${esc(f.selector)}\` { ${esc(f.decls)} }`);
    for (const o of r.outlineNone) p(`- L${o.line} \`${esc(o.selector)}\` outline:none 替代=${o.alternative || '無'}`);
  }

  p(); p('## 6. ARIA 與語意'); p();
  for (const r of results) {
    const a = r.aria;
    p(`### ${r.page}`);
    p(`- aria-live：靜態 ${a.liveStatic.length}（${a.liveStatic.map((x) => `${x.value}@L${x.line}`).join('、') || '無'}）、JS 內提及 ${a.liveDynamic} 次`);
    p(`- role：靜態 ${JSON.stringify(a.roles)}、JS 模板 role 屬性 ${a.rolesDynamic} 處`);
    p(`- img ${a.imgs.length}（缺 alt ${a.imgs.filter((i) => i.alt === null).length}、空 alt ${a.imgs.filter((i) => i.alt === '').length}）；svg ${a.svgs.length}（aria-hidden ${a.svgs.filter((s) => s.hidden).length}、有標籤 ${a.svgs.filter((s) => s.labelled).length}、兩者皆無 ${a.svgs.filter((s) => !s.hidden && !s.labelled).length}）`);
    p(`- button：靜態 ${a.buttonsStatic}、JS 模板 ${a.buttonsDynamic}；a：靜態 ${a.linksStatic}；表單控件 ${a.controls.length}（未標籤 ${a.controls.filter((c) => !c.labelled).length}）`);
    for (const c of a.controls.filter((c) => !c.labelled)) p(`  - L${c.line} ${c.tag}${c.type ? `[type=${c.type}]` : ''} id=${c.id || '無'} 未標籤`);
  }

  p(); p('## 7. 動畫與 reduced-motion'); p();
  for (const r of results) {
    const durs = r.animations.flatMap((a) => a.durationsMs);
    const curves = [...new Set(r.animations.flatMap((a) => a.curves))];
    p(`### ${r.page}：transition/animation 宣告 ${r.animations.length} 條、@keyframes ${r.keyframes.length}（${r.keyframes.map((k) => k.name).join('、') || '無'}）`);
    p(`- 時長分布：${durs.length ? `min ${Math.min(...durs)}ms / max ${Math.max(...durs)}ms / 共 ${durs.length} 個時間值` : '無'}；曲線：${curves.join('、') || '未明示（預設 ease）'}`);
    const grouped = {};
    for (const a of r.animations) for (const s of a.segments) {
      const k = `${a.prop} ${s.durationMs ?? '?'}ms ${s.curve}${s.delayMs ? ` delay ${s.delayMs}ms` : ''}`;
      grouped[k] = (grouped[k] || 0) + 1;
    }
    for (const [k, n] of Object.entries(grouped).sort((x, y) => y[1] - x[1])) p(`  - ${k} ×${n}`);
    for (const a of r.animations.filter((x) => x.infinite || x.durationsMs.some((t) => t > 1000))) p(`  - L${a.line} \`${esc(a.selector)}\` ${a.prop}:${esc(a.value)}`);
    p(`- reduced-motion：CSS 規則 ${r.reduced.rules} 條，覆蓋 transition=${r.reduced.covers.transition} animation=${r.reduced.covers.animation} scroll-behavior=${r.reduced.covers.scroll}；JS matchMedia 提及 ${r.reduced.jsRefs} 次`);
  }

  p(); p('## 8. 對比（CSS 變數色票，WCAG 相對亮度）'); p();
  for (const r of results) {
    p(`### ${r.page}（prefers-contrast 覆寫=${r.hasPrefersContrast}）色票：${Object.entries(r.vars).filter(([, v]) => /^#|^rgb|^hsl/.test(v.trim())).map(([k, v]) => `${k}=${v}`).join('、')}`);
    p('| 前景 | 背景 | 對比 | AA 一般(4.5) | AA 大字(3) |');
    p('|---|---|---|---|---|');
    for (const c of r.contrast) p(`| ${c.fg} ${c.fgValue}${c.kind==='non-text'?'（非文字/邊框線）':''} | ${c.bg} ${c.bgValue} | ${c.ratio}:1 | ${c.aaNormal ? '✓' : '✗'} | ${c.aaLarge ? '✓' : '✗'} |`);
    if (Object.keys(r.contrastImproved).length) p(`prefers-contrast:more 覆寫後 on --bg：${Object.entries(r.contrastImproved).map(([k, v]) => `${k}=${v.value}→${v.onBg}:1`).join('、')}`);
    p();
  }

  p('## 9. 術語殘留'); p();
  for (const r of results) {
    const byTerm = {};
    for (const j of r.jargon) byTerm[j.term] = (byTerm[j.term] || 0) + 1;
    p(`### ${r.page}：共 ${r.jargon.length} 處 ${JSON.stringify(byTerm)}（zone: html=可見/屬性、script=JS 字串或程式、style=CSS；聲明上下文另標）`);
    for (const j of r.jargon) p(`- L${j.line} [${j.term}][${j.zone}]${j.disclaimer ? '[聲明上下文]' : ''} ${esc(j.snippet)}`);
  }

  p(); p('## 10. 連結/錨點/標題'); p();
  for (const r of results) {
    const kinds = {};
    for (const l of r.links) kinds[l.kind] = (kinds[l.kind] || 0) + 1;
    p(`### ${r.page}：連結 ${r.links.length} ${JSON.stringify(kinds)}；重複 id ${r.dupIds.length}`);
    for (const l of r.links.filter((x) => x.ok === false || x.exists === false || x.hashOk === false || x.kind === 'javascript' || x.href === '#')) {
      p(`- L${l.line} 問題連結 ${esc(l.href)}（${l.kind}）`);
    }
    p(`- 標題：${r.headings.map((h) => `h${h.level}@L${h.line}「${esc(h.text)}」`).join(' → ') || '無'}`);
  }

  p(); p('## 11. 問題清單（檔案:行號:嚴重度:類別:說明）'); p();
  const order = { high: 0, medium: 1, low: 2, info: 3 };
  for (const i of [...allIssues].sort((a, b) => order[a.severity] - order[b.severity] || a.page.localeCompare(b.page) || a.line - b.line)) {
    p(`- ${i.page}:${i.line || '-'} [${i.severity}][${i.category}] ${i.message}`);
  }
  console.log(out.join('\n'));
}

if (jsonArg) {
  const target = resolve(ROOT, jsonArg.slice('--json='.length));
  writeFileSync(target, JSON.stringify({ generatedAt: new Date().toISOString(), pages: results }, null, 2));
  console.error(`JSON written: ${relative(ROOT, target)} (${kb(statSync(target).size)})`);
}
if (STRICT && sevCount('high') > 0) process.exit(1);

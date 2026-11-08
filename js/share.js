// ---- open on a phone: the layout rides in the link (#D1…), shown as a QR code ----
// The part after # uses only QR alphanumeric characters (0-9 A-Z . - * /), which keeps the code small.
// Records are split by '/': the drawer first, then one per group — H or V, M when manual, then letter-tagged numbers.
// A tag that is left out takes the default normState would give it; a tagged empty ref means the wall, '*' a typed number.
const LINK_TAG = 'D1';
const LINK_HEAD = [['W', 'W'], ['D', 'D'], ['H', 'H'], ['T', 'defT'], ['G', 'gap'], ['S', 'stockLen'], ['K', 'kerf']];
const LINK_GROUP = [['N', 'count'], ['T', 't'], ['S', 's'], ['L', 'L'], ['A', 'a'], ['B', 'b'], ['X', 'aRef'], ['Y', 'bRef'],
  ['P', 'pos'], ['O', 'off'], ['R', 'posRef'], ['G', 'gap']];
const isRefKey = k => /Ref$/.test(k);

const linkNum = v => String(Math.round(v * 100) / 100).replace(/^(-?)0\./, '$1.');
const linkRef = r => (r === 'wall' ? '' : r === 'num' ? '*' : String(r).replace(/^i:(\d+):(\d+)$/, '$1.$2'));
const tagged = (pairs, o, def) => pairs.map(([tag, k]) => {
  const enc = isRefKey(k) ? linkRef : linkNum, v = enc(o[k]);
  return v === enc(def[k]) ? '' : tag + v;
}).join('');

function designLink() {
  const o = exportData(), d0 = normState({}), r = v => Number(linkNum(v));
  const groups = o.groups.map(g => {
    // the same fallbacks normGroup applies to a missing field, worked out from the values the link carries
    const A = r(g.orient === 'h' ? o.W : o.D), P = r(g.orient === 'h' ? o.D : o.W);
    const def = { count: 1, t: o.defT, s: 0, L: A, a: 0, b: P, aRef: r(g.a) <= EPS ? 'wall' : 'num', bRef: r(g.b) >= P - EPS ? 'wall' : 'num',
      pos: 0, off: g.pos, posRef: 'wall', gap: 0 };
    return (g.orient === 'h' ? 'H' : 'V') + (g.mode === 'manual' ? 'M' : '') + tagged(LINK_GROUP, g, def);
  });
  return LINK_TAG + [tagged(LINK_HEAD, o, d0), ...groups].join('/');
}

// the hash as an export-style object for importDesign; throws when it is not a readable layout
function readLink(hash) {
  const s = decodeURIComponent(hash.replace(/^#/, ''));
  if (!s.startsWith(LINK_TAG) || !/^[0-9A-Z.*\/-]*$/.test(s)) throw new Error('link');
  const fields = (rec, pairs, out) => {
    const parts = rec.match(/[A-Z][^A-Z]*/g) || [];
    if (parts.join('') !== rec) throw new Error('link');
    parts.forEach(p => {
      const e = pairs.find(([tag]) => tag === p[0]), v = p.slice(1);
      if (!e) throw new Error('link');
      out[e[1]] = isRefKey(e[1]) ? (v === '' ? 'wall' : v === '*' ? 'num' : v.replace(/^(\d+)\.(\d+)$/, 'i:$1:$2')) : v === '' ? undefined : Number(v);
    });
    return out;
  };
  const [head, ...recs] = s.slice(LINK_TAG.length).split('/');
  return fields(head, LINK_HEAD, {
    groups: recs.map(rec => {
      const m = /^([HV])(M?)(.*)$/.exec(rec);
      if (!m) throw new Error('link');
      return fields(m[3], LINK_GROUP, { orient: m[1].toLowerCase(), mode: m[2] ? 'manual' : 'even' });
    }),
  });
}

// a link opened on this page (also when only the hash changed, e.g. a second scan into an open tab)
function openLinkedDesign() {
  if (!/^#D\d/.test(location.hash)) return;
  let o = null;
  try { o = readLink(location.hash); } catch (_) { /* not a layout this version can read */ }
  try { history.replaceState(null, '', location.pathname + location.search); } catch (_) { /* framed page */ }
  if (!o) { toast(t('toast.linkBad')); return; }
  importDesign(o);
  toast(t('toast.linkOpened'));
}
window.addEventListener('hashchange', openLinkedDesign);

// the public page when this copy is not reachable from a phone (localhost, claude.ai)
function shareBase() {
  const local = /^(localhost|127\.0\.0\.1|\[::1\])$/.test(location.hostname);
  return !IN_CLAUDE && /^https?:$/.test(location.protocol) && !local ? location.origin + location.pathname : $('phoneBtn').dataset.url;
}
$('phoneBtn').addEventListener('click', () => {
  flushCommit();
  const url = shareBase() + '#' + designLink(), qr = qrSvg(url);
  openDlg(t('share.title'), t(qr ? 'share.hint' : 'share.tooBig'), url, false, qr && { svg: qr.svg, px: Math.min(440, Math.max(240, qr.modules * 5)) });
  if (qr) $('dlgQR').firstElementChild.setAttribute('aria-label', t('share.title'));
});

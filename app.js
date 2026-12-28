(function () {
  'use strict';

  // ───────── Verbindung zum Apps-Script-Backend ─────────
  const call = window.haushaltCall;

  // ───────── Zustand ─────────
  const S = {
    key: null,          // angezeigter Monat "2026-12"
    data: null,         // Antwort von apiGetState
    side: 'food',       // aktive Liste
    view: 'month',
    history: null,
    edit: null,         // {side,row,amount,text} beim Bearbeiten
    sheetSide: 'food',
    busy: 0,
    lastJson: '',
  };
  const $ = id => document.getElementById(id);
  const NAME = { food: 'Lebensmittel/Drogerie', fun: 'Freizeit' }; // nur Anzeige, im Sheet heißt es weiter "Lebensmittel"
  /** Übertrag, der nach einem Ausgleich noch offen ist. */
  const carryOpen = m => Math.round(((m.carry || 0) + (m.ausgleich ? m.ausgleich.amount : 0)) * 100) / 100;
  const eur = (n, dec = 2) => (n == null || isNaN(n)) ? '–' :
    n.toLocaleString('de-DE', { minimumFractionDigits: dec, maximumFractionDigits: dec });
  const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  // Breites Fenster = Desktop-Ansicht (gleiche Grenze wie im CSS)
  const WIDE = window.matchMedia('(min-width: 960px)');
  const pieVisible = () => (WIDE.matches && S.view !== 'history' && S.view !== 'wir') || $('pieModal').classList.contains('open');

  // ───────── Nutzeroberfläche ─────────
  // Weitere Designs liefert das Script (siehe eigenes). Die Wahl gilt je Gerät und liegt samt CSS lokal, damit sie schon beim Öffnen stimmt.
  const OBER = 'haushalt.oberflaeche', designCss = $('designCss');
  const HELL = window.matchMedia('(prefers-color-scheme: light)');
  let DESIGNS = [], design = null;
  function kopfFarbe() {
    const m = document.querySelector('meta[name="theme-color"]');
    if (m) m.content = getComputedStyle(document.documentElement).getPropertyValue('--kopf').trim();
  }
  /** d = { name, css, schrift, … } oder null für das dunkle Grunddesign */
  function zeigeDesign(d) {
    design = d; designCss.textContent = d ? d.css : '';
    if (d && d.schrift && !$('schrift')) document.head.appendChild(Object.assign(document.createElement('link'), { id: 'schrift', rel: 'stylesheet', href: d.schrift }));
    kopfFarbe();
  }
  /** Hat auf diesem Gerät schon jemand gewählt? Auch „Dunkel“ zählt (gespeichert als null). */
  const gewaehlt = () => { try { return localStorage.getItem(OBER) !== null; } catch (e) { return !!design; } };
  function waehleDesign(d) {
    try { localStorage.setItem(OBER, JSON.stringify(d)); } catch (e) { /* gesperrt: gilt bis zum Schließen */ }
    zeigeDesign(d); placePie();
  }
  try { const d = JSON.parse(localStorage.getItem(OBER)); if (d && d.css) zeigeDesign(d); } catch (e) { /* dunkel */ }
  if (HELL.addEventListener) HELL.addEventListener('change', kopfFarbe);

  function setSync(state) { $('sync').className = 'sync ' + state; }
  let toastT;
  function toast(msg, cls) { // cls: true = Fehler, 'saved' = grün, 'deleted' = rot
    const t = $('toast'), c = cls === true ? ' err' : cls ? ' ' + cls : '';
    t.textContent = msg; t.className = 'toast show' + c;
    clearTimeout(toastT); toastT = setTimeout(() => t.className = 'toast' + c, 2600);
  }
  function errMsg(e) { return (e && (e.message || e)) + ''; }
  /** Neuer Eintrag: kleine Animation, wenn das gewählte Design eine mitbringt (Aussehen und Dauer stehen dort). Mehr Geld = mehr Teile. */
  function effekt(betrag) {
    document.querySelectorAll('.effekt').forEach(x => x.remove());
    if (!design) return;
    const el = document.createElement('div'), ein = betrag < 0, w = Math.sqrt(Math.abs(betrag)), v = window.visualViewport;
    const n = ein ? Math.min(12, Math.round(4 + w / 2)) : Math.min(60, Math.round(3 + w * 2.4)), z = () => Math.random().toFixed(2);
    el.className = 'effekt ' + (ein ? 'ein' : 'aus'); el.setAttribute('aria-hidden', 'true');
    el.style.cssText = `--n:${n};--h:${Math.round(v ? v.height : innerHeight)}px;margin-top:${Math.round(v ? v.offsetTop : 0)}px`; // über der Tastatur
    el.innerHTML = '<b></b>' + Array.from({ length: n }, (_, i) => `<i style="--i:${i};--a:${z()};--b:${z()};--c:${z()}"></i>`).join('');
    el.addEventListener('animationend', ev => { if (ev.animationName === 'ende') el.remove(); });
    document.body.appendChild(el);
  }

  // ───────── Laden & Synchronisieren ─────────
  async function load(key, { silent } = {}) {
    if (!silent) setSync('busy');
    try {
      const d = await call('apiGetState', key || null);
      if (S.key && key && d.key !== S.key && silent) return; // Monat wurde inzwischen gewechselt
      applyState(d);
      setSync('ok');
    } catch (e) {
      setSync('err');
      if (!silent) toast(errMsg(e), true);
    }
  }

  function applyState(d) {
    const json = JSON.stringify(d);
    const changed = json !== S.lastJson;
    S.lastJson = json;
    S.data = d; S.key = d.key;
    if (d.eigen) eigenes(d.eigen);
    if (changed) renderMonth();
  }
  /** Namen, Logos und Symbole, die nur diesen Haushalt betreffen: kommen aus dem Script, damit der Code der App nichts verrät. */
  let eigenJson = '';
  function eigenes(e) {
    const j = JSON.stringify(e); if (j === eigenJson) return;
    if (!eigenJson) {
      BRANDS.splice(BRANDS.findIndex(b => !isDomain(b[1])), 0, ...e.marken.map(marke)); Object.assign(BRAND_COLORS, e.farben); Object.assign(LOGOS, e.logos);
      FIX_ART.splice(2, 0, ...e.symbole.map(x => ({ re: new RegExp(x.wort, 'i'), svg: x.svg, color: x.farben, flag: true })));
    }
    eigenJson = j; PERSONEN = e.personen;
    if (e.designs) {
      DESIGNS = e.designs;
      const neu = design && DESIGNS.find(d => d.name === design.name); // gewähltes Design auf den neuesten Stand bringen
      if (design && !(neu && neu.css === design.css)) waehleDesign(neu || null);
      else if (!gewaehlt()) { const d = DESIGNS.find(x => x.name === e.standard); if (d) waehleDesign(d); }
    }
    if (fixData) renderFix(fixData);
  }

  // Sheet → App: alle 20 s aktualisieren, solange die App sichtbar ist
  setInterval(() => { if (S.data && !document.hidden && !S.busy && !isSheetOpen() && !isSetOpen()) load(S.key, { silent: true }); }, 20000);
  document.addEventListener('visibilitychange', () => { if (S.data && !document.hidden && !S.busy) load(S.key, { silent: true }); });

  // ───────── Übersicht ─────────
  function renderMonth() {
    const d = S.data; if (!d) return;
    $('title').textContent = d.keyName;
    const idx = d.months.findIndex(m => m.key === d.key);
    const oldest = d.months.length ? d.months[d.months.length - 1].key : d.key;
    $('prev').disabled = d.key <= oldest;
    $('next').disabled = d.key >= d.nowKey;

    const m = d.month;
    $('budBtn').classList.toggle('hidden', !monthOk());
    $('noMonth').classList.toggle('hidden', !!(m && !m.unsupported));
    $('view-month').classList.toggle('no-data', !m || !!m.unsupported);
    if (!m || m.unsupported) {
      $('pieMini').classList.add('hidden');
      $('restTotal').innerHTML = '–';
      $('heroSub').innerHTML = offenHtml();
      $('card-food').innerHTML = cardHtml(NAME.food, null);
      $('card-fun').innerHTML = cardHtml('Freizeit', null);
      $('noMonth').textContent = !m
        ? 'Für ' + d.keyName.replace(' ', '\u00a0') + ' gibt es noch keinen Tab. Er wird beim ersten Eintrag automatisch angelegt – genau wie mit dem Pfeil im Sheet.'
        : 'Dieser Monat hat ein älteres Layout und kann in der App nur eingeschränkt angezeigt werden.';
      $('list').innerHTML = '';
      $('listCount').textContent = '';
      return;
    }

    const rt = m.restTotal;
    $('restTotal').innerHTML = `<span class="${rt < 0 ? 'neg' : ''}">${eur(rt)}</span><small>€</small>`;
    const subs = [];
    if (d.key === d.nowKey) subs.push(`${d.daysLeft} ${d.daysLeft === 1 ? 'Tag' : 'Tage'} übrig`);
    $('heroSub').innerHTML = subs.map(esc).map(s => `<span>${s}</span>`).join('') +
      carryHtml(m) + offenHtml();

    $('card-food').innerHTML = cardHtml(NAME.food, m.food, carryOpen(m));
    $('card-fun').innerHTML = cardHtml('Freizeit', m.fun, 0);
    $('card-food').classList.toggle('active', S.side === 'food');
    $('card-fun').classList.toggle('active', S.side === 'fun');
    renderPieMini();
    if (S.view === 'month') {
      if (WIDE.matches && pieSide !== S.side) { pieSide = S.side; pieOpenKey = null; }
      if (pieVisible()) renderPieBig();
    }
    renderList();
  }

  function carryHtml(m) {
    if (!m.carry) return '';
    const o = carryOpen(m);
    // Minus bleibt stehen, daneben was davon ausgeglichen ist
    const aus = m.ausgleich ? ` <b class="carry plus num">✓\u00a0${Math.abs(o) < 0.005 ? 'ausgeglichen' : eur(m.ausgleich.amount) + '\u00a0€ ausgeglichen'}</b>` : '';
    if (m.carry < 0) return `<span class="uebertrag"><span>Übertrag Vormonat</span><span class="nb">${o < -0.004 && monthOk()
      ? `<button type="button" class="carry num minus" aria-label="Übertrag ${eur(m.carry)} € ausgleichen">${eur(m.carry)}\u00a0€<svg width="9" height="9" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3.500" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 5l7 7-7 7"/></svg></button>`
      : `<b class="carry num minus">${eur(m.carry)}\u00a0€</b>`}${aus}</span></span>`;
    return `<span>Übertrag Vormonat <b class="carry num ${o < 0 ? 'minus' : 'plus'}">${o > 0 ? '+' : ''}${eur(o)}\u00a0€</b></span>`;
  }

  // ───────── Privater Anteil: offene Beträge ─────────
  /** Noch nicht überwiesene Anteile, einer je Einkauf: {e: Eintrag, name, amount}. Mit wer nur die dieser Person. */
  const gleich = (a, b) => a.trim().toLowerCase() === b.trim().toLowerCase();
  function offene(wer) {
    const l = [];
    ((S.data && S.data.offen) || []).forEach(e => e.privat.filter(x => !x.paid && (!wer || gleich(x.name, wer))).forEach(x => {
      const da = l.find(y => y.e === e && gleich(y.name, x.name));
      if (da) da.amount += x.amount; else l.push({ e, name: x.name, amount: x.amount });
    }));
    return l;
  }
  const summe = l => l.reduce((s, x) => s + x.amount, 0);
  /** Je Person ein eigener Knopf. */
  function offenHtml() {
    const namen = offene().map(x => x.name).filter((n, i, a) => a.findIndex(m => gleich(m, n)) === i);
    return namen.length ? `<span class="offen-zeile"><span>Noch offen</span>${namen.map(n => `<button type="button" class="offen-btn num nb" data-wer="${esc(n)}">${esc(n)} ${eur(summe(offene(n)))}\u00a0€</button>`).join('')}</span>` : '';
  }
  const brutto = e => Math.round((e.amount + (e.privat || []).reduce((s, x) => s + x.amount, 0)) * 100) / 100;
  /** Kleine Zeile unter dem Eintrag: ganzer Einkauf und wer davon was zahlt. */
  function privHtml(e) {
    if (!e.privat || !e.privat.length) return '';
    return `<small class="num"><span class="nb">von ${eur(brutto(e))}\u00a0€</span> ` + e.privat.map(x =>
      `<span class="nb${x.paid ? '' : ' offen'}">${x.paid ? '✓\u00a0' : ''}${esc(x.name)} ${eur(x.amount)}\u00a0€${x.paid ? '' : ' offen'}</span>`).join(' ') + '</small>';
  }

  function cardHtml(title, side, carry) {
    if (!side) return `<div class="t"><i></i>${title}</div><div class="v num">–</div><div class="of">&nbsp;</div><div class="bar"><b style="width:0"></b></div>`;
    const budget = (side.budget || 0) + (carry || 0);
    const pct = budget > 0 ? Math.min(100, Math.max(0, side.spent / budget * 100)) : 0;
    const over = side.rest != null && side.rest < 0;
    return `<div class="t"><i></i>${title}</div>
      <div class="v num ${over ? 'neg' : ''}">${eur(side.rest)}\u00a0€</div>
      <div class="of num"><span class="nb">${eur(side.spent, 0)} von ${eur(budget, 0)}\u00a0€</span> ausgegeben</div>${carry ? `<div class="of num her"><span class="nb">${eur(side.budget, 0)}\u00a0€ ${carry < 0 ? '−' : '+'} ${eur(Math.abs(Math.round(budget) - Math.round(side.budget)), 0)}\u00a0€</span> Übertrag</div>` : ''}
      <div class="bar"><b class="${over ? 'over' : ''}" style="width:${over ? 100 : pct}%"></b></div>`;
  }

  const WAAGE = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.900" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3.500v17M7.500 20.500h9M4.500 6.500h15M5.500 6.500l-3 7.500h6zM18.500 6.500l-3 7.500h6zM2.500 14a3 3 0 0 0 6 0M15.500 14a3 3 0 0 0 6 0"/></svg>';
  /** Ausgleich des Vormonats als grüne Zeile. Er ist keine Ausgabe, zählt also nicht in Diagramm und Verlauf. */
  function ausHtml(m) {
    const a = m.ausgleich; if (!a) return '';
    return `<div class="row aus"><div class="fg"${monthOk() ? ' data-aus' : ''}><div class="dot">${WAAGE}</div>
      <div class="txt">Ausgleich<small><span class="nb">Übertrag Vormonat</span>${a.text ? `<span class="nb">${esc(a.text)}</span>` : ''}</small></div>
      <div class="amt num">+${eur(a.amount)}\u00a0€</div></div></div>`;
  }

  function renderList() {
    const m = S.data && S.data.month; if (!m || m.unsupported) return;
    const side = m[S.side];
    const cls = S.side;
    $('listTitle').textContent = NAME[S.side];
    $('listCount').textContent = side.entries.length + (side.entries.length === 1 ? ' Eintrag' : ' Einträge');
    const aus = S.side === 'food' ? ausHtml(m) : '';
    if (!side.entries.length) {
      $('list').innerHTML = aus + `<div class="empty-state">Noch keine Ausgaben.<br>Tippe auf <b>+</b>, um eine hinzuzufügen.</div>`;
      return;
    }
    const rows = side.entries; // Reihenfolge wie im Sheet: neueste oben
    $('list').innerHTML = aus + rows.map(e => `
      <div class="row ${cls}${e.pending ? ' pending' : ''}" data-row="${e.row}">
        <button class="del" data-del="${e.row}">Löschen</button>
        <div class="fg" data-edit="${e.row}">
          ${dotHtml(e.text)}
          <div class="txt ${e.text ? '' : 'empty'}">${esc(anzeige(e.text, S.side) || 'ohne Beschreibung')}${privHtml(e)}</div>
          <div class="amt num ${e.amount < 0 ? 'minus' : ''}">${eur(e.amount)}\u00a0€</div>
        </div>
      </div>`).join('');
    bindSwipes();
  }

  // ───────── Kuchendiagramm: Ausgaben nach Geschäft / Aktion ─────────
  // Gleiche Märkte werden zusammengezählt (bei bekannten Logos auch "Rewe City" + "Rewe").
  // Rückerstattungen mindern die Summe des Marktes, wie in der QUERY-Formel im Sheet.
  // [Hauptfarbe, Zweitfarbe] aus den Logos; sehr dunkle Töne sind für den dunklen Grund aufgehellt
  const BRAND_COLORS = {
    'rewe.de': ['#d3122e', '#ffffff'], 'penny.de': ['#cd1414', '#ffcc00'], 'aldi-sued.de': ['#54c8f5', '#2f6fc4'],
    'lidl.de': ['#ffe500', '#0c5bbd'], 'netto-online.de': ['#ffe000', '#e3120b'], 'edeka.de': ['#1766a0', '#fce40c'],
    'kaufland.de': ['#e10915', '#ffffff'], 'norma-online.de': ['#e2140c', '#ff8a00'], 'metro.de': ['#1f55ad', '#ffe60a'],
    'hit.de': ['#e2001a', '#2b4a9b'], 'tedi.com': ['#1784c4', '#ffe400'], 'globetrotter.de': ['#17441f', '#a9c7ae'],
    'globus.de': ['#17843a', '#8fd3a3'], 'tegut.com': ['#fc6620', '#ffffff'], 'alnatura.de': ['#b0c83a', '#6c8424'],
    'denns-biomarkt.de': ['#b9cc0c', '#4d5608'], 'dm.de': ['#2c4bb0', '#e4131b'], 'rossmann.de': ['#c01530', '#f3a9b5'],
    'mueller.de': ['#fc6420', '#2b2b2b'], 'ikea.com': ['#0f5fae', '#fcdc0c'], 'obi.de': ['#fc6c0c', '#ffffff'],
    'toom.de': ['#0f8f42', '#d5121c'], 'bauhaus.info': ['#e41c24', '#2b2b2b'], 'hornbach.de': ['#fc9c24', '#cc0c84'],
    'decathlon.de': ['#3c46c8', '#ffffff'], 'lieferando.de': ['#fc840c', '#ffffff'], 'wolt.com': ['#0cb8e8', '#0c84e4'],
    'uber.com': ['#e8e8ea', '#8a8a90'], 'amazon.de': ['#fc6c0c', '#ffd9bd'],
    'tchibo.de': ['#c39c63', '#7a5a2c'], 'action.com': ['#2a3fb5', '#6cb4e4'],
    '🥐': ['#c98a4b', '#f0c48c'], '☕': ['#8d5f42', '#d9b79a'], '💊': ['#3fb8a5', '#ffffff'], '✉️': ['#b9bec8', '#8a909c'],
    '🎬': ['#7f8794', '#e5e7eb'], '🍽️': ['#b98ae0', '#e2ccf5'], '🍕': ['#e8773a', '#f7d06b'], '🍦': ['#f3a9c8', '#fbe3ee'],
    '⛽': ['#5e9e6e', '#b7dcc1'],
  };
  const PLAIN_COLORS = [['#a78bfa', '#d6c9fd'], ['#f472b6', '#fbc4de'], ['#2dd4bf', '#a5efe5'], ['#94a3b8', '#d3dbe6'],
    ['#c4a78a', '#e8d9c9'], ['#86b6f6', '#cfe2fc'], ['#d98cb3', '#f1cfe0']];
  const proper = t => String(t || '').trim().toLowerCase().replace(/(^|[^\p{L}'’])(\p{L})/gu, (m, a, b) => a + b.toUpperCase());
  function shopLabel(text) {
    const k = proper(text) || 'Ohne Beschreibung';
    return /^(dm|obi|ikea|hit)$/i.test(k) ? k.toUpperCase() : k;
  }
  /** Anzeigename: Märkte überall gleich geschrieben, egal wie sie eingetippt wurden. Im Sheet bleibt die Eingabe stehen. */
  const anzeige = (text, side) => side === 'food' && String(text || '').trim() ? shopLabel(text) : text;
  function pieData(side) {
    if (side === 'fix') return fixPie();
    const m = S.data && S.data.month; if (!m || m.unsupported) return [];
    const groups = new Map();
    m[side].entries.forEach(e => {
      if (typeof e.amount !== 'number' || isNaN(e.amount)) return;
      const label = shopLabel(e.text), brand = brandOf(e.text);
      const key = brand && isDomain(brand) ? brand : label;
      const g = groups.get(key) || { key, label, brand, value: 0, entries: [] };
      if (label.length < g.label.length) g.label = label;
      g.value += e.amount; g.entries.push(e);
      groups.set(key, g);
    });
    const rows = [...groups.values()].filter(g => g.value > 0.004).sort((a, b) => b.value - a.value);
    let plain = 0;
    rows.forEach(r => r.color = BRAND_COLORS[r.brand] || PLAIN_COLORS[plain++ % PLAIN_COLORS.length]);
    return rows;
  }
  /** Ring aus Segmenten: innen Hauptfarbe, außen schmaler Rand in der Zweitfarbe. */
  function donutSvg(rows, size, width, gap, rim) {
    const c = size / 2, total = rows.reduce((s, x) => s + x.value, 0);
    const rMain = c - rim - (width - rim) / 2, rRim = c - rim / 2;
    const pt = (r, a) => `${(c + r * Math.sin(a)).toFixed(2)} ${(c - r * Math.cos(a)).toFixed(2)}`;
    const arc = (r, a0, a1) => `M${pt(r, a0)}A${r} ${r} 0 ${a1 - a0 > Math.PI ? 1 : 0} 1 ${pt(r, a1)}`;
    let at = 0, svg = `<svg width="${size}" height="${size}" viewBox="0 0 ${size} ${size}" aria-hidden="true">`;
    rows.forEach((x, i) => {
      const len = x.value / total * 2 * Math.PI;
      const g = rows.length > 1 ? Math.min(gap / rMain, len * 0.4) : 0.0005;
      const a0 = at + g / 2, a1 = at + len - g / 2;
      x.mid = at + len / 2; x.arc = len * rMain;
      svg += `<g class="seg-g" data-i="${i}" fill="none"><path d="${arc(rMain, a0, a1)}" stroke="${x.color[0]}" stroke-width="${width - rim + 0.6}"/>` +
        `<path d="${arc(rRim, a0, a1)}" stroke="${x.color[1]}" stroke-width="${rim}"/></g>`;
      at += len;
    });
    return svg + '</svg>';
  }
  function renderPieMini() {
    const rows = pieData(S.side);
    const el = $('pieMini');
    el.classList.toggle('hidden', !rows.length);
    if (rows.length) el.innerHTML = donutSvg(rows, 76, 14, 2.5, 3);
  }

  let pieSide = 'food', pieRows = [], pieTotal = 0, pieOpenKey = null, pieHl = -1;
  /** Ring so groß, wie der Bildschirm es zulässt – darunter bleibt Platz für die ersten Listenzeilen. */
  function pieGeometry() {
    let size;
    if (WIDE.matches) {
      const w = $('pieBody').clientWidth - 40, split = w >= 580; // breit genug: Liste neben dem Ring
      $('pieBody').classList.toggle('split', split);
      size = Math.round(split ? Math.min(w * 0.5, 380) : Math.min(w, 340));
    } else size = Math.round(Math.max(220, Math.min(document.querySelector('.pie-box').clientWidth - 40, window.innerHeight * 0.56, 420)));
    const width = Math.round(size * 0.165), rim = Math.round(size * 0.022);
    return { size, width, rim, r: size / 2 - rim - (width - rim) / 2 };
  }
  function badgeHtml(x, i, g) {
    const d = Math.round(Math.min(g.width * 0.68, x.arc - 4)); // Logo schrumpft mit dem Segment
    if (d < 13) return '';
    const dx = (g.r * Math.sin(x.mid)).toFixed(1), dy = (-g.r * Math.cos(x.mid)).toFixed(1); // Abstand zur Ringmitte
    const pos = `width:${d}px;height:${d}px;font-size:${Math.round(d * 0.5)}px;--dx:${dx}px;--dy:${dy}px;` +
      `left:calc(50% + ${dx}px);top:calc(50% + ${dy}px)`;
    const letter = esc(x.label.charAt(0));
    if (x.art) return `<div class="badge fic${x.art.flag ? ' flag' : ''}" data-i="${i}" style="${pos};--c:${x.color[0]}">${x.art.svg}</div>`;
    const inner = x.brand && isDomain(x.brand)
      ? `<img src="${logoUrl(x.brand)}" alt="" data-l="${letter}">`
      : x.brand || letter;
    return `<div class="badge" data-i="${i}" style="${pos}">${inner}</div>`;
  }

  function renderPieBig() {
    pieRows = pieData(pieSide); pieTotal = pieRows.reduce((s, x) => s + x.value, 0); pieHl = -1;
    const open = pieOpenKey == null ? null : pieRows.find(x => x.key === pieOpenKey);
    if (!open) pieOpenKey = null;
    const wide = WIDE.matches; // am Desktop bleibt der Ring neben den Ausgaben eines Markts stehen
    $('pieLegend').classList.toggle('hidden', !!open);
    const fix = pieSide === 'fix';
    ['pieSeg', 'pieBig'].forEach(id => $(id).classList.toggle('hidden', !!open && !wide));
    if (fix) $('pieSeg').classList.add('hidden');
    $('pieBody').classList.toggle('none', !pieRows.length);
    ['pieBack', 'pieDetail'].forEach(id => $(id).classList.toggle('hidden', !open));
    $('pieTitle').textContent = wide ? (open ? 'Alle anzeigen' : fix ? 'Wohin das Geld fließt' : pieSide === 'food' ? 'Nach Geschäft' : 'Nach Aktion') : fix ? 'Wohin das Geld fließt' : S.data ? S.data.keyName : '';
    if (open) { renderPieDetail(open); if (!wide) return; }

    $('pieSeg').querySelectorAll('button').forEach(b => b.classList.toggle('on', b.dataset.side === pieSide));
    $('pieBig').classList.remove('has-hl');
    $('pieBig').classList.toggle('hidden', !pieRows.length);
    const g = pieGeometry();
    $('pieBig').style.width = $('pieBig').style.height = g.size + 'px';
    $('pieBig').innerHTML = donutSvg(pieRows, g.size, g.width, 3, g.rim) + pieRows.map((x, i) => badgeHtml(x, i, g)).join('') +
      '<div class="center"><b class="num" id="pieSum"></b><span id="pieCap"></span><small class="num" id="piePct"></small></div>';
    pieCenter();
    $('pieLegend').innerHTML = pieRows.length ? pieRows.map((x, i) => `
      <button type="button" class="legend-row" data-i="${i}">
        <span class="tone" style="background:linear-gradient(90deg,${x.color[0]} 60%,${x.color[1]} 60%)"></span>
        ${x.art ? fixDot(x.label) : dotHtml(x.label)}
        <span class="l">${esc(x.label)}<small class="num">${Math.round(x.value / pieTotal * 100)}\u00a0%</small></span>
        <span class="a num">${eur(x.value)}\u00a0€</span>
        <svg class="chev" ${x.entries.length ? '' : 'style="visibility:hidden" '}width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><path d="M9 18l6-6-6-6"/></svg>
      </button>`).join('')
      : '<div class="empty-state">Noch keine Ausgaben</div>';
    pieHighlight(pieIdle());
  }
  /** Was ohne Mauszeiger hervorgehoben bleibt: am Desktop der geöffnete Markt, sonst nichts. */
  const pieIdle = () => WIDE.matches && pieOpenKey != null ? pieRows.findIndex(x => x.key === pieOpenKey) : -1;
  function renderPieDetail(x) {
    const n = x.entries.length, dot = x.art ? fixDot : dotHtml, was = x.art ? 'Posten' : n === 1 ? 'Ausgabe' : 'Ausgaben';
    $('pieDetail').innerHTML = `
      <div class="shop-head">${dot(x.label)}
        <div class="n">${esc(x.label)}</div>
        <div class="s num">${eur(x.value)}\u00a0€</div>
        <div class="m"><span class="nb">${n} ${was}</span> · <span class="nb">${Math.round(x.value / pieTotal * 100)}\u00a0%</span></div></div>` +
      x.entries.map(e => `
        <div class="entry-row">${dot(e.text)}
          <span class="l">${esc(anzeige(e.text, pieSide) || 'ohne Beschreibung')}${privHtml(e)}</span>
          <span class="a num ${e.amount < 0 ? 'minus' : ''}">${eur(e.amount)}\u00a0€</span></div>`).join('');
  }
  function pieCenter() {
    const x = pieRows[pieHl];
    $('pieSum').textContent = eur(x ? x.value : pieTotal, x ? 2 : 0) + '\u00a0€';
    $('pieCap').textContent = x ? x.label : pieSide === 'fix' ? 'pro Monat' : NAME[pieSide];
    $('piePct').textContent = x ? Math.round(x.value / pieTotal * 100) + '\u00a0%' : '';
  }
  /** Hebt Segment i und die passende Listenzeile gemeinsam hervor; -1 = nichts. */
  function pieHighlight(i) {
    if (i === pieHl || !$('pieSum')) return;
    pieHl = i;
    $('pieBig').classList.toggle('has-hl', i >= 0);
    document.querySelectorAll('#pieBig [data-i], #pieLegend [data-i]').forEach(el => el.classList.toggle('hl', Number(el.dataset.i) === i));
    pieCenter();
  }
  const pieIndex = el => { const t = el && el.closest && el.closest('#pieBig [data-i], #pieLegend [data-i]'); return t ? Number(t.dataset.i) : -1; };
  function openPieGroup(key) {
    pieOpenKey = key; renderPieBig(); document.querySelector('.pie-box').scrollTop = 0;
  }
  function closePie() {
    $('pieModal').classList.remove('open'); document.body.classList.remove('pie-open'); pieOpenKey = null;
  }

  ['pieBig', 'pieLegend'].forEach(id => {
    const el = $(id);
    // Maus: Überfahren. Finger: Berühren, im Ring auch Darüberstreichen.
    el.addEventListener('pointerover', ev => { if (ev.pointerType !== 'mouse') return; const i = pieIndex(ev.target); pieHighlight(i < 0 ? pieIdle() : i); });
    el.addEventListener('pointerleave', () => pieHighlight(pieIdle()));
    el.addEventListener('pointerdown', ev => pieHighlight(pieIndex(ev.target)));
    ['pointerup', 'pointercancel'].forEach(t => el.addEventListener(t, ev => { if (ev.pointerType !== 'mouse') pieHighlight(pieIdle()); }));
    el.addEventListener('click', ev => { const x = pieRows[pieIndex(ev.target)]; if (x && x.entries.length) openPieGroup(WIDE.matches && x.key === pieOpenKey ? null : x.key); });
  });
  $('pieBig').addEventListener('pointermove', ev => {
    if (ev.pointerType !== 'mouse') pieHighlight(pieIndex(document.elementFromPoint(ev.clientX, ev.clientY)));
  });
  $('pieLegend').addEventListener('focusin', ev => { if (ev.target.matches(':focus-visible')) pieHighlight(pieIndex(ev.target)); });
  $('pieLegend').addEventListener('focusout', () => pieHighlight(pieIdle()));

  $('pieMini').addEventListener('click', () => {
    pieSide = S.side; pieOpenKey = null; renderPieBig(); document.querySelector('.pie-box').scrollTop = 0;
    $('pieModal').classList.add('open'); document.body.classList.add('pie-open');
  });
  $('pieSeg').addEventListener('click', ev => {
    const b = ev.target.closest('button'); if (!b) return; pieSide = b.dataset.side; renderPieBig();
  });
  $('pieBack').addEventListener('click', () => openPieGroup(null));
  $('pieClose').addEventListener('click', closePie);
  document.addEventListener('keydown', ev => {
    if (ev.key !== 'Escape') return;
    if (monthMenuOpen()) { monthMenu(false); return $('titleBtn').focus(); }
    if (isSetOpen()) return closeSet();
    if (isSheetOpen()) return closeSheet();
    if (!pieVisible()) return;
    if (pieOpenKey != null) openPieGroup(null); else if (!WIDE.matches) closePie();
  });
  window.addEventListener('resize', () => { if (S.data && pieVisible() && (WIDE.matches || pieOpenKey == null)) renderPieBig(); });

  /** Diagramm am Desktop fest in die Übersicht hängen, am Handy als Vollbild-Fenster. */
  function slotPie() {
    const fix = S.view === 'fix';
    closePie(); pieSide = fix ? 'fix' : S.side;
    const modal = $('pieModal'), box = modal.querySelector('.pie-box');
    if (WIDE.matches) $(fix ? 'fixSlot' : 'pieSlot').appendChild(modal); else document.body.insertBefore(modal, $('toast'));
    $('pieBody').classList.remove('split');
    box.setAttribute('role', WIDE.matches ? 'region' : 'dialog');
    if (WIDE.matches) box.removeAttribute('aria-modal'); else box.setAttribute('aria-modal', 'true');
    if (fix && fixData && pieVisible()) renderPieBig();
  }
  function placePie() {
    slotPie();
    if (S.data) renderMonth();
    if (S.history) renderHistory();
  }
  WIDE.addEventListener ? WIDE.addEventListener('change', placePie) : WIDE.addListener(placePie);

  // ───────── Logos der Geschäfte ─────────
  // Logo = Favicon der Website des Geschäfts; ohne Treffer bleibt der Anfangsbuchstabe.
  const marke = ([k, v]) => [new RegExp('(^|[^a-zäöüß])' + k + '($|[^a-zäöüß])', 'i'), v];
  const BRANDS = [
    ['rewe', 'rewe.de'], ['aldi', 'aldi-sued.de'], ['lidl', 'lidl.de'], ['penny', 'penny.de'],
    ['netto', 'netto-online.de'], ['edeka', 'edeka.de'], ['kaufland', 'kaufland.de'], ['norma', 'norma-online.de'],
    ['metro', 'metro.de'], ['globus', 'globus.de'], ['hit', 'hit.de'], ['tedi', 'tedi.com'], ['globetrotter', 'globetrotter.de'], ['tegut', 'tegut.com'], ['alnatura', 'alnatura.de'],
    ['denns', 'denns-biomarkt.de'], ['dm', 'dm.de'], ['rossmann', 'rossmann.de'], ['müller', 'mueller.de'],
    ['ikea', 'ikea.com'], ['obi', 'obi.de'], ['toom', 'toom.de'], ['bauhaus', 'bauhaus.info'], ['hornbach', 'hornbach.de'],
    ['decathlon', 'decathlon.de'], ['lieferando', 'lieferando.de'], ['wolt', 'wolt.com'], ['uber', 'uber.com'],
    ['huk', 'huk.de'], ['allianz', 'allianz.de'], ['ergo', 'ergo.de'], ['axa', 'axa.de'], ['devk', 'devk.de'],
    ['netflix', 'netflix.com'], ['spotify', 'spotify.com'], ['disney', 'disneyplus.com'],
    ['amazon', 'amazon.de'], ['tchibo', 'tchibo.de'], ['action', 'action.com'],
    ['bäcker', '🥐'], ['baecker', '🥐'], ['bäckerei', '🥐'], ['kaffee', '☕'], ['café', '☕'], ['cafe', '☕'],
    ['apotheke', '💊'], ['porto', '✉️'], ['post', '✉️'], ['kino', '🎬'],
    ['restaurant', '🍽️'], ['pizza', '🍕'], ['eis', '🍦'], ['tanken', '⛽'], ['tankstelle', '⛽'],
  ].map(marke);
  // Allgemeine Wörter ohne eigenes Logo. Zusammengesetztes zählt nach dem Ende: „Apfelsaft“ → saft
  const WORTE = new Map(`
    🎄 weihnachtsbaum tannenbaum christbaum weihnachten weihnachtsmarkt weihnachtsdeko adventskranz
    🎅 nikolaus wichteln
    🎁 geschenk geschenke mitbringsel gutschein gutscheine
    🎂 geburtstag torte
    🎉 feier party silvester jubiläum
    🎆 feuerwerk böller raketen
    🐣 ostern osterdeko ostereier
    🎃 halloween kürbis kürbisse
    🎭 karneval fasching kostüm theater oper musical kabarett comedy
    💍 hochzeit schmuck ring ringe kette ohrringe
    💐 blumen blume blumenstrauß strauß
    🌹 rosen rose
    🌷 tulpen holland
    🌱 pflanze pflanzen blumenerde erde samen garten gärtnerei gartencenter
    🍷 glühwein glühpunsch punsch wein rotwein weißwein weinhandlung
    🥂 sekt prosecco champagner
    🍺 bier radler pils weizen biergarten brauhaus brauerei kneipe
    🍹 cocktail cocktails aperol bar
    🥃 whisky whiskey rum gin schnaps likör
    🥤 getränke getränk cola limo limonade saft säfte energydrink getränkemarkt schorle
    💧 wasser mineralwasser sprudel
    🥛 milch sahne hafermilch sojamilch soja barista joghurt quark skyr
    ☕ espresso cappuccino bohnen kaffeebohnen mccafe siebträger
    🍵 tee kräutertee
    🍞 brot toast sauerteig
    🥐 croissant brötchen zimtschnecke zimtschnecken gebäck teilchen
    🥨 brezel brezeln laugenstange
    🍰 kuchen konditorei gebäckstück
    🍪 kekse keks plätzchen
    🍩 donut donuts berliner krapfen
    🧇 waffel waffeln poffertjes
    🥞 pfannkuchen crêpe crêpes crepe crepes
    🌾 mehl getreide haferflocken müsli
    🧀 käse käsetheke
    🧈 butter margarine
    🥚 eier
    🥩 fleisch metzger metzgerei steak rind hackfleisch
    🥓 speck schinken salami
    🌭 wurst würstchen bratwurst currywurst hotdog
    🍗 hähnchen huhn geflügel
    🐟 fisch lachs forelle thunfisch
    🍤 garnelen meeresfrüchte
    🥦 gemüse brokkoli
    🥬 salat bioladen biomarkt
    🥕 möhren karotten
    🥔 kartoffeln kartoffel
    🍅 tomaten tomate
    🧅 zwiebeln
    🧄 knoblauch
    🍄 pilze champignons
    🌽 mais
    🥑 avocado avocados
    🍎 obst apfel äpfel früchte
    🍌 bananen banane
    🍓 erdbeeren beeren
    🍋 zitronen zitrone
    🍊 orangen mandarinen
    🥜 nüsse erdnüsse mandeln
    🌶️ gewürz gewürze pfeffer chili
    🧂 salz
    🍯 honig marmelade aufstrich
    🫒 olivenöl oliven öl
    🍚 reis
    🍝 nudeln pasta spaghetti italiener
    🍜 ramen nudelsuppe thailänder thai vietnamese vietnamesisch
    🥢 asiamarkt asiashop asialaden chinese chinesisch asiate
    🍣 sushi japaner
    🥙 döner falafel gyros
    🌮 taco tacos burrito mexikaner
    🍔 burger mcdonalds burgerking
    🍟 pommes imbiss frittenbude
    🥪 sandwich snack snacks verpflegung
    🥗 bowl bowls
    🍲 suppe eintopf
    🍽️ essen mittag mittagessen abendessen frühstück brunch kantine mensa
    🍦 eisdiele
    🍫 schokolade süßigkeiten snickers süßes
    🍬 bonbons gummibärchen haribo
    🍿 popcorn film filme kinokarten
    🛒 supermarkt einkauf lebensmittel wocheneinkauf discounter kiosk späti
    🧑‍🌾 wochenmarkt hofladen bauernhof
    🎟️ tickets ticket eintritt eintrittskarte eintrittskarten
    🎵 konzert konzerte musik vinyl schallplatte
    🎪 festival kirmes zirkus jahrmarkt
    🏛️ museum ausstellung galerie
    🦁 zoo tierpark
    🎢 freizeitpark
    🎳 bowling kegeln
    🎱 billard
    ⛳ minigolf golf
    🏎️ kart kartbahn
    🔐 escape escaperoom
    🎲 spiel spiele brettspiel brettspiele gesellschaftsspiel
    🎮 playstation nintendo xbox steam videospiel
    🧩 puzzle
    📚 buch bücher buchhandlung thalia
    📰 zeitung zeitschrift magazin
    📅 kalender adventskalender
    📷 polaroid kamera foto fotos fotobuch
    🖼️ bilderrahmen bild poster
    🏖️ urlaub strand reise
    ⛺ camping campingplatz zelt campingkocher gaskartusche
    🥾 wandern wanderung wanderschuhe
    🏔️ berge skigebiet
    ⛷️ ski skifahren skipass
    🏨 hotel übernachtung hostel ferienwohnung airbnb unterkunft
    ✈️ flug flüge flughafen koffer
    🚆 bahn zug zugticket bahnticket deutschlandticket regio
    🚌 bus busticket
    🚕 taxi
    ⛴️ fähre schiff
    🅿️ parken parkticket parkhaus parkplatz parkgebühr
    ⛽ esso aral shell benzin diesel sprit
    🚗 auto werkstatt reifen autowäsche mietwagen
    🛣️ maut vignette
    🚲 fahrrad rad rennrad bike fahrradladen fahrradschlauch
    🏃 laufen laufschuhe marathon startgebühr
    💪 protein proteinpulver fitness fitnessstudio gym
    🏊 schwimmbad schwimmen freibad hallenbad
    🧖 sauna therme wellness massage
    🧗 klettern boulderhalle bouldern
    ⚽ fußball stadion
    💊 medikamente medikament tabletten docmorris vitamine
    🩺 arzt arztbesuch praxis
    🦷 zahnarzt zahnbürste zahnpasta
    👓 brille optiker kontaktlinsen
    🩹 pflaster verband rettungsdecken
    💇 friseur frisör haarschnitt
    💄 kosmetik schminke makeup parfüm
    🧼 seife duschgel shampoo
    🚿 dusche
    🧻 klopapier toilettenpapier küchenrolle taschentücher
    🧴 creme sonnencreme
    🧽 putzmittel spülmittel schwamm putzen
    🧺 reinigung wäsche waschmittel waschsalon
    👕 kleidung klamotten shirt tshirt pullover hemd
    👖 hose jeans hosen
    👗 kleid
    🧥 jacke mantel
    👟 schuhe sneaker schuh
    🧦 socken unterwäsche
    🧣 schal mütze handschuhe
    👜 tasche handtasche rucksack
    ⌚ uhr armbanduhr
    🛋️ möbel sofa sessel
    🛏️ bett bettwäsche matratze kissen
    🪑 stuhl stühle tisch
    💡 lampe lampen glühbirne glühbirnen
    🕯️ kerze kerzen
    🧸 spielzeug kuscheltier
    🔪 messer brettchen schneidebrett
    🍳 pfanne topf küche küchenutensilien geschirr
    🥡 dose dosen brotdose lieferservice
    🧊 kühlschrank gefrierschrank
    🔨 werkzeug baumarkt renovierung hammer schrauben
    🎨 farbe malen bastelbedarf basteln
    🔋 batterien batterie akku
    🔌 kabel ladekabel adapter elektronik saturn mediamarkt
    💻 laptop computer software
    📱 handy handyhülle smartphone handyvertrag
    🖨️ drucker druckerpatronen copyshop
    ✏️ schreibwaren stifte papier
    📦 paket versand dhl hermes
    🔑 schlüssel schlüsseldienst
    🏠 miete
    ⚡ strom
    🔥 gas heizung grillkohle kohle
    🔧 reparatur ersatzteil ersatzteile
    🐶 hund hundefutter
    🐱 katze katzenfutter
    🐾 tierarzt tierfutter fressnapf
    👶 baby windeln
    ❤️ spende
    🎓 studium kurs seminar`.trim().split('\n').flatMap(z => { const [s, ...w] = z.trim().split(' '); return w.map(x => [x, s]); }));
  function wortSymbol(t) {
    const w = t.match(/[a-zà-ÿ]+/g) || [];
    for (const x of w) if (WORTE.has(x)) return WORTE.get(x);
    for (const x of w) for (let i = 3; i <= x.length - 4; i++) if (WORTE.has(x.slice(i))) return WORTE.get(x.slice(i));
    return null;
  }
  function brandOf(text) {
    const t = String(text || '').toLowerCase();
    for (const [re, v] of BRANDS) if (re.test(t)) return v;
    return wortSymbol(t);
  }
  const isDomain = v => /\./.test(v) && !/[^\x00-\x7f]/.test(v);
  // Fest eingebaute Logos, alle anderen kommen von Google
  const LOGOS = {
    'aldi-sued.de': 'data:image/webp;base64,UklGRvgNAABXRUJQVlA4WAoAAAAQAAAAggAAnwAAQUxQSHEAAAABcBhJktNsQUwUkUE8PjSbAMgcuxHcyesjgkDSxvMaC4AMZTOR8jhyakpkyFHv8ry9Ro5KMrpFkyoUNzvleafdilEm3zONG+kcuSmC8Sm4lPyX/Jf8l/z3b8ULkaoKIVsWQrwthIRdBCG/GHKGEUQdAQBWUDggYA0AABA6AJ0BKoMAoAA+PRqLQyIhpxTcJohwA8S0CKjSGncf+wfjN3GID/Lfk77cFvfx34t9hngP1f5VPLn+q/un5I/Br9ZvdZ5iX6w9LHzAfsf+zvvH+in9rPYA/nn9r///tWf872Z/QM8tn9u/hm/db0k7nj+QHoT5n/Mntfk4/x/9f8Yzxh4BH4l/Nvum/GPlOwBfM3+V3nQamvgT9TPZd/Ov835Q3jR0AP5F/T//F6mf/F5j/pz2EP5X/b/+UMZ/9qFZKUXl3sKub18GCVPuqhqF5Q8JroKGu3IX6EUoN5NcDMWdtFwmABMb6SrN374Y+K4a9T5hsqQioJ5WgPa1cXvCQ144IOLZM1k//mKZli2A8GYMPWcAjPj1pNk0a1hUiFcVb9Lax6C/rQOLB4V/8r4C9sHTCxK6uOadx/AOAKBfA6rpsqq9ncFXVnFrgdP9tWGzzCDaVK/URCUhc3ZYn32DxG1RuPFD3OxVcZlra+AbZzu3WnX1XpSp/3SA7nPWVwh2DtcuretkrmY291x+hikd2F+Xug0qNB8V1S23tJgpfLpRVjXQWE0oKxo/Wn3zeZsO4ZeoPBA8uxMsImCy+VNbnTWCTIPLaUj3dxif4c8u7x/p//NxnYCAAP79Ouef/UfN5t+r2pD24gEbAtGr+HolI/F3VA00k8W8rDQJFW3Nvk9D18P9Y0jvf1mcaIafIiI9pATjeP9R5He/U3wU9oSDkp+oI87too+kMwmWzlMQae637BqVqyYF0y4mN7oeU8izrz/ON0Y5jTJy859t7Y91Rt/3BJ5iSRizmNHhwFe7qtCmFiPd91/O/so4e3wb4Iz4VD/RUMrXg6/Q8L3ee8xKchLE8IaVdTvH25rYmHR9BjYX2XkuNFGgZobdQpROoGN5whnohw/fb8B/XZPvgCzuW/h7m7OSE4kUdRtr+DdbooYVoUICaCBrQlhf8WRq1CBk1TN8ud0IkUbbI1UZr1wJVgp09pKSGvl1yF60OnA4UPBize5Waw6XwRR86jFnFBDU7j8bYLiTq2I+Zq69dNIjM3j5FbIsNhOmiQ8oLfImx3ZVj16VK4njYFOvqwTCrFXsoaokmek1pxdt9KsBnCgdZVzDUDFFZFdkKcbgb6yVMYVk0vErtGeSzZClX7c/irnt+szc5hhL+eN2uP0KU4vuW1GZDN121e/mT4hNqPH4iP3T0mMmepnltzOZ6z49JIXLgor8Oi9IWg+cH7700IXoHGw8NRtM3jppb4xpBCNczUTMpr8QZWLPiYIo9azX3EdZXNfn1B/soNTq2l6QUeUSG+OUJzGxsPznHiaiMMJlp1QIV26HOwZCrKFN38XVplnD9azE0eMyNLp1Wr64kjPlNENgzan7SnoPzhUeTrgCvKB0zf/z8jd972MiKPC94G6H+lgLp7LBnELwkuP4OboxDcgyriEzlvQXDdEJHYtiOxOioXuirqOtjlHisUf/VKVNIx7Phxs35zhrPu0ZMo6/XtMhto/B2mk8WXicMcsTyWYeBZpTYbU/xWLT5wJ1sYHOmsfMveIrZjf+rgVcZFHmQxYMvGt8bQaApHu0RM3Y7y6QeeZjuYavL+PbGOVYX5Lkfx7aaOpeqIYJ8+nxtWWJx+MoOzeT+cCJ6LZvkNxyEUv4bjhBrZSR79hmeWRYyVchRdxSozHII5lyNT8PcRBokUd3tEZ/i2gpmWPB9rA1x98uqdSez29xDw8bi6BHwi+Whuq8zGul/dhgPqloHxmpZ2aeXrFpJJ1w9BpgOqN6MW2sHS4cdP/3AvPveLEgymbk4AfGd/IDqjeF7Adh7u0q+A33NY5kc07KIVp4zK3WKIVncp+Z0zHe308Uhuz3QH+a/XLI3CyEHYNYyxeZkPfmLHWvLx7ZlSN2POLspuROf3BmUN5HcCr2h6qswrx5VHhBqVqbjdV5HgAFrqup5X+P/GFq407nx9i8VjBTqBK8gh8WhC7EN/T/L5s664znhsQv9vkq9R6C+1droM3xLiaali5/2lstoOlq+GHhKduQXuFpsKUhUQsNqiVktrGE93fiVsPcBOfK8uZORakqbmefrUFgSIjlgdIu+FnrpTNu1jTF5zf0x+MR1MRIEnKaZumkBy8YKS+Gsq+OzBZEB7J3dokIgNgcMBx9LEDhu8VQJgMO+NODoxwnc58EMqlCK0/qbpKkuayRk4BPdXeQW+/V7hDkhW6xI4X4aX+g2i4gunK9Q91AclkmSDdRn+wpyiv3Tc2MZvas0OE6rnbbsGD4yKV5eza6plX+5Ll+3iIamD7SSjfGcqWKPKLE6+WQk7R8K0YWV8ZdOm+5A3i4P8Ka/OzAmAZHuLj3Wlq4NA+JwLF1+/p8gzIDRviG09Flu4xbbV+QE3OCW7KFZzBJc6eaWBX88L+5pU1/Fpyn5mP12vKpfFQLfZCxOXdqsC3Hy786zx/ncqhfQR2QF5R4Avhi7A4iWfGvJgCyXDVXX78Inp9Hat0+E6fxdVXukO1dU2HiuYBpJ/k7n28hfCX4WtTet7k1mJz+I0vikl3XAGOP2GU8rXANlPg9e+YURau4D57r//l5F5glwwMaSLcTieoZN3XfDoxoTiLPGIfNHwy9hIDvrS0FLAhJTc3VLQ1FSYOu5qvngjbg8N1Oj9jsDfD/A1JVX0MR3eizwTX06MrimBTKf2WWCDUusz4gkbQRDqx80s/02KAkFHdQTVpu9Wg/koiRU50LzCITK+aa8QlWOdFGvbZi3qzqTaidOJc4UJS4yog6iTyDJ2gkR/K+hPc9QQOZr7EYU7nEf1KmG+WOfGDHCY4/lOvjJn4C629X++K5yfWFyIzIsFHds+RBZq3J32mSzzxFaIwAjq8108PHmiraTIey7yls9jbx2sYi82EdBw85oUvNZ+ZbGmTVTEs2Tkg6v2DDwZBNPUS0dXSo3uZu//4huJcVF45UDXvKu27qZBAEzbAmSE30sYg//ybIXnZt2GLOEhcXkfGFkAN2zbW8iUP7K6T68zN+nX3Wf9r16A/TqGMmrBFhr2jHM2n1YfqDvQ0+b2lsmTTpRXLp2aWEuEU2jvKdBcL8bMLd1zA6Gom/eBLTFbHdrsxXzFw8PQt1iNBkeABp8cHlkhnMQDdFarD4rmCCqvG1HLtIB4KSEy8frE8uKSIXZhC15b0mjp1k7kVOzX80tWe/zuOz+KJJVctAR8XLy6lXyO7F1wEiFmWnWctfFICpjoBwN5SxmCILU6i/q7ZnQ+ntt9ednmXpqYyBEewger8Z2YqkcTDs/6g12Y/Hb5MYlvLt9bQX3v/bY5E/8xduYrsaLi0LS0KY26/00Ib/gwMgAawody5zoNqn6FdN5n52HtkTQ7kXsWF9CQKgxcn/v5zE9j/fRXGL8ttMc1ZxfVKBg8AuJjvpvZq7TSKiDT/yIHOJEN3DJO0nZfDZGNytoPPnnkUOT/2V///Yhs0McnGpz5g4OJ87fp/qMY89rt0ippwXvuGsA/f3wjw3hZKNNGNbdtY2ZhXZvqqqU83pX3On3snWd0ujA7T/Iq7+//G8MNQ/135DDAZuQVdS74FIvPVpME2mEuUP8NUxPOQPxpGaGYrePNpB93FfL7u2cQ75phQAObJ9OLmRYP2aYBkXsX5516MzhT4zPapjfbjiLHazuxq4i3m1P95HhJN9/OY2GmV88YRHjTWblfiOE/DLNIL/Q9qp0i6r/NbkrzBur4diyX26uBVDF1Ee8KY5VqW26T0AZEwZ2WLLW7X5l1oQ08duwMs0GkMbnIzRitK3fygx+6e0pnzPvia+zTnb6A4+HRTGLo9kf/9GBjvza6DrgPFJEn6miqSwT35IOEqp4PL/xecSB+bJoOuRHyajp9ZbIH9gq9vkf1/Qzeb8/nE/o8TaXRXQV+u2QpW/wd/eCXeFkj9oD5z8XuRlwKzrBF1FmeiDGITbT/xHuwgtXNB66gj+Y2tlBR2y15PqFhTddLJSm6KmTY7kMi6YyJQMqNF9FIeKMBrLP11U7I3pY5UgWjJmx/b535Duqt806RbAsTEtEc+6uX39lUriu5hktOASdxLCBPq9mJjx/38gfgfzygyEz3T4U1PVn3qIHGA1YftCC21eicu1P3zp/1++0Je2IDwR7zEcaewpTV6OeSJsWPGoNTuxMxAD7OUz+o21NbppCy46sj9VbaK+9a58b8Wwd/JOBjPngb9+oYJtxsNGdUJsFZeFAudlhscExWjyCxInxoXrAVA29rdwL4Rec5erBRfxkMXyjZyR+kaZXE/gIkj/ZooaW+KZVPTRzmsAGyhQtmQCKhOFpIbhVu40DA3vXBNOaBk76kTBCPQw0l/UrZ/GfdCQ4DOgcDdx78v9Q/R30SnnaVA8rmfTDZPsIACFYbMWLSsLbajDwzRRAaYW5IMFrAPiEMiG3V81kMrFDwBD3PHuvTC1mlbglhu/RaVHQwY87L/l33w29IpmR2+e+2A/B8jmBSJll9JR+41k9uuJ2i9XPTEmo3IFjXJDegZdhSPjEk0F83uZ+On4jrkl3RQ21KvztPwvvfZJQ53aWuarHRwjWxxuS6ATOqSBJkTo0K1eYAA=' };
  const logoUrl = d => LOGOS[d] || 'https://www.google.com/s2/favicons?sz=64&domain=' + d;
  function dotHtml(text) {
    const letter = esc((text || '?').trim().charAt(0).toUpperCase() || '?');
    const b = brandOf(text);
    if (b && isDomain(b)) {
      return `<div class="dot logo${LOGOS[b] ? ' full' : ''}"><img src="${logoUrl(b)}" alt="" loading="lazy" data-l="${letter}"></div>`;
    }
    if (b) return `<div class="dot emoji">${b}</div>`;
    return `<div class="dot">${letter}</div>`;
  }
  function chipIcon(text) {
    const b = brandOf(text);
    if (!b) return `<span class="chip-ic">${esc(String(text).trim().charAt(0).toUpperCase())}</span>`;
    return isDomain(b) ? `<img class="chip-ic" src="${logoUrl(b)}" alt="">` : `<span class="chip-em">${b}</span>`;
  }

  function findEntry(row) {
    const m = S.data.month; return m[S.side].entries.find(e => String(e.row) === String(row));
  }

  // Wischen zum Löschen
  function bindSwipes() {
    document.querySelectorAll('#list .row:not(.aus)').forEach(rowEl => {
      const fg = rowEl.querySelector('.fg');
      let x0 = 0, y0 = 0, dx = 0, tracking = false, horizontal = null, open = false;
      fg.addEventListener('touchstart', ev => {
        closeOtherSwipes(rowEl);
        const t = ev.touches[0]; x0 = t.clientX; y0 = t.clientY; dx = 0; tracking = true; horizontal = null;
        open = fg.style.transform.includes('-88');
        fg.style.transition = 'none';
      }, { passive: true });
      fg.addEventListener('touchmove', ev => {
        if (!tracking) return;
        const t = ev.touches[0];
        if (horizontal === null) horizontal = Math.abs(t.clientX - x0) > Math.abs(t.clientY - y0);
        if (!horizontal) return;
        rowEl.classList.add('drag');
        dx = Math.min(0, Math.max(-110, t.clientX - x0 + (open ? -88 : 0)));
        fg.style.transform = `translateX(${dx}px)`;
      }, { passive: true });
      fg.addEventListener('touchend', () => {
        if (!tracking) return; tracking = false;
        fg.style.transition = '';
        if (horizontal) fg.style.transform = dx < -44 ? 'translateX(-88px)' : '';
        if (!fg.style.transform) setTimeout(() => { if (!fg.style.transform) rowEl.classList.remove('drag'); }, 260);
      });
    });
  }
  function closeOtherSwipes(except) {
    document.querySelectorAll('#list .row .fg').forEach(fg => {
      if (fg.parentElement !== except) { fg.style.transform = ''; fg.parentElement.classList.remove('drag'); }
    });
  }

  $('list').addEventListener('click', ev => {
    const del = ev.target.closest('[data-del]');
    if (del) { const e = findEntry(del.dataset.del); if (e) removeEntry(S.side, e); return; }
    if (ev.target.closest('[data-aus]')) return openAusgleich();
    const ed = ev.target.closest('[data-edit]');
    if (ed) {
      if (ed.style.transform) { ed.style.transform = ''; ed.parentElement.classList.remove('drag'); return; }
      const e = findEntry(ed.dataset.edit); if (e && !e.pending) openSheet({ side: S.side, ...e });
    }
  });

  ['card-food', 'card-fun'].forEach(id => $(id).addEventListener('click', () => {
    S.side = $(id).dataset.side; renderMonth();
  }));

  // Monatsauswahl: laufender Monat oben, dann rückwärts
  const monthMenuOpen = () => $('monthMenu').classList.contains('open');
  function monthMenu(open) {
    if (open && !S.data) return;
    if (open) {
      const d = S.data, keys = d.months.map(m => m.key).filter(k => k <= d.nowKey);
      if (!keys.includes(d.nowKey)) keys.unshift(d.nowKey);
      const nameOf = k => (d.months.find(m => m.key === k) || { name: k === d.key ? d.keyName : new Date(k.slice(0, 4), k.slice(5) - 1, 1).toLocaleDateString('de-DE', { month: 'long' }) + " '" + k.slice(2, 4) }).name;
      $('monthMenu').innerHTML = keys.sort().reverse().map(k =>
        `<button type="button" role="option" data-k="${k}" aria-selected="${k === S.key}" class="${k === S.key ? 'on' : ''}">${esc(nameOf(k))}${k === d.nowKey ? '<small>aktuell</small>' : ''}</button>`).join('');
      const on = $('monthMenu').querySelector('.on');
      $('monthMenu').scrollTop = on ? on.offsetTop - 90 : 0;
    }
    $('monthMenu').classList.toggle('open', !!open);
    $('titleBtn').setAttribute('aria-expanded', !!open);
  }
  $('titleBtn').addEventListener('click', () => monthMenu(!monthMenuOpen()));
  $('monthMenu').addEventListener('click', ev => {
    const b = ev.target.closest('[data-k]'); if (!b) return;
    monthMenu(false); $('titleBtn').focus({ preventScroll: true });
    if (b.dataset.k !== S.key) goMonth(b.dataset.k);
  });
  $('monthMenu').addEventListener('keydown', ev => {
    const d = { ArrowDown: 'nextElementSibling', ArrowUp: 'previousElementSibling' }[ev.key]; if (!d) return;
    ev.preventDefault(); const n = document.activeElement[d]; if (n) n.focus();
  });
  $('titleBtn').addEventListener('keydown', ev => {
    if (ev.key !== 'ArrowDown') return;
    ev.preventDefault(); if (!monthMenuOpen()) monthMenu(true);
    const b = $('monthMenu').querySelector('.on') || $('monthMenu').firstElementChild; if (b) b.focus();
  });
  document.addEventListener('pointerdown', ev => { if (monthMenuOpen() && !ev.target.closest('.month-nav')) monthMenu(false); });

  $('prev').addEventListener('click', () => step(-1));
  $('next').addEventListener('click', () => step(1));
  $('refresh').addEventListener('click', () => { load(S.key); loadWir(S.view !== 'wir'); loadHistory(S.view !== 'history'); loadFix(S.view !== 'fix'); });

  function shiftKey(key, delta) {
    let [y, m] = key.split('-').map(Number); m += delta;
    while (m < 1) { m += 12; y--; } while (m > 12) { m -= 12; y++; }
    return y + '-' + String(m).padStart(2, '0');
  }
  function step(delta) {
    if (!S.data) return;
    const k = shiftKey(S.key, delta);
    if (k > S.data.nowKey) return;
    goMonth(k);
  }
  function goMonth(k) {
    monthMenu(false);
    S.key = k;
    $('title').textContent = '…';
    load(k);
  }

  // ───────── Eingabe-Sheet ─────────
  function isSheetOpen() { return $('sheet').classList.contains('open'); }
  function openSheet(edit) {
    S.edit = edit || null;
    S.sheetSide = edit ? edit.side : S.side;
    clearTimeout(flashT); sheetTitle(); markMissing();
    $('amount').value = edit ? eur(brutto(edit)).replace(/\./g, '') : '';
    $('text').value = edit ? edit.text : '';
    privSetzen(edit);
    resetDel(); $('delBtn').classList.toggle('hidden', !edit);
    $('sideSeg').querySelectorAll('button').forEach(b => b.disabled = !!edit);
    renderSheetSide();
    sizeAmount();
    $('scrim').classList.add('open'); $('sheet').classList.add('open');
    setTimeout(() => $('amount').focus(), 320);
  }
  let flashT;
  function sheetTitle(msg, cls) {
    $('sheetTitle').textContent = msg || (S.edit ? 'Ausgabe bearbeiten' : 'Neue Ausgabe');
    $('sheetTitle').className = cls || '';
  }
  /** Kurze Meldung: bei offenem Eingabefenster oben im Fenster (über der Tastatur sichtbar), sonst als Hinweis. */
  function notify(msg, cls) {
    if (!isSheetOpen()) return toast(msg, cls);
    sheetTitle(msg, cls === true ? 'failed' : cls);
    clearTimeout(flashT); flashT = setTimeout(() => sheetTitle(), cls === true ? 5000 : 1500);
  }
  function markMissing(amount, text) {
    $('amountWrap').classList.toggle('missing', !!amount); $('text').classList.toggle('missing', !!text);
  }
  function closeSheet() {
    $('scrim').classList.remove('open'); $('sheet').classList.remove('open');
    document.activeElement && document.activeElement.blur();
  }
  function renderSheetSide() {
    const side = S.sheetSide, wasOpen = isSheetOpen();
    $('sheet').className = 'sheet ' + side + (wasOpen ? ' open' : '');
    $('sideSeg').querySelectorAll('button').forEach(b => b.classList.toggle('on', b.dataset.side === side));
    $('text').placeholder = side === 'food' ? 'Markt/Geschäft' : 'Aktion';
    renderChips();
  }
  function renderChips() {
    const sug = [...new Set(((S.data && S.data.suggestions && S.data.suggestions[S.sheetSide]) || []).map(s => anzeige(s, S.sheetSide)))];
    const cur = $('text').value.trim().toLowerCase();
    const list = cur ? sug.filter(s => s.toLowerCase().includes(cur)) : sug;
    $('chips').innerHTML = list.slice(0, 10).map(s =>
      `<button type="button" class="chip shop${s.toLowerCase() === cur ? ' on' : ''}" data-chip="${esc(s)}">${chipIcon(s)}${esc(s)}</button>`).join('');
  }
  // ───────── Privater Anteil im Eingabefenster ─────────
  let PERSONEN = []; // kommt aus dem Script
  const PRIV = { auf: false, teile: [] };
  /** Aus einem Eintrag (oder leer) übernehmen. Die beiden Namen stehen immer da, weitere nur bei Bedarf. */
  function privSetzen(e) {
    const p = (e && e.privat) || [];
    PRIV.auf = p.length > 0;
    const da = p.map(x => ({ name: x.name, v: plain2(x.amount), paid: x.paid, frei: !PERSONEN.includes(x.name) }));
    PRIV.teile = PERSONEN.filter(n => !da.some(x => x.name === n)).map(n => ({ name: n, v: '', paid: false })).concat(da)
      .sort((a, b) => (PERSONEN.indexOf(a.name) + 9) % 9 - (PERSONEN.indexOf(b.name) + 9) % 9);
    privZeigen();
  }
  const plain2 = n => eur(n).replace(/\./g, '');
  function privZeigen() {
    const b = $('priv').querySelector('[data-m]'); b.classList.toggle('on', PRIV.auf); b.setAttribute('aria-expanded', PRIV.auf);
    $('privBox').innerHTML = PRIV.auf ? `<div class="priv-box">${PRIV.teile.map((x, i) => `
        <div class="pv" data-i="${i}">${x.frei ? `<input class="n" placeholder="Name" maxlength="20" aria-label="Name" value="${esc(x.name)}">` : `<span class="n">${esc(x.name)}</span>`}
          <button type="button" class="st"></button><input class="b num" inputmode="decimal" placeholder="0,00" aria-label="Privater Anteil ${esc(x.name)}" value="${esc(x.v)}"><b>€</b></div>`).join('')}
        <button type="button" class="pv-mehr">+ Andere Person</button></div><p class="priv-note num" id="privNote"></p>` : '';
    privRechnen();
  }
  /** Hinweise und Schalter nachziehen, ohne die Felder neu zu bauen (sonst ginge der Cursor verloren). */
  function privRechnen() {
    if (!PRIV.auf) return;
    const a = parseAmount($('amount').value) || 0;
    $('privBox').querySelectorAll('.pv').forEach(z => {
      const x = PRIV.teile[z.dataset.i], b = z.querySelector('.st'); z.classList.remove('missing');
      b.classList.toggle('hidden', !(parseAmount(x.v) > 0)); b.classList.toggle('paid', x.paid);
      b.textContent = x.paid ? '✓\u00a0überwiesen' : 'offen'; b.setAttribute('aria-label', x.paid ? 'Überwiesen, antippen für offen' : 'Offen, antippen für überwiesen');
    });
    const p = PRIV.teile.reduce((s, x) => s + (parseAmount(x.v) || 0), 0);
    $('privNote').innerHTML = !p ? 'Was war davon nicht für den Haushalt?' : p > a + 0.004 ? (a ? `<span class="neg">Mehr als der ganze Einkauf</span>` : 'Oben fehlt noch der ganze Einkauf.')
      : `Vom Budget gehen <b class="nb">${eur(a - p)}\u00a0€</b> ab.`;
  }
  /** Liest die Angaben zum Speichern: {privat, netto} oder {fehler}. */
  function privLesen(a) {
    const teile = [];
    if (PRIV.auf) for (const [i, x] of PRIV.teile.entries()) {
      if (!x.v.trim()) continue;
      const n = parseAmount(x.v), name = x.name.trim();
      if (n === 0) continue;
      if (!(n > 0) || !name) { $('privBox').querySelector(`[data-i="${i}"]`).classList.add('missing'); return { fehler: name ? 'Privater Anteil stimmt nicht' : 'Name fehlt' }; }
      teile.push({ name, amount: n, paid: x.paid });
    }
    const p = teile.reduce((s, x) => s + x.amount, 0);
    if (p && p > a + 0.004) return { fehler: 'Privater Anteil zu hoch' };
    return { privat: { teile }, netto: Math.round((a - p) * 100) / 100 };
  }
  $('priv').addEventListener('click', ev => {
    const m = ev.target.closest('[data-m]'), st = ev.target.closest('.st');
    if (m) { PRIV.auf = !PRIV.auf; privZeigen(); if (PRIV.auf) $('priv').scrollIntoView({ block: 'nearest' }); }
    else if (st) { const x = PRIV.teile[st.parentNode.dataset.i]; x.paid = !x.paid; privRechnen(); }
    else if (ev.target.closest('.pv-mehr')) { PRIV.teile.push({ name: '', v: '', paid: false, frei: true }); privZeigen(); [...$('privBox').querySelectorAll('input.n')].pop().focus(); }
  });
  $('priv').addEventListener('input', ev => {
    const i = ev.target, z = i.closest('.pv');
    if (i.classList.contains('b')) PRIV.teile[z.dataset.i].v = i.value = i.value.replace(/[^\d,.]/g, '');
    else PRIV.teile[z.dataset.i].name = i.value;
    privRechnen();
  });
  $('priv').addEventListener('keydown', ev => { if (ev.key === 'Enter' && ev.target.tagName === 'INPUT') { ev.preventDefault(); ev.target.blur(); } });

  /** Offene Anteile einer Person, einzeln oder alle auf einmal abzuhaken. */
  function openOffen(wer) {
    SET.busy = false; SET.wer = wer; offenListe(); setPage('offen');
    $('scrim').classList.add('open'); $('setSheet').classList.add('open');
  }
  function offenListe() {
    const l = offene(SET.wer);
    $('offenListe').innerHTML = l.map((x, n) => `<div class="of-row">${dotHtml(x.e.text)}<span class="l">${esc(anzeige(x.e.text, x.e.side))}<small class="nb">${esc(x.e.name)}</small></span>
      <span class="a num nb">${eur(x.amount)}\u00a0€</span><button type="button" class="ok" data-n="${n}" aria-label="${eur(x.amount)} € für ${esc(x.e.text)} ist überwiesen" title="Ist überwiesen">
      <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12.500l4.500 4.500L19 7.500"/></svg></button></div>`).join('') +
      (l.length > 1 ? `<button type="button" class="btn primary of-alle num" data-alle>Alle begleichen · <span class="nb">${eur(summe(l))}\u00a0€</span></button>` : '');
  }
  $('heroSub').addEventListener('click', ev => { const o = ev.target.closest('.offen-btn'); if (o) openOffen(o.dataset.wer); else if (ev.target.closest('button.carry')) openAusgleich(true); });
  $('offenListe').addEventListener('click', async ev => {
    const b = ev.target.closest('button'); if (!b || SET.busy) return;
    const l = 'alle' in b.dataset ? offene(SET.wer) : [offene(SET.wer)[b.dataset.n]];
    $('offenListe').querySelectorAll('button').forEach(x => x.disabled = true);
    if ('alle' in b.dataset) b.textContent = 'Speichert …';
    SET.busy = true; S.busy++; setSync('busy');
    try {
      const d = await call('apiBegleichen', S.key, SET.wer, l.map(({ e }) => ({ key: e.key, side: e.side, row: e.row, old: { amount: e.amount, text: e.text, note: e.note || '' } })));
      S.lastJson = ''; if (d.key === S.key) applyState(d);
      setSync('ok'); toast(l.length > 1 ? '✓\u00a0Alles beglichen' : '✓\u00a0Überwiesen', 'saved');
    } catch (err) { await load(S.key, { silent: true }); setSync('err'); toast(errMsg(err), true); }
    SET.busy = false; S.busy--;
    if (offene(SET.wer).length) offenListe(); else closeSet();
  });

  function sizeAmount() {
    const v = $('amount').value || $('amount').placeholder;
    $('amount').style.width = Math.max(2, v.length + 0.5) + 'ch';
  }
  function parseAmount(s) {
    s = String(s).trim().replace(/\s|€/g, '');
    if (s.includes(',')) s = s.replace(/\./g, '').replace(',', '.');
    const n = Number(s);
    return isFinite(n) ? Math.round(n * 100) / 100 : NaN;
  }

  $('fab').addEventListener('click', () => S.view === 'wir' ? openWir('termin') : S.view === 'month' ? openSheet(null) : neueAusgabe());
  $('scrim').addEventListener('click', closeSheet);
  $('sideSeg').addEventListener('click', ev => {
    const b = ev.target.closest('button'); if (!b || b.disabled) return;
    S.sheetSide = b.dataset.side; renderSheetSide();
  });
  $('amount').addEventListener('input', () => {
    $('amount').value = $('amount').value.replace(/[^\d,.\-]/g, '');
    sizeAmount(); $('amountWrap').classList.remove('missing'); privRechnen();
  });
  // Enter speichert nie: Der Cursor springt ins andere, noch leere Feld, sonst schließt sich nur die Tastatur
  function enter(ev, other) {
    if (ev.key !== 'Enter' || ev.isComposing) return;
    ev.preventDefault();
    if (ev.repeat) return;
    if ($(other).value.trim()) ev.target.blur(); else $(other).focus();
  }
  $('amount').addEventListener('keydown', ev => enter(ev, 'text'));
  $('text').addEventListener('keydown', ev => enter(ev, 'amount'));
  $('text').addEventListener('input', () => { $('text').classList.remove('missing'); renderChips(); });
  $('sheetClose').addEventListener('click', closeSheet);
  $('chips').addEventListener('click', ev => {
    const c = ev.target.closest('[data-chip]'); if (!c) return;
    $('text').value = c.dataset.chip; $('text').classList.remove('missing'); renderChips();
    if (parseAmount($('amount').value)) document.activeElement.blur(); else $('amount').focus();
  });
  // Nach unten wischen schließt das Sheet
  [['sheet', closeSheet], ['setSheet', () => closeSet()]].forEach(([id, close]) => {
    let y0 = null;
    $(id).addEventListener('touchstart', e => { if (e.target.closest('.grab, h3')) y0 = e.touches[0].clientY; }, { passive: true });
    $(id).addEventListener('touchend', e => { if (y0 !== null && e.changedTouches[0].clientY - y0 > 60) close(); y0 = null; });
  });

  // Gespeichert wird nur über den Knopf "Speichern"
  $('sheet').addEventListener('submit', ev => ev.preventDefault());
  $('saveBtn').addEventListener('click', submit);
  let saveQueue = Promise.resolve();
  function submit(ev) {
    ev.preventDefault();
    const amount = parseAmount($('amount').value);
    const text = $('text').value.trim();
    // Pflichtfelder: Betrag und Geschäft/Aktion
    if (!amount || !text) {
      markMissing(!amount, !text);
      const what = S.sheetSide === 'food' ? 'Markt/Geschäft' : 'Aktion';
      notify(!amount && !text ? `Betrag und ${what} fehlen` : !amount ? 'Betrag fehlt' : `${what} fehlt`, true);
      $(!amount ? 'amount' : 'text').focus();
      return;
    }
    const p = privLesen(amount);
    if (p.fehler) return notify(p.fehler, true);
    const { privat, netto } = p, alsEintrag = { amount: netto, text, privat: privat.teile };
    const side = S.sheetSide, edit = S.edit, key = S.key;
    if (edit) closeSheet();
    else { // Fenster bleibt für den nächsten Eintrag offen
      $('amount').value = ''; $('text').value = '';
      privSetzen(null); markMissing(); sizeAmount(); renderChips(); $('amount').focus();
    }

    // Sofort anzeigen (optimistisch), dann mit dem Sheet abgleichen
    const m = S.data.month;
    if (m && !m.unsupported) {
      const list = m[side].entries;
      if (edit) {
        const e = list.find(x => x.row === edit.row);
        if (e) { m[side].spent += netto - e.amount; m[side].rest -= netto - e.amount; m.restTotal -= netto - e.amount; Object.assign(e, alsEintrag, { pending: true }); }
      } else {
        list.unshift({ row: 'p' + Date.now() + Math.random(), ...alsEintrag, pending: true });
        m[side].spent += netto; m[side].rest -= netto; m.restTotal -= netto;
      }
      S.side = side; S.lastJson = ''; renderMonth();
    }

    // Nacheinander speichern, damit die Reihenfolge im Sheet stimmt
    S.busy++; setSync('busy');
    saveQueue = saveQueue.then(() => save(key, side, edit, amount, text, privat, alsEintrag));
  }
  async function save(key, side, edit, amount, text, privat, alsEintrag) {
    let d = null;
    try {
      d = edit
        ? await call('apiUpdateEntry', key, side, edit.row, { amount: edit.amount, text: edit.text, note: edit.note || '' }, amount, text, privat)
        : await call('apiAddEntry', key, side, amount, text, privat);
      loadHistory(true); notify('✓\u00a0Gespeichert', 'saved');
      if (!edit) effekt(amount);
    } catch (e) {
      notify(`${text} ${eur(amount)}\u00a0€ nicht gespeichert`, true); toast(errMsg(e), true);
      if (!edit && isSheetOpen() && !S.edit && !$('amount').value && !$('text').value) { // Eingabe zurückholen
        S.sheetSide = side; renderSheetSide();
        $('amount').value = eur(amount).replace(/\./g, ''); $('text').value = text; privSetzen(alsEintrag); sizeAmount(); renderChips();
      }
    }
    S.busy--;
    if (S.busy) return; // erst nach dem letzten Speichern abgleichen
    if (d) { if (S.key === key) { S.lastJson = ''; applyState(d); } setSync('ok'); }
    else { await load(S.key, { silent: true }); if (!S.busy) setSync('err'); }
  }

  // Löschen im Bearbeiten-Sheet: zweimal tippen (erst "Wirklich?", dann löschen)
  $('delBtn').addEventListener('click', () => {
    const b = $('delBtn');
    if (!b.classList.contains('confirm')) {
      b.classList.add('confirm'); b.dataset.html = b.innerHTML; b.textContent = 'Löschen?';
      setTimeout(() => { if (b.classList.contains('confirm')) resetDel(); }, 3000);
      return;
    }
    resetDel();
    const e = S.edit; closeSheet(); if (e) removeEntry(e.side, e);
  });
  function resetDel() { const b = $('delBtn'); if (b.dataset.html) b.innerHTML = b.dataset.html; b.classList.remove('confirm'); }

  async function removeEntry(side, e) {
    const m = S.data.month, key = S.key;
    m[side].entries = m[side].entries.filter(x => x !== e);
    m[side].spent -= e.amount; m[side].rest += e.amount; m.restTotal += e.amount;
    S.lastJson = ''; renderMonth();
    S.busy++; setSync('busy');
    try {
      const d = await call('apiDeleteEntry', key, side, e.row, { amount: e.amount, text: e.text, note: e.note || '' });
      S.lastJson = ''; applyState(d); loadHistory(true); setSync('ok'); notify('✕\u00a0Gelöscht', 'deleted');
    } catch (err) {
      setSync('err'); toast(errMsg(err), true); load(S.key);
    } finally { S.busy--; }
  }

  // ───────── Einstellungen: Übertrag ausgleichen, Budgets anpassen ─────────
  // Beides ändert die Rechnung im Sheet, deshalb zwei Schritte: eingeben → Zusammenfassung bestätigen.
  const SET = { page: 'menu', ask: null, busy: false };
  const isSetOpen = () => $('setSheet').classList.contains('open');
  const money = n => eur(n) + '\u00a0€';
  const monthOk = () => { const d = S.data; return !!(d && d.key === d.nowKey && d.month && !d.month.unsupported); };
  const prevName = () => { const [y, m] = shiftKey(S.data.nowKey, -1).split('-'); return new Date(y, m - 1, 1).toLocaleDateString('de-DE', { month: 'long' }); };

  let setT;
  function setTitle(err) {
    clearTimeout(setT);
    $('setTitle').textContent = err || { menu: 'Einstellungen', offen: SET.wer + ' · noch offen', ausgleich: 'Wurde ausgeglichen?', budget: 'Budgets anpassen', ober: 'Nutzeroberfläche', push: 'Benachrichtigungen', kal: 'Kalender im Planer', kosten: /^p\d/.test(SET.part) ? 'Einkommen von ' + fixData.names[SET.part[1]] : SET.part === 'split' ? 'Aufteilung anpassen' : 'Fixkosten anpassen', frage: SET.ask && SET.ask.title }[SET.page];
    $('setTitle').className = err ? 'failed' : '';
    if (err) setT = setTimeout(() => setTitle(), 4000);
  }
  function setPage(page) {
    SET.page = page;
    $('setSheet').querySelectorAll('[data-p]').forEach(el => el.classList.toggle('hidden', el.dataset.p !== page));
    $('setBack').classList.toggle('hidden', page === 'menu' || page === 'kosten' || page === 'offen' || page === 'budget' || page === 'ausgleich' || page === 'kal');
    $('setActions').classList.toggle('hidden', page === 'menu' || page === 'offen' || page === 'ober' || page === 'push');
    $('ausDel').classList.toggle('hidden', page !== 'ausgleich' || SET.rest || !S.data.month.ausgleich);
    $('setNext').textContent = page === 'frage' ? SET.ask.yes : page === 'ausgleich' ? 'Ja, ausgeglichen' : page === 'kal' ? 'Speichern' : 'Weiter';
    $('setNext').disabled = page === 'frage';
    // kurz gesperrt, damit ein Doppeltipp auf "Weiter" nicht gleich bestätigt
    if (page === 'frage') setTimeout(() => { if (SET.page === 'frage' && !SET.busy) $('setNext').disabled = false; }, 700);
    setTitle();
  }
  function openSet() {
    if (!S.data) return;
    const row = (page, title, sub) => `<button type="button" class="set-row" data-go="${page}"><span class="l">${title}<small>${sub}</small></span>
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><path d="M9 18l6-6-6-6"/></svg></button>`;
    pushHolen();
    $('setMenu').innerHTML = (DESIGNS.length ? row('ober', 'Nutzeroberfläche', esc(design ? design.name : 'Dunkel')) : '') + (window.haushaltPush && S.data.pushKey ? row('push', 'Benachrichtigungen', pushText()) : '');
    SET.busy = SET.direkt = SET.rest = false; setPage('menu');
    $('scrim').classList.add('open'); $('setSheet').classList.add('open');
  }
  function openOber() {
    const probe = 'radial-gradient(circle, #15161a 27%, transparent 28% 55%, #15161a 56%), conic-gradient(#cf2f3a 25%, #84c8f3 0 50%, #f3cf3f 0 75%, #4ade9b 0)';
    $('oberListe').innerHTML = [{ name: 'Dunkel', info: 'Das bisherige Design', probe }, ...DESIGNS].map((d, i) =>
      `<button type="button" class="set-row" role="radio" aria-checked="${design ? design.name === d.name : !i}" data-i="${i}"><i class="probe" style="background-image:${esc(d.probe)}"></i>
      <span class="l">${esc(d.name)}<small>${esc(d.info)}</small></span>
      <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12.500l4.500 4.500L19 7.500"/></svg></button>`).join('');
    setPage('ober');
  }
  function closeSet() {
    if (SET.busy) return;
    $('scrim').classList.remove('open'); $('setSheet').classList.remove('open');
    if (document.activeElement) document.activeElement.blur();
  }
  const plain = n => eur(n, n % 1 ? 2 : 0).replace(/\./g, '');
  function ausSize() { const a = $('ausAmount'); a.style.width = Math.max(2, (a.value || a.placeholder).length + 0.5) + 'ch'; }
  /** Budgets des laufenden und der kommenden Monate, vom Script geliefert. */
  const budgets = () => S.data.budgets || [{ key: S.data.nowKey, name: S.data.keyName, food: S.data.month.food.budget, fun: S.data.month.fun.budget, tab: S.data.keyName }];
  const budSel = () => budgets().find(b => b.key === $('budAb').value) || budgets()[0];
  const nbsp = t => t.replace(' ', '\u00a0');
  /** Zeigt die Budgets, die im gewählten Monat gelten, und was schon vorgemerkt ist. */
  function budMonth() {
    const b = budSel(), geplant = budgets().filter(x => x.plan);
    $('budFood').value = plain(b.food); $('budFun').value = plain(b.fun);
    $('budFoodWrap').classList.remove('missing'); $('budFunWrap').classList.remove('missing');
    $('budNote').innerHTML = geplant.length
      ? 'Vorgemerkt: ' + geplant.map(x => `<span class="nb">ab ${esc(x.name)}</span> <span class="nb">${money(x.food)}</span> und <span class="nb">${money(x.fun)}</span>`).join(', ')
      : 'Gilt auch für alle Monate danach.';
  }
  /** Vom Übertrag aus (rest = nur was noch fehlt) oder über die grüne Zeile (ganzer Ausgleich, zum Ändern). */
  function openAusgleich(rest) {
    if (!monthOk()) return;
    SET.busy = false; SET.direkt = true; SET.rest = !!rest;
    goSet('ausgleich');
    $('scrim').classList.add('open'); $('setSheet').classList.add('open');
  }
  /** Was schon ausgeglichen ist und bleibt, wenn nur der Rest dazukommt. */
  const ausSchon = m => SET.rest && m.ausgleich ? m.ausgleich.amount : 0;
  function goSet(page, ab) {
    if (!monthOk()) return closeSet();
    const m = S.data.month;
    $('ausWrap').classList.remove('missing'); $('ausText').classList.remove('missing');
    ['budFoodWrap', 'budFunWrap'].forEach(id => $(id).classList.remove('missing'));
    if (page === 'ausgleich') {
      $('ausAmount').value = eur(m.ausgleich && !SET.rest ? m.ausgleich.amount : -carryOpen(m)).replace(/\./g, '');
      $('ausText').value = m.ausgleich ? m.ausgleich.text : '';
      ausSize();
    } else {
      $('budAb').innerHTML = budgets().map((b, i) => `<option value="${b.key}">${esc(b.name)}${i ? '' : ' (jetzt)'}</option>`).join('');
      if (ab) $('budAb').value = ab;
      budMonth();
    }
    setPage(page);
  }
  const line = (l, v) => `<div><span>${l}</span><b class="num">${v}</b></div>`;
  const change = (a, b) => `<s>${money(a)} →</s> ${money(b)}`;
  function ask(o) { SET.ask = o; $('setSum').innerHTML = o.rows; zeigeMit(o.mit); $('setNote').textContent = o.note; setPage('frage'); }

  /** Das Fenster ist selbst die Bestätigung, deshalb wird danach direkt gespeichert. */
  function saveAusgleich() {
    const m = S.data.month, a = parseAmount($('ausAmount').value), text = $('ausText').value.trim(), schon = ausSchon(m);
    const max = Math.round((-m.carry - schon) * 100) / 100, bad = !(a > 0) || a > max + 0.004;
    $('ausWrap').classList.toggle('missing', bad);
    if (bad) { setTitle(a > 0 ? 'Höchstens ' + money(max) : 'Betrag fehlt'); return $('ausAmount').focus(); }
    const old = m.ausgleich ? m.ausgleich.amount : 0, neu = Math.round((a + schon) * 100) / 100;
    if (m.ausgleich && neu === old && text === m.ausgleich.text) return setTitle('Nichts geändert');
    SET.ask = { from: 'ausgleich', done: '✓\u00a0Ausgeglichen', cls: 'saved', call: ['apiSetAusgleich', S.key, neu, text, { carry: m.carry, amount: old }] };
    S.side = 'food'; // dort erscheint die grüne Zeile
    runAsk();
  }
  function askAusDel() {
    const m = S.data.month, old = m.ausgleich.amount;
    ask({ from: 'ausgleich', title: 'Ausgleich zurücknehmen?', yes: 'Ja, zurücknehmen', done: '✕\u00a0Ausgleich gelöscht', cls: 'deleted',
      rows: line('Ausgleich' + (m.ausgleich.text ? ' · ' + esc(m.ausgleich.text) : ''), money(old)) + line('Noch verfügbar', change(m.restTotal, m.restTotal - old)),
      note: 'Der Übertrag vom Vormonat wird dann wieder abgezogen.',
      call: ['apiSetAusgleich', S.key, null, '', { carry: m.carry, amount: old }] });
  }
  function askBudget() {
    const m = S.data.month, b = budSel(), jetzt = b.key === S.data.nowKey;
    const neu = { food: parseAmount($('budFood').value), fun: parseAmount($('budFun').value) }, alt = { food: b.food, fun: b.fun };
    $('budFoodWrap').classList.toggle('missing', !(neu.food > 0)); $('budFunWrap').classList.toggle('missing', !(neu.fun > 0));
    if (!(neu.food > 0) || !(neu.fun > 0)) return setTitle('Budget fehlt');
    const diff = ['food', 'fun'].filter(k => neu[k] !== alt[k]);
    if (!diff.length) return setTitle('Nichts geändert');
    ask({ from: 'budget', ab: b.key, title: 'Budget wirklich ändern?', yes: 'Ja, ändern', done: '✓\u00a0' + (b.tab ? 'Budget geändert' : 'Budget vorgemerkt'), cls: 'saved',
      rows: line('Gilt ab', esc(nbsp(b.name))) + diff.map(k => line(NAME[k], change(alt[k], neu[k]))).join('') +
        (jetzt ? line('Noch verfügbar', change(m.restTotal, m.restTotal + neu.food - alt.food + neu.fun - alt.fun)) : ''),
      mit: jetzt ? mitFix(diff.map(k => ({ k, alt: alt[k], neu: neu[k] }))) : null,
      note: (jetzt && !fixData ? 'Die Fixkosten bitte extra ändern. ' : !jetzt && diff.length ? 'Die Fixkosten bleiben vorerst gleich. ' : '') + (b.tab ? 'Steht danach auch im Google Sheet.' : 'Kommt ins Google Sheet, sobald das Blatt ' + nbsp(b.name) + ' angelegt wird.'),
      call: ['apiSetBudgets', S.key, neu, alt, b.key] });
  }
  async function runAsk() {
    const o = SET.ask, key = S.key;
    SET.busy = true; $('setNext').disabled = true; $('setNext').textContent = 'Speichert …';
    S.busy++; setSync('busy');
    try {
      const mit = o.mit && $('mit').getAttribute('aria-checked') === 'true', d = await call(...o.call, ...(mit ? [o.mit.wert] : []));
      SET.busy = false; closeSet();
      if (o.from === 'kosten') showFix(d);
      else { loadHistory(true); S.lastJson = ''; if (S.key === key) applyState(d); }
      if (mit) o.from === 'kosten' ? load(S.key, { silent: true }) : loadFix(true);
      setSync('ok'); toast(o.done, o.cls);
    } catch (e) {
      if (o.from === 'kosten') {
        await loadFix(true); SET.busy = false; setSync('err');
        openKosten(SET.part); setTitle('Nicht gespeichert'); toast(errMsg(e), true);
        return;
      }
      await load(key, { silent: true }); // aktuelle Zahlen holen, damit der nächste Versuch auf dem echten Stand beruht
      SET.busy = false; setSync('err');
      const m = S.data.month;
      if (o.from === 'ausgleich' && !(m && (m.carry < 0 || m.ausgleich))) closeSet(); else goSet(o.from, o.ab);
      if (isSetOpen()) setTitle('Nicht gespeichert');
      toast(errMsg(e), true);
    } finally { S.busy--; }
  }

  $('gear').addEventListener('click', openSet);
  $('budBtn').addEventListener('click', () => { SET.busy = SET.rest = false; goSet('budget'); $('scrim').classList.add('open'); $('setSheet').classList.add('open'); });
  $('setClose').addEventListener('click', closeSet);
  $('scrim').addEventListener('click', closeSet);
  $('setBack').addEventListener('click', () => { if (SET.busy) return; if (SET.page === 'frage') setPage(SET.ask.from); else openSet(); });
  $('setMenu').addEventListener('click', ev => { const b = ev.target.closest('[data-go]'); if (b && !b.disabled) b.dataset.go === 'ober' ? openOber() : b.dataset.go === 'push' ? openPush() : goSet(b.dataset.go); });
  $('oberListe').addEventListener('click', ev => {
    const b = ev.target.closest('[data-i]'); if (!b) return;
    waehleDesign(DESIGNS[b.dataset.i - 1] || null); openOber(); $('oberListe').children[b.dataset.i].focus();
  });
  $('setNext').addEventListener('click', () => ({ ausgleich: saveAusgleich, budget: askBudget, kosten: askKosten, kal: saveKal, frage: runAsk })[SET.page]());
  $('ausDel').addEventListener('click', askAusDel);
  $('budAb').addEventListener('change', () => { setTitle(); budMonth(); });
  $('setSheet').addEventListener('submit', ev => ev.preventDefault());
  $('setSheet').addEventListener('keydown', ev => { if (ev.key === 'Enter' && ev.target.tagName === 'INPUT') { ev.preventDefault(); ev.target.blur(); } });
  $('ausText').addEventListener('input', () => { $('ausText').classList.remove('missing'); setTitle(); });
  ['ausAmount', 'budFood', 'budFun'].forEach(id => $(id).addEventListener('input', () => {
    $(id).value = $(id).value.replace(/[^\d,.]/g, ''); $(id).parentNode.classList.remove('missing'); setTitle(); if (id === 'ausAmount') ausSize();
  }));

  // ───────── Verlauf ─────────
  $('viewSeg').addEventListener('click', ev => {
    const b = ev.target.closest('[data-view]'); if (!b) return;
    S.view = b.dataset.view;
    $('viewSeg').querySelectorAll('button').forEach(x => x.classList.toggle('on', x === b));
    $('view-month').classList.toggle('hidden', S.view !== 'month');
    $('view-history').classList.toggle('hidden', S.view !== 'history');
    $('view-fix').classList.toggle('hidden', S.view !== 'fix');
    $('view-wir').classList.toggle('hidden', S.view !== 'wir'); document.body.classList.toggle('wir', S.view === 'wir');
    const neu = S.view === 'wir' ? 'Neuer Eintrag' : 'Neue Ausgabe'; $('fab').querySelector('span').textContent = neu; $('fab').setAttribute('aria-label', neu);
    document.body.classList.toggle('hist', S.view !== 'month'); // ohne Monatsauswahl
    monthMenu(false); slotPie();
    window.scrollTo(0, 0);
    if (S.view === 'history') loadHistory(); else if (S.view === 'wir') loadWir(); else if (S.view === 'fix') loadFix(); else if (S.data && pieVisible()) renderPieBig();
  });

  let histNr = 0;
  /** Zeigt sofort den letzten Stand und holt den neuen. silent = im Hintergrund, ohne Anzeige und Fehlermeldung. */
  async function loadHistory(silent) {
    const nr = ++histNr;
    if (S.history) renderHistory();
    else $('chartFood').innerHTML = $('chartFun').innerHTML = '<div class="skeleton" style="height:170px"></div>';
    if (!silent) setSync('busy');
    try {
      const h = await call('apiGetHistory');
      if (nr !== histNr) return; // inzwischen gibt es einen neueren Stand
      const neu = JSON.stringify(h) !== JSON.stringify(S.history);
      S.history = h; if (neu) renderHistory();
      if (!silent) setSync('ok');
    } catch (e) { if (nr === histNr && !silent) { setSync('err'); toast(errMsg(e), true); } }
  }

  function renderHistory() {
    // Schon angelegte Tabs künftiger Monate erst zeigen, wenn der Monat begonnen hat
    const h = (S.history || []).filter(x => !S.data || x.key <= S.data.nowKey);
    const last = h.slice(-12);
    const full = last.filter(x => x.key < (S.data ? S.data.nowKey : '9999'));
    const avg = a => a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0;
    const avgF = avg(full.map(x => x.food)), avgZ = avg(full.map(x => x.fun));
    $('avgFood').innerHTML = `${eur(avgF + avgZ, 0)} <small style="font-size:20px;color:var(--muted)">€ / Monat</small>`;
    $('avgSub').innerHTML = `<span>Ø ${NAME.food} ${eur(avgF, 0)}\u00a0€</span><span>Ø Freizeit ${eur(avgZ, 0)}\u00a0€</span><span>${full.length} ${full.length === 1 ? 'abgeschlossener Monat' : 'abgeschlossene Monate'}</span>`;
    $('chartFood').innerHTML = barChart(last, 'food', 'foodBudget', 'var(--food)');
    $('chartFun').innerHTML = barChart(last, 'fun', 'funBudget', 'var(--fun)');
    $('monthList').innerHTML = h.slice().reverse().map(x => `
      <button class="mrow" data-key="${x.key}">
        <span class="n">${esc(x.name)}</span>
        <span class="f num">${eur(x.food, 0)}\u00a0€</span>
        <span class="z num">${eur(x.fun, 0)}\u00a0€</span>
      </button>`).join('');
  }

  $('monthList').addEventListener('click', ev => {
    const b = ev.target.closest('[data-key]'); if (!b) return;
    $('viewSeg').querySelector('[data-view="month"]').click();
    S.key = b.dataset.key; load(S.key);
  });

  // ───────── Planer ─────────
  // Termine stehen nur im Google Kalender, die Merkliste nur im Sheet. Tage sind überall Texte wie "2026-12-28".
  const W = { d: null, tag: '', woche: 0, art: '', edit: null, typ: 'termin', wer: '', merkArt: 'Idee' };
  const ARTEN = ['Idee', 'Urlaub', 'Erinnerung'], MEHRZAHL = { Idee: 'Ideen', Urlaub: 'Urlaub', Erinnerung: 'Erinnerungen' };
  const tagD = k => new Date(k + 'T12:00:00Z');
  const plusTage = (k, n) => new Date(tagD(k).getTime() + n * 864e5).toISOString().slice(0, 10);
  const wochentag = k => (tagD(k).getUTCDay() + 6) % 7; // 0 = Montag
  const tagText = (k, o) => tagD(k).toLocaleDateString('de-DE', { timeZone: 'UTC', ...o });
  const kurz = k => tagText(k, { day: 'numeric', month: 'numeric' });
  function kalenderwoche(k) { const d = plusTage(k, 3 - wochentag(k)); return 1 + Math.floor((tagD(d) - tagD(d.slice(0, 4) + '-01-01')) / 6048e5); }
  const kal = id => W.d.kalender.find(x => x.id === id) || { name: id, farbe: 'px' }, eintragbar = () => W.d.kalender.filter(k => k.schreiben);
  const werHtml = t => `<span class="wer ${kal(t.kal).farbe}">${esc(kal(t.kal).name)}</span>`;
  const amTag = k => W.d.termine.filter(t => t.von <= k && t.bis >= k).sort((a, b) => (a.zeit || '').localeCompare(b.zeit || ''));
  const HAKEN = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12.500l5 5L19.500 7"/></svg>';
  const hak = m => `<button type="button" class="hak" role="checkbox" aria-checked="${!!m.fertig}" data-hak="${esc(m.id)}" aria-label="${esc(m.text)} erledigt">${HAKEN}</button>`;

  let wirNr = 0;
  async function loadWir(silent) {
    const nr = ++wirNr;
    if (!silent) setSync('busy');
    try {
      const d = await call('apiGetPlaner');
      if (nr === wirNr) zeigeWir(d); // sonst gibt es inzwischen einen neueren Stand
      if (!silent) setSync('ok');
    } catch (e) { if (silent || nr !== wirNr) return; setSync('err'); if (!W.d) $('wirBig').textContent = 'Nicht geladen'; toast(errMsg(e), true); }
  }
  /** Änderungen an der Merkliste kommen ohne Termine zurück, die bleiben dann stehen. */
  function zeigeWir(d) { wirNr++; W.d = { ...W.d, ...d }; if (W.tag && !tagGibtEs(W.tag)) return zeigeTag(''), renderMerk(); renderKopf(); renderWoche(); renderMerk(); }

  /** Überfälliges steht nur in der Merkliste, oben führt ein Knopf dorthin. */
  const ueberfaellig = m => !m.fertig && !!m.datum && m.datum < W.d.heute;
  function renderKopf() {
    if (W.tag) return renderTagKopf();
    $('wirLabel').innerHTML = `<span class="nb">${tagText(W.d.heute, { weekday: 'long' })}, ${kurz(W.d.heute).replace(' ', '')}</span> · <span class="nb">als Nächstes</span>`;
    const n = W.d.liste.filter(ueberfaellig).length, faellig = n ? `<button type="button" class="carry minus nb" data-faellig>${n}\u00a0überfällig</button>` : '';
    const h = W.d.heute, t = W.d.termine.filter(x => x.bis > h || (x.bis === h && (!x.zeit || (x.ende < x.zeit ? '24' : x.ende) > W.d.jetzt)))
      .sort((a, b) => ((a.von < h ? h : a.von) + (a.zeit || '')).localeCompare((b.von < h ? h : b.von) + (b.zeit || '')))[0];
    $('wirBig').textContent = t ? t.text : 'Nichts geplant'; $('wirBig').classList.toggle('lang', !!t && t.text.length > 28);
    if (!t) return $('wirSub').innerHTML = faellig;
    const wann = t.von <= h ? 'Heute' : t.von === plusTage(h, 1) ? 'Morgen' : tagText(t.von, { weekday: 'long', day: 'numeric', month: 'long' });
    $('wirSub').innerHTML = `<span>${esc(wann)}${t.zeit ? `, ${t.zeit}\u00a0Uhr` : ''}</span>${werHtml(t)}${faellig}`;
  }

  /** Zeitraum und Auswahl darunter. an: 'tag' = heute, 0 oder 1 = Woche, sonst nichts (ein anderer Tag) */
  function wocheKopf(mo, an) {
    $('wocheTitel').textContent = `${kurz(mo)} bis ${kurz(plusTage(mo, 6))}`; $('wocheNr').textContent = 'KW\u00a0' + kalenderwoche(mo);
    $('wocheSeg').querySelectorAll('button').forEach(b => { const on = b.dataset.w === String(an); b.classList.toggle('on', on); b.setAttribute('aria-pressed', on); });
  }
  function renderWoche() {
    if (W.tag) return renderTag();
    const h = W.d.heute, mo = plusTage(h, -wochentag(h) + 7 * W.woche);
    wocheKopf(mo, W.woche);
    const faelligAm = k => W.d.liste.filter(m => m.datum === k && !m.fertig), hinAm = k => W.d.hinweise.filter(x => x.tag === k);
    // Freie Tage hintereinander und Tage mit demselben mehrtägigen Termin werden eine Zeile, Vergangenes und Kommendes getrennt
    const inhalt = k => k === h || faelligAm(k).length || hinAm(k).length || amTag(k).some(t => t.bis === t.von) ? k : (k < h) + amTag(k).map(t => t.id).join();
    const reihen = [];
    Array.from({ length: 7 }, (_, i) => plusTage(mo, i)).forEach(k => { const l = reihen[reihen.length - 1]; if (l && inhalt(k) === inhalt(l[0])) l.push(k); else reihen.push([k]); });
    $('woche').innerHTML = reihen.map(l => {
      const k = l[0], z = l[l.length - 1], faellig = faelligAm(k), wt = x => tagText(x, { weekday: 'short' }), dt = x => tagD(x).getUTCDate();
      const ev = amTag(k).map(t => {
        const zeit = t.mehr ? `<span>${tagText(t.von, { weekday: 'short' })} ${t.zeit}</span> <span>bis ${tagText(t.bis, { weekday: 'short' })} ${t.ende}\u00a0Uhr</span>` : t.zeit ? `<span>${t.zeit}${t.ende ? ' bis ' + t.ende : ''}\u00a0Uhr</span>` : t.bis > t.von ? `<span>bis ${tagText(t.bis, { weekday: 'short', day: 'numeric', month: 'numeric' })}</span>` : '';
        return `<button type="button" class="ev ${kal(t.kal).farbe}" data-t="${esc(t.id)}"><i></i><span class="t">${esc(t.text)}${zeit || t.ort ? `<small>${[zeit, t.ort && esc(t.ort)].filter(Boolean).join(' · ')}</small>` : ''}</span>${werHtml(t)}</button>`;
      }).join('') + faellig.map(m => `<div class="ev px">${hak(m)}<button type="button" class="t" style="text-align:left" data-m="${esc(m.id)}">${esc(m.text)}${m.uhr ? `<small><span>${m.uhr}\u00a0Uhr</span></small>` : ''}</button></div>`).join('')
        + (z === k && tagZeiten(k).length > 1 ? (p => `<button type="button" class="evtag${p ? ' zwei' : ''}" data-tag="${k}">${p ? `Gleichzeitig ab ${uhr(p[0])}\u00a0Uhr` : 'Tag ansehen'}\u00a0›</button>`)(parallel(tagZeiten(k))) : '');
      const hin = hinAm(k).map(x => esc(x.text)).join(' · '), tag = tagText(k, { weekday: 'long', day: 'numeric', month: 'long' });
      return `<div class="tag${ev ? '' : ' leer'}${k === h ? ' heute' : k < h ? ' vorbei' : ''}"><button type="button" class="d" data-tag="${k}" aria-label="${tag} ansehen"><small>${wt(k)}${z > k ? ' bis ' + wt(z) : ''}</small>${z > k ? '' : `<b class="num">${dt(k)}</b>`}</button>
        <div class="e">${ev ? (hin && `<div class="hinweis">${hin}</div>`) + ev : `<button type="button" class="frei" data-neu="${k}" aria-label="${hin || 'Frei'}. Neuer Termin am ${tag}">${hin || 'frei'}</button>`}</div></div>`;
    }).join('');
  }

  function renderMerk() {
    const alle = W.d.liste, offen = alle.filter(m => !m.fertig), n = a => offen.filter(m => !a || m.art === a).length;
    $('merkZahl').textContent = offen.length + '\u00a0offen';
    $('artChips').innerHTML = ['', ...ARTEN].map(a => `<button type="button" class="chip${W.art === a ? ' on' : ''}" aria-pressed="${W.art === a}" data-a="${a}">${a ? MEHRZAHL[a] : 'Alle'} ${n(a)}</button>`).join('');
    const l = alle.filter(m => !W.art || m.art === W.art).sort((a, b) => !!a.fertig - !!b.fertig || (a.datum || '9').localeCompare(b.datum || '9'));
    $('merk').innerHTML = l.map(m => `<div class="mk${m.fertig ? ' fertig' : ''}">${hak(m)}<button type="button" class="t" data-m="${esc(m.id)}">${esc(m.text)}${m.notiz || m.datum ? `<small>${[m.datum && `<span class="nb${ueberfaellig(m) ? ' neg">seit ' : '">bis '}` + kurz(m.datum) + '</span>', m.notiz && esc(m.notiz)].filter(Boolean).join(' · ')}</small>` : ''}</button>${W.art ? '' : `<span class="art">${m.art}</span>`}</div>`).join('')
      || '<div class="empty-state">Noch nichts gemerkt.<br>Tippe auf <b>+</b>, um etwas festzuhalten.</div>';
  }

  // ───────── Planer: Tagesansicht ─────────
  // Links die eine Person, rechts die andere, Gemeinsames über beide. Die Zeitachse ist elastisch: Belegtes wächst mit Dauer und Text,
  // gemeinsame freie Zeit wird ein schmaler Balken. So bleibt die Reihenfolge und Gleichzeitigkeit wahr, ohne leere Stunden zu zeigen.
  const minu = x => x.slice(0, 2) * 60 + +x.slice(3), uhr = m => `${String(Math.floor(m / 60) % 24).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
  const spanne = m => [m >= 60 && Math.floor(m / 60) + '\u00a0Std.', m % 60 && m % 60 + '\u00a0Min.'].filter(Boolean).join('\u00a0');
  /** Termine eines Tages mit Uhrzeit, a und b in Minuten. s: 0 = links, 1 = rechts, 2 = beide oder ohne Person. */
  function tagZeiten(k) {
    return amTag(k).filter(t => t.zeit && !(t.mehr && t.von < k && t.bis > k)).map(t => {
      const a = t.von < k ? 0 : minu(t.zeit), e = t.mehr ? (t.bis > k ? 1440 : minu(t.ende)) : t.ende ? minu(t.ende) : a + 60, p = PERSONEN.indexOf(kal(t.kal).wer);
      return { t, a, b: Math.max(a + 5, Math.min(1440, e <= a ? 1440 : e)), s: p < 0 ? 2 : p };
    }).sort((x, y) => x.a - y.a || y.b - x.b);
  }
  const trifft = (x, y) => x.a < y.b && y.a < x.b;
  /** Erste Zeit, in der beide etwas Eigenes haben */
  function parallel(l) { for (const x of l) for (const y of l) if (x.s === 0 && y.s === 1 && trifft(x, y)) return [Math.max(x.a, y.a), Math.min(x.b, y.b)]; }
  /** Echter Konflikt: dieselbe Person ist doppelt verplant */
  function stoss(l) { for (const [i, x] of l.entries()) for (const y of l.slice(i + 1)) if (trifft(x, y) && x.s + y.s !== 1) { const p = Math.min(x.s, y.s); return [p < 2 ? PERSONEN[p] : 'Ihr', Math.max(x.a, y.a), Math.min(x.b, y.b)]; } }
  /** Zeiten, in denen niemand etwas hat, ab 45 Minuten, zwischen 8 und 23 Uhr */
  function gemeinsamFrei(l) {
    const f = []; let bis = 480;
    l.forEach(x => { if (x.a - bis >= 45) f.push([bis, x.a]); bis = Math.max(bis, x.b); });
    if (1380 - bis >= 45) f.push([bis, 1440]);
    return f;
  }

  function zeigeTag(k) { W.tag = k; if (k) W.woche = +(k > plusTage(W.d.heute, 6 - wochentag(W.d.heute))); document.body.classList.toggle('tagan', !!k); renderKopf(); renderWoche(); }
  const tagGibtEs = k => { const mo = plusTage(W.d.heute, -wochentag(W.d.heute)); return k >= mo && k <= plusTage(mo, 13); };

  function renderTagKopf() {
    const k = W.tag, h = W.d.heute, l = tagZeiten(k), n = k === h ? minu(W.d.jetzt) : 0, f = gemeinsamFrei(l).filter(x => x[1] > n), st = stoss(l);
    const am = f.find(x => x[1] === 1440) || f.sort((x, y) => (y[1] - y[0]) - (x[1] - x[0]))[0];
    $('wirLabel').textContent = k === h ? 'Heute' : k === plusTage(h, 1) ? 'Morgen' : k === plusTage(h, -1) ? 'Gestern' : tagText(k, { month: 'long', year: 'numeric' });
    $('wirBig').classList.remove('lang');
    $('wirBig').textContent = tagText(k, { weekday: 'long' }) + ', ' + kurz(k).replace(' ', '');
    $('wirSub').innerHTML = st ? `<span class="stoss">${esc(st[0])} doppelt verplant ab ${uhr(st[1])}\u00a0Uhr</span>` : k < h ? '' : `<span>${!l.length ? 'Den ganzen Tag gemeinsam frei' : !am ? 'Keine gemeinsame freie Zeit' : am[1] === 1440 ? (am[0] <= n ? 'Jetzt gemeinsam frei' : `Gemeinsam frei ab ${uhr(am[0])}\u00a0Uhr`) : `Gemeinsam frei ${uhr(am[0])} bis ${uhr(am[1])}\u00a0Uhr`}</span>`;
  }

  function renderTag() {
    const k = W.tag, h = W.d.heute, mo = plusTage(k, -wochentag(k)), l = tagZeiten(k), jetzt = k === h ? minu(W.d.jetzt) : k < h ? 1440 : -1;
    wocheKopf(mo, k === h ? 'tag' : '');
    $('tagLeiste').innerHTML = Array.from({ length: 7 }, (_, i) => plusTage(mo, i)).map(x => {
      const da = amTag(x), f = [...new Set(W.d.kalender.filter(c => da.some(t => t.kal === c.id)).map(c => c.farbe))].slice(0, 4);
      return `<button type="button" data-tag="${x}" class="${x === h ? 'heute' : ''}" aria-pressed="${x === k}" aria-label="${tagText(x, { weekday: 'long', day: 'numeric', month: 'long' })}"><small>${tagText(x, { weekday: 'short' })}</small><b class="num">${tagD(x).getUTCDate()}</b><span class="pkt">${f.map(c => `<i class="${c}"></i>`).join('')}</span></button>`;
    }).join('');

    // Oben: was keine Uhrzeit hat
    const hin = W.d.hinweise.filter(x => x.tag === k).map(x => esc(x.text)).join(' · ');
    const ganz = amTag(k).filter(t => !l.some(x => x.t === t)).map(t => `<button type="button" class="ev ${kal(t.kal).farbe}" data-t="${esc(t.id)}"><i></i><span class="t">${esc(t.text)}<small><span>ganztägig</span></small></span>${werHtml(t)}</button>`).join('')
      + W.d.liste.filter(m => m.datum === k && !m.fertig).map(m => `<div class="ev px">${hak(m)}<button type="button" class="t" style="text-align:left" data-m="${esc(m.id)}">${esc(m.text)}${m.uhr ? `<small><span>${m.uhr}\u00a0Uhr</span></small>` : ''}</button></div>`).join('');
    const spalte = p => { const x = W.d.kalender.find(y => y.wer === PERSONEN[p]); return x ? x.farbe : 'px'; };

    // Abschnitte zwischen allen Anfängen und Enden, dazu die freie Zeit davor und danach
    const frei = gemeinsamFrei(l), pkt = [...new Set([...l.flatMap(x => [x.a, x.b]), ...frei.flat()])].sort((a, b) => a - b);
    const seg = pkt.slice(1).map((b, i) => { const a = pkt[i], fr = frei.some(f => f[0] <= a && f[1] >= b); return { a, b, fr, h: fr ? 46 : 22 + Math.min(56, (b - a) * .4) }; });

    // Nebeneinander: Gruppen, die sich zeitlich berühren. Eigenes außen, Gemeinsames in der Mitte
    const gruppen = []; let ende = -1;
    l.forEach(x => { if (x.a >= ende) gruppen.push([]); gruppen[gruppen.length - 1].push(x); ende = Math.max(ende, x.b); });
    gruppen.forEach(g => {
      const spur = s => { const b = []; g.filter(x => x.s === s).forEach(x => { let i = b.findIndex(e => e <= x.a); if (i < 0) i = b.length; b[i] = x.b; x.i = i; }); return b.length; };
      const n = [spur(0), spur(1), spur(2)], rand = n[2] && n[0] + n[1] ? 100 / (1 + !!n[0] + !!n[1]) : 50, von = [0, 100 - rand, n[0] ? rand : 0], br = [rand, rand, 100 - (n[0] ? rand : 0) - (n[1] ? rand : 0)];
      g.forEach(x => { x.w = br[x.s] / n[x.s]; x.l = von[x.s] + x.i * x.w; });
    });
    const block = x => { const t = x.t, eng = x.w < 45, z = t.mehr ? (t.von < k ? 'bis ' + t.ende : 'ab ' + t.zeit) : !t.ende ? 'ab ' + t.zeit : eng ? `${t.zeit}</span> <span>bis ${t.ende}` : `${t.zeit} bis ${t.ende}`, mehr = [t.ort, x.s === 2 && kal(t.kal).wer !== 'Beide' && kal(t.kal).name].filter(Boolean).map(esc);
      return `<button type="button" class="bl ${kal(t.kal).farbe}${x.b <= jetzt ? ' vorbei' : ''}" data-t="${esc(t.id)}" style="left:calc(${x.l}% + 2px);width:calc(${x.w}% - 4px)"><b>${esc(t.text)}</b><small><span>${z}${x.w > 60 ? '\u00a0Uhr' : ''}</span>${x.w > 60 ? mehr.map(y => ' · ' + y).join('') : ''}</small>${x.w > 60 ? '' : mehr.map(y => `<small>${y}</small>`).join('')}</button>`; };

    $('woche').innerHTML = (hin || ganz ? `<div class="tg-ganz">${hin && `<div class="hinweis">${hin}</div>`}${ganz}</div>` : '')
      + (l.length ? `<div class="tg-kopf">${PERSONEN.slice(0, 2).map((p, i) => `<span class="${spalte(i)}">${esc(p)}</span>`).join('')}</div>` : '') + `<div class="tg${l.length ? '' : ' leer'}"><div class="tg-f">${l.map(block).join('')}</div></div>`;
    const feld = $('woche').querySelector('.tg-f'), tg = feld.parentNode, bl = [...feld.children];

    // Jeder Termin wird so hoch, dass sein Text ganz hineinpasst; die Abschnitte darunter wachsen mit
    l.forEach((x, i) => { const d = seg.filter(s => s.a >= x.a && s.b <= x.b), fehlt = bl[i].offsetHeight + 4 - d.reduce((s, y) => s + y.h, 0); if (fehlt > 0) d.forEach(s => s.h += fehlt / d.length); });
    let y = 0; const pos = new Map(); seg.forEach(s => { s.y = y; pos.set(s.a, y); y += s.h; }); if (seg.length) pos.set(seg[seg.length - 1].b, y);
    l.forEach((x, i) => { bl[i].style.top = pos.get(x.a) + 2 + 'px'; bl[i].style.height = pos.get(x.b) - pos.get(x.a) - 4 + 'px'; });

    const knopf = (cls, text, a, b, wer, stil) => `<button type="button" class="${cls}" style="${stil}" data-neu="${k}" data-zeit="${uhr(a)}" data-ende="${uhr(b)}" data-wer="${esc(wer)}" aria-label="Neuer Termin um ${uhr(a)} Uhr, ${esc(wer)}">${text}</button>`;
    let zus = seg.filter(s => s.fr).map(s => {
      const stil = `top:${s.y + 2}px;height:${s.h - 4}px`; if (s.b <= jetzt) return `<div class="bd vorbei" style="${stil}">Beide frei</div>`;
      const los = Math.max(s.a, Math.ceil(jetzt / 15) * 15), a = s.a === 480 && s.b < 1440 && los === 480 ? Math.max(480, s.b - 60) : los;
      return knopf('bd', `<span>${l.length ? 'Beide frei' : 'Den ganzen Tag frei'}</span><small>${s.b === 1440 ? '' : s.a === 480 ? 'bis ' + uhr(s.b) + '\u00a0Uhr' : spanne(s.b - los)}</small>`, Math.min(a, 1410), Math.min(a + 60, s.b, 1439), 'Beide', stil);
    }).join('');
    // Hat nur einer etwas, ist beim anderen Platz zum Eintragen
    [0, 1].forEach(p => {
      let r = null; const zu = () => { if (r && r.h >= 40 && r.b > jetzt) zus += knopf('fr', 'frei', Math.max(r.a, Math.ceil(jetzt / 15) * 15), r.b, PERSONEN[p], `left:calc(${p * 50}% + 2px);width:calc(50% - 4px);top:${r.y + 2}px;height:${r.h - 4}px`); r = null; };
      seg.forEach(s => { if (s.fr || !l.some(x => trifft(x, s)) || l.some(x => (x.s === p || x.s === 2) && trifft(x, s))) return zu(); if (r) { r.h += s.h; r.b = s.b; } else r = { ...s }; }); zu();
    });
    const da = seg.find(s => s.a <= jetzt && s.b > jetzt);
    if (k === h && da) zus += `<div class="jetzt" style="top:${da.fr ? da.y + 7 : da.y + da.h * (jetzt - da.a) / (da.b - da.a)}px"></div>`;
    feld.insertAdjacentHTML('beforeend', zus); feld.style.height = tg.style.height = y + 'px';
    tg.insertAdjacentHTML('afterbegin', [...pos].filter(([m]) => l.length && m < 1440 && !(m === 480 && frei[0] && frei[0][0] === 480)).map(([m, o]) => `<span class="tg-z" style="top:${o}px">${uhr(m)}</span>`).join(''));
  }
  /** Neuer Termin mit Zeit und Person aus der angetippten Lücke */
  function neuInLuecke(x) {
    openWir('termin', null, x.neu); const k = eintragbar().find(y => y.wer === x.wer); if (k) W.wer = k.id;
    $('wirZeit').value = x.zeit; $('wirEnde').value = x.ende; $('wirGanz').setAttribute('aria-checked', 'false'); W.dauer = dauer(x.zeit, x.ende); renderWirSheet();
  }
  document.addEventListener('keydown', ev => { if (ev.key === 'Escape' && S.view === 'wir' && W.tag && !wirOffen() && !isSetOpen()) zeigeTag(''); }, true); // vor den Fenstern, sonst schließt ein Druck beides
  let wisch = null;
  $('woche').addEventListener('touchstart', ev => { const t = ev.touches[0]; wisch = W.tag && ev.touches.length === 1 && t.clientX > 30 ? [t.clientX, t.clientY] : null; }, { passive: true });
  $('woche').addEventListener('touchend', ev => {
    if (!wisch) return; const t = ev.changedTouches[0], x = t.clientX - wisch[0], y = t.clientY - wisch[1]; wisch = null;
    const k = plusTage(W.tag, x < 0 ? 1 : -1); if (Math.abs(x) > 60 && Math.abs(x) > 2 * Math.abs(y) && tagGibtEs(k)) zeigeTag(k);
  });
  let tagBreite = 0; addEventListener('resize', () => { if (W.tag && innerWidth !== tagBreite) { tagBreite = innerWidth; renderTag(); } });

  // ───────── Planer: Eingabe ─────────
  const wirOffen = () => $('wirSheet').classList.contains('open');
  /** e = vorhandener Termin oder Merkeintrag, sonst Vorgaben wie { typ, von } */
  function openWir(typ, e, von) {
    if (!W.d) return;
    W.edit = e || null; W.typ = typ; const h = W.d.heute, start = von || W.tag || (W.woche ? plusTage(h, 7 - wochentag(h)) : h);
    $('wirText').value = e ? e.text : ''; $('wirText').classList.remove('missing');
    W.wer = e && e.kal || (eintragbar().find(k => k.wer === 'Beide') || eintragbar()[0] || { id: '' }).id; W.merkArt = e && e.art || W.art || 'Idee';
    $('wirVon').value = e && e.von || start; $('wirBis').value = e && e.bis || ''; $('wirZeit').value = e && e.zeit || ''; $('wirEnde').value = e && e.ende || '';
    $('wirGanz').setAttribute('aria-checked', !!e && !e.zeit); W.dauer = e && e.zeit ? (e.ende ? dauer(e.zeit, e.ende) : 0) : 60;
    $('wirNotiz').value = e && e.notiz || ''; $('wirDat').value = e && e.datum || ''; $('wirUhr').value = e && e.uhr || '';
    wirLoeschen(false); renderWirSheet();
    $('scrim').classList.add('open'); $('wirSheet').classList.add('open');
    if (!e) setTimeout(() => $('wirText').focus(), 320);
  }
  function renderWirSheet() {
    const t = W.typ === 'termin', e = W.edit, neu = !e || !e.id, ganz = $('wirGanz').getAttribute('aria-checked') === 'true', serie = !!(e && e.serie), fremd = t && !!(e && e.id) && !eintragbar().some(k => k.id === e.kal), mehr = !!(e && e.mehr), fest = serie || fremd || mehr;
    $('wirTitel').textContent = neu ? (e ? 'Termin planen' : 'Neuer Eintrag') : fest ? 'Termin' : t ? 'Termin bearbeiten' : 'Eintrag bearbeiten';
    $('wirTyp').classList.toggle('weg', !!e); $('wirTyp').querySelectorAll('button').forEach(b => b.classList.toggle('on', b.dataset.t === W.typ));
    $('wirText').placeholder = t ? 'Was steht an?' : 'Was wollt ihr euch merken?';
    $('wirTermin').classList.toggle('weg', !t); $('wirMerk').classList.toggle('weg', t);
    $('wirWer').innerHTML = (fest ? [kal(e.kal)] : eintragbar()).map(k => `<button type="button" class="chip ${k.farbe}${W.wer === k.id ? ' on' : ''}" aria-pressed="${W.wer === k.id}" data-k="${esc(k.id)}"><i></i>${esc(k.name)}</button>`).join('');
    $('wirArt').innerHTML = ARTEN.map(a => `<button type="button" class="chip${W.merkArt === a ? ' on' : ''}" aria-pressed="${W.merkArt === a}" data-a="${a}">${a}</button>`).join('');
    $('wirVonName').textContent = ganz ? 'Von' : 'Am';
    $('wirBisZ').classList.toggle('weg', !ganz); $('wirZeitZ').classList.toggle('weg', ganz); $('wirDatZ').classList.toggle('weg', W.merkArt !== 'Erinnerung'); $('wirUhrZ').classList.toggle('weg', !$('wirDat').value);
    $('wirNote').textContent = serie ? 'Dieser Termin wiederholt sich. Ändern könnt ihr ihn im Google Kalender.' : mehr ? 'Dieser Termin geht mit Uhrzeit über mehrere Tage. Ändern könnt ihr ihn im Google Kalender.' : fremd ? 'Dieser Kalender wird hier nur angezeigt.' : eintragbar().length ? 'Steht nach dem Speichern in eurem Google Kalender.' : 'Erst bei „Kalender im Planer“ einen Kalender zum Eintragen freigeben.';
    renderStoss();
    $('wirDel').classList.toggle('weg', neu); $('wirPlan').classList.toggle('weg', t || neu);
    $('wirKnoepfe').classList.toggle('weg', fest);
    $('wirSheet').querySelectorAll('#wirText, #wirTermin input, #wirTermin button').forEach(x => x.disabled = fest);
  }
  /** Sagt vor dem Speichern, wenn jemand zu dieser Zeit schon etwas hat. Verhindert nichts. */
  function renderStoss() {
    const k = $('wirVon').value, z = $('wirZeit').value, b = $('wirEnde').value, wer = kal(W.wer).wer;
    if (W.typ !== 'termin' || $('wirGanz').getAttribute('aria-checked') === 'true' || !k || !z || !wer) return $('wirStoss').innerHTML = '';
    if (!tagGibtEs(k)) return $('wirStoss').innerHTML = k > W.d.heute ? '<small>Ob sich etwas überschneidet, sieht die App nur für diese und nächste Woche.</small>' : '';
    const neu = { a: minu(z), b: minu(z) + (b && dauer(z, b) || 60) }, id = W.edit && W.edit.id;
    const l = tagZeiten(k).filter(x => { const w = kal(x.t.kal).wer; return x.t.id !== id && trifft(x, neu) && w && (w === wer || w === 'Beide' || wer === 'Beide'); });
    $('wirStoss').innerHTML = l.slice(0, 2).map(({ t }) => { const c = kal(t.kal);
      return `<div class="${c.farbe}"><i></i><span>${c.wer === 'Beide' ? 'Ihr habt' : esc(c.wer) + ' hat'} da schon: <b>${esc(t.text)}</b>${t.mehr ? '' : `, <span class="nb">${t.zeit}${t.ende ? ' bis ' + t.ende : ''}\u00a0Uhr</span>`}</span></div>`; }).join('')
      + (l.length > 2 ? `<small>und noch ${l.length - 2}</small>` : '');
  }
  function closeWir() { $('scrim').classList.remove('open'); $('wirSheet').classList.remove('open'); if (document.activeElement) document.activeElement.blur(); }
  function wirLoeschen(frage) {
    const b = $('wirDel'); if (!b.dataset.html) b.dataset.html = b.innerHTML;
    b.classList.toggle('confirm', frage); b.innerHTML = frage ? 'Löschen?' : b.dataset.html;
  }
  async function wirSende(fn, wert, text, cls) {
    if (S.busy) return; S.busy++; setSync('busy');
    try { zeigeWir(await call(fn, wert)); setSync('ok'); closeWir(); if (text) toast(text, cls); }
    catch (e) { setSync('err'); toast(errMsg(e), true); if (/inzwischen/.test(errMsg(e)) && !wirOffen()) loadWir(); } finally { S.busy--; }
  }
  /** Minuten bis zum Ende. Kleiner als der Beginn heißt: nach Mitternacht. */
  const dauer = (a, b) => { const m = x => x.slice(0, 2) * 60 + +x.slice(3); return (m(b) - m(a) + 1440) % 1440; };
  function wirSpeichern() {
    const text = $('wirText').value.trim(), id = W.edit && W.edit.id || null, stand = W.edit && W.edit.stand;
    if (!text) { $('wirText').classList.add('missing'); return $('wirText').focus(); }
    if (W.typ === 'merk') return wirSende('apiPlanerMerk', { id, stand, text, art: W.merkArt, notiz: $('wirNotiz').value.trim(), datum: W.merkArt === 'Erinnerung' ? $('wirDat').value : '', uhr: W.merkArt === 'Erinnerung' && $('wirDat').value ? $('wirUhr').value : '', fertig: !!(W.edit && W.edit.fertig) }, 'Gespeichert', 'saved');
    const ganz = $('wirGanz').getAttribute('aria-checked') === 'true', von = $('wirVon').value, bis = ganz && $('wirBis').value || von, zeit = ganz ? '' : $('wirZeit').value, ende = ganz ? '' : $('wirEnde').value;
    const fehler = !W.wer ? 'Es ist kein Kalender zum Eintragen freigegeben.' : !von ? 'Bitte ein Datum wählen.' : !ganz && !zeit ? 'Bitte eine Uhrzeit wählen oder „Ganztägig“ einschalten.' : bis < von || (ende && (dauer(zeit, ende) === 0 || dauer(zeit, ende) > 720)) ? 'Das Ende liegt vor dem Beginn.' : '';
    if (fehler) return toast(fehler, true);
    wirSende('apiPlanerTermin', { id, stand, text, kal: W.wer, von, bis, zeit, ende, ausListe: W.edit && W.edit.ausListe || null }, 'Im Kalender gespeichert', 'saved');
  }

  $('wocheSeg').addEventListener('click', ev => { const b = ev.target.closest('button'); if (!b || !W.d) return; if (b.dataset.w === 'tag') return zeigeTag(W.d.heute); W.woche = +b.dataset.w; zeigeTag(''); });
  $('artChips').addEventListener('click', ev => { const b = ev.target.closest('button'); if (b) { W.art = b.dataset.a; renderMerk(); } });
  $('view-wir').addEventListener('click', ev => {
    if (ev.target.closest('[data-faellig]')) { W.art = ''; renderMerk(); return $('merk').scrollIntoView({ block: 'center', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' }); }
    const b = ev.target.closest('[data-hak],[data-m],[data-t],[data-neu],[data-tag]'); if (!b) return; const x = b.dataset;
    if (x.tag) return zeigeTag(x.tag);
    if (x.zeit) return neuInLuecke(x);
    const m = W.d.liste.find(y => y.id === (x.hak || x.m));
    if (x.hak) return wirSende('apiPlanerMerk', { ...m, fertig: !m.fertig });
    if (x.m) return openWir('merk', m);
    if (x.t) return openWir('termin', W.d.termine.find(y => y.id === x.t));
    openWir('termin', null, x.neu);
  });
  $('wirTyp').addEventListener('click', ev => { const b = ev.target.closest('button'); if (b) { W.typ = b.dataset.t; renderWirSheet(); } });
  $('wirWer').addEventListener('click', ev => { const b = ev.target.closest('button'); if (b) { W.wer = b.dataset.k; renderWirSheet(); } });
  $('wirArt').addEventListener('click', ev => { const b = ev.target.closest('button'); if (b) { W.merkArt = b.dataset.a; renderWirSheet(); } });
  $('wirGanz').addEventListener('click', () => { $('wirGanz').setAttribute('aria-checked', $('wirGanz').getAttribute('aria-checked') !== 'true'); renderWirSheet(); });
  $('wirDat').addEventListener('input', renderWirSheet);
  // Das Ende folgt dem Beginn und behält die Länge; wer es leert, bekommt es nicht zurück
  $('wirZeit').addEventListener('input', () => { const a = $('wirZeit').value; if (a && W.dauer) $('wirEnde').value = uhr((minu(a) + W.dauer) % 1440); renderStoss(); });
  $('wirEnde').addEventListener('input', () => { const a = $('wirZeit').value, b = $('wirEnde').value; W.dauer = a && b ? dauer(a, b) : 0; renderStoss(); });
  $('wirVon').addEventListener('input', renderStoss);
  $('wirText').addEventListener('input', () => $('wirText').classList.remove('missing'));
  $('wirPlan').addEventListener('click', () => openWir('termin', { text: $('wirText').value, ausListe: { id: W.edit.id, stand: W.edit.stand }, kal: W.merkArt === 'Urlaub' ? (eintragbar().find(k => /Urlaub/i.test(k.name)) || {}).id : '', von: $('wirDat').value }));
  $('wirDel').addEventListener('click', () => {
    if (!$('wirDel').classList.contains('confirm')) { wirLoeschen(true); return setTimeout(() => wirLoeschen(false), 3000); }
    wirSende('apiPlanerLoeschen', { typ: W.typ, id: W.edit.id, stand: W.edit.stand }, 'Gelöscht', 'deleted');
  });
  $('wirSheet').addEventListener('submit', ev => { ev.preventDefault(); wirSpeichern(); });
  $('wirZu').addEventListener('click', closeWir); $('scrim').addEventListener('click', closeWir);
  document.addEventListener('keydown', ev => { if (ev.key === 'Escape' && wirOffen()) closeWir(); });

  // ───────── Planer: welche Google Kalender erscheinen, für beide gleich ─────────
  // Zugriff erlaubt man einmal bei Google, alles Weitere steht hier.
  const FARBEN = { p1: 'Blau', p2: 'Orange', pb: 'Grün', pu: 'Rosa', pl: 'Lila', px: 'Grau' };
  let kalNeu = [], kalAuf = '';
  $('kalBtn').innerHTML = $('budBtn').innerHTML;
  $('kalBtn').addEventListener('click', () => {
    if (!W.d) return;
    kalNeu = W.d.alle.map(k => ({ ...k })); kalAuf = ''; SET.busy = false; renderKal(); setPage('kal'); $('kalListe').scrollTop = 0;
    $('scrim').classList.add('open'); $('setSheet').classList.add('open');
  });
  function renderKal() {
    $('kalListe').innerHTML = kalNeu.map((k, i) => {
      const auf = kalAuf === k.id, info = !k.an ? 'Ausgeblendet' : k.hinweis ? 'Kleiner Hinweis am Tag' : (!k.wer ? 'Sonstiges' : k.wer === 'Beide' ? 'Gehört euch beiden' : 'Gehört zu ' + k.wer) + (k.schreiben ? '' : ' · nur ansehen');
      return `<div class="kk ${k.farbe}${k.an ? '' : ' aus'}"><div class="kk-z"><button type="button" class="kk-n" data-i="${i}" data-w="auf"${k.an && !k.hinweis ? ` aria-expanded="${auf}"` : ' disabled'}><i></i><span id="kk-${i}">${esc(k.name)}<small>${esc(info)}</small></span>${k.an && !k.hinweis ? '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" aria-hidden="true"><path d="M6 9l6 6 6-6"/></svg>' : ''}</button>
        <button type="button" class="schalter" role="switch" aria-checked="${k.an}" aria-labelledby="kk-${i}" data-i="${i}" data-w="an"></button></div>` +
        (auf && k.an ? `<div class="kk-m"><div class="chips" role="group" aria-label="Gehört zu">${[...PERSONEN, 'Beide', ''].map(p => `<button type="button" class="chip${k.wer === p ? ' on' : ''}" aria-pressed="${k.wer === p}" data-i="${i}" data-w="wer" data-v="${esc(p)}">${esc(p || 'Sonstiges')}</button>`).join('')}</div>
          <div class="kk-f" role="radiogroup" aria-label="Farbe">${Object.keys(FARBEN).map(f => `<button type="button" class="${f}" role="radio" aria-checked="${k.farbe === f}" aria-label="${FARBEN[f]}" data-i="${i}" data-w="farbe" data-v="${f}"></button>`).join('')}</div>
          ${k.nurLesen ? '' : `<div class="kk-s"><span id="ks-${i}">In der App eintragen</span><button type="button" class="schalter" role="switch" aria-checked="${k.schreiben}" aria-labelledby="ks-${i}" data-i="${i}" data-w="schreiben"></button></div>`}</div>` : '') + '</div>';
    }).join('') || '<div class="empty-state">Noch kein Google Kalender verbunden.</div>';
  }
  $('kalListe').addEventListener('click', ev => {
    const b = ev.target.closest('[data-w]'); if (!b || SET.busy) return; const { i, w, v } = b.dataset, k = kalNeu[i];
    if (w === 'auf') kalAuf = kalAuf === k.id ? '' : k.id; else if (w === 'an' || w === 'schreiben') k[w] = !k[w]; else k[w] = v;
    if (w === 'an') kalAuf = k.an && !k.hinweis ? k.id : '';
    renderKal(); const n = $('kalListe').querySelector(`[data-i="${i}"][data-w="${w}"]${v == null ? '' : `[data-v="${CSS.escape(v)}"]`}`); if (n) n.focus({ preventScroll: true });
  });
  async function saveKal() {
    SET.busy = true; $('setNext').disabled = true; $('setNext').textContent = 'Speichert …'; setSync('busy');
    try {
      zeigeWir(await call('apiPlanerKalender', kalNeu.map(({ id, an, wer, farbe, schreiben }) => ({ id, an, wer, farbe, schreiben }))));
      SET.busy = false; closeSet(); setSync('ok'); toast('Gespeichert', 'saved');
    } catch (e) { SET.busy = false; setPage('kal'); setTitle('Nicht gespeichert'); setSync('err'); toast(errMsg(e), true); }
  }

  // ───────── Benachrichtigungen: Einstellung je Gerät ─────────
  const PUSH_ARTEN = [
    ['Merkliste', [['faellig', 'Fällige Erinnerungen', 'Am eingetragenen Tag'], ['vortag', 'Erinnerung am Vortag', 'Zusätzlich einen Tag vorher'], ['merk', 'Neuer Eintrag', 'In der App, außer deinen eigenen']]],
    ['Termine', [['tag', 'Tagesüberblick', 'Was heute ansteht'], ['bald', 'Kurz vor einem Termin', 'Eine Stunde vorher, eventuell zusätzlich zu Google'], ['termin', 'Neuer Termin', 'In der App, außer deinen eigenen']]],
    ['Haushalt', [['ausgabe', 'Neue Ausgabe', 'In der App, außer deinen eigenen'], ['knapp', 'Budget wird knapp', 'Wenn 80\u00a0% ausgegeben sind'], ['drueber', 'Budget überschritten', 'Sobald es ins Minus geht']]],
  ];
  const PUSH_IDS = PUSH_ARTEN.flatMap(([, l]) => l.map(x => x[0]));
  let push = { uhr: '09:00', an: [] }, pushLauf = false; // was gilt, weiß das Script (S.data.push)
  const pushHolen = () => { if (!pushLauf && S.data.push) push = S.data.push; };
  const pushText = () => push.an.length ? `<span class="nb">${push.an.length} von ${PUSH_IDS.length}</span> an` : 'Alle aus';
  $('pushListe').innerHTML = PUSH_ARTEN.map(([titel, l]) => `<h4>${titel}</h4>` + l.map(([id, name, info]) =>
    `<div class="budget-in"><span id="push-${id}">${name}<small>${info}</small></span><button type="button" class="schalter" role="switch" aria-labelledby="push-${id}" data-push="${id}"></button></div>`).join('')).join('');
  function zeigePush() {
    $('pushAlle').setAttribute('aria-checked', push.an.length > 0); $('pushZahl').innerHTML = pushText(); $('pushUhr').value = push.uhr;
    $('pushListe').querySelectorAll('[data-push]').forEach(b => b.setAttribute('aria-checked', push.an.includes(b.dataset.push)));
  }
  function openPush() { pushHolen(); zeigePush(); setPage('push'); $('pushRest').scrollTop = 0; }
  /** Sofort anzeigen, dann speichern. Schnelles Tippen fasst sich zusammen, bei einem Fehler gilt wieder der alte Stand. */
  async function pushSetzen(neu) {
    const vorher = push; push = { ...push, ...neu }; zeigePush();
    if (!vorher.an.length && !push.an.length) return;
    if (pushLauf) return; pushLauf = true; setSync('busy');
    try {
      let g; do { g = push; S.data.push = await window.haushaltPush(S.data.pushKey, g.an, g.uhr); } while (g !== push);
      setSync('ok');
      pushLauf = false;
    } catch (e) { pushLauf = false; pushHolen(); setSync('err'); toast(errMsg(e), true); }
    zeigePush();
  }
  // Hauptschalter: Ist irgendetwas an, schaltet er alles aus, sonst alles ein
  $('pushAlle').addEventListener('click', () => pushSetzen({ an: push.an.length ? [] : PUSH_IDS }));
  $('pushListe').addEventListener('click', ev => {
    const b = ev.target.closest('[data-push]'); if (!b) return; const id = b.dataset.push;
    pushSetzen({ an: PUSH_IDS.filter(x => x === id ? !push.an.includes(id) : push.an.includes(x)) });
  });
  $('pushUhr').addEventListener('change', () => pushSetzen({ uhr: $('pushUhr').value || '09:00' }));
  $('pushTest').addEventListener('click', () => {
    if (!push.an.length || pushLauf) return toast(pushLauf ? 'Einen Moment, wird gespeichert.' : 'Schalte zuerst eine Benachrichtigung ein.', true);
    toast('Kommt in etwa 10\u00a0Sekunden. Du kannst die App jetzt schließen.'); call('apiPushTest').catch(e => toast(errMsg(e), true));
  });

  // ───────── Fixkosten und Aufteilung ─────────
  const strich = d => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${d}"/></svg>`;
  const HAUS_SCHWEIN = `<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12 1.500 .8 11H3.500v11h17V11h2.700z"/><g fill="var(--bg)" transform="translate(-1.7 -2.2) scale(1.15)"><ellipse cx="11.600" cy="15" rx="4.700" ry="3.400"/><path d="M8.300 16.500h2v3.600h-2zM13 16.500h2v3.600h-2zM15.300 13.500h2.400v2.800h-2.400zM12.800 12.600l2.700-1.900v3z"/></g><path d="M9.800 13h3.200" stroke="currentColor" stroke-width="1.100" stroke-linecap="round"/></svg>`;
  // [Name im Sheet, Symbol, Farben im Diagramm]
  const FIX_ART = [
    [/^Monatlich FIX|^Fixkosten/i, strich('M4 6h16v15H4zM4 10.500h16M8 3v4M16 3v4M14.500 13.800a2.700 2.700 0 1 0 0 4M9 15.200h3.500M9 16.700h3.500'), ['#60a5fa', '#bcdcff']],
    [/Freizeit/i, strich('M4 5h16l-8 9zM12 14v6M8 20.500h8M7 8.500h10M15 5l3-3'), ['#a78bfa', '#d6c9fd']],
    [/spar/i, HAUS_SCHWEIN, ['#f472b6', '#fbc4de']],
    [/miete/i, strich('M5 21V3h14v18M2.500 21h19M9 7h1.500M13.500 7H15M9 11h1.500M13.500 11H15M10 21v-5h4v5'), ['#60a5fa', '#bcdcff']],
    [/Lebensmittel|Drogerie/i, strich('M3 9.500h18l-2 11H5zM7.500 9.500l3-6M16.500 9.500l-3-6M9 13.500v3.500M12 13.500v3.500M15 13.500v3.500'), ['#4ade80', '#b9f5cf']],
    [/Strom/i, strich('M13 2.500L5 14h6l-1 7.500L18.500 10H12z'), ['#facc15', '#fdeeb0']],
    [/Garage|Stellplatz/i, strich('M3 21V9l9-6 9 6v12M7 21v-9h10v9M7 15h10M7 18h10'), ['#94a3b8', '#d3dbe6']],
    [/Internet/i, strich('M3 9.500a13 13 0 0 1 18 0M6.300 13a8.300 8.300 0 0 1 11.400 0M9.500 16.400a3.700 3.700 0 0 1 5 0M12 20h.01'), ['#22d3ee', '#b5f1fa']],
    [/GEZ|Rundfunk/i, strich('M3 8h18v12H3zM8 3l4 5 4-5M7 12h6v4H7zM17 12h.01M17 16h.01'), ['#c08457', '#ecd2be']],
    [/Hausrat/i, strich('M5 11V8a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2v3M3 18v-5a2 2 0 0 1 4 0v2h10v-2a2 2 0 0 1 4 0v5zM6 18v2M18 18v2'), ['#2dd4bf', '#a5efe5']],
    [/Versicherung|Haftpflicht/i, strich('M12 2.500l8 3v6c0 5-3.500 8.500-8 10-4.500-1.500-8-5-8-10v-6zM8.500 12l2.500 2.500 4.500-5'), ['#2dd4bf', '#a5efe5']],
    [/^Abos/i, strich('M4 11V9a3 3 0 0 1 3-3h12M16 3l3 3-3 3M20 13v2a3 3 0 0 1-3 3H5M8 21l-3-3 3-3'), ['#fb923c', '#fdd3ae']],
  ].map(([re, svg, color, flag]) => ({ re, svg, color, flag }));
  const FIX_REST = { svg: strich('M6 3h12v18l-3-2-3 2-3-2-3 2zM9 8h6M9 12h6'), color: ['#94a3b8', '#d3dbe6'] };
  const fixArt = label => FIX_ART.find(x => x.re.test(label)) || FIX_REST;
  /** Logo, wenn die Firma im Namen steht, sonst das passende Symbol. */
  function fixDot(label) {
    const b = brandOf(label); if (b && isDomain(b)) return dotHtml(label);
    const x = fixArt(label);
    return `<div class="dot fic${x.flag ? ' flag' : ''}" style="--c:${x.color[0]}">${x.svg}</div>`;
  }

  let fixJson = '', fixData = null, fixNr = 0;
  async function loadFix(silent) {
    const nr = ++fixNr;
    if (!fixJson) $('fixHead').innerHTML = '<div class="skeleton" style="height:380px;margin-top:20px;grid-column:1/-1"></div>';
    if (!silent) setSync('busy');
    try {
      const d = await call('apiGetFix');
      if (nr !== fixNr) return; // inzwischen gibt es einen neueren Stand
      showFix(d); if (!silent) setSync('ok');
    } catch (e) {
      if (nr !== fixNr) return;
      if (!silent) { setSync('err'); toast(errMsg(e), true); }
      if (!fixJson) $('fixHead').innerHTML = '<div class="notice" style="grid-column:1/-1">Die Fixkosten konnten nicht geladen werden. Tippe oben auf Aktualisieren.</div>';
    }
  }
  function showFix(d) {
    fixNr++;
    const j = JSON.stringify(d); if (j === fixJson) return;
    fixData = d; renderFix(d); fixJson = j;
    if (S.view === 'fix' && pieVisible()) renderPieBig();
  }
  // Änderungen im Sheet erscheinen von selbst
  const fixSync = () => { if (S.view === 'fix' && !document.hidden && !isSetOpen()) loadFix(true); };
  setInterval(fixSync, 30000);
  document.addEventListener('visibilitychange', fixSync);
  document.addEventListener('visibilitychange', () => { if (!document.hidden && S.view === 'wir' && W.d && !S.busy && !wirOffen()) loadWir(); });

  const isFixSum = r => /^Monatlich FIX/i.test(r.label);
  const fixTotal = d => d.total.a + d.total.b;
  /** Alles, was im Monat abfließt: jeder Posten aus "Monatlich FIX" einzeln, dazu Freizeit, Urlaub und Sparen. */
  function fixPie() {
    const d = fixData; if (!d) return [];
    const teile = b => b ? b.rows.map(x => ({ text: x.label, amount: x.month })) : [];
    const rows = (d.fix ? d.fix.rows : []).map(r => ({ label: r.label.replace(/\s*\/\s*Monat$/i, ''), value: r.amount,
      entries: /^Versicherungen/i.test(r.label) ? teile(d.insurance) : /^Abos/i.test(r.label) ? teile(d.abos) : [] }))
      .concat(d.split.filter(r => !d.fix || !isFixSum(r)).map(r => ({ label: r.label, value: r.a + r.b, entries: [] })));
    rows.forEach(r => { r.key = r.label; r.art = fixArt(r.label); r.color = r.art.color; });
    return rows.filter(r => r.value > 0.004).sort((a, b) => b.value - a.value);
  }

  function renderFix(d) {
    const keep = t => esc(t).replace(/(\d)\s+(?=\S)/g, '$1\u00a0'); // Zahl und Einheit bleiben zusammen
    const pct = n => Math.round(n * 100) + '\u00a0%';
    const inner = (l, noteHtml, a, icon) => `${icon ? fixDot(l) : ''}<span class="l">${keep(l)}${noteHtml ? `<small>${noteHtml}</small>` : ''}</span><span class="a num">${money(a)}</span>`;
    const row = (l, note, a, cls) => `<div class="fx ${cls || ''}">${inner(l, keep(note), a, !cls)}</div>`;
    const head = (t, sub, part) => `<div class="list-head"><h2>${t}</h2><span class="sub">${sub}</span>${part ? `<button type="button" class="anp fx-gear" data-part="${part}" aria-label="${t} anpassen">${$('budBtn').innerHTML}</button>` : ''}</div>`;
    const auf = [...document.querySelectorAll('#fixLeft details[open]')].map(x => x.dataset.l);
    const more = (l, a, sub) => `<details data-l="${l}"${auf.includes(l) ? ' open' : ''}><summary class="fx">${inner(l, '', a, true)}</summary><div class="fx-sub">${sub}</div></details>`;
    const geht = i => !!(d.einkommen && d.einkommen[i] && d.einkommen[i].length); // steht im Sheet eine Formel, ändert man es dort
    const person = (i, v) => `<${geht(i) ? `button type="button" data-part="p${i}" aria-label="Einkommen von ${esc(d.names[i])} anpassen"` : 'div'} class="person p${i + 1}"><div class="t"><i></i>${esc(d.names[i])}${geht(i) ? `<span class="stift"><svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 20l1-4L16.500 4.500l3 3L8 19zM14 7l3 3"/></svg>Gehalt</span>` : ''}</div><div class="v num">${money(v)}</div><div class="of nb">${pct(d.share[i])} Anteil</div></${geht(i) ? 'button' : 'div'}>`;

    let fix = '';
    if (d.fix) fix = head('Monatlich fix', d.fix.rows.length + '\u00a0Posten', 'fix') + '<div class="list">' + d.fix.rows.map(r => {
      if (/^Versicherungen/i.test(r.label) && d.insurance) return more('Versicherungen', r.amount, d.insurance.rows.map(x => row(x.label, x.note, x.amount)).join('') + row('Zusammen im Jahr', '', d.insurance.total, 'sum2'));
      if (/^Abos/i.test(r.label) && d.abos) return more('Abos', r.amount, d.abos.rows.map(x => row(x.label, [x.note, x.next].filter(Boolean).join(' · '), x.amount)).join('') + row('Zusammen pro Person', '', d.abos.total, 'sum2'));
      return row(r.label, r.note, r.amount);
    }).join('') + row('Gesamt', '', d.fix.total, 'total') + '</div>';

    const beide = r => [r.a, r.b].map((v, i) => `<span class="p p${i + 1} num"><i></i>${esc(d.names[i])}\u00a0${money(v)}</span>`).join(' ');
    const split = head('Aufteilung', 'pro Monat', 'split') + '<div class="list">' +
      d.split.map(r => `<div class="fx">${inner(isFixSum(r) ? 'Fixkosten' : r.label, beide(r), r.a + r.b, true)}</div>`).join('') +
      `<div class="fx total">${inner('Gesamt', beide(d.total), fixTotal(d))}</div></div>`;

    $('fixHead').innerHTML = `<div class="hero"><div class="hero-row"><div><div class="label">Fixkosten und Aufteilung</div>
        <div class="big num" style="font-size:min(36px,9.500vw)">${eur(fixTotal(d))} <small style="font-size:min(20px,5vw)">€\u00a0/\u00a0Monat</small></div></div>
        <button type="button" class="pie-mini" id="fixMini" aria-label="Kosten als Diagramm anzeigen">${donutSvg(fixPie(), 76, 14, 2.5, 3)}</button></div></div>
      <div class="fx-people"><div class="split-bar"><i class="p1" style="flex:${d.share[0]}"></i><i class="p2" style="flex:${d.share[1]}"></i></div>
      <div class="cards">${person(0, d.total.a)}${person(1, d.total.b)}</div></div>`;
    $('fixLeft').innerHTML = split + fix;
  }
  $('view-fix').addEventListener('click', ev => {
    const g = ev.target.closest('.fx-gear, .person'); if (g) return openKosten(g.dataset.part);
    if (!ev.target.closest('#fixMini')) return;
    pieSide = 'fix'; pieOpenKey = null; renderPieBig(); document.querySelector('.pie-box').scrollTop = 0;
    $('pieModal').classList.add('open'); document.body.classList.add('pie-open');
  });

  /** Änderbare Posten eines Bereichs mit Überschrift und Hinweis für das Eingabefeld. */
  function kostenListe() {
    const d = fixData, mit = (b, hint) => (b ? b.rows : []).filter(x => x.row).map(x => ({ x, hint: hint(x) }));
    if (SET.part === 'split') return [['', mit({ rows: d.split }, () => '')]];
    if (/^p\d/.test(SET.part)) return [['', mit({ rows: d.einkommen[SET.part[1]] }, () => 'netto im Monat')]];
    return [['', mit(d.fix, () => '')], ['Versicherungen', mit(d.insurance, () => 'im Jahr')], ['Abos', mit(d.abos, x => x.voll ? 'im Monat' : 'im Monat pro Person')]].filter(g => g[1].length);
  }
  function openKosten(part) {
    if (!fixData) return;
    SET.part = part; SET.busy = false;
    SET.posten = kostenListe().flatMap(g => g[1]);
    let n = 0;
    $('kosten').innerHTML = kostenListe().map(([t, l]) => (t ? `<h4>${t}</h4>` : '') + l.map(({ x, hint }) =>
      `<label class="budget-in">${x.name ? '' : fixDot(x.label)}<span>${esc(x.name || x.label)}${hint ? `<small>${hint}</small>` : ''}</span><input class="num" data-n="${n++}" inputmode="decimal" placeholder="0" value="${plain(x.edit)}"><b>€</b></label>`).join('')).join('');
    if (/^p\d/.test(part)) { $('kosten').insertAdjacentHTML('afterbegin', '<div class="anteile" id="anteile" aria-live="polite"></div>'); zeigeAnteile(); }
    $('kosten').scrollTop = 0;
    $('kostenNote').textContent = part === 'split' ? `Betrag für beide zusammen, aufgeteilt wird automatisch ${Math.round(fixData.share[0] * 100)}\u00a0% zu ${Math.round(fixData.share[1] * 100)}\u00a0%.` : /^p\d/.test(part) ? 'Gilt sofort für die ganze Aufteilung.' : '';
    setPage('kosten');
    $('scrim').classList.add('open'); $('setSheet').classList.add('open');
  }
  function askKosten() {
    const neu = []; let fehlt = null;
    $('kosten').querySelectorAll('input').forEach(i => {
      const { x, hint } = SET.posten[i.dataset.n], n = parseAmount(i.value), ok = i.value.trim() !== '' && n >= 0 && n <= 100000;
      i.parentNode.classList.toggle('missing', !ok);
      if (!ok) fehlt = fehlt || i; else if (Math.abs(n - x.edit) > 0.004) neu.push({ x, hint, n });
    });
    if (fehlt) { fehlt.focus(); return setTitle('Betrag fehlt'); }
    if (!neu.length) return setTitle('Nichts geändert');
    if (/^p\d/.test(SET.part)) return askEinkommen(neu);
    const alt = fixTotal(fixData), preis = neu.find(({ x }) => !x.voll && /€/.test(x.note || ''));
    const mit = mitBudget(neu);
    ask({ from: 'kosten', mit, title: 'Kosten wirklich ändern?', yes: 'Ja, ändern', done: '✓\u00a0Kosten geändert', cls: 'saved',
      rows: neu.map(({ x, hint, n }) => line(esc(x.label) + (hint ? ' ' + hint : ''), change(x.edit, n))).join('') +
        line('Gesamt im Monat', change(alt, alt + neu.reduce((s, { x, n }) => s + (n - x.edit) * x.f, 0))),
      note: 'Steht danach auch im Google Sheet.' + (!mit && neu.some(({ x }) => /Lebensmittel|Freizeit/i.test(x.label)) ? ' Das Budget in der Übersicht änderst du dort extra.' : '') +
        (preis ? ` Der Text „${preis.x.note}“ im Sheet bleibt stehen.` : ''),
      call: ['apiSetFix', neu.map(({ x, n }) => ({ row: x.row, label: x.label, alt: x.edit, neu: n }))] });
  }
  $('kosten').addEventListener('input', () => { if ($('anteile')) zeigeAnteile(); });
  $('kosten').addEventListener('input', ev => { ev.target.value = ev.target.value.replace(/[^\d,.]/g, ''); ev.target.parentNode.classList.remove('missing'); setTitle(); });

  /** Neue Prozente und Beträge aus den Eingaben; null, solange etwas fehlt. Die Gesamtkosten bleiben gleich. */
  function neueAnteile() {
    const wer = +SET.part[1], summe = l => l.reduce((s, x) => s + x, 0), ein = fixData.einkommen.map(l => summe(l.map(x => x.edit)));
    ein[wer] = summe([...$('kosten').querySelectorAll('input')].map(i => parseAmount(i.value || '0')));
    const alle = ein[0] + ein[1]; if (!(alle > 0) || ein.some(x => x < 0)) return null;
    return ein.map(x => ({ teil: x / alle, betrag: Math.round(fixTotal(fixData) * x / alle * 100) / 100 }));
  }
  function zeigeAnteile() {
    const n = neueAnteile() || [0, 1].map(i => ({ teil: fixData.share[i], betrag: [fixData.total.a, fixData.total.b][i] }));
    $('anteile').innerHTML = `<div class="split-bar">${n.map((x, i) => `<i class="p${i + 1}" style="flex:${x.teil}"></i>`).join('')}</div><div class="zwei">` +
      n.map((x, i) => `<div class="p${i + 1}"><small><i></i>${esc(fixData.names[i])} zahlt ${Math.round(x.teil * 100)}\u00a0%</small><b class="num">${money(x.betrag)}</b></div>`).join('') + '</div>';
  }
  function askEinkommen(neu) {
    const n = neueAnteile(); if (!n) return setTitle('Einkommen fehlt');
    const pct = x => Math.round(x * 100) + '\u00a0%', alt = [fixData.total.a, fixData.total.b];
    ask({ from: 'kosten', title: 'Einkommen wirklich ändern?', yes: 'Ja, ändern', done: '✓\u00a0Einkommen geändert', cls: 'saved',
      rows: neu.map(({ x, n: w }) => line(esc(x.name), change(x.edit, w))).join('') +
        n.map((x, i) => line(`${esc(fixData.names[i])} zahlt <span class="nb">(${pct(x.teil)})</span>`, change(alt[i], x.betrag))).join(''),
      note: 'Steht danach auch im Google Sheet.', call: ['apiSetFix', neu.map(({ x, n: w }) => ({ row: x.row, label: x.label, alt: x.edit, neu: w }))] });
  }

  // ───────── Budget und Fixkosten gehören zusammen ─────────
  const PAAR = { food: /Lebensmittel/i, fun: /Freizeit/i };
  function zeigeMit(o) {
    $('mitZ').classList.toggle('hidden', !o); if (!o) return;
    $('mitName').innerHTML = `${o.text}<small>${o.info}</small>`; $('mit').setAttribute('aria-checked', o.an);
  }
  $('mit').addEventListener('click', () => { if (!SET.busy) $('mit').setAttribute('aria-checked', $('mit').getAttribute('aria-checked') !== 'true'); });
  const mitText = l => l.map(x => `<span class="nb">${esc(x.label)}</span> <span class="nb">${money(x.alt)} → ${money(x.neu)}</span>`).join('<br>');
  /** Budget geändert → gleicher Posten bei den Fixkosten. Vorgewählt nur, wenn beide Beträge bisher gleich waren. */
  function mitFix(diff) {
    if (!fixData) return null;
    const alle = [...(fixData.fix ? fixData.fix.rows : []), ...fixData.split].filter(x => x.row && x.f === 1);
    const l = diff.map(d => ({ d, x: alle.find(x => PAAR[d.k].test(x.label)) })).filter(({ d, x }) => x && x.edit !== d.neu);
    return l.length ? { text: 'Bei den Fixkosten auch ändern', an: l.every(({ d, x }) => x.edit === d.alt), info: mitText(l.map(({ d, x }) => ({ label: x.label, alt: x.edit, neu: d.neu }))),
      wert: l.map(({ d, x }) => ({ row: x.row, label: x.label, alt: x.edit, neu: d.neu })) } : null;
  }
  /** Umgekehrt: Fixkosten geändert → Budget ab dem laufenden Monat. */
  function mitBudget(neu) {
    if (!S.data || !S.data.month || !monthOk()) return null;
    const b = budgets()[0], l = Object.keys(PAAR).map(k => ({ k, p: neu.find(({ x, n }) => x.f === 1 && PAAR[k].test(x.label) && n > 0 && n !== b[k]) })).filter(y => y.p);
    if (!l.length) return null;
    const wert = { monat: S.data.nowKey, alt: { food: b.food, fun: b.fun }, neu: { food: b.food, fun: b.fun } }; l.forEach(({ k, p }) => { wert.neu[k] = p.n; });
    return { text: 'Budget in der Übersicht auch ändern', an: l.every(({ k, p }) => p.x.edit === b[k]), info: mitText(l.map(({ k, p }) => ({ label: NAME[k], alt: b[k], neu: p.n }))), wert };
  }
  /** Plus auf Verlauf und Fixkosten: immer in den laufenden Monat, auch wenn in der Übersicht ein älterer offen war. */
  async function neueAusgabe() {
    if (!S.data) return;
    if (S.key !== S.data.nowKey) { const jetzt = S.data.nowKey; await load(jetzt); if (S.key !== jetzt) return; }
    openSheet(null);
  }

  function barChart(rows, field, budgetField, color) {
    if (!rows.length) return '<div class="empty-state">Noch keine Daten</div>';
    const W = WIDE.matches ? 760 : 340, H = WIDE.matches ? 230 : 170, padL = WIDE.matches ? 38 : 30, padB = 22, padT = 8;
    const max = Math.max(...rows.map(r => Math.max(r[field] || 0, r[budgetField] || 0))) * 1.1 || 1;
    const nice = niceStep(max / 3);
    const top = Math.ceil(max / nice) * nice;
    const y = v => padT + (H - padT - padB) * (1 - v / top);
    const bw = (W - padL) / rows.length;
    let g = '';
    for (let v = 0; v <= top; v += nice) {
      g += `<line x1="${padL}" x2="${W}" y1="${y(v)}" y2="${y(v)}" stroke="var(--line)" stroke-width="1"/>`;
      g += `<text x="${padL - 6}" y="${y(v) + 3}" text-anchor="end">${v}</text>`;
    }
    rows.forEach((r, i) => {
      const x = padL + i * bw + bw * 0.18, w = bw * 0.64;
      const v = Math.max(0, r[field] || 0);
      const over = r[budgetField] != null && v > r[budgetField];
      g += `<rect x="${x}" y="${y(v)}" width="${w}" height="${Math.max(0, y(0) - y(v))}" rx="${Math.min(5, w / 3)}" fill="${over ? 'var(--neg)' : color}" opacity="${over ? .85 : .9}"><title>${esc(r.name)}: ${eur(v)}\u00a0€</title></rect>`;
      if (r[budgetField] != null) {
        g += `<line x1="${padL + i * bw + 2}" x2="${padL + (i + 1) * bw - 2}" y1="${y(r[budgetField])}" y2="${y(r[budgetField])}" stroke="var(--text)" stroke-opacity=".55" stroke-width="1.5" stroke-dasharray="3 3"/>`;
      }
      const mon = r.name.slice(0, 3);
      g += `<text x="${padL + i * bw + bw / 2}" y="${H - 6}" text-anchor="middle">${esc(mon)}</text>`;
    });
    return `<svg viewBox="0 0 ${W} ${H}" width="100%" role="img" aria-label="Balkendiagramm">${g}</svg>`;
  }
  function niceStep(x) {
    const p = Math.pow(10, Math.floor(Math.log10(x))); const f = x / p;
    return (f < 1.5 ? 1 : f < 3 ? 2 : f < 7 ? 5 : 10) * p;
  }

  // ───────── Start ─────────
  /** Beim Öffnen alles auf einmal laden, damit das Wechseln der Reiter nicht wartet. */
  async function start() {
    const fertig = () => $('start').classList.add('fertig');
    const spaetestens = setTimeout(fertig, 20000); // hängt eine Abfrage, geht es trotzdem weiter
    await Promise.all([load(null), loadHistory(true), loadFix(true), loadWir(true)]);
    clearTimeout(spaetestens); fertig();
  }
  window.addEventListener('DOMContentLoaded', () => { placePie();
    if (!window.haushaltVerbunden()) return $('start').classList.add('fertig');
    const alt = window.haushaltStand(); if (alt) applyState(alt);
    start(); });
})();

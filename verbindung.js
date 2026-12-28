// Verbindung zum Google Sheet (über Apps Script) und einmaliges Verbinden des Handys.
(function () {
  'use strict';
  const API = window.HAUSHALT_API;
  const K = 'haushalt.schluessel', STAND = 'haushalt.stand';
  const lies = k => { try { return localStorage.getItem(k); } catch (e) { return null; } };
  const schreib = (k, v) => { try { v == null ? localStorage.removeItem(k) : localStorage.setItem(k, v); } catch (e) { /* voll oder gesperrt */ } };
  // Zweites App-Symbol: für Geräte mit gewähltem Design und über die Adresse mit ?2 (so lässt es sich vor dem Verbinden installieren)
  if (location.search === '?2' || !['null', null].includes(lies('haushalt.oberflaeche'))) {
    document.querySelector('link[rel=manifest]').href = 'manifest2.webmanifest';
    document.querySelectorAll('link[rel*=icon]').forEach(l => { l.href = l.getAttribute('href').replace('icon-', 'icon2-'); });
    document.querySelector('#verbinden img').src = 'icon2-192.png';
  }
  const neueId = () => Array.from(crypto.getRandomValues(new Uint8Array(16)), b => b.toString(16).padStart(2, '0')).join('');

  async function sende(body) {
    const ab = new AbortController(), t = setTimeout(() => ab.abort(), 45000);
    let r, text;
    try {
      // text/plain, damit der Browser keine Vorabfrage schickt (die beantwortet Apps Script nicht)
      r = await fetch(API, { method: 'POST', body: JSON.stringify(body), headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        credentials: 'omit', redirect: 'follow', cache: 'no-store', signal: ab.signal });
      text = await r.text();
    } catch (e) { const f = new Error('Keine Verbindung.'); f.netz = true; throw f; }
    finally { clearTimeout(t); }
    let j;
    try { j = JSON.parse(text); } catch (e) { const f = new Error('Google antwortet gerade nicht richtig.'); f.netz = true; throw f; }
    if (!j.ok) { const f = new Error(j.error || 'Unbekannter Fehler.'); f.zugang = j.code === 'zugang'; throw f; }
    return j.data;
  }

  window.haushaltCall = async function (fn, ...args) {
    const schluessel = lies(K);
    if (!schluessel) { zeigeVerbinden(); throw new Error('Dieses Gerät ist nicht verbunden.'); }
    const body = { fn, args, schluessel, id: neueId() };
    let d;
    try {
      try { d = await sende(body); }
      catch (e) { // einmal wiederholen; dank gleicher id wird nichts doppelt gespeichert
        if (!e.netz) throw e;
        await new Promise(r => setTimeout(r, 1200));
        d = await sende(body);
      }
    } catch (e) {
      if (e.zugang && lies(K) === schluessel) { schreib(K, null); schreib(STAND, null); schreib('haushalt.oberflaeche', null); if (window.caches) caches.delete('zugang'); zeigeVerbinden(e.message); }
      throw e;
    }
    if (d && d.nowKey && d.key === d.nowKey) schreib(STAND, JSON.stringify(d));
    return d;
  };
  /** Benachrichtigungen für dieses Gerät speichern. Muss direkt aus einem Tippen kommen, sonst fragt das iPhone nicht. */
  window.haushaltPush = async function (pushKey, an, uhr) {
    if (!an.length) return window.haushaltCall('apiPushAnmelden', '', an, uhr);
    if (!('PushManager' in window) || !('Notification' in window)) throw new Error('Auf dem iPhone geht das nur in der installierten App, ab iOS\u00a016.4.');
    if (await Notification.requestPermission() !== 'granted') throw new Error('Benachrichtigungen sind für diese App in den Geräteeinstellungen ausgeschaltet.');
    const reg = await navigator.serviceWorker.ready, text = b => btoa(String.fromCharCode(...new Uint8Array(b))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    let abo = await reg.pushManager.getSubscription();
    if (abo && !(abo.options.applicationServerKey && text(abo.options.applicationServerKey) === pushKey)) { await abo.unsubscribe(); abo = null; }
    if (!abo) abo = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: Uint8Array.from(atob(pushKey.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0)) });
    // Der Hintergrunddienst kommt nicht an den normalen Speicher, deshalb liegt der Zugang für ihn hier
    await (await caches.open('zugang')).put('zugang', new Response(JSON.stringify({ api: API, schluessel: lies(K) })));
    return window.haushaltCall('apiPushAnmelden', abo.endpoint, an, uhr);
  };
  // Letzter bekannter Stand: erscheint beim Öffnen sofort, danach kommen die aktuellen Zahlen
  window.haushaltStand = () => {
    try {
      const d = lies(K) ? JSON.parse(lies(STAND)) : null, j = new Date();
      const monat = j.getFullYear() + '-' + String(j.getMonth() + 1).padStart(2, '0');
      return d && d.nowKey === monat ? d : null; // nach dem Monatswechsel nichts Altes zeigen
    } catch (e) { return null; }
  };
  window.haushaltVerbunden = () => { if (lies(K)) return true; zeigeVerbinden(); return false; };

  function zeigeVerbinden(hinweis) {
    const v = document.getElementById('verbinden');
    document.getElementById('vbFehler').textContent = hinweis || '';
    v.classList.remove('hidden');
  }
  document.getElementById('vbForm').addEventListener('submit', async ev => {
    ev.preventDefault();
    const feld = document.getElementById('vbCode'), knopf = document.getElementById('vbKnopf'), fehler = document.getElementById('vbFehler');
    const code = feld.value.toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (code.length !== 10) { fehler.textContent = 'Der Code hat 10 Zeichen.'; feld.focus(); return; }
    knopf.disabled = true; knopf.textContent = 'Verbinde …'; fehler.textContent = '';
    try {
      const d = await sende({ fn: 'verbinden', code });
      schreib(K, d.schluessel);
      if (lies(K) !== d.schluessel) throw new Error('Das Gerät kann den Zugang nicht speichern. Bitte nicht im privaten Modus öffnen.');
      if (navigator.storage && navigator.storage.persist) navigator.storage.persist();
      location.reload();
    } catch (e) { fehler.textContent = e.message; knopf.disabled = false; knopf.textContent = 'Verbinden'; }
  });
  document.getElementById('vbCode').addEventListener('input', ev => {
    const c = ev.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 10);
    ev.target.value = c.length > 5 ? c.slice(0, 5) + '-' + c.slice(5) : c;
  });

  // Logo lädt nicht → Buchstabe
  document.addEventListener('error', ev => {
    const i = ev.target; if (!i || i.tagName !== 'IMG') return;
    if (i.classList.contains('chip-ic')) return i.remove();
    const p = i.parentNode; if (!p || !i.dataset.l) return;
    p.classList.remove('logo'); p.textContent = i.dataset.l;
  }, true);

  // Zurück schließt offene Fenster, verlässt aber nie die App.
  function zurueck() {
    const el = id => document.getElementById(id), offen = id => el(id).classList.contains('open');
    if (offen('setSheet') && !el('setBack').classList.contains('hidden')) return el('setBack').click();
    if (['monthMenu', 'setSheet', 'sheet', 'pieModal', 'wirSheet'].some(offen) || (document.body.classList.contains('wir') && document.body.classList.contains('tagan'))) return document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    const start = document.querySelector('#viewSeg [data-view="month"]');
    if (!start.classList.contains('on')) start.click();
  }
  if (navigator.standalone) { // iPhone: vom linken Rand nach rechts wischen
    let von = null;
    document.addEventListener('touchstart', ev => { const f = ev.touches[0]; von = ev.touches.length === 1 && f.clientX <= 30 ? f : null; }, { passive: true, capture: true });
    document.addEventListener('touchend', ev => {
      if (!von) return;
      const f = ev.changedTouches[0], dx = f.clientX - von.clientX, dy = Math.abs(f.clientY - von.clientY); von = null;
      if (dx > 70 && dy < dx / 2) zurueck();
    }, { passive: true, capture: true });
  } else if (/Android/i.test(navigator.userAgent) && window.matchMedia('(display-mode: standalone)').matches) { // Android: Zurück-Taste
    // Chrome überspringt Verlaufseinträge, die ohne Antippen entstanden sind. Deshalb wird bei jedem Tippen ein Vorrat angelegt,
    // von dem jedes Zurück einen verbraucht.
    const VORRAT = 40, stand = () => (history.state && history.state.vorrat) || 0;
    let vorher = stand();
    document.addEventListener('click', () => { for (let i = stand(); i < VORRAT;) history.pushState({ vorrat: ++i }, ''); vorher = stand(); }, true);
    window.addEventListener('popstate', () => { const jetzt = stand(), rueck = jetzt < vorher; vorher = jetzt; if (rueck) zurueck(); });
  }

  if ('serviceWorker' in navigator && window.isSecureContext) navigator.serviceWorker.register('sw.js');
})();

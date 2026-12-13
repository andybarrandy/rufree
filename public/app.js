'use strict';
(() => {
  // ---------- tiny helpers ----------
  const $app = document.getElementById('app');
  const WD = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const WD_LONG = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
  const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const PAGE = 7;
  const canHover = window.matchMedia('(hover: hover) and (pointer: fine)').matches;

  function h(tag, attrs, ...kids) {
    const el = document.createElement(tag);
    if (attrs) for (const [k, v] of Object.entries(attrs)) {
      if (v == null || v === false) continue;
      if (k === 'class') el.className = v;
      else if (k === 'text') el.textContent = v;
      else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
      else if (k === 'style') el.style.cssText = v;
      else el.setAttribute(k, v === true ? '' : v);
    }
    for (const k of kids.flat()) if (k != null && k !== false) el.append(k.nodeType ? k : document.createTextNode(String(k)));
    return el;
  }
  const store = {
    get(k) { try { return localStorage.getItem(k); } catch { return null; } },
    set(k, v) { try { localStorage.setItem(k, v); } catch {} },
    del(k) { try { localStorage.removeItem(k); } catch {} },
  };
  let toastTimer;
  function toast(msg) {
    const t = document.getElementById('toast');
    t.textContent = msg; t.classList.add('show');
    clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.remove('show'), 2200);
  }
  async function api(method, url, body, headers = {}, opts = {}) {
    const res = await fetch(url, {
      method, headers: { 'Content-Type': 'application/json', ...headers },
      body: body ? JSON.stringify(body) : undefined, keepalive: !!opts.keepalive,
    });
    let data = {};
    try { data = await res.json(); } catch {}
    if (!res.ok) { const e = new Error(data.error || `Request failed (${res.status})`); e.status = res.status; throw e; }
    return data;
  }
  async function copyText(text, okMsg = 'Copied') {
    try { await navigator.clipboard.writeText(text); toast(okMsg); return true; }
    catch {
      const ta = h('textarea', { style: 'position:fixed;opacity:0' }); ta.value = text; document.body.append(ta);
      ta.select(); let ok = false; try { ok = document.execCommand('copy'); } catch {}
      ta.remove(); toast(ok ? okMsg : 'Copy failed. Press and hold the link to copy it.'); return ok;
    }
  }
  async function shareLink(url, title) {
    if (navigator.share && !canHover) {
      try { await navigator.share({ title, text: title, url }); return; } catch (e) { if (e && e.name === 'AbortError') return; }
    }
    copyText(url, 'Link copied');
  }
  const fmtTime = (min) => {
    min = min % 1440; const hh = Math.floor(min / 60), mm = min % 60;
    const ap = hh < 12 ? 'AM' : 'PM'; const h12 = hh % 12 === 0 ? 12 : hh % 12;
    return mm ? `${h12}:${String(mm).padStart(2, '0')} ${ap}` : `${h12} ${ap}`;
  };
  const parseDate = (s) => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
  const ymd = (dt) => `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`;
  function dayLabel(ev, i) {
    const d = ev.days[i];
    if (ev.kind === 'days') return { top: WD[d], sub: '', long: WD_LONG[d] };
    const dt = parseDate(d);
    return { top: WD[dt.getDay()], sub: `${MON[dt.getMonth()]} ${dt.getDate()}`, long: `${WD_LONG[dt.getDay()]}, ${MON[dt.getMonth()]} ${dt.getDate()}` };
  }
  function rememberEvent(id, title, adminKey) {
    let list = [];
    try { list = JSON.parse(store.get('rufree:events') || '[]'); } catch {}
    list = list.filter((e) => e.id !== id);
    list.unshift({ id, title, adminKey, t: Date.now() });
    store.set('rufree:events', JSON.stringify(list.slice(0, 30)));
  }
  function forgetEvent(id) {
    let list = [];
    try { list = JSON.parse(store.get('rufree:events') || '[]'); } catch {}
    store.set('rufree:events', JSON.stringify(list.filter((e) => e.id !== id)));
  }

  // ---------- routing ----------
  const m = location.pathname.match(/^\/e\/([a-z0-9]+)\/?$/);
  if (m) eventPage(m[1]); else createPage();

  // =====================================================================
  // CREATE PAGE
  // =====================================================================
  function createPage() {
    document.title = 'rufree: find a time that works';
    const today = new Date(); today.setHours(0, 0, 0, 0);
    const st = { kind: 'dates', dates: new Set(), weekdays: new Set([1, 2, 3, 4, 5]), view: new Date(today.getFullYear(), today.getMonth(), 1) };

    const title = h('input', { type: 'text', id: 'title', maxlength: 120, placeholder: 'e.g. Band practice', autocomplete: 'off' });
    const segDates = h('button', { type: 'button', 'aria-pressed': 'true', text: 'Specific dates' });
    const segDays = h('button', { type: 'button', 'aria-pressed': 'false', text: 'Days of the week' });
    const pickerBox = h('div');
    const hourOpts = (sel, includeEnd) => {
      const s = h('select');
      for (let mm = 0; mm <= 1440; mm += 60) {
        if (mm === 1440 && !includeEnd) break;
        if (mm === 0 && includeEnd) continue;
        const o = h('option', { value: mm, text: mm === 1440 ? '12 AM (midnight)' : fmtTime(mm) });
        if (mm === sel) o.selected = true;
        s.append(o);
      }
      return s;
    };
    const startSel = hourOpts(9 * 60, false);
    const endSel = hourOpts(17 * 60, true);
    const slotSeg = h('div', { class: 'seg', role: 'group', 'aria-label': 'Slot length' });
    let slot = 30;
    for (const v of [15, 30, 60]) {
      const b = h('button', { type: 'button', 'aria-pressed': String(v === slot), text: `${v} min` });
      b.onclick = () => { slot = v; slotSeg.querySelectorAll('button').forEach((x) => x.setAttribute('aria-pressed', String(x === b))); };
      slotSeg.append(b);
    }
    const showGroupCb = h('input', { type: 'checkbox', id: 'showgroup', checked: true });
    const err = h('div', { class: 'error', role: 'alert' });
    const createBtn = h('button', { class: 'btn primary', type: 'submit', text: 'Create event', style: 'width:100%' });

    function setKind(k) {
      st.kind = k;
      segDates.setAttribute('aria-pressed', String(k === 'dates'));
      segDays.setAttribute('aria-pressed', String(k === 'days'));
      renderPicker();
    }
    segDates.onclick = () => setKind('dates');
    segDays.onclick = () => setKind('days');

    function renderPicker() {
      pickerBox.replaceChildren();
      if (st.kind === 'days') {
        const chips = h('div', { class: 'chips' });
        for (const d of [1, 2, 3, 4, 5, 6, 0]) {
          const c = h('button', { type: 'button', class: 'chip', 'aria-pressed': String(st.weekdays.has(d)), text: WD[d] });
          c.onclick = () => { st.weekdays.has(d) ? st.weekdays.delete(d) : st.weekdays.add(d); c.setAttribute('aria-pressed', String(st.weekdays.has(d))); };
          chips.append(c);
        }
        pickerBox.append(chips);
        return;
      }
      // month calendar: tap or drag to select dates
      const v = st.view;
      const count = h('div', { class: 'small muted', style: 'margin-top:6px' });
      const updCount = () => { count.textContent = st.dates.size ? `${st.dates.size} date${st.dates.size > 1 ? 's' : ''} selected` : 'Tap dates, or drag across them'; };
      const prev = h('button', { type: 'button', class: 'cal-nav', 'aria-label': 'Previous month', text: '‹' });
      const next = h('button', { type: 'button', class: 'cal-nav', 'aria-label': 'Next month', text: '›' });
      prev.disabled = v <= new Date(today.getFullYear(), today.getMonth(), 1);
      prev.onclick = () => { st.view = new Date(v.getFullYear(), v.getMonth() - 1, 1); renderPicker(); };
      next.onclick = () => { st.view = new Date(v.getFullYear(), v.getMonth() + 1, 1); renderPicker(); };
      const grid = h('div', { class: 'cal-grid' });
      for (const d of ['M', 'T', 'W', 'T', 'F', 'S', 'S']) grid.append(h('div', { class: 'cal-dow', text: d }));
      const first = (v.getDay() + 6) % 7; // Monday-first
      for (let i = 0; i < first; i++) grid.append(h('div', { class: 'cal-day blank' }));
      const nDays = new Date(v.getFullYear(), v.getMonth() + 1, 0).getDate();
      for (let d = 1; d <= nDays; d++) {
        const dt = new Date(v.getFullYear(), v.getMonth(), d);
        const key = ymd(dt);
        const past = dt < today;
        const cell = h('div', { class: 'cal-day' + (past ? ' past' : '') + (+dt === +today ? ' today' : '') + (st.dates.has(key) ? ' sel' : ''), text: d });
        if (!past) cell.dataset.k = key;
        grid.append(cell);
      }
      let painting = null;
      const apply = (cell) => {
        const k = cell && cell.dataset.k; if (!k) return;
        if (painting === 'add') { st.dates.add(k); cell.classList.add('sel'); } else { st.dates.delete(k); cell.classList.remove('sel'); }
        updCount();
      };
      grid.addEventListener('pointerdown', (e) => {
        const cell = e.target.closest('.cal-day'); if (!cell || !cell.dataset.k) return;
        e.preventDefault();
        painting = st.dates.has(cell.dataset.k) ? 'del' : 'add';
        grid.setPointerCapture(e.pointerId); apply(cell);
      });
      grid.addEventListener('pointermove', (e) => {
        if (!painting) return;
        const el = document.elementFromPoint(e.clientX, e.clientY);
        apply(el && el.closest && el.closest('.cal-day'));
      });
      const stop = () => { painting = null; };
      grid.addEventListener('pointerup', stop); grid.addEventListener('pointercancel', stop);
      pickerBox.append(h('div', { class: 'cal' },
        h('div', { class: 'cal-head' }, prev, h('strong', { text: `${['January','February','March','April','May','June','July','August','September','October','November','December'][v.getMonth()]} ${v.getFullYear()}` }), next),
        grid, count));
      updCount();
    }

    const form = h('form', { class: 'card stack', novalidate: true },
      h('div', null, h('label', { class: 'field', for: 'title', text: 'What are you scheduling?' }), title),
      h('div', null, h('div', { class: 'field', style: 'font-weight:600;margin-bottom:6px', text: 'Which days?' }),
        h('div', { class: 'seg', role: 'group', style: 'margin-bottom:12px' }, segDates, segDays), pickerBox),
      h('div', null, h('div', { style: 'font-weight:600;margin-bottom:6px', text: 'Between' }),
        h('div', { class: 'two' }, h('label', null, h('span', { class: 'small muted', text: 'Earliest' }), startSel), h('label', null, h('span', { class: 'small muted', text: 'Latest' }), endSel))),
      h('div', null, h('div', { style: 'font-weight:600;margin-bottom:6px', text: 'Time slots' }), slotSeg),
      h('label', { class: 'check', for: 'showgroup' }, showGroupCb,
        h('span', null, h('strong', { text: 'Let guests see the group grid' }), h('span', { class: 'small muted', style: 'display:block', text: 'Turn off if you\'d rather people answer without seeing when others are free. You always see it.' }))),
      createBtn, err);

    form.addEventListener('submit', async (e) => {
      e.preventDefault(); err.textContent = '';
      const days = st.kind === 'dates' ? [...st.dates] : [...st.weekdays];
      const body = { title: title.value, kind: st.kind, days, start: Number(startSel.value), end: Number(endSel.value), slot, showGroup: showGroupCb.checked };
      if (!body.title.trim()) { err.textContent = 'Give the event a name.'; title.focus(); return; }
      if (!days.length) { err.textContent = 'Pick at least one day.'; return; }
      if (body.end <= body.start) { err.textContent = 'The latest time must be after the earliest time.'; return; }
      createBtn.disabled = true; createBtn.textContent = 'Creating…';
      try {
        const r = await api('POST', '/api/events', body);
        store.set(`rufree:${r.id}:admin`, r.adminKey);
        rememberEvent(r.id, body.title.trim(), r.adminKey);
        try { sessionStorage.setItem('rufree:new', r.id); } catch {}
        location.href = `/e/${r.id}#admin=${r.adminKey}`;
      } catch (ex) { err.textContent = ex.message; createBtn.disabled = false; createBtn.textContent = 'Create event'; }
    });

    let mine = [];
    try { mine = JSON.parse(store.get('rufree:events') || '[]'); } catch {}
    const recent = mine.length ? h('div', { class: 'card' }, h('h2', { text: 'Events you created on this device' }),
      h('ul', { class: 'evlist' }, mine.map((e) => h('li', null, h('a', { href: `/e/${e.id}#admin=${e.adminKey}`, text: e.title }))))) : null;

    $app.replaceChildren(
      h('h1', { text: 'Find a time that works' }),
      h('p', { class: 'muted', style: 'margin:0', text: 'Create an event, share the link, and everyone marks when they\'re free. No accounts.' }),
      form, recent);
    renderPicker();
  }

  // =====================================================================
  // EVENT PAGE
  // =====================================================================
  async function eventPage(id) {
    // pick up secrets from the URL fragment
    const hp = new URLSearchParams(location.hash.slice(1));
    if (hp.get('admin')) store.set(`rufree:${id}:admin`, hp.get('admin'));
    if (hp.get('t')) {
      store.set(`rufree:${id}:tok`, hp.get('t'));
      history.replaceState(null, '', location.pathname + (hp.get('admin') ? `#admin=${hp.get('admin')}` : ''));
    }
    const S = {
      id, ev: null, counts: [], people: [], responded: 0, joined: 0, admin: false,
      adminKey: store.get(`rufree:${id}:admin`) || '',
      me: null, // {name, token, slots:Set}
      page: 0, painting: false, brush: 'free', viewing: new Set(), justJoined: false, done: false,
    };
    const inviteUrl = `${location.origin}/e/${id}`;
    const adminHeaders = () => (S.adminKey ? { 'X-Admin-Key': S.adminKey } : {});

    async function refresh() {
      const r = await api('GET', `/api/events/${id}`, null, adminHeaders());
      S.ev = r.event; S.counts = r.counts; S.responded = r.responded; S.joined = r.joined;
      S.admin = r.admin; S.people = r.people || [];
      if (!S.admin && S.adminKey) { store.del(`rufree:${id}:admin`); S.adminKey = ''; }
    }

    try { await refresh(); }
    catch (e) {
      $app.replaceChildren(h('h1', { text: e.status === 404 ? 'Event not found' : 'Could not load this event' }),
        h('p', { class: 'muted', text: e.status === 404 ? 'It may have been deleted by the organizer.' : e.message }),
        h('a', { class: 'btn', href: '/', text: 'Create a new event' }));
      return;
    }
    if (S.admin) rememberEvent(id, S.ev.title, S.adminKey);
    document.title = `${S.ev.title} · rufree`;

    // Reconnect with stored token
    const tok = store.get(`rufree:${id}:tok`);
    if (tok) {
      try { const r = await api('POST', `/api/events/${id}/join`, { token: tok }); S.me = { name: r.name, token: tok, slots: new Set(r.slots), maybe: new Set(r.maybe || []) }; }
      catch (e) { if (e.status === 404) { store.del(`rufree:${id}:tok`); toast('Your earlier answers were removed by the organizer.'); } }
    }

    // ---- static layout ----
    const titleEl = h('h1', { text: S.ev.title });
    const sub = h('p', { class: 'muted small', style: 'margin:0' });
    const shareCard = h('div');
    const minePanel = h('section', { class: 'panel' });
    const groupPanel = h('section', { class: 'panel' });
    const pagerTop = h('div');
    const adminCard = h('div');
    const gridsEl = h('div', { class: 'grids' }, minePanel, groupPanel);
    $app.replaceChildren(titleEl, sub, shareCard, pagerTop, gridsEl, adminCard);

    function renderSub() {
      const ev = S.ev;
      const range = `${fmtTime(ev.start)} – ${fmtTime(ev.end)}`;
      const n = ev.days.length;
      sub.textContent = `${n} ${ev.kind === 'days' ? (n === 1 ? 'weekday' : 'weekdays') : (n === 1 ? 'date' : 'dates')} · ${range} · ${S.responded} ${S.responded === 1 ? 'response' : 'responses'}`;
    }

    function renderShare() {
      shareCard.replaceChildren();
      if (S.admin) {
        const isNew = (() => { try { return sessionStorage.getItem('rufree:new') === id; } catch { return false; } })();
        const inv = h('input', { type: 'text', readonly: true, value: inviteUrl, 'aria-label': 'Invite link', onfocus: (e) => e.target.select() });
        const adm = h('input', { type: 'text', readonly: true, value: `${inviteUrl}#admin=${S.adminKey}`, 'aria-label': 'Admin link', onfocus: (e) => e.target.select() });
        shareCard.append(h('div', { class: 'card share' },
          h('h2', { text: isNew ? 'Event created. Now share it.' : 'Invite link' }),
          h('div', { class: 'small muted', text: 'Send this to everyone. They only need a name.' }),
          h('div', { class: 'linkbox' }, inv, h('button', { class: 'btn primary', onclick: () => shareLink(inviteUrl, S.ev.title), text: navigator.share && !canHover ? 'Share' : 'Copy' })),
          h('details', { style: 'margin-top:14px', open: isNew || null },
            h('summary', { class: 'small', style: 'cursor:pointer;font-weight:600', text: 'Your admin link (keep private)' }),
            h('div', { class: 'adminnote', style: 'margin-top:8px', text: 'This link lets you see who\'s free when and remove people. Bookmark it: it\'s the only way back to these controls on another device.' }),
            h('div', { class: 'linkbox' }, adm, h('button', { class: 'btn', onclick: () => copyText(adm.value, 'Admin link copied'), text: 'Copy' })))));
      } else {
        shareCard.append(h('div', { class: 'row', style: 'margin:12px 0 4px' },
          h('button', { class: 'btn small', onclick: () => shareLink(inviteUrl, S.ev.title), text: navigator.share && !canHover ? 'Share invite link' : 'Copy invite link' })));
      }
    }

    // ---- paging (more than 7 columns) ----
    const pages = () => Math.max(1, Math.ceil(S.ev.days.length / PAGE));
    function renderPager() {
      pagerTop.replaceChildren();
      if (pages() <= 1) return;
      const a = S.page * PAGE, b = Math.min(S.ev.days.length, a + PAGE) - 1;
      const la = dayLabel(S.ev, a), lb = dayLabel(S.ev, b);
      const prev = h('button', { class: 'btn', 'aria-label': 'Previous days', text: '‹', disabled: S.page === 0 || null, onclick: () => { S.page--; renderAll(); } });
      const next = h('button', { class: 'btn', 'aria-label': 'Next days', text: '›', disabled: S.page >= pages() - 1 || null, onclick: () => { S.page++; renderAll(); } });
      pagerTop.append(h('div', { class: 'pager' }, prev,
        h('div', { style: 'text-align:center' }, h('strong', { text: `${la.sub || la.top} – ${lb.sub || lb.top}` }), h('div', { class: 'small muted', text: `Page ${S.page + 1} of ${pages()}` })),
        next));
    }

    // ---- grid builder ----
    function buildGrid(kind) {
      const ev = S.ev;
      const d0 = S.page * PAGE, d1 = Math.min(ev.days.length, d0 + PAGE);
      const n = d1 - d0;
      const g = h('div', { class: `grid ${kind}${kind === 'group' && S.admin ? ' admin' : ''}`, style: `grid-template-columns: var(--label-w) repeat(${n}, minmax(0, 1fr));` });
      g.append(h('div', { class: 'tl' }));
      for (let d = d0; d < d1; d++) { const l = dayLabel(ev, d); g.append(h('div', { class: 'dh' }, l.top, l.sub ? h('small', { text: l.sub }) : null)); }
      for (let s = 0; s < ev.slotsPerDay; s++) {
        const minute = ev.start + s * ev.slot;
        const onHour = minute % 60 === 0;
        g.append(h('div', { class: 'tl' }, onHour || s === 0 ? h('span', { text: fmtTime(minute) }) : null));
        for (let d = d0; d < d1; d++) {
          const i = d * ev.slotsPerDay + s;
          const c = h('div', { class: 'c' + (onHour || s === 0 ? ' hr' : '') + (d === d1 - 1 ? ' last' : '') + (s === ev.slotsPerDay - 1 ? ' bottom' : '') });
          c.dataset.i = i; c.dataset.d = d; c.dataset.s = s;
          g.append(c);
        }
      }
      g.append(h('div', { class: 'tl foot', style: 'height:0' }, h('span', { text: fmtTime(ev.end) })));
      return g;
    }

    // ---- my availability ----
    let myGrid = null;
    const status = h('div', { class: 'status', 'aria-live': 'polite' });
    const saveBar = h('div', { class: 'savebar', role: 'status', 'aria-live': 'polite' });
    document.body.append(saveBar);
    let barTimer = null;
    // state: 'idle' | 'saving' | 'saved' | 'retrying' | 'failed'
    function setSaveState(state, msg) {
      clearTimeout(barTimer);
      const label = { idle: '✓ All changes saved', saving: 'Saving…', saved: '✓ Saved', retrying: 'Couldn\'t save. Retrying…', failed: msg || 'Not saved. Check your connection.' }[state];
      // short, fixed-width label inline so the grid never shifts while someone is painting
      status.className = `status pill ${state}`;
      status.textContent = { idle: '✓ Saved', saving: 'Saving…', saved: '✓ Saved', retrying: 'Retrying…', failed: '⚠ Not saved' }[state];
      saveBar.className = `savebar show ${state}`;
      saveBar.replaceChildren(h('span', { text: label }));
      if (state === 'failed') saveBar.append(h('button', { class: 'btn small', text: 'Try again', onclick: () => { dirty = true; retries = 0; save(); } }));
      if (state === 'saved') barTimer = setTimeout(() => saveBar.classList.remove('show'), 2200);
      if (state === 'idle') saveBar.classList.remove('show');
    }
    function paintMine() {
      if (!myGrid || !S.me) return;
      for (const c of myGrid.querySelectorAll('.c')) {
        const i = +c.dataset.i;
        c.classList.toggle('on', S.me.slots.has(i));
        c.classList.toggle('maybe', S.me.maybe.has(i));
      }
    }
    function renderMine() {
      minePanel.replaceChildren();
      myGrid = null;
      if (!S.me) {
        const inp = h('input', { type: 'text', id: 'nm', maxlength: 40, placeholder: 'Your name', autocomplete: 'given-name', enterkeyhint: 'go' });
        const e = h('div', { class: 'error', role: 'alert' });
        const go = h('button', { class: 'btn primary', type: 'submit', text: 'Continue' });
        const f = h('form', { class: 'card', novalidate: true },
          h('h2', { text: 'Add your availability' }),
          h('label', { class: 'small muted', for: 'nm', text: 'What\'s your name? It\'s saved on this device so you can come back and edit later.' }),
          h('div', { class: 'row', style: 'margin-top:10px;flex-wrap:nowrap' }, inp, go), e);
        f.addEventListener('submit', async (ev) => {
          ev.preventDefault(); e.textContent = '';
          if (!inp.value.trim()) { e.textContent = 'Enter your name.'; inp.focus(); return; }
          go.disabled = true;
          try {
            const r = await api('POST', `/api/events/${id}/join`, { name: inp.value });
            store.set(`rufree:${id}:tok`, r.token);
            S.me = { name: r.name, token: r.token, slots: new Set(r.slots), maybe: new Set(r.maybe || []) };
            S.justJoined = true;
            renderMine();
            await refresh(); renderGroup(); renderSub(); renderAdmin();
          } catch (ex) { e.textContent = ex.message; go.disabled = false; }
        });
        minePanel.append(f);
        return;
      }
      const notYou = h('button', { class: 'btn link small', text: 'Not you?', onclick: () => {
        if (!confirm(`Switch away from "${S.me.name}"? To get back to these answers on this device later, you'll need your "edit on another device" link.`)) return;
        store.del(`rufree:${id}:tok`); S.me = null; renderMine();
      } });
      const another = h('button', { class: 'btn link small', text: 'Edit on another device', onclick: () => {
        copyText(`${inviteUrl}#t=${S.me.token}`, 'Personal edit link copied. Open it on your other device.');
      } });
      myGrid = buildGrid('mine');
      const brushSeg = h('div', { class: 'seg brush', role: 'group', 'aria-label': 'What you are marking' });
      for (const [k, label] of [['free', 'Free'], ['maybe', 'Maybe']]) {
        const b = h('button', { type: 'button', class: k, 'aria-pressed': String(S.brush === k) }, h('span', { class: `sw ${k === 'free' ? 'on' : 'maybe'}` }), ` ${label}`);
        b.onclick = () => { S.brush = k; brushSeg.querySelectorAll('button').forEach((x) => x.setAttribute('aria-pressed', String(x === b))); };
        brushSeg.append(b);
      }
      const doneBtn = h('button', { class: 'btn primary', style: 'width:100%;margin-top:12px', text: 'I\'m done', onclick: async () => {
        doneBtn.disabled = true; doneBtn.textContent = 'Saving…';
        clearTimeout(saveTimer); dirty = true; const ok = await save();
        doneBtn.disabled = false; doneBtn.textContent = 'I\'m done';
        if (ok) { S.done = true; renderDone(); }
      } });
      const welcome = S.justJoined ? h('div', { class: 'banner', role: 'status' },
        h('strong', { text: `You're in, ${S.me.name}.` }), ' Now mark when you\'re free. Every change saves automatically.') : '';
      S.justJoined = false;
      minePanel.append(
        welcome,
        h('h2', null, h('span', { text: `${S.me.name}'s availability` })),
        h('div', { class: 'row', style: 'margin:6px 0 4px;justify-content:space-between;flex-wrap:nowrap;gap:8px' }, h('div', { class: 'row', style: 'gap:8px;flex-wrap:nowrap' }, h('span', { class: 'small muted', text: 'Marking:' }), brushSeg), status),
        h('p', { class: 'hint', text: canHover ? 'Click and drag to mark times. Drag over the same color to clear it. Saves automatically.' : 'Tap or drag on the grid to mark times. Drag over the same color to clear it. To scroll, drag the times on the left. Saves automatically.' }),
        myGrid,
        doneBtn,
        h('div', { class: 'row small', style: 'margin-top:12px;gap:16px' }, another, notYou));
      paintMine();
      wirePainting(myGrid);
      setSaveState('idle');
    }
    // confirmation shown after "I'm done"
    function renderDone() {
      const n = S.me.slots.size, m = S.me.maybe.size;
      const hrs = (k) => { const x = (k * S.ev.slot) / 60; return x % 1 ? x.toFixed(1) : String(x); };
      minePanel.replaceChildren(h('div', { class: 'card done' },
        h('div', { class: 'big-check', 'aria-hidden': 'true', text: '✓' }),
        h('h2', { text: `Thanks, ${S.me.name}. Your availability is saved.` }),
        h('p', { class: 'muted', style: 'margin:4px 0 14px', text: n || m ? `You marked ${hrs(n)} hr free${m ? ` and ${hrs(m)} hr maybe` : ''}. You can close this page.` : 'You didn\'t mark any times. If that\'s a mistake, tap Edit.' }),
        h('button', { class: 'btn', text: 'Edit my answers', onclick: () => { S.done = false; renderMine(); } })));
      myGrid = null;
    }

    // painting: press on a cell, drag to make a rectangle; mode follows the first cell.
    function wirePainting(grid) {
      let anchor = null, mode = null, base = null, last = null;
      const cellAt = (x, y) => { const el = document.elementFromPoint(x, y); return el && el.closest && el.closest('.grid.mine .c'); };
      const apply = (cell) => {
        if (!cell || cell === last) return; last = cell;
        const d0 = Math.min(+anchor.dataset.d, +cell.dataset.d), d1 = Math.max(+anchor.dataset.d, +cell.dataset.d);
        const s0 = Math.min(+anchor.dataset.s, +cell.dataset.s), s1 = Math.max(+anchor.dataset.s, +cell.dataset.s);
        const free = new Set(base.free), maybe = new Set(base.maybe);
        for (let d = d0; d <= d1; d++) for (let s = s0; s <= s1; s++) {
          const i = d * S.ev.slotsPerDay + s;
          free.delete(i); maybe.delete(i);
          if (mode === 'free') free.add(i); else if (mode === 'maybe') maybe.add(i);
        }
        S.me.slots = free; S.me.maybe = maybe; paintMine();
      };
      grid.addEventListener('pointerdown', (e) => {
        const cell = e.target.closest('.c'); if (!cell || (e.pointerType === 'mouse' && e.button !== 0)) return;
        e.preventDefault();
        const i0 = +cell.dataset.i;
        const cur = S.me.slots.has(i0) ? 'free' : S.me.maybe.has(i0) ? 'maybe' : null;
        // starting on the brush's own color clears; anything else paints with the brush
        mode = cur === S.brush ? null : S.brush;
        anchor = cell; last = null; base = { free: new Set(S.me.slots), maybe: new Set(S.me.maybe) }; S.painting = true;
        try { grid.setPointerCapture(e.pointerId); } catch {}
        apply(cell);
      });
      grid.addEventListener('pointermove', (e) => { if (anchor) apply(cellAt(e.clientX, e.clientY)); });
      const end = () => { if (!anchor) return; anchor = null; S.painting = false; queueSave(); };
      grid.addEventListener('pointerup', end); grid.addEventListener('pointercancel', end); grid.addEventListener('lostpointercapture', end);
    }

    let saveTimer = null, saving = null, dirty = false, retries = 0, retryTimer = null;
    function queueSave() { dirty = true; setSaveState('saving'); clearTimeout(saveTimer); saveTimer = setTimeout(save, 350); }
    // Saves the latest answers. Retries on network/server errors. Resolves true when everything is saved.
    function save() {
      if (saving) return saving.then(() => (dirty ? save() : !failedLast));
      if (!S.me) return Promise.resolve(false);
      if (!dirty) return Promise.resolve(!failedLast);
      clearTimeout(retryTimer);
      saving = (async () => {
        dirty = false; setSaveState('saving');
        try {
          await api('PUT', `/api/events/${id}/me`, { token: S.me.token, slots: [...S.me.slots], maybe: [...S.me.maybe] });
          failedLast = false; retries = 0;
          if (!dirty) setSaveState('saved');
          refresh().then(() => { renderGroup(); renderSub(); renderAdmin(); }).catch(() => {});
        } catch (e) {
          failedLast = true; dirty = true;
          if (e.status === 403) { dirty = false; store.del(`rufree:${id}:tok`); S.me = null; renderMine(); setSaveState('failed', e.message); return; }
          if (e.status && e.status < 500) { setSaveState('failed', `Not saved: ${e.message}`); return; }
          if (retries < 3) { retries++; setSaveState('retrying'); retryTimer = setTimeout(save, [1000, 3000, 6000][retries - 1]); }
          else setSaveState('failed');
        }
      })().finally(() => { saving = null; });
      return saving.then(() => (dirty && !failedLast ? save() : !failedLast));
    }
    let failedLast = false;
    // last-chance save when the page is hidden or closed (phones rarely fire beforeunload)
    const flush = () => {
      if (!dirty || !S.me) return;
      try { fetch(`/api/events/${id}/me`, { method: 'PUT', keepalive: true, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token: S.me.token, slots: [...S.me.slots], maybe: [...S.me.maybe] }) }); dirty = false; } catch {}
    };
    window.addEventListener('pagehide', flush);
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') flush(); });
    window.addEventListener('beforeunload', (e) => { if (dirty || saving || failedLast) { flush(); e.preventDefault(); } });

    // ---- group availability ----
    let groupGrid = null;
    // 1 person = palest, everyone = darkest; steps spread across a wide light→dark teal range
    const STOPS = [[226, 245, 242], [150, 214, 205], [64, 170, 160], [16, 110, 105], [5, 55, 54]];
    const shade = (n, max) => {
      if (!n || !max) return '#fff';
      const u = max <= 1 ? 1 : (n - 1) / (max - 1);
      const x = u * (STOPS.length - 1), k = Math.min(Math.floor(x), STOPS.length - 2), f = x - k;
      const c = STOPS[k].map((v, j) => Math.round(v + (STOPS[k + 1][j] - v) * f));
      return `rgb(${c[0]},${c[1]},${c[2]})`;
    };
    function renderGroup() {
      const hidden = !S.admin && !S.counts;
      gridsEl.classList.toggle('solo', hidden);
      if (hidden) {
        groupGrid = null;
        groupPanel.replaceChildren(h('p', { class: 'small muted', style: 'margin:0', text: 'The organizer has kept everyone else\'s answers private.' }));
        return;
      }
      const max = Math.max(S.joined ? S.responded : 0, 1);
      const total = S.responded;
      groupPanel.replaceChildren();
      groupGrid = buildGrid('group');
      for (const c of groupGrid.querySelectorAll('.c')) c.style.background = shade(S.counts[+c.dataset.i] || 0, max);
      const ramp = h('span', { class: 'ramp' });
      const steps = total <= 12 ? total : 12;
      ramp.append(h('span', { style: 'background:#fff', title: '0 free' }));
      for (let k = 1; k <= steps; k++) { const n = Math.round(k * total / steps); ramp.append(h('span', { style: `background:${shade(n, max)}`, title: `${n} free` })); }
      groupPanel.append(
        h('h2', null, h('span', { text: 'Everyone' })),
        h('div', { class: 'legend' }, h('span', { text: `0/${total} free` }), ramp, h('span', { text: `${total}/${total} free` })),
        S.admin && !S.ev.showGroup ? h('p', { class: 'hint', style: 'margin-bottom:0', text: 'Hidden from guests. Only you can see this.' }) : '',
        h('p', { class: 'hint', text: S.admin ? (canHover ? 'Hover over a time to see who\'s free.' : 'Tap a time to see who\'s free.') : (total ? 'Darker means more people are free.' : 'Nobody has responded yet.') }),
        groupGrid);
      if (S.admin) wireWho(groupGrid);
    }

    // ---- admin: who's free in a slot ----
    let pop = null, sheet = null;
    function whoCard(i) {
      const ev = S.ev;
      const d = Math.floor(i / ev.slotsPerDay), s = i % ev.slotsPerDay;
      const a = ev.start + s * ev.slot;
      const yes = [], mb = [], no = [];
      for (const p of S.people) (p.slots.includes(i) ? yes : (p.maybe || []).includes(i) ? mb : no).push(p.name);
      const list = (arr) => h('ul', null, arr.length ? arr.map((n) => h('li', { text: n })) : h('li', { class: 'muted', text: '—' }));
      return h('div', { class: 'who' },
        h('h3', { text: `${yes.length + mb.length} of ${S.people.length} free${mb.length ? ` (${mb.length} maybe)` : ''}` }),
        h('div', { class: 'when', text: `${dayLabel(ev, d).long} · ${fmtTime(a)} – ${fmtTime(a + ev.slot)}` }),
        h('div', { class: 'cols' }, h('div', { class: 'yes' }, h('b', { text: 'Free' }), list(yes)), h('div', { class: 'mb' }, h('b', { text: 'Maybe' }), list(mb)), h('div', null, h('b', { text: 'Not free' }), list(no))));
    }
    function clearHover() { if (groupGrid) groupGrid.querySelectorAll('.c.hover').forEach((x) => x.classList.remove('hover')); }
    function closeSheet() { if (sheet) { sheet.remove(); sheet = null; } clearHover(); }
    function wireWho(grid) {
      if (canHover) {
        grid.addEventListener('mousemove', (e) => {
          const c = e.target.closest('.c'); if (!c) return;
          if (pop && pop.dataset.i === c.dataset.i) return;
          if (pop) pop.remove(); clearHover(); c.classList.add('hover');
          pop = whoCard(+c.dataset.i); pop.dataset.i = c.dataset.i;
          document.body.append(pop);
          const r = c.getBoundingClientRect(), pw = pop.offsetWidth, ph = pop.offsetHeight;
          let left = r.left - pw - 12; if (left < 8) left = r.right + 12;
          if (left + pw > window.innerWidth - 8) left = Math.max(8, window.innerWidth - pw - 8);
          let top = r.top + r.height / 2 - ph / 2; top = Math.max(8, Math.min(top, window.innerHeight - ph - 8));
          pop.style.left = `${left + window.scrollX}px`; pop.style.top = `${top + window.scrollY}px`;
        });
        grid.addEventListener('mouseleave', () => { if (pop) { pop.remove(); pop = null; } clearHover(); });
      } else {
        grid.addEventListener('click', (e) => {
          const c = e.target.closest('.c'); if (!c) return;
          closeSheet(); c.classList.add('hover');
          const bd = h('div', { class: 'sheet-backdrop', onclick: closeSheet });
          const sh = h('div', { class: 'sheet', role: 'dialog', 'aria-label': 'Who is free' }, h('div', { class: 'grab' }), whoCard(+c.dataset.i),
            h('button', { class: 'btn', style: 'width:100%;margin-top:14px', text: 'Close', onclick: closeSheet }));
          sheet = h('div', null, bd, sh); document.body.append(sheet);
        });
      }
    }

    // ---- admin card: people + event controls ----
    function renderAdmin() {
      adminCard.replaceChildren();
      if (!S.admin) return;
      const list = h('ul', { class: 'people' });
      if (!S.people.length) list.append(h('li', { class: 'muted', text: 'No one has joined yet.' }));
      for (const p of S.people) {
        const fmtH = (n) => { const x = (n * S.ev.slot) / 60; return x % 1 ? x.toFixed(1) : String(x); };
        const mbn = (p.maybe || []).length;
        const open = S.viewing.has(p.id);
        const toggle = h('button', { class: 'person-toggle', type: 'button', 'aria-expanded': String(open), onclick: () => {
          open ? S.viewing.delete(p.id) : S.viewing.add(p.id); renderAdmin();
        } },
          h('span', { class: 'chev', 'aria-hidden': 'true', text: '▸' }),
          h('span', null, h('span', { class: 'nm', text: p.name }), h('span', { class: 'meta', style: 'display:block', text: p.slots.length || mbn ? `${fmtH(p.slots.length)} hr free` + (mbn ? ` · ${fmtH(mbn)} hr maybe` : '') : 'Joined, nothing marked yet' })));
        let pgrid = '';
        if (open) {
          const g = buildGrid('person');
          const fs = new Set(p.slots), ms = new Set(p.maybe || []);
          for (const c of g.querySelectorAll('.c')) { const i = +c.dataset.i; c.classList.toggle('on', fs.has(i)); c.classList.toggle('maybe', ms.has(i)); }
          pgrid = h('div', { class: 'person-grid' },
            h('div', { class: 'legend' }, h('span', null, h('span', { class: 'sw on' }), ' Free'), h('span', null, h('span', { class: 'sw maybe' }), ' Maybe'), h('span', null, h('span', { class: 'sw off' }), ' Not free')),
            g);
        }
        list.append(h('li', { class: 'person' + (open ? ' open' : '') }, h('div', { class: 'person-head' }, toggle,
          h('button', { class: 'btn small danger', text: 'Remove', onclick: async () => {
            if (!confirm(`Remove ${p.name}'s answers? This also frees the name so it can be used again.`)) return;
            try { await api('DELETE', `/api/events/${id}/people/${p.id}`, null, adminHeaders()); toast(`Removed ${p.name}`);
              if (S.me && S.me.name === p.name) { store.del(`rufree:${id}:tok`); S.me = null; renderMine(); }
              await refresh(); renderGroup(); renderSub(); renderAdmin(); } catch (e) { toast(e.message); }
          } })), pgrid));
      }
      const renameBtn = h('button', { class: 'btn small', text: 'Rename event', onclick: () => {
        const inp = h('input', { type: 'text', maxlength: 120, value: S.ev.title });
        const ok = h('button', { class: 'btn small primary', text: 'Save' });
        const cancel = h('button', { class: 'btn small', text: 'Cancel', onclick: () => renderAdmin() });
        ok.onclick = async () => {
          try { const r = await api('PATCH', `/api/events/${id}`, { title: inp.value }, adminHeaders());
            S.ev.title = r.title; titleEl.textContent = r.title; document.title = `${r.title} · rufree`; rememberEvent(id, r.title, S.adminKey); renderAdmin(); toast('Renamed'); }
          catch (e) { toast(e.message); }
        };
        renameRow.replaceChildren(inp, ok, cancel); inp.focus();
      } });
      const delBtn = h('button', { class: 'btn small danger', text: 'Delete event', onclick: async () => {
        if (!confirm(`Delete "${S.ev.title}" and everyone's answers? This can't be undone.`)) return;
        try { await api('DELETE', `/api/events/${id}`, null, adminHeaders()); forgetEvent(id); store.del(`rufree:${id}:admin`); store.del(`rufree:${id}:tok`); location.href = '/'; }
        catch (e) { toast(e.message); }
      } });
      const renameRow = h('div', { class: 'row', style: 'margin-top:14px' }, renameBtn, delBtn);
      const sg = h('input', { type: 'checkbox', id: 'sg-admin', checked: S.ev.showGroup || null });
      sg.onchange = async () => {
        sg.disabled = true;
        try { const r = await api('PATCH', `/api/events/${id}`, { showGroup: sg.checked }, adminHeaders());
          S.ev.showGroup = r.showGroup; renderGroup(); toast(r.showGroup ? 'Guests can see the group grid' : 'Group grid hidden from guests'); }
        catch (e) { sg.checked = !sg.checked; toast(e.message); }
        finally { sg.disabled = false; }
      };
      const sgRow = h('label', { class: 'check', for: 'sg-admin', style: 'margin-top:14px' }, sg,
        h('span', null, h('strong', { text: 'Let guests see the group grid' }), h('span', { class: 'small muted', style: 'display:block', text: 'When off, guests only see their own grid. You always see everything.' })));
      adminCard.append(h('div', { class: 'card' },
        h('h2', { text: `People (${S.people.length})` }),
        h('div', { class: 'small muted', text: 'Only you see this. Tap a name to see their grid. Removing someone deletes their answers and frees their name.' }),
        list, sgRow, renameRow));
    }

    function renderAll() { renderPager(); if (S.done && S.me) renderDone(); else renderMine(); renderGroup(); renderAdmin(); }
    renderSub(); renderShare(); renderAll(); renderAdmin();

    // keep the group view fresh
    setInterval(async () => {
      if (document.hidden || S.painting || saving || sheet) return;
      try { await refresh(); renderGroup(); renderSub(); if (S.admin && !adminCard.querySelector('input')) renderAdmin(); } catch {}
    }, 10000);
  }
})();

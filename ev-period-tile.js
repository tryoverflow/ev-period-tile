// ev-period-tile: companion for sigenergy-flow-statistics (sigenergy-flow-card).
// - Markdown-overlay tiles (an <li> with <span>LABEL</span> in the same stack as the card) follow the card's own
//   date/range picker: the counter's long-term statistics "change" over that window is written into the <li>'s <b>.
// - Those tiles, and the card's Forecast tile, open the entity's more-info dialog when tapped, like the card's tiles.
// - The card's tile captions are renamed (RENAME).
// Install via Marketplace/HACS as a dashboard plugin.
(() => {
  const TILES = [
    { label: 'EV', entity: 'sensor.zappi_23970618_myenergi_zappi_23970618_energy_used_today' },
    { label: 'Load', entity: 'sensor.sigen_plant_daily_load_consumption' },
  ];
  const FORECAST = 'sensor.solar_forecast_today';
  const RENAME = {
    'Solar produced': 'Produced', 'Grid imported': 'Imported', 'Grid exported': 'Exported',
    'Battery charged': 'Charged', 'Battery discharged': 'Discharged', 'Solar forecast': 'Forecast',
  };
  const cache = new Map(); // entity|range|start -> {t, kwh}

  const deepAll = (root, tag, out = []) => {
    if (!root) return out;
    const kids = root.querySelectorAll ? root.querySelectorAll('*') : [];
    for (const el of kids) {
      if (el.localName === tag) out.push(el);
      if (el.shadowRoot) deepAll(el.shadowRoot, tag, out);
    }
    return out;
  };
  const deepFind = (root, pred) => {
    if (!root) return null;
    for (const el of root.querySelectorAll ? root.querySelectorAll('*') : []) {
      if (pred(el)) return el;
      const r = el.shadowRoot && deepFind(el.shadowRoot, pred);
      if (r) return r;
    }
    return null;
  };

  // Wall-clock fields of [date] in [zone], and the instant of y/m/d 00:00 in [zone].
  const parts = (date, zone) => {
    const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: zone, year: 'numeric', month: 'numeric', day: 'numeric' })
      .formatToParts(date).map(x => [x.type, +x.value]));
    return { y: p.year, m: p.month - 1, d: p.day };
  };
  const zoneDate = (zone, y, m, d) => {
    let t = Date.UTC(y, m, d);
    for (let i = 0; i < 2; i++) {
      const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: zone, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric' })
        .formatToParts(new Date(t)).map(x => [x.type, +x.value]));
      const shown = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute);
      t += Date.UTC(y, m, d) - shown;
    }
    return new Date(t);
  };
  const windowOf = (range, date, zone) => {
    const { y, m, d } = parts(date, zone), at = (...f) => zoneDate(zone, ...f);
    if (range === 'Day') return [at(y, m, d), at(y, m, d + 1)];
    if (range === 'Week') { const s = d - (new Date(Date.UTC(y, m, d)).getUTCDay() + 6) % 7; return [at(y, m, s), at(y, m, s + 7)]; }
    if (range === 'Last 7 days') return [at(y, m, d - 6), at(y, m, d + 1)];
    if (range === 'Month') return [at(y, m, 1), at(y, m + 1, 1)];
    if (range === 'Year') return [at(y, 0, 1), at(y + 1, 0, 1)];
    return [at(2015, 0, 1), new Date()];
  };

  const fetchKwh = async (hass, EV, range, start, end) => {
    const period = range === 'Year' || range === 'Lifetime' ? 'month' : 'hour';
    const now = new Date();
    const res = await hass.callWS({
      type: 'recorder/statistics_during_period', statistic_ids: [EV], period, types: ['change'],
      start_time: start.toISOString(), end_time: (end > now ? now : end).toISOString(),
    });
    let kwh = (res[EV] || []).reduce((a, r) => a + (r.change || 0), 0);
    // The current hour isn't in hourly statistics yet: add today's live progress since the last stat row.
    if (end > now && range !== 'Lifetime' && period === 'hour') {
      const rows = res[EV] || [];
      const last = rows.length ? rows[rows.length - 1].end : start.getTime();
      const st = hass.states[EV];
      if (st && last < now.getTime()) {
        const hist = await hass.callWS({ type: 'recorder/statistics_during_period', statistic_ids: [EV], period: '5minute', types: ['change'],
          start_time: new Date(last).toISOString(), end_time: now.toISOString() });
        kwh += (hist[EV] || []).reduce((a, r) => a + (r.change || 0), 0);
      }
    }
    return kwh;
  };

  const moreInfo = (el, entityId) =>
    el.dispatchEvent(new CustomEvent('hass-more-info', { bubbles: true, composed: true, detail: { entityId } }));

  const renameCaptions = root => {
    for (const small of root.querySelectorAll('.stat > small:first-child')) {
      const text = small.firstChild;
      if (text && text.nodeType === 3 && RENAME[text.data.trim()]) text.data = RENAME[text.data.trim()];
    }
  };

  // The card's Forecast tile opens its own chart (and is disabled on past days): make it open more-info instead.
  const fixForecast = root => {
    const tile = root.getElementById && root.getElementById('forecastStat');
    if (!tile) return;
    if (tile.disabled) tile.disabled = false;
    if (tile.dataset.evBound) return;
    tile.dataset.evBound = '1';
    tile.addEventListener('click', e => { e.stopImmediatePropagation(); e.preventDefault(); moreInfo(tile, FORECAST); }, true);
  };

  const busy = new Set();
  const tick = () => {
    const ha = document.querySelector('home-assistant');
    const hass = ha && ha.hass;
    if (!hass) return;
    for (const card of deepAll(document.body, 'sigenergy-flow-statistics')) {
      if (card.shadowRoot) { renameCaptions(card.shadowRoot); fixForecast(card.shadowRoot); }
      const stat = card._stat;
      if (!stat) continue;
      const zone = hass.config.time_zone;
      const [start, end] = windowOf(stat.range, stat.date, zone);
      const live = end > new Date();
      for (const { label, entity } of TILES) {
        // The markdown overlay is a sibling in the same stack (each card may be wrapped in <hui-card>).
        let li = null;
        for (let n = card.parentNode || card.host, i = 0; n && !li && i < 4; n = n.parentNode || n.host, i++)
          li = deepFind(n, el => el.localName === 'li' && el.querySelector('span')?.textContent.trim() === label);
        const b = li && li.querySelector('b');
        if (!b) continue;
        if (!li.dataset.evBound) {
          li.dataset.evBound = '1';
          li.style.cursor = 'pointer';
          li.addEventListener('click', () => moreInfo(li, entity));
        }
        const key = `${entity}|${stat.range}|${start.getTime()}`;
        const hit = cache.get(key);
        const fresh = hit && (!live || Date.now() - hit.t < 60000);
        if (hit) {
          const html = `${hit.kwh.toFixed(2)}<small>kWh</small>`;
          if (b.innerHTML !== html) b.innerHTML = html;
          b.dataset.evKey = key;
        } else if (b.dataset.evKey !== key) b.innerHTML = '—<small>kWh</small>';
        if (fresh || busy.has(key)) continue;
        busy.add(key);
        fetchKwh(hass, entity, stat.range, start, end)
          .then(kwh => { cache.set(key, { t: Date.now(), kwh }); })
          .catch(e => { console.warn('ev-period-tile', e); })
          .finally(() => busy.delete(key));
      }
    }
  };
  setInterval(tick, 250);
})();

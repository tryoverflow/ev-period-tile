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

  // ---------------------------------------------------------------------------------------------------------------
  // usage-period-card: the Usage tab. Period tabs (Today … Year), headline, and Came from / Went to / By device tiles,
  // each compared with the matching previous period. Totals come from long-term statistics; for periods that run up
  // to now, the live sensor states are added on top, so Today updates the moment a sensor changes.
  // ---------------------------------------------------------------------------------------------------------------
  const SRC = {
    s: 'sensor.sigen_plant_total_pv_generation', h: 'sensor.sigen_plant_total_load_consumption',
    b: 'sensor.sigen_plant_total_imported_energy', x: 'sensor.sigen_plant_total_exported_energy',
    i: 'sensor.sigen_plant_total_charged_energy_of_the_ess', o: 'sensor.sigen_plant_total_discharged_energy_of_the_ess',
    p: 'sensor.ecodan_ashp_heat_pump_electricity_in', t: 'sensor.ecodan_ashp_heat_pump_heating_electricity',
    w: 'sensor.ecodan_ashp_heat_pump_hot_water_electricity', e: 'sensor.zappi_23970618_myenergi_zappi_23970618_energy_used_today',
    m: 'sensor.samsung_washer_da_wm_tp1_21_common_energy', d: 'sensor.samsung_dryer_da_wm_tp1_21_common_energy',
    g: 'sensor.battery_charged_from_grid_today',
  };
  // Older counters whose history continues in the newer ones: their changes are added in.
  const LEGACY = { m: 'sensor.laundry_room_washer_energy', d: 'sensor.laundry_room_dryer_energy' };
  const RATE = 'input_number.electricity_rate', EXPORT_RATE = 'input_number.electricity_export_rate';
  const RANGES = [['day', 'Day'], ['week', 'Week'], ['month', 'Month'], ['year', 'Year']];
  const VS = { day: ['same time yesterday', 'the day before'], week: ['same point last week', 'the week before'],
    month: ['same point last month', 'the month before'], year: ['same point last year', 'the year before'] };
  const SECTIONS = [
    ['Came from', [
      ['s', 'Solar', 'mdi:white-balance-sunny', '#e0a500'], ['o', 'Battery', 'mdi:battery-minus-variant', '#38b0a2'],
      ['b', 'Grid', 'mdi:transmission-tower-import', '#d05a52']]],
    ['Went to', [
      ['n', 'House', 'mdi:home-lightning-bolt', '#4a90d9'], ['e', 'EV', 'mdi:ev-station', '#0CA678'],
      ['i', 'Battery', 'mdi:battery-plus-variant', '#38b0a2'],
      ['x', 'Sold', 'mdi:transmission-tower-export', '#5bbd6a']]],
    ['By device', [
      ['p', 'Heat pump', 'mdi:heat-pump', '#E8590C'], ['t', 'Heating', 'mdi:radiator', '#fa5252'],
      ['w', 'Hot water', 'mdi:water-boiler', '#4dabf7'], ['e', 'EV', 'mdi:ev-station', '#0CA678'],
      ['i', 'Battery charging', 'mdi:battery-charging', '#38b0a2'],
      ['m', 'Washer', 'mdi:washing-machine', '#2cafc6'], ['d', 'Dryer', 'mdi:tumble-dryer', '#8a73cf']]],
    ['By tariff', []],
  ];
  // The By tariff table: one row per band; each column is the metric prefix + suffix.
  const BANDS = [['peak', 'Peak', '#d05a52'], ['off', 'Off-peak', '#4a90d9'], ['ev', 'EV boost', '#0CA678']];
  const BAND_COLS = [['Use', 'House'], ['Car', 'EV'], ['Batt', 'Battery'], ['Grid', 'Grid'], ['Cost', 'Cost']];
  const TAP = { ...SRC, n: SRC.h, peakCar: SRC.e, offCar: SRC.e, evCar: SRC.e, peakUse: SRC.h, offUse: SRC.h, evUse: SRC.h, peakBatt: SRC.i, offBatt: SRC.i, evBatt: SRC.i,
    peakGrid: SRC.b, offGrid: SRC.b, evGrid: SRC.b, peakCost: SRC.b, offCost: SRC.b, evCost: SRC.b };

  // Time-of-use tariff: Electric Ireland Home Electric+ Night Boost (Day, Night, Night Boost), €/kWh including VAT and the
  // 5.5% discount, as published January 2027. Hours are local [from, to) and may pass midnight; off-peak is the rest.
  // Override with the card option `tariff`.
  const TARIFF = { peak: [8, 23], ev: [2, 4], peak_rate: 0.3760, off_peak_rate: 0.1854, ev_rate: 0.1088 };
  const inHours = (h, [from, to]) => from <= to ? h >= from && h < to : h >= from || h < to;
  const bandOf = (h, t) => inHours(h, t.ev) ? 'ev' : inHours(h, t.peak) ? 'peak' : 'off';
  // Load, grid import, grid-to-battery, battery charging and EV per band, from hourly statistics. [totals] (running period only) adds what
  // is not in the statistics yet, to the band of the first hour that is missing.
  const bandTotals = (rows, t, zone, start, totals) => {
    const hourOf = new Intl.DateTimeFormat('en-GB', { timeZone: zone, hour: '2-digit', hourCycle: 'h23' });
    const band = ms => bandOf(+hourOf.format(ms), t), out = {};
    for (const k of ['h', 'b', 'g', 'i', 'e']) {
      const o = out[k] = { peak: 0, off: 0, ev: 0 }, list = rows[SRC[k]] || [];
      for (const x of list) if (typeof x.change === 'number') o[band(x.start)] += x.change;
      if (totals) {
        const rest = totals[k] - (o.peak + o.off + o.ev);
        if (rest > 0) o[band(list.length ? list[list.length - 1].start + 3600000 : start.getTime())] += rest;
      }
    }
    return out;
  };
  const tariffMetrics = (bands, t) => {
    const { h, b, g, i, e } = bands, v = { peakUse: houseOnly(h.peak, e.peak), offUse: houseOnly(h.off, e.off), evUse: houseOnly(h.ev, e.ev),
      peakCar: e.peak, offCar: e.off, evCar: e.ev, peakGrid: b.peak, offGrid: b.off, evGrid: b.ev,
      peakBatt: i.peak, offBatt: i.off, evBatt: i.ev };
    v.peakCost = b.peak * t.peak_rate; v.offCost = b.off * t.off_peak_rate; v.evCost = b.ev * t.ev_rate;
    v.cost = v.peakCost + v.offCost + v.evCost;
    v.peakFree = h.peak > 0.05 ? (1 - Math.min(Math.max(b.peak - g.peak, 0) / h.peak, 1)) * 100 : null;
    return v;
  };
  const DAY = 86400000;
  // The charger sometimes reports late, leaving an hour with more EV than load: move the excess to the hour before.
  const lateEv = res => {
    const ev = res[SRC.e] || [], load = new Map((res[SRC.h] || []).map(x => [x.start, x.change || 0]));
    for (let i = ev.length - 1; i > 0; i--) {
      const over = load.has(ev[i].start) ? (ev[i].change || 0) - load.get(ev[i].start) : 0;
      if (over > 0 && ev[i].start - ev[i - 1].start === 3600000) { ev[i].change -= over; ev[i - 1].change = (ev[i - 1].change || 0) + over; }
    }
    return res;
  };
  // The plant's load includes the EV charger; the house is the rest.
  const houseOnly = (load, ev) => Math.max((load || 0) - (ev || 0), 0);

  // The window [start, end) of [range] stepped back [offset] (<= 0) periods, and the previous window to compare
  // with: for the running period, the same stretch of the one before ("same time yesterday").
  const periodWindows = (range, offset, zone) => {
    const now = new Date(), { y, m, d } = parts(now, zone), at = (...f) => zoneDate(zone, ...f), live = offset === 0;
    let cs, ce, ps;
    if (range === 'day') { cs = at(y, m, d + offset); ce = at(y, m, d + offset + 1); ps = at(y, m, d + offset - 1); }
    else if (range === 'week') {
      const wd = (new Date(Date.UTC(y, m, d)).getUTCDay() + 6) % 7, s0 = d - wd + 7 * offset;
      cs = at(y, m, s0); ce = at(y, m, s0 + 7); ps = at(y, m, s0 - 7);
    } else if (range === 'month') { cs = at(y, m + offset, 1); ce = at(y, m + offset + 1, 1); ps = at(y, m + offset - 1, 1); }
    else { cs = at(y + offset, 0, 1); ce = at(y + offset + 1, 0, 1); ps = at(y + offset - 1, 0, 1); }
    if (!live) return { live, cur: [cs, ce], prev: [ps, cs], end: ce };
    return { live, end: ce, cur: [cs, now], prev: [ps, new Date(Math.min(ps.getTime() + (now - cs), cs.getTime()))] };
  };

  // A change in percent; from three times up, as a multiple (+603% reads ×7.0).
  const pctText = d => d >= 200 ? `×${(d / 100 + 1).toFixed(d < 900 ? 1 : 0)}` : `${Math.abs(d)}%`;
  // Cache key of a period. It holds today's date, so that after midnight "Yesterday" is not the day before.
  const periodKey = (range, offset, hass) => `${range}|${offset}|${hass ? Object.values(parts(new Date(), hass.config.time_zone)).slice(0, 3).join('-') : ''}`;
  // Statistics come in whole hours or days, and Home Assistant adds the day that starts at [end]: count only what is before
  // [end], and that part of the hour or day it falls in.
  const cutAt = (res, end) => {
    for (const rows of Object.values(res)) for (const r of rows)
      if (typeof r.change === 'number' && r.end > end) r.change *= Math.max(end - r.start, 0) / (r.end - r.start);
    return res;
  };
  // Counter states at [start], from the hour before it: what the first hour of a running period counts from.
  const statesAt = async (hass, ids, start) => {
    const res = await hass.callWS({ type: 'recorder/statistics_during_period', statistic_ids: ids, period: 'hour', types: ['state'],
      start_time: new Date(start - 3600000).toISOString(), end_time: start.toISOString() });
    return Object.fromEntries(ids.map(id => [id, res[id]?.[0]?.state ?? null]));
  };

  // Sum of each counter's change over [start, end), plus the last recorded state (to add live progress onto).
  const fetchTotals = async (hass, start, end, period, live) => {
    const ids = [...Object.values(SRC), ...Object.values(LEGACY)];
    const [res, base] = await Promise.all([hass.callWS({ type: 'recorder/statistics_during_period', statistic_ids: ids, period, types: ['change', 'state'],
      start_time: start.toISOString(), end_time: end.toISOString() }), live ? statesAt(hass, Object.values(SRC), start) : {}]);
    if (!live) cutAt(res, end.getTime());
    const out = {};
    for (const [k, id] of Object.entries(SRC)) {
      const rows = res[id] || [], sum = r => (r || []).reduce((a, x) => a + (typeof x.change === 'number' ? x.change : 0), 0);
      out[k] = { sum: sum(rows) + (LEGACY[k] ? sum(res[LEGACY[k]]) : 0), last: rows.length ? rows[rows.length - 1].state : base[id] ?? null };
    }
    return out;
  };

  const num = (hass, id) => { const v = parseFloat(hass.states[id]?.state); return Number.isFinite(v) ? v : null; };

  // Growth of a counter since its last statistic. As in Home Assistant, only a 'total_increasing' counter that falls by more
  // than 10% has reset; others can dip a little (heat output goes negative while the heat pump defrosts).
  const sinceLast = (hass, id, now, last) =>
    hass.states[id]?.attributes?.state_class === 'total_increasing' && now < last * 0.9 ? now : now - last;

  // Final metric values: totals (+ live progress since the last statistic), split and derived metrics.
  const metrics = (hass, totals, live) => {
    const v = {};
    for (const [k, id] of Object.entries(SRC)) {
      const t = totals[k];
      let x = t ? t.sum : 0;
      if (live && t && typeof t.last === 'number') {
        const now = num(hass, id);
        if (now !== null) x += sinceLast(hass, id, now, t.last);
      }
      v[k] = Math.max(x, 0);
    }
    // Heating and hot water are metered separately; scale them to the heat pump's total.
    const tw = v.t + v.w;
    if (tw > 0) { v.t = v.t * v.p / tw; v.w = v.w * v.p / tw; }
    return v;
  };

  const fmtDate = (date, zone, opts) => new Intl.DateTimeFormat('en-GB', { timeZone: zone, ...opts }).format(date);

  // Shared bar chart: one slot per hour (Day), day (Week, Month) or month (Year) of the whole period, so a running
  // period keeps its full width. [layers] per slot are drawn as stacked ('stack') or overlaid wide/narrow ('pair') bars.
  const esc = x => String(x ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const BUCKET = { day: 'hour', week: 'day', month: 'day', year: 'month' };
  const CHART_CSS = `
        .chart{margin:12px 4px 0}
        .plot{display:flex;gap:2px;height:150px;container-type:inline-size}
        .col{flex:1;min-width:0;display:flex;flex-direction:column}
        .bars{flex:1;position:relative;border-bottom:1px solid var(--divider-color)}
        .bars span{position:absolute}
        .bars .wide{left:8%;right:8%;bottom:0;border-radius:3px 3px 0 0;opacity:.28}
        .bars .narrow{left:30%;right:30%;bottom:0;border-radius:2px 2px 0 0}
        .bars .stk{left:50%;width:min(18px,2.2cqw);transform:translateX(-50%)}
        .bars .stk.top{border-radius:3px 3px 0 0}
        .col:hover .bars{background:var(--secondary-background-color);border-radius:4px 4px 0 0}
        .x{height:16px;line-height:16px;font-size:10px;color:var(--secondary-text-color);text-align:center;white-space:nowrap;overflow:visible}
        .legend{display:flex;justify-content:center;flex-wrap:wrap;gap:4px 14px;font-size:11px;color:var(--secondary-text-color);margin-top:6px}
        .legend i{display:inline-block;width:10px;height:10px;border-radius:3px;margin-right:5px;vertical-align:-1px}`;
  const slotAxis = (range, zone, win) => {
    const cs = win.cur[0], start = cs.getTime(), end = win.end.getTime();
    const slots = range === 'day' ? Math.round((end - start) / 3600000) : range === 'year' ? 12 : Math.round((end - start) / DAY);
    const midnight = t => { const q = parts(new Date(t), zone); return zoneDate(zone, q.y, q.m, q.d).getTime(); };
    const at = t => range === 'day' ? Math.floor((t - start) / 3600000) : range === 'year' ? parts(new Date(t), zone).m : Math.round((midnight(t) - start) / DAY);
    const time = i => range === 'day' ? new Date(start + i * 3600000) : range === 'year' ? zoneDate(zone, parts(cs, zone).y, i, 1) : new Date(start + i * DAY + 3600000 * 3);
    const label = i => {
      const d = time(i);
      if (range === 'day') return i % 3 ? '' : fmtDate(d, zone, { hour: '2-digit', hourCycle: 'h23' });
      if (range === 'week') return fmtDate(d, zone, { weekday: 'short' });
      if (range === 'month') return (i === 0 || (i + 1) % 5 === 0) ? fmtDate(d, zone, { day: 'numeric' }) : '';
      return fmtDate(d, zone, { month: 'narrow' });
    };
    const tip = i => { const d = time(i); return range === 'day' ? fmtDate(d, zone, { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }) : range === 'year' ? fmtDate(d, zone, { month: 'long' }) : fmtDate(d, zone, { weekday: 'short', day: 'numeric', month: 'short' }); };
    // Per-slot sums of a statistics series' change.
    const bin = rows => { const out = new Array(slots).fill(null); for (const r of rows || []) { const i = at(r.start); if (i >= 0 && i < slots && r.start < end && typeof r.change === 'number') out[i] = (out[i] || 0) + r.change; } return out; };
    // Recorded statistics stop at the last full hour: the current slot gets the rest of the live total.
    const nowSlot = win.live ? at(Date.now()) : -1;
    const topUp = (arr, total) => {
      if (nowSlot < 0 || nowSlot >= slots || typeof total !== 'number') return arr;
      const rest = total - arr.reduce((a, x) => a + (x || 0), 0);
      if (rest > 0.0005) arr[nowSlot] = (arr[nowSlot] || 0) + rest;
      return arr;
    };
    return { slots, label, tip, bin, topUp };
  };
  // cols: [{ layers: [{ v, color }], mode: 'stack'|'pair', tip }]; legend: [[label, color, opacity]]
  const renderChart = (el, key, axis, cols, legend) => {
    if (el.dataset.key === key) return;
    el.dataset.key = key;
    const max = Math.max(0.1, ...cols.map(c => c.mode === 'stack' ? c.layers.reduce((a, l) => a + (l.v || 0), 0) : Math.max(...c.layers.map(l => l.v || 0))));
    const pct = v => ((v || 0) / max * 100).toFixed(2);
    const html = cols.map((c, i) => {
      let bars = '';
      if (c.mode === 'stack') {
        let base = 0; const shown = c.layers.filter(l => l.v > 0);
        shown.forEach((l, j) => { bars += `<span class="stk${j === shown.length - 1 ? ' top' : ''}" style="bottom:${pct(base)}%;height:${pct(l.v)}%;background:${l.color}"></span>`; base += l.v; });
      } else bars = `<span class="wide" style="height:${pct(c.layers[0].v)}%;background:${c.layers[0].color}"></span><span class="narrow" style="height:${pct(c.layers[1].v)}%;background:${c.layers[1].color}"></span>`;
      return `<div class="col" title="${esc(c.tip)}"><div class="bars">${bars}</div><div class="x">${esc(axis.label(i))}</div></div>`;
    }).join('');
    el.innerHTML = `<div class="plot">${html}</div><div class="legend">${legend.map(([n, c, o]) => `<span><i style="background:${c}${o ? `;opacity:${o}` : ''}"></i>${esc(n)}</span>`).join('')}<span>max ${max.toFixed(1)} kWh</span></div>`;
  };

  class UsagePeriodCard extends HTMLElement {
    setConfig(config) { this._config = config || {}; this._tariff = { ...TARIFF, ...this._config.tariff }; this._range = 'day'; this._offset = 0; this._data = {}; }
    get _key() { return periodKey(this._range, this._offset, this._hass); }
    getCardSize() { return 8; }
    getGridOptions() { return { columns: 'full' }; }
    connectedCallback() {
      if (!this._timer) this._timer = setInterval(() => this._refresh(true), 300000);
    }
    disconnectedCallback() { clearInterval(this._timer); this._timer = null; }
    set hass(hass) {
      this._hass = hass;
      if (!this.shadowRoot) this._build();
      if (!this._data[this._key] && !this._loading) this._refresh();
      if (!this._raf) this._raf = requestAnimationFrame(() => { this._raf = null; this._render(); });
    }
    _build() {
      const root = this.attachShadow({ mode: 'open' });
      root.innerHTML = `<style>
        :host{display:block;padding:16px;box-sizing:border-box}
        ha-card{background:var(--card-background-color);border-radius:24px;padding:16px 16px 18px;box-shadow:0 1px 3px rgba(0,0,0,.06);border:none;width:100%;max-width:1150px;margin:0 auto;box-sizing:border-box}
        @media (max-width:600px){:host{padding:8px}ha-card{border-radius:20px;padding:12px 10px 14px}}
        button{font-family:inherit;-webkit-tap-highlight-color:transparent}
        .picker{max-width:440px;margin:0 auto 10px}
        .seg{display:flex;background:var(--secondary-background-color);border-radius:12px;padding:3px;gap:2px}
        .seg button{flex:1;height:32px;border:none;border-radius:9px;background:none;font-size:13px;font-weight:500;color:var(--secondary-text-color);cursor:pointer;transition:background .15s,color .15s}
        .seg button.on{background:var(--card-background-color);color:var(--primary-text-color);font-weight:600;box-shadow:0 1px 3px rgba(0,0,0,.18)}
        .step{display:flex;align-items:center;margin-top:6px}
        .step button{flex:none;width:40px;height:40px;border:none;border-radius:50%;background:none;color:var(--primary-text-color);cursor:pointer;display:flex;align-items:center;justify-content:center}
        .step button:hover:not(:disabled){background:var(--secondary-background-color)}
        .step button:disabled{opacity:.25;cursor:default}
        .step ha-icon{--mdc-icon-size:22px}
        .date{flex:1;text-align:center;line-height:1.2}
        .date b{display:block;font-size:16px;font-weight:600;color:var(--primary-text-color)}
        .date span{font-size:11.5px;color:var(--secondary-text-color)}
        ha-card{letter-spacing:0}
        .head,.body,.chart{transition:opacity .15s}.loading{opacity:.35}
        .head{min-height:118px;text-align:center;color:var(--secondary-text-color);font-size:13px}
        .hero{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:10px;text-align:left}
        .hero>div{cursor:pointer;border-radius:14px;padding:9px 12px;min-width:0;background:var(--secondary-background-color);background:color-mix(in srgb,var(--secondary-background-color) 45%,transparent)}
        .hero .cap{font-size:12px;font-weight:600;color:var(--secondary-text-color)}
        .hero .big{font-size:22px;font-weight:700;line-height:1.15;color:var(--primary-text-color);letter-spacing:-.5px;white-space:nowrap}
        .hero .big small{font-size:12px;font-weight:600;margin-left:4px;letter-spacing:0;color:var(--secondary-text-color)}
        .hero .sub{font-size:12px;color:var(--secondary-text-color);margin-top:2px}
        .mix{display:flex;gap:3px;height:14px;margin:14px 2px 7px}
        .mix span{border-radius:5px;min-width:3px}
        .key{display:flex;justify-content:space-between;padding:0 4px;font-size:13px;color:var(--secondary-text-color)}
        @media (min-width:801px){.key{justify-content:flex-start;gap:26px}}
        .key b{color:var(--primary-text-color);font-size:14px}
        .key i{display:inline-block;width:9px;height:9px;border-radius:50%;margin-right:6px}
        .from{text-align:left;font-size:12px;color:var(--secondary-text-color);padding:12px 4px 0}.from + .mix{margin-top:6px}
        .hero .sub b{color:var(--primary-text-color)}
        .body{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:6px 24px;align-items:stretch}
        @media (max-width:800px){.body{grid-template-columns:minmax(0,1fr)}}
        .lbl{font-size:15px;font-weight:700;color:var(--primary-text-color);padding:14px 4px 8px}
        .lbl small{font-size:12px;font-weight:400;margin-left:8px;color:var(--secondary-text-color)}
        .grid{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:4px 9px}
        .grid.four{grid-template-columns:repeat(2,minmax(0,1fr));row-gap:10px}
        .tile{display:grid;grid-template-columns:26px 1fr;grid-template-areas:'icon value' '. name';align-items:center;column-gap:7px;padding:4px 8px;border-radius:10px;cursor:pointer;min-width:0}
        .tile:hover{background:var(--secondary-background-color)}
        .tile ha-icon{grid-area:icon;color:var(--c);--mdc-icon-size:21px;width:26px;height:26px;display:flex;align-items:center;justify-content:center}
        .val{grid-area:value;display:flex;align-items:baseline;min-width:0}
        .val b{font-size:17px;font-weight:700;color:var(--primary-text-color);line-height:1;white-space:nowrap}
        .val small{font-size:11px;color:var(--secondary-text-color);margin-left:3px}
        .name{grid-area:name;font-size:12px;font-weight:500;color:var(--secondary-text-color);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
        .name .chg{font-size:11px;margin-left:4px}
        .chg{font-style:normal;font-size:11px;font-weight:700;white-space:nowrap;color:var(--secondary-text-color)}
        .chg.inc::before,.chg.dec::before{content:'';display:inline-block;border:.32em solid transparent;border-top-width:0;border-bottom:.5em solid currentColor;margin-right:.22em;vertical-align:.1em}
        .chg.dec::before{border-bottom-width:0;border-top:.5em solid currentColor}
        .chg.bad{color:#d05a52}.chg.good{color:#2e9e5b}
        .ico{flex:none;width:30px;height:30px;border-radius:50%;display:flex;align-items:center;justify-content:center;color:var(--c);background:color-mix(in srgb,var(--c) 17%,transparent);--mdc-icon-size:19px}
        .dev:hover{filter:brightness(.97)}
        .dev{display:grid;grid-template-columns:30px 1fr auto;grid-template-areas:'i n v' 'i b b';column-gap:11px;row-gap:5px;align-items:center;padding:7px 2px;cursor:pointer}
        .dev.part{padding-left:28px}
        .dev .ico{grid-area:i}.dev.part .ico{width:26px;height:26px;--mdc-icon-size:15px}
        .dev .n{grid-area:n;font-size:14px;font-weight:500;color:var(--primary-text-color)}
        .dev .n .chg{margin-left:7px}
        .dev .v{grid-area:v;font-size:13px;color:var(--secondary-text-color);white-space:nowrap}
        .dev .v b{font-size:16px;font-weight:700;color:var(--primary-text-color)}
        .bar{grid-area:b;height:7px;border-radius:4px;overflow:hidden;background:var(--divider-color)}
        .bar span{display:block;height:100%;border-radius:4px;background:var(--c)}
        table{width:100%;border-collapse:collapse;table-layout:fixed;color:var(--primary-text-color);height:100%}
        th{font-size:12px;font-weight:500;color:var(--secondary-text-color);text-align:right;padding:2px 4px 7px}
        td{text-align:right;padding:10px 4px;font-size:12px;white-space:nowrap;cursor:pointer;border-top:1px solid var(--divider-color)}
        th:first-child{text-align:left;font-weight:400;width:26%}th{box-sizing:border-box}th:last-child{width:20%}th:nth-child(4){width:15%}
        td:first-child{text-align:left;font-size:14px;font-weight:600;cursor:default}
        td:first-child i{display:inline-block;width:9px;height:9px;border-radius:50%;background:var(--c);margin-right:8px}
        td b{font-size:17px;font-weight:700}
        td small{font-size:11px;color:var(--secondary-text-color);margin-left:3px}
        td:first-child small{display:block;font-weight:400;margin:1px 0 0 17px}
        .panel{border-radius:18px;padding:12px;flex:1;background:var(--secondary-background-color);background:color-mix(in srgb,var(--secondary-background-color) 45%,transparent)}
        section{display:flex;flex-direction:column;min-width:0}
        .chart{display:flex;flex-direction:column-reverse;margin:14px 4px 0}
        .chart .legend{justify-content:flex-end;margin:0 0 2px}
        .chart .plot{gap:0}
        @media (max-width:600px){.hero{gap:6px}.hero>div{padding:8px 4px;text-align:center}.hero .big{font-size:17px;letter-spacing:-.4px}.hero .big small{font-size:10px;margin-left:2px}.hero .cap,.hero .sub{font-size:11px;white-space:nowrap}.hero .w{display:none}td{padding:9px 1px}th{padding:2px 1px 7px}td b{font-size:16px}.panel{padding:11px 10px}
          .grid{gap:4px 3px}.tile{padding:4px 1px;column-gap:4px;grid-template-columns:22px 1fr}.tile ha-icon{--mdc-icon-size:19px;width:22px;height:22px}
          .tile .val b{font-size:16px}.tile .name{font-size:11.5px}.tile .name .chg{font-size:10.5px;margin-left:5px}}
        @media (max-width:390px){.tile{grid-template-columns:18px 1fr}.tile ha-icon{--mdc-icon-size:17px;width:18px}.tile .val b{font-size:15px}.tile .val small{font-size:10px;margin-left:2px}
          td b{font-size:13.5px;letter-spacing:-.2px}th{font-size:11px}
          .tile .name{font-size:10.5px}.tile .name .chg{font-size:10px;margin-left:4px}.hero{gap:5px}.hero>div{padding:8px 2px}.hero .big{font-size:15.5px}.hero .big small{font-size:9px;margin-left:1px}.hero .sub{font-size:10.5px;letter-spacing:-.1px}}
        ${CHART_CSS}
      </style><ha-card><div class="picker"><div class="seg">${RANGES.map(([k, n]) => `<button data-r="${k}">${n}</button>`).join('')}</div>
        <div class="step"><button class="prev" aria-label="Previous"><ha-icon icon="mdi:chevron-left"></ha-icon></button><div class="date"><b></b><span></span></div>
        <button class="next" aria-label="Next"><ha-icon icon="mdi:chevron-right"></ha-icon></button></div></div><div class="head"></div><div class="chart"></div><div class="body"></div></ha-card>`;
      const go = () => { this._render(); if (!this._data[this._key]) this._refresh(); };
      root.querySelector('.seg').addEventListener('click', e => {
        const b = e.target.closest('button'); if (!b || b.dataset.r === this._range) return;
        this._range = b.dataset.r; this._offset = 0; go();
      });
      root.querySelector('.prev').addEventListener('click', () => { this._offset--; go(); });
      root.querySelector('.next').addEventListener('click', () => { if (this._offset < 0) { this._offset++; go(); } });
      for (const part of ['.head', '.body']) root.querySelector(part).addEventListener('click', e => {
        const t = e.target.closest('[data-k]'); if (!t) return;
        this.dispatchEvent(new CustomEvent('hass-more-info', { bubbles: true, composed: true, detail: { entityId: TAP[t.dataset.k] } }));
      });
    }
    async _refresh(timed) {
      const hass = this._hass; if (!hass) return;
      const key = this._key, win = periodWindows(this._range, this._offset, hass.config.time_zone);
      if (timed && !win.live && this._data[key]) return;
      const period = this._range === 'year' ? 'day' : 'hour';
      this._loading = true;
      try {
        const ids = ['s', 'x', 'b', 'o', 'h', 'g', 'i', 'e'].map(k => SRC[k]);
        const hourly = ([start, end]) => hass.callWS({ type: 'recorder/statistics_during_period', statistic_ids: ['h', 'b', 'g', 'i', 'e'].map(k => SRC[k]),
          period: 'hour', types: ['change'], start_time: start.toISOString(), end_time: end.toISOString() });
        const [hours, cur, prev, series] = await Promise.all([hourly(win.cur),
          fetchTotals(hass, ...win.cur, period, win.live), fetchTotals(hass, ...win.prev, period),
          hass.callWS({ type: 'recorder/statistics_during_period', statistic_ids: ids, period: BUCKET[this._range], types: ['change'],
            start_time: win.cur[0].toISOString(), end_time: win.cur[1].toISOString() })]);
        lateEv(hours); if (this._range === 'day') lateEv(series);
        this._data[key] = { cur, prev, live: win.live, win, series, hours };
      } catch (e) { console.warn('usage-period-card', e); }
      finally { this._loading = false; }
      this._render();
    }
    _render() {
      const hass = this._hass, root = this.shadowRoot; if (!hass || !root) return;
      const key = this._key, zone = hass.config.time_zone, range = this._range, off = this._offset;
      for (const b of root.querySelectorAll('.seg button')) b.classList.toggle('on', b.dataset.r === range);
      root.querySelector('.next').disabled = off >= 0;
      const data = this._data[key], win = data ? data.win : periodWindows(range, off, zone);
      const s = win.cur[0], last = new Date((data && !win.live ? win.cur[1] : periodWindows(range, off, zone).cur[1]) - 1);
      const F = opts => fmtDate(s, zone, opts), L = opts => fmtDate(last, zone, opts);
      let title, sub;
      if (range === 'day') { title = off === 0 ? 'Today' : off === -1 ? 'Yesterday' : F({ weekday: 'long' }); sub = F({ weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' }); }
      else if (range === 'week') { title = off === 0 ? 'This week' : off === -1 ? 'Last week' : `Week of ${F({ day: 'numeric', month: 'short' })}`; sub = `${F({ day: 'numeric', month: 'short' })} – ${L({ day: 'numeric', month: 'short', year: 'numeric' })}`; }
      else if (range === 'month') { title = off === 0 ? 'This month' : off === -1 ? 'Last month' : F({ month: 'long' }); sub = F({ month: 'long', year: 'numeric' }); }
      else { title = off === 0 ? 'This year' : off === -1 ? 'Last year' : F({ year: 'numeric' }); sub = F({ year: 'numeric' }); }
      root.querySelector('.date b').textContent = title; root.querySelector('.date span').textContent = sub;
      const head = root.querySelector('.head'), body = root.querySelector('.body');
      body.classList.toggle('loading', !data); head.classList.toggle('loading', !data); root.querySelector('.chart').classList.toggle('loading', !data);
      if (!data) { if (!head.innerHTML) head.textContent = 'Calculating…'; return; }
      const v = metrics(hass, data.cur, data.live), pv = metrics(hass, data.prev, false);
      v.n = houseOnly(v.h, v.e); pv.n = houseOnly(pv.h, pv.e);
      const tariff = this._tariff;
      Object.assign(v, tariffMetrics(bandTotals(data.hours, tariff, zone, win.cur[0], data.live ? { ...v } : null), tariff));
      const f2 = x => x === null || x === undefined ? '–' : x.toFixed(x >= 99.995 ? 1 : 2);
      const f1 = x => x === null || x === undefined ? '–' : x.toFixed(1), eur = x => `${x <= -0.005 ? '−' : ''}€${Math.abs(x).toFixed(2)}`;
      // Change badge. More solar, battery use or export is good; more use or buying is not; battery charging is neither.
      const change = k => {
        if (!(pv[k] >= 0.1)) return '';
        const d = Math.round((v[k] - pv[k]) / pv[k] * 100); if (!d) return '';
        const tone = k === 'i' ? '' : ['s', 'o', 'x'].includes(k) === d > 0 ? 'good' : 'bad';
        return `<i class="chg ${d > 0 ? 'inc' : 'dec'} ${tone}">${pctText(d)}</i>`;
      };
      // Headline: energy used and its cost, and where the house's energy came from.
      let h = '';
      if (v.h > 0) {
        const gh = Math.min(Math.max(v.b - v.g, 0), v.h), bo = Math.min(v.o, v.h - gh);
        const gp = Math.round(gh / v.h * 100), bp = Math.round(bo / v.h * 100), sp = Math.max(100 - gp - bp, 0);
        const earned = v.x * (num(hass, EXPORT_RATE) || 0);
        const mix = [['Solar', sp, '#e0a500'], ['Battery', bp, '#38b0a2'], ['Grid', gp, '#d05a52']];
        const vs = k => { const ch = change(k); return ch ? `<span title="vs ${VS[range][win.live ? 0 : 1]}">${ch}<span class="w"> vs ${win.live ? (range === 'day' ? 'yesterday' : `last ${range}`) : `${range} before`}</span></span>` : '&nbsp;'; };
        const big = (k, name) => `<div data-k="${k}"><div class="cap">${name}</div><div class="big">${f1(v[k])}<small>kWh</small></div><div class="sub">${vs(k)}</div></div>`;
        h = `<div class="hero">${big('n', 'House')}${big('e', 'EV')}${big('i', 'Battery')}`
          + `<div data-k="b"><div class="cap">Grid cost</div><div class="big">${eur(v.cost)}</div><div class="sub"><span class="w">for </span><b>${f1(v.b)} kWh</b><span class="w"> bought</span></div>${earned >= 0.005 ? `<div class="sub w">${eur(v.cost - earned)} after sales</div>` : ''}</div></div>`
          + `<div class="from">House and EV powered by</div><div class="mix">${mix.filter(m => m[1] > 0).map(m => `<span style="flex:${m[1]};background:${m[2]}"></span>`).join('')}</div>`
          + `<div class="key">${mix.map(m => `<span><i style="background:${m[2]}"></i>${m[0]} <b>${m[1]}%</b></span>`).join('')}</div>`;
      } else h = 'No usage recorded yet';
      if (head.innerHTML !== h) head.innerHTML = h;
      const hh = ([a, b]) => `${String(a).padStart(2, '0')}–${String(b).padStart(2, '0')}`;
      const hours = { peak: hh(tariff.peak), off: 'the rest', ev: hh(tariff.ev) };
      const table = `<table><tr><th>kWh</th>${BAND_COLS.map(c => `<th>${c[1]}</th>`).join('')}</tr>${BANDS.map(([b, name, color]) =>
        `<tr style="--c:${color}"><td><i></i>${name}<small>${hours[b]}</small></td>${BAND_COLS.map(([c]) =>
          `<td data-k="${b}${c}">${c === 'Cost' ? `<b>${eur(v[b + c])}</b>` : `<b>${v[b + c] >= 99.95 ? v[b + c].toFixed(0) : f1(v[b + c])}</b>`}</td>`).join('')}</tr>`).join('')}</table>`;
      const ico = icon => `<span class="ico"><ha-icon icon="${icon}"></ha-icon></span>`;
      // Devices and battery charging: the bar is the share of house use plus charging; heating and hot water are parts of the heat pump.
      const device = ([k, name, icon, color]) => `<div class="dev${k === 't' || k === 'w' ? ' part' : ''}" data-k="${k}" style="--c:${color}">${ico(icon)}<div class="n">${name}${change(k)}</div>`
        + `<div class="v"><b>${f1(v[k])}</b> kWh</div><div class="bar"><span style="width:${v.h + v.i > 0 ? Math.min(v[k] / (v.h + v.i) * 100, 100).toFixed(1) : 0}%"></span></div></div>`;
      const tile = ([k, name, icon, color]) => `<div class="tile" data-k="${k}" style="--c:${color}"><ha-icon icon="${icon}"></ha-icon><div class="val"><b>${f2(v[k])}</b><small>kWh</small></div><div class="name">${name}${change(k)}</div></div>`;
      const html = SECTIONS.map(([label, tiles]) => {
        const note = label === 'By tariff' && v.peakFree !== null ? `<small>${Math.round(v.peakFree)}% of peak use without the grid</small>` : label === 'By device' ? '<small>share of house + EV + battery charging</small>' : '';
        const inner = label === 'By tariff' ? table : label === 'By device' ? tiles.map(device).join('') : `<div class="grid${tiles.length === 4 ? ' four' : ''}">${tiles.map(tile).join('')}</div>`;
        return `<section><div class="lbl">${label}${note}</div><div class="panel">${inner}</div></section>`;
      }).join('');
      if (body.innerHTML !== html) body.innerHTML = html;
      // Chart: where the energy went per slot, as in the headline: house, EV and battery charging.
      const ax = slotAxis(range, zone, win), [hS, eS, iS] = ['h', 'e', 'i'].map(k => ax.topUp(ax.bin(data.series[SRC[k]]), v[k]));
      const parts3 = [['House', '#4a90d9'], ['EV', '#0CA678'], ['Battery charging', '#a9d8d1']];
      const cols = hS.map((h, i) => {
        if (h === null) return { mode: 'stack', layers: [], tip: `${ax.tip(i)} — no data` };
        const vals = [houseOnly(h, eS[i]), eS[i] || 0, iS[i] || 0];
        return { mode: 'stack', layers: vals.map((x, j) => ({ v: x, color: parts3[j][1] })),
          tip: `${ax.tip(i)} — ${vals.map((x, j) => `${parts3[j][0]} ${x.toFixed(2)}`).join(', ')} kWh` };
      });
      renderChart(root.querySelector('.chart'), `${key}|${[...hS, ...eS, ...iS].reduce((a, v) => a + (v || 0), 0).toFixed(3)}`, ax, cols, parts3);
    }
  }
  if (!customElements.get('usage-period-card')) customElements.define('usage-period-card', UsagePeriodCard);
  // ---------------------------------------------------------------------------------------------------------------
  // heat-pump-card: the Heat pump tab in the Usage card's style. Live status and "Now" tiles, hot water and zones,
  // a Day/Week/Month/Year picker with a date stepper (headline, energy tiles and an electricity-vs-heat bar chart;
  // the running period adds live sensor states, so today is instant), and health tiles.
  // ---------------------------------------------------------------------------------------------------------------
  const HP = {
    mode: 'sensor.ecodan_ashp_system_operation_mode', pin: 'sensor.heat_pump_corrected_input_power',
    pout: 'sensor.ecodan_ashp_computed_heat_output_power', cop: 'sensor.heat_pump_cop_now',
    comp: 'sensor.ecodan_ashp_compressor_frequency', flow: 'sensor.ecodan_ashp_heater_flow_temperature',
    ret: 'sensor.ecodan_ashp_heater_return_temperature', dt: 'sensor.ecodan_ashp_flow_return_deltat',
    out: 'sensor.ecodan_ashp_outside_temperature', dhw: 'climate.unnamed_device', z1: 'climate.unnamed_device_2',
    z2: 'climate.unnamed_device_3', dhwRun: 'sensor.ecodan_ashp_dhw_running', heatRun: 'sensor.ecodan_ashp_heating_running',
    z1Flow: 'sensor.ecodan_ashp_zone_1_flow_setpoint', z2Flow: 'sensor.ecodan_ashp_zone_2_flow_setpoint',
    z1Call: 'sensor.ecodan_ashp_zone_1_ext_thermostat_demand', z2Call: 'sensor.ecodan_ashp_zone_2_ext_thermostat_demand',
    dhwPin: 'sensor.heat_pump_corrected_dhw_input_power', phase: 'sensor.ecodan_ashp_dhw_heating_phase',
    fault: 'sensor.ecodan_ashp_fault_code', error: 'sensor.ecodan_ashp_error_code', booster: 'sensor.ecodan_ashp_booster_heater_1',
    immersion: 'sensor.ecodan_ashp_immersion_heater', defrost: 'sensor.ecodan_ashp_defrost', hours: 'sensor.ecodan_ashp_run_hours',
    bridge: 'sensor.ecodan_ashp_bridge_status',
    room1: 'climate.bedroom_bedroom', room2: 'climate.kitchen_kitchen',
  };
  const HP_SRC = { p: SRC.p, t: SRC.t, w: SRC.w, q: 'sensor.ecodan_ashp_heat_pump_heat_out' };
  const HP_BUCKET = { day: 'hour', week: 'day', month: 'day', year: 'month' };

  class HeatPumpCard extends HTMLElement {
    setConfig(config) { this._config = config || {}; this._range = 'day'; this._offset = 0; this._data = {}; }
    getCardSize() { return 12; }
    get _key() { return periodKey(this._range, this._offset, this._hass); }
    connectedCallback() { if (!this._timer) this._timer = setInterval(() => this._refresh(true), 300000); }
    disconnectedCallback() { clearInterval(this._timer); this._timer = null; }
    set hass(hass) {
      this._hass = hass;
      if (!this.shadowRoot) this._build();
      if (!this._data[this._key] && !this._loading) this._refresh();
      if (!this._raf) this._raf = requestAnimationFrame(() => { this._raf = null; this._render(); });
    }
    _build() {
      const root = this.attachShadow({ mode: 'open' });
      root.innerHTML = `<style>
        :host{display:block;padding:16px;box-sizing:border-box}
        ha-card{background:var(--card-background-color);border-radius:24px;padding:16px 16px 18px;box-shadow:0 1px 3px rgba(0,0,0,.06);border:none;width:100%;max-width:1150px;margin:0 auto;box-sizing:border-box}
        @media (max-width:600px){:host{padding:8px}ha-card{border-radius:20px;padding:12px 10px 14px}}
        button{font-family:inherit;-webkit-tap-highlight-color:transparent}
        .status{text-align:center;padding:2px 6px 6px}
        .status .chip{display:inline-flex;align-items:center;gap:6px;padding:4px 12px;border-radius:999px;font-size:13px;font-weight:600;background:var(--secondary-background-color);color:var(--primary-text-color)}
        .status .chip ha-icon{--mdc-icon-size:18px}
        .status .line{font-size:13px;color:var(--primary-text-color);margin-top:8px;line-height:1.5}
        .status small{font-size:11.5px;color:var(--secondary-text-color)}
        .lbl{font-size:12px;font-weight:600;color:var(--secondary-text-color);padding:12px 6px 2px;display:flex;align-items:center;gap:6px}
        .grid{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:2px 9px}
        .grid.now{grid-template-columns:repeat(6,minmax(0,1fr))}
        @media (max-width:600px){.grid.now{grid-template-columns:repeat(3,minmax(0,1fr))}}
        .grid.g3{grid-template-columns:repeat(3,minmax(0,1fr))}
        @media (max-width:600px){.grid{grid-template-columns:repeat(3,minmax(0,1fr))}}
        .tile{display:grid;grid-template-columns:26px 1fr;grid-template-areas:'icon value' '. name';align-items:center;column-gap:7px;padding:4px 8px;border-radius:10px;cursor:pointer;min-width:0}
        .tile:hover{background:var(--secondary-background-color)}
        .tile ha-icon{grid-area:icon;--mdc-icon-size:21px;width:26px;height:26px;display:flex;align-items:center;justify-content:center}
        .val{grid-area:value;display:flex;align-items:baseline;min-width:0}
        .val b{font-size:17px;font-weight:700;color:var(--primary-text-color);line-height:1;white-space:nowrap}
        .val small{font-size:11px;color:var(--secondary-text-color);margin-left:3px;white-space:nowrap}
        .name{grid-area:name;font-size:10px;font-weight:500;color:var(--secondary-text-color);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
        .name i{font-style:normal;font-weight:600;margin-left:4px}
        .up{color:#d05a52}.down{color:#2e9e5b}.ok{color:#2e9e5b}.warn{color:#d05a52}
        @media (max-width:600px){
          .tile{padding:4px 2px;column-gap:5px;grid-template-columns:22px 1fr}
          .tile ha-icon{--mdc-icon-size:19px;width:22px;height:22px}
          .val b{font-size:16px}
          .name{overflow:hidden;white-space:nowrap;text-overflow:ellipsis;letter-spacing:-.1px}
          .name i{margin-left:3px;font-size:9.5px}
        }
        @media (max-width:600px){
          .zones{gap:6px}
          .zone{padding:8px 10px;column-gap:8px}
          .zone ha-icon{--mdc-icon-size:22px}
          .zone .v{font-size:19px}
          .status .line{margin-top:6px}
        }
        .zones{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:8px}
        @media (max-width:600px){.zones{grid-template-columns:1fr}}
        .zone{background:var(--secondary-background-color);border-radius:14px;padding:10px 12px;cursor:pointer;display:grid;grid-template-columns:auto 1fr auto;align-items:center;column-gap:10px}
        .zone ha-icon{--mdc-icon-size:26px}
        .zone .t{font-size:12px;font-weight:600;color:var(--secondary-text-color)}
        .zone .v{font-size:22px;font-weight:700;color:var(--primary-text-color);line-height:1.1}
        .zone .v small{font-size:12px;font-weight:500;color:var(--secondary-text-color);margin-left:4px}
        .zone .s{font-size:11px;color:var(--secondary-text-color);margin-top:2px}
        .zone .badge{font-size:11px;font-weight:600;padding:3px 9px;border-radius:999px;background:var(--card-background-color);color:var(--secondary-text-color);white-space:nowrap}
        .zone .badge.on{background:#f08c0022;color:#c25e00}
        .sep{height:1px;background:var(--divider-color);margin:16px 0 12px}
        .picker{max-width:440px;margin:0 auto 6px}
        .seg{display:flex;background:var(--secondary-background-color);border-radius:12px;padding:3px;gap:2px}
        .seg button{flex:1;height:32px;border:none;border-radius:9px;background:none;font-size:13px;font-weight:500;color:var(--secondary-text-color);cursor:pointer;transition:background .15s,color .15s}
        .seg button.on{background:var(--card-background-color);color:var(--primary-text-color);font-weight:600;box-shadow:0 1px 3px rgba(0,0,0,.18)}
        .step{display:flex;align-items:center;margin-top:6px}
        .step button{flex:none;width:40px;height:40px;border:none;border-radius:50%;background:none;color:var(--primary-text-color);cursor:pointer;display:flex;align-items:center;justify-content:center}
        .step button:hover:not(:disabled){background:var(--secondary-background-color)}
        .step button:disabled{opacity:.25;cursor:default}
        .step ha-icon{--mdc-icon-size:22px}
        .date{flex:1;text-align:center;line-height:1.2}
        .date b{display:block;font-size:16px;font-weight:600;color:var(--primary-text-color)}
        .date span{font-size:11.5px;color:var(--secondary-text-color)}
        .head{text-align:center;font-size:13px;color:var(--primary-text-color);line-height:1.5;padding:2px 6px 4px;min-height:40px}
        .head small{display:block;font-size:11.5px;color:var(--secondary-text-color)}
        .head{min-height:3.6em;box-sizing:border-box}
        .head .line{display:block}
        @media (max-width:600px){.head .cost{display:block}.head .sep{display:none}}
        .period,.head{transition:opacity .15s}.loading{opacity:.35}
        ${CHART_CSS}
      </style><ha-card>
        <div class="status"></div>
        <div class="lbl">Now</div><div class="grid now"></div>
        <div class="lbl">Hot water &amp; zones</div><div class="zones"></div>
        <div class="sep"></div>
        <div class="picker"><div class="seg">${RANGES.map(([k, n]) => `<button data-r="${k}">${n}</button>`).join('')}</div>
          <div class="step"><button class="prev" aria-label="Previous"><ha-icon icon="mdi:chevron-left"></ha-icon></button><div class="date"><b></b><span></span></div>
          <button class="next" aria-label="Next"><ha-icon icon="mdi:chevron-right"></ha-icon></button></div></div>
        <div class="head"></div>
        <div class="period"><div class="grid g3 energy"></div><div class="chart"></div></div>
        ${this._config.health === false ? '' : '<div class="lbl">Health</div><div class="grid health"></div>'}
      </ha-card>`;
      const go = () => { this._render(); if (!this._data[this._key]) this._refresh(); };
      root.querySelector('.seg').addEventListener('click', e => {
        const b = e.target.closest('button'); if (!b || b.dataset.r === this._range) return;
        this._range = b.dataset.r; this._offset = 0; go();
      });
      root.querySelector('.prev').addEventListener('click', () => { this._offset--; go(); });
      root.querySelector('.next').addEventListener('click', () => { if (this._offset < 0) { this._offset++; go(); } });
      root.querySelector('ha-card').addEventListener('click', e => {
        const t = e.target.closest('[data-e]'); if (!t) return;
        this.dispatchEvent(new CustomEvent('hass-more-info', { bubbles: true, composed: true, detail: { entityId: t.dataset.e } }));
      });
    }
    async _refresh(timed) {
      const hass = this._hass; if (!hass) return;
      const key = this._key, range = this._range, win = periodWindows(range, this._offset, hass.config.time_zone);
      if (timed && !win.live && this._data[key]) return;
      this._loading = true;
      try {
        const ids = Object.values(HP_SRC), call = (s, e, period) => hass.callWS({ type: 'recorder/statistics_during_period', statistic_ids: ids, period,
          types: ['change', 'state'], start_time: s.toISOString(), end_time: e.toISOString() });
        const totals = (res, base = {}) => Object.fromEntries(Object.entries(HP_SRC).map(([k, id]) => {
          const rows = res[id] || [];
          return [k, { sum: rows.reduce((a, r) => a + (typeof r.change === 'number' ? r.change : 0), 0), last: rows.length ? rows[rows.length - 1].state : base[id] ?? null }];
        }));
        const bucket = HP_BUCKET[range], tot = range === 'year' ? 'day' : 'hour';
        const [cur, prev, series, base] = await Promise.all([call(...win.cur, tot), call(...win.prev, tot), call(...win.cur, bucket),
          win.live ? statesAt(hass, ids, win.cur[0]) : {}]);
        this._data[key] = { cur: totals(win.live ? cur : cutAt(cur, win.cur[1].getTime()), base), prev: totals(cutAt(prev, win.prev[1].getTime())), live: win.live, win, series: { p: series[HP_SRC.p], q: series[HP_SRC.q] } };
      } catch (e) { console.warn('heat-pump-card', e); }
      finally { this._loading = false; }
      this._render();
    }
    _vals(totals, live) {
      const hass = this._hass, v = {};
      for (const [k, id] of Object.entries(HP_SRC)) {
        const t = totals[k]; let x = t ? t.sum : 0;
        if (live && t && typeof t.last === 'number') { const now = num(hass, id); if (now !== null) x += sinceLast(hass, id, now, t.last); }
        v[k] = Math.max(x, 0);
      }
      const tw = v.t + v.w;
      if (tw > 0) { v.t = v.t * v.p / tw; v.w = v.w * v.p / tw; }
      v.cop = v.p > 0.05 ? v.q / v.p : null;
      v.cost = v.p * (num(hass, RATE) || 0);
      return v;
    }
    _tile(e, name, icon, color, val, unit, badge = '') {
      return `<div class="tile" data-e="${e}"><ha-icon icon="${icon}" style="color:${color}"></ha-icon><div class="val"><b>${esc(val)}</b>${unit ? `<small>${esc(unit)}</small>` : ''}</div><div class="name">${esc(name)}${badge}</div></div>`;
    }
    _render() {
      const hass = this._hass, root = this.shadowRoot; if (!hass || !root) return;
      const S = id => hass.states[id], st = id => S(id)?.state, n = id => num(hass, id);
      const fx = (x, d = 1) => x === null || x === undefined ? '–' : x.toFixed(d);
      const set = (sel, html) => { const el = root.querySelector(sel); if (el.innerHTML !== html) el.innerHTML = html; };
      // Status
      const mode = st(HP.mode) || '–', modeIcon = 'mdi:radiator';
      const running = !['Off', 'Idle', 'unknown', 'unavailable', '–'].includes(mode);
      const pin = n(HP.pin), pout = n(HP.pout), cop = n(HP.cop);
      set('.status', `<span class="chip" data-e="${HP.mode}"><ha-icon icon="${modeIcon}" style="color:${running ? '#E8590C' : 'var(--secondary-text-color)'}"></ha-icon>${esc(mode)}</span>
        <div class="line"><b>${fx(pin, 2)} kW</b> in → <b>${fx(pout, 2)} kW</b> heat<br><small>Outside ${fx(n(HP.out), 0)}°C</small></div>`);
      set('.now', [
        this._tile(HP.pin, 'Power in', 'mdi:flash', '#e0a500', fx(pin, 2), 'kW'),
        this._tile(HP.pout, 'Heat out', 'mdi:fire', '#E8590C', fx(pout, 2), 'kW'),
        this._tile(HP.cop, 'COP now', 'mdi:gauge', '#12b886', running && cop && pin > 0.02 ? fx(cop, 2) : '0.00', ''),
        this._tile(HP.flow, 'Flow', 'mdi:thermometer-chevron-up', '#fa5252', fx(n(HP.flow)), '°C'),
        this._tile(HP.ret, 'Return', 'mdi:thermometer-chevron-down', '#4dabf7', fx(n(HP.ret)), '°C'),
        this._tile(HP.out, 'Outside', 'mdi:thermometer', '#38b0a2', fx(n(HP.out), 0), '°C'),
      ].join(''));
      // Hot water and zones
      const zone = (id, title, icon, color, extra, on) => {
        const a = S(id)?.attributes || {}, act = a.hvac_action;
        return `<div class="zone" data-e="${id}"><ha-icon icon="${icon}" style="color:${color}"></ha-icon><div><div class="t">${title}</div>
          <div class="v">${fx(a.current_temperature)}°<small>→ ${fx(a.temperature)}°</small></div><div class="s">${extra}</div></div>
          <span class="badge${on ? ' on' : ''}">${on ? 'Heating' : act ? esc(act[0].toUpperCase() + act.slice(1)) : '–'}</span></div>`;
      };
      const yes = id => ['1', 'on', 'On', 'true'].includes(st(id));
      set('.zones', [
        zone(HP.dhw, 'Hot water tank', 'mdi:water-boiler', '#4dabf7', `${yes(HP.dhwRun) ? `Heating · ${fx(n(HP.dhwPin), 2)} kW` : `Phase ${esc(st(HP.phase) || '–')}`}`, yes(HP.dhwRun)),
        zone(HP.room1, '1st floor · Bedroom', 'mdi:home-floor-1', '#fa5252', yes(HP.z1Call) ? `Flow ${fx(n(HP.flow))}° → ${fx(n(HP.z1Flow))}° · calling for heat` : `Flow target ${fx(n(HP.z1Flow))}° · not calling`, S(HP.room1)?.attributes.hvac_action === 'heating'),
        zone(HP.room2, 'Ground floor · Kitchen', 'mdi:home-floor-g', '#E8590C', yes(HP.z2Call) ? `Flow ${fx(n(HP.flow))}° → ${fx(n(HP.z2Flow))}° · calling for heat` : `Flow target ${fx(n(HP.z2Flow))}° · not calling`, S(HP.room2)?.attributes.hvac_action === 'heating'),
      ].join(''));
      // Period
      const zoneName = hass.config.time_zone, range = this._range, off = this._offset;
      for (const b of root.querySelectorAll('.seg button')) b.classList.toggle('on', b.dataset.r === range);
      root.querySelector('.next').disabled = off >= 0;
      const data = this._data[this._key], win = data ? data.win : periodWindows(range, off, zoneName);
      const s0 = win.cur[0], last = new Date(periodWindows(range, off, zoneName).cur[1] - 1);
      const F = o => fmtDate(s0, zoneName, o), L = o => fmtDate(last, zoneName, o);
      let title, sub;
      if (range === 'day') { title = off === 0 ? 'Today' : off === -1 ? 'Yesterday' : F({ weekday: 'long' }); sub = F({ weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' }); }
      else if (range === 'week') { title = off === 0 ? 'This week' : off === -1 ? 'Last week' : `Week of ${F({ day: 'numeric', month: 'short' })}`; sub = `${F({ day: 'numeric', month: 'short' })} – ${L({ day: 'numeric', month: 'short', year: 'numeric' })}`; }
      else if (range === 'month') { title = off === 0 ? 'This month' : off === -1 ? 'Last month' : F({ month: 'long' }); sub = F({ month: 'long', year: 'numeric' }); }
      else { title = off === 0 ? 'This year' : off === -1 ? 'Last year' : F({ year: 'numeric' }); sub = F({ year: 'numeric' }); }
      root.querySelector('.date b').textContent = title; root.querySelector('.date span').textContent = sub;
      const head = root.querySelector('.head'), period = root.querySelector('.period');
      head.classList.toggle('loading', !data); period.classList.toggle('loading', !data);
      if (data) {
        const v = this._vals(data.cur, data.live), pv = this._vals(data.prev, false);
        let h = `<b>${fx(v.p, 1)} kWh</b> electricity → <b>${fx(v.q, 1)} kWh</b> heat · COP <b>${fx(v.cop, 2)}</b>` + (v.cost > 0 ? `<span class="cost"><span class="sep"> · </span>💶 <b>€${v.cost.toFixed(2)}</b></span>` : '');
        if (pv.p >= 0.1) { const dd = Math.round((v.p - pv.p) / pv.p * 100); h += `<small>${dd ? `${dd > 0 ? '▲' : '▼'} ${pctText(dd)}` : 'Same'} electricity vs ${VS[range][win.live ? 0 : 1]}</small>`; } else h += '<small>&nbsp;</small>';
        set('.head', h);
        const cmp = k => { if (!(pv[k] >= 0.1) || v[k] === null) return ''; const dd = Math.round((v[k] - pv[k]) / pv[k] * 100); return dd ? `<i class="${dd > 0 ? 'up' : 'down'}">${dd > 0 ? '▲' : '▼'}${pctText(dd)}</i>` : ''; };
        const copBadge = v.cop !== null && pv.cop ? (() => { const d = v.cop - pv.cop; return Math.abs(d) >= 0.05 ? `<i class="${d > 0 ? 'down' : 'up'}">${d > 0 ? '▲' : '▼'}${Math.abs(d).toFixed(2)}</i>` : ''; })() : '';
        set('.energy', [
          this._tile(HP_SRC.p, 'Electricity', 'mdi:flash', '#e0a500', fx(v.p, 2), 'kWh', cmp('p')),
          this._tile(HP_SRC.t, 'Heating', 'mdi:radiator', '#fa5252', fx(v.t, 2), 'kWh', cmp('t')),
          this._tile(HP_SRC.w, 'Hot water', 'mdi:water-boiler', '#4dabf7', fx(v.w, 2), 'kWh', cmp('w')),
          this._tile(HP_SRC.q, 'Heat made', 'mdi:heat-wave', '#f08c00', fx(v.q, 2), 'kWh', cmp('q')),
          this._tile(HP_SRC.q, 'COP', 'mdi:gauge', '#12b886', fx(v.cop, 2), '', copBadge),
          this._tile(RATE, 'Cost', 'mdi:cash', '#2e9e5b', v.cost > 0 ? `€${v.cost.toFixed(2)}` : '–', '', cmp('cost')),
        ].join(''));
        this._chart(root.querySelector('.chart'), data, range, zoneName, v);
      } else if (!head.innerHTML) head.textContent = 'Calculating…';
      // Health
      if (!root.querySelector('.health')) return;
      const okState = (id, good) => { const x = st(id); return good.includes(x) ? 'ok' : 'warn'; };
      set('.health', [
        this._tile(HP.fault, 'Fault', 'mdi:alert-circle-outline', '#868e96', st(HP.fault) || '–', '', ''),
        this._tile(HP.error, 'Error code', 'mdi:alert-outline', '#868e96', st(HP.error) || '–', ''),
        this._tile(HP.defrost, 'Defrost', 'mdi:snowflake-melt', '#4dabf7', st(HP.defrost) || '–', ''),
        this._tile(HP.booster, 'Booster heater', 'mdi:heating-coil', '#fa5252', st(HP.booster) || '–', ''),
        this._tile(HP.immersion, 'Immersion', 'mdi:water-boiler-alert', '#E8590C', st(HP.immersion) || '–', ''),
        this._tile(HP.hours, 'Run hours', 'mdi:timer-outline', '#868e96', fx(n(HP.hours), 0), 'h'),
        this._tile(HP.bridge, 'Bridge', 'mdi:wifi', okState(HP.bridge, ['online']) === 'ok' ? '#2e9e5b' : '#d05a52', st(HP.bridge) || '–', ''),
      ].join(''));
    }
    _chart(el, data, range, zone, v) {
      const ax = slotAxis(range, zone, data.win), P = ax.topUp(ax.bin(data.series.p), v.p), Q = ax.topUp(ax.bin(data.series.q), v.q);
      const cols = P.map((v, i) => {
        if (v === null) return { mode: 'stack', layers: [], tip: `${ax.tip(i)} — no data` };
        const q = Q[i] || 0, air = Math.max(q - v, 0);
        return { mode: 'stack', layers: [{ v, color: '#e0a500' }, { v: air, color: '#4dabf7' }],
          tip: `${ax.tip(i)} — ${q.toFixed(2)} kWh heat made: ${v.toFixed(2)} electricity + ${air.toFixed(2)} from the air${v > 0.02 ? `, COP ${(q / v).toFixed(1)}` : ''}` };
      });
      renderChart(el, `${this._key}|${P.reduce((a, v) => a + (v || 0), 0).toFixed(3)}`, ax, cols, [['Electricity', '#e0a500'], ['From the air', '#4dabf7']]);
    }
  }
  if (!customElements.get('heat-pump-card')) customElements.define('heat-pump-card', HeatPumpCard);
  window.customCards = window.customCards || [];
  window.customCards.push({ type: 'heat-pump-card', name: 'Heat pump card', description: 'Ecodan heat pump: live status, zones, period energy with chart, health.' });

  // ---------------------------------------------------------------------------------------------------------------
  // live-period-tile: a tile showing how much a cumulative counter (kWh) grew over today / yesterday / this week /
  // this month, without a utility-meter helper. Long-term statistics plus the live state, so "today" is instant.
  //   type: custom:live-period-tile   entity: sensor.x   period: today|yesterday|week|month   name, icon, color, vertical
  // ---------------------------------------------------------------------------------------------------------------
  const HA_COLORS = ['primary', 'accent', 'red', 'pink', 'purple', 'deep-purple', 'indigo', 'blue', 'light-blue', 'cyan', 'teal', 'green',
    'light-green', 'lime', 'yellow', 'amber', 'orange', 'deep-orange', 'brown', 'grey', 'blue-grey', 'black', 'white'];
  const cssColor = c => !c ? 'var(--state-icon-color, var(--primary-color))' : HA_COLORS.includes(c) ? `var(--${c}-color)` : c;
  class LivePeriodTile extends HTMLElement {
    setConfig(config) {
      if (!config.entity) throw new Error('entity is required');
      this._config = { period: 'today', ...config };
      this._base = null;
    }
    getCardSize() { return this._config.vertical ? 2 : 1; }
    getGridOptions() { return { columns: 6, rows: this._config.vertical ? 2 : 1, min_rows: 1 }; }
    connectedCallback() { if (!this._timer) this._timer = setInterval(() => this._fetch(), 300000); }
    disconnectedCallback() { clearInterval(this._timer); this._timer = null; }
    set hass(hass) {
      this._hass = hass;
      if (!this.shadowRoot) this._build();
      const key = this._windowKey();
      if (this._key !== key && !this._busy) this._fetch();
      this._render();
    }
    _window() {
      const zone = this._hass.config.time_zone, now = new Date(), { y, m, d } = parts(now, zone), at = (...f) => zoneDate(zone, ...f);
      switch (this._config.period) {
        case 'yesterday': return [at(y, m, d - 1), at(y, m, d), false];
        case 'week': { const wd = (new Date(Date.UTC(y, m, d)).getUTCDay() + 6) % 7; return [at(y, m, d - wd), now, true]; }
        case 'month': return [at(y, m, 1), now, true];
        default: return [at(y, m, d), now, true];
      }
    }
    _windowKey() { return this._hass ? this._config.period + this._window()[0].getTime() : ''; }
    async _fetch() {
      const hass = this._hass; if (!hass) return;
      const [start, end, live] = this._window(), id = this._config.entity, key = this._windowKey();
      this._busy = true;
      try {
        const res = await hass.callWS({ type: 'recorder/statistics_during_period', statistic_ids: [id], period: 'hour', types: ['change', 'state'],
          start_time: start.toISOString(), end_time: end.toISOString() });
        const rows = res[id] || [];
        this._base = { sum: rows.reduce((a, r) => a + (typeof r.change === 'number' ? r.change : 0), 0), last: rows.length ? rows[rows.length - 1].state : null, live };
        this._key = key;
      } catch (e) { console.warn('live-period-tile', e); }
      finally { this._busy = false; }
      this._render();
    }
    _value() {
      const b = this._base; if (!b) return null;
      let v = b.sum;
      if (b.live) {
        const now = parseFloat(this._hass.states[this._config.entity]?.state);
        if (Number.isFinite(now)) v += typeof b.last === 'number' ? sinceLast(this._hass, this._config.entity, now, b.last) : 0;
      }
      return Math.max(v, 0);
    }
    _build() {
      const c = this._config, root = this.attachShadow({ mode: 'open' }), color = cssColor(c.color);
      root.innerHTML = `<style>
        ha-card{height:100%;box-sizing:border-box;cursor:pointer;display:flex;align-items:center;gap:10px;padding:10px;overflow:hidden}
        ha-card.vertical{flex-direction:column;justify-content:center;text-align:center;gap:6px}
        .chip{flex:none;width:36px;height:36px;border-radius:50%;display:flex;align-items:center;justify-content:center;position:relative}
        .chip::before{content:'';position:absolute;inset:0;border-radius:50%;background:${color};opacity:.2}
        ha-icon{--mdc-icon-size:24px;color:${color}}
        .txt{min-width:0;display:flex;flex-direction:column}
        .name{font-size:14px;font-weight:500;line-height:20px;color:var(--primary-text-color);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
        .state{font-size:12px;line-height:16px;color:var(--primary-text-color);opacity:.8;white-space:nowrap}
      </style><ha-card class="${c.vertical ? 'vertical' : ''}"><div class="chip"><ha-icon></ha-icon></div><div class="txt"><span class="name"></span><span class="state">–</span></div></ha-card>`;
      root.querySelector('ha-card').addEventListener('click', () =>
        this.dispatchEvent(new CustomEvent('hass-more-info', { bubbles: true, composed: true, detail: { entityId: c.entity } })));
    }
    _render() {
      const root = this.shadowRoot, hass = this._hass; if (!root || !hass) return;
      const c = this._config, st = hass.states[c.entity];
      root.querySelector('ha-icon').icon = c.icon || st?.attributes.icon || 'mdi:flash';
      root.querySelector('.name').textContent = c.name || st?.attributes.friendly_name || c.entity;
      const v = this._value(), unit = c.unit ?? st?.attributes.unit_of_measurement ?? 'kWh';
      root.querySelector('.state').textContent = v === null ? '–' : `${v.toFixed(c.decimals ?? 2)} ${unit}`;
    }
  }
  if (!customElements.get('live-period-tile')) customElements.define('live-period-tile', LivePeriodTile);
  window.customCards = window.customCards || [];
  window.customCards.push({ type: 'live-period-tile', name: 'Live period tile', description: 'Counter growth over today/yesterday/week/month, live.' });

  // ---------------------------------------------------------------------------------------------------------------
  // room-temp-card: one tile per room, coloured by the room's average temperature, listing every sensor in the room.
  //   type: custom:room-temp-card   cold: 18   warm: 21   decimals: 1
  //   rooms: [{ name, icon, sensors: [{ entity, name }] }]
  // ---------------------------------------------------------------------------------------------------------------
  class RoomTempCard extends HTMLElement {
    setConfig(config) {
      if (!Array.isArray(config.rooms) || !config.rooms.length) throw new Error('rooms is required');
      this._config = { cold: 18, warm: 21, decimals: 1, ...config };
      this._sig = null;
    }
    getCardSize() { return 2 * Math.ceil(this._config.rooms.length / 3) + 1; }
    getGridOptions() { return { columns: 'full' }; }
    set hass(hass) {
      this._hass = hass;
      if (!this.shadowRoot) this._build();
      const val = id => id && hass.states[id]?.state;
      const sig = this._config.rooms.flatMap(r => { const a = hass.states[r.climate]?.attributes || {};
        return [...r.sensors.flatMap(x => [val(x.entity), val(x.contact)]), val(r.humidity), val(r.motion), a.temperature, a.hvac_action]; }).join('|');
      if (sig !== this._sig) { this._sig = sig; this._render(); }
    }
    _build() {
      const root = this.attachShadow({ mode: 'open' });
      root.innerHTML = `<style>
        :host{display:block}
        .grid{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:8px}
        .room{--c:158,158,158;border-radius:16px;padding:11px 12px 10px;background:rgba(var(--c),.13);
          cursor:pointer;min-width:0;display:flex;flex-direction:column;box-sizing:border-box;color:var(--primary-text-color)}
        .top{display:flex;align-items:center;gap:8px;min-width:0}
        .ico{flex:none;width:32px;height:32px;border-radius:50%;display:flex;align-items:center;justify-content:center;background:rgba(var(--c),.2);color:rgb(var(--c));--mdc-icon-size:19px}
        .avg{font-size:24px;font-weight:700;line-height:28px;white-space:nowrap;letter-spacing:-.4px;font-variant-numeric:tabular-nums}
        .avg small{font-size:13px;font-weight:500;opacity:.65;margin-left:1px;letter-spacing:0}
        .name{font-size:14px;font-weight:600;margin-top:5px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
        .sens{margin-top:5px;flex:1}
        .s{display:flex;align-items:center;gap:5px;font-size:12.5px;line-height:20px;color:var(--secondary-text-color);border-radius:6px;padding:0 3px;margin:0 -3px}
        .s:hover,.f span:hover{background:rgba(var(--c),.18)}
        .s ha-icon{flex:none;--mdc-icon-size:14px;display:flex;opacity:.75}
        .s span{flex:1;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;min-width:0}
        .s b{flex:none;font-weight:600;color:var(--primary-text-color);white-space:nowrap;font-variant-numeric:tabular-nums}
        .s.off b{color:var(--disabled-text-color)}
        .s.open,.s.open ha-icon{color:#d9480f;opacity:1;font-weight:600}
        .f{display:flex;flex-wrap:wrap;gap:1px 9px;margin-top:6px;padding-top:6px;border-top:1px solid rgba(var(--c),.3);font-size:12px;line-height:18px;color:var(--secondary-text-color)}
        .f span{display:inline-flex;align-items:center;gap:3px;white-space:nowrap;border-radius:6px}
        .f ha-icon{--mdc-icon-size:14px;display:flex}
        .f .hot{color:#d9480f;font-weight:600}.f .wet ha-icon{color:#4a90d9}
        @media (max-width:600px){.grid{gap:6px}.room{padding:9px 8px 8px;border-radius:14px}.top{gap:5px}.avg{font-size:19px;line-height:24px}.avg small{font-size:11px}
          .ico{width:25px;height:25px;--mdc-icon-size:15px}.name{font-size:12.5px}.s{font-size:11.5px;line-height:18px;gap:3px;letter-spacing:-.2px}.s ha-icon{display:none}.f{font-size:11px;gap:1px 7px;letter-spacing:-.15px}.f ha-icon{--mdc-icon-size:12px}}
        @media (max-width:390px){.room{padding:8px 7px 7px}.name{font-size:12px}.s{font-size:10.5px;letter-spacing:-.35px;gap:2px}.f{font-size:10.5px;letter-spacing:-.25px}}
      </style><div class="grid"></div>`;
      root.querySelector('.grid').addEventListener('click', e => {
        const el = e.target.closest('[data-e]'); if (!el) return;
        e.stopPropagation();
        this.dispatchEvent(new CustomEvent('hass-more-info', { bubbles: true, composed: true, detail: { entityId: el.dataset.e } }));
      });
    }
    _color(t) {
      const c = this._config;
      return t === null ? '158,158,158' : t < c.cold ? '33,150,243' : t <= c.warm ? '76,175,80' : '255,152,0';
    }
    _render() {
      const hass = this._hass, c = this._config, root = this.shadowRoot; if (!root || !hass) return;
      root.querySelector('.grid').innerHTML = c.rooms.map(r => {
        const rows = r.sensors.map(x => {
          const st = hass.states[x.entity], v = parseFloat(st?.state), open = hass.states[x.contact]?.state === 'on';
          // Sensors that report whole degrees are shown without a decimal.
          return { e: x.entity, name: x.name || st?.attributes.friendly_name || x.entity, contact: x.contact, open, v: Number.isFinite(v) ? v : null,
            text: Number.isFinite(v) ? (/\./.test(st.state) ? v.toFixed(1) : String(v)) + '°' : '–', icon: (open && x.icon_open) || x.icon };
        });
        const ok = rows.filter(x => x.v !== null);
        const avg = ok.length ? ok.reduce((a, x) => a + x.v, 0) / ok.length : null;
        const list = `<div class="sens">${rows.map(x =>
          `<div class="s${x.v === null ? ' off' : ''}${x.open ? ' open' : ''}" data-e="${esc(x.e)}">${x.icon ? `<ha-icon icon="${esc(x.icon)}"></ha-icon>` : ''}<span>${esc(x.name)}</span><b>${x.text}</b></div>`).join('')}</div>`;
        // Footer: open doors and windows, heating target, humidity and motion, for the rooms that have them.
        const a = hass.states[r.climate]?.attributes, hum = parseFloat(hass.states[r.humidity]?.state), foot = [];
        for (const x of rows) if (x.open) foot.push(`<span class="hot" data-e="${esc(x.contact)}">${x.icon ? `<ha-icon icon="${esc(x.icon)}"></ha-icon>` : ''}${esc(x.name)} open</span>`);
        if (typeof a?.temperature === 'number') {
          const hot = a.hvac_action === 'heating';
          foot.push(`<span class="${hot ? 'hot' : ''}" data-e="${esc(r.climate)}"><ha-icon icon="${hot ? 'mdi:fire' : 'mdi:target'}"></ha-icon>${hot ? 'Heating to' : 'Set to'} ${a.temperature}°</span>`);
        }
        if (Number.isFinite(hum)) foot.push(`<span class="wet" data-e="${esc(r.humidity)}"><ha-icon icon="mdi:water-percent"></ha-icon>${Math.round(hum)}%</span>`);
        if (hass.states[r.motion]?.state === 'on') foot.push(`<span data-e="${esc(r.motion)}"><ha-icon icon="mdi:motion-sensor"></ha-icon>Motion</span>`);
        return `<div class="room" style="--c:${this._color(avg)}" data-e="${esc(r.sensors[0].entity)}">
          <div class="top"><span class="ico"><ha-icon icon="${esc(r.icon || 'mdi:thermometer')}"></ha-icon></span>
          <span class="avg">${avg === null ? '–' : avg.toFixed(c.decimals)}<small>°C</small></span></div>
          <div class="name">${esc(r.name)}</div>${list}${foot.length ? `<div class="f">${foot.join('')}</div>` : ''}</div>`;
      }).join('');
    }
  }
  if (!customElements.get('room-temp-card')) customElements.define('room-temp-card', RoomTempCard);

  // Look shared by the control cards (room-thermostat-card, room-control-card).
  const CTRL_CSS = `
      :host{display:block}
      ha-card{padding:14px 16px 16px;display:flex;flex-direction:column;gap:12px;--c:#4a90d9;color:var(--primary-text-color)}
      ha-card.hot{--c:#e8590c}ha-card.act,ha-card.hot{background:color-mix(in srgb,var(--c) 13%,var(--ha-card-background,var(--card-background-color)));border-color:color-mix(in srgb,var(--c) 35%,transparent)}ha-card.off{opacity:.55;pointer-events:none}
      button{font:inherit;color:inherit;border:0;background:none;cursor:pointer;padding:0;-webkit-tap-highlight-color:transparent}
      button:focus-visible,input:focus-visible{outline:2px solid var(--c);outline-offset:2px}
      .head{display:flex;align-items:center;gap:11px;text-align:left;width:100%}
      .ico{flex:none;width:38px;height:38px;border-radius:50%;display:flex;align-items:center;justify-content:center;color:var(--c);background:color-mix(in srgb,var(--c) 16%,transparent);--mdc-icon-size:21px}
      .t{flex:1;min-width:0}.t b{display:block;font-size:15px;font-weight:600;line-height:20px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
      .st{font-size:12.5px;line-height:17px;color:var(--secondary-text-color)}.hot .st{color:var(--c);font-weight:600}
      .now{text-align:right;font-size:12px;line-height:15px;color:var(--secondary-text-color)}
      .now b{display:block;font-size:20px;font-weight:700;line-height:23px;color:var(--primary-text-color);font-variant-numeric:tabular-nums}
      .set{display:flex;align-items:center;justify-content:space-between;gap:12px}
      .set button{width:48px;height:48px;border-radius:16px;display:flex;align-items:center;justify-content:center;--mdc-icon-size:24px;background:color-mix(in srgb,var(--primary-text-color) 7%,transparent);transition:background .15s,transform .1s}
      .set button:hover{background:color-mix(in srgb,var(--c) 18%,transparent)}.set button:active{transform:scale(.94)}
      .goal{text-align:center;font-size:38px;font-weight:700;line-height:42px;letter-spacing:-1px;font-variant-numeric:tabular-nums}
      .goal small{font-size:18px;font-weight:600;letter-spacing:0;opacity:.6;vertical-align:10px;margin-left:1px}
      .slide{position:relative;height:28px}
      .slide .track{position:absolute;left:0;right:0;top:8px;height:12px;border-radius:6px;background:linear-gradient(90deg,#4a90d9,#38b0a2 38%,#e0a500 68%,#e8590c)}
      .slide .here{position:absolute;top:5px;width:3px;height:18px;margin-left:-1.5px;border-radius:2px;background:var(--primary-text-color);box-shadow:0 0 0 2px var(--ha-card-background,var(--card-background-color));pointer-events:none}
      input{position:absolute;inset:0;width:100%;height:28px;margin:0;background:none;-webkit-appearance:none;appearance:none;cursor:pointer;touch-action:pan-y;border-radius:14px}
      input::-webkit-slider-runnable-track{height:28px;background:none}
      input::-webkit-slider-thumb{-webkit-appearance:none;width:28px;height:28px;border-radius:50%;background:#fff;border:3px solid var(--c);box-sizing:border-box;box-shadow:0 1px 5px rgba(0,0,0,.3)}
      input::-moz-range-thumb{width:28px;height:28px;border-radius:50%;background:#fff;border:3px solid var(--c);box-sizing:border-box;box-shadow:0 1px 5px rgba(0,0,0,.3)}
      .modes{display:grid;grid-auto-flow:column;grid-auto-columns:minmax(0,1fr);gap:6px}
      .modes button{display:flex;align-items:center;justify-content:center;gap:5px;height:38px;border-radius:12px;font-size:12.5px;font-weight:500;--mdc-icon-size:17px;color:var(--secondary-text-color);background:color-mix(in srgb,var(--primary-text-color) 5%,transparent);transition:background .15s}
      .modes button.on{color:#fff;font-weight:600;background:var(--c)}
      ha-icon{display:flex}
      @media (max-width:420px){ha-card{padding:13px 13px 14px}.modes button{flex-direction:column;gap:1px;height:46px;font-size:11.5px}}
`;

  // ---------------------------------------------------------------------------------------------------------------
  // room-thermostat-card: a slim thermostat: temperature now, -/+ buttons, a slider and the preset modes.
  //   type: custom:room-thermostat-card   entity: climate.x   name, icon, min, max (slider range)
  const PRESETS = { home: ['Home', 'mdi:home'], boost: ['Boost', 'mdi:rocket-launch'], away: ['Away', 'mdi:home-export-outline'], standby: ['Standby', 'mdi:snowflake-thermometer'] };
  class RoomThermostatCard extends HTMLElement {
    setConfig(config) {
      if (!String(config.entity || '').startsWith('climate.')) throw new Error('entity must be a climate entity');
      this._config = { min: 10, max: 28, icon: 'mdi:thermostat', ...config };
      if (this.shadowRoot) { this.shadowRoot.innerHTML = ''; this._fill(); this._update(); }
    }
    getCardSize() { return 3; }
    getGridOptions() { return { columns: 12, min_columns: 6 }; }
    disconnectedCallback() { if (this._timer) { clearTimeout(this._timer); this._send(); } clearTimeout(this._expire); clearTimeout(this._askEnd); this._ask = null; }
    set hass(hass) {
      const old = this._hass; this._hass = hass;
      if (!this.shadowRoot) { this.attachShadow({ mode: 'open' }); this._fill(); }
      if (!old || old.states[this._config.entity] !== hass.states[this._config.entity]) this._update();
    }
    _fill() {
      const root = this.shadowRoot, c = this._config;
      root.innerHTML = `<style>
${CTRL_CSS}
        .slide{height:16px;pointer-events:none}.slide .track{top:4px;height:8px;border-radius:4px}.slide .here{top:0;height:16px}
        .aim{position:absolute;top:1px;width:14px;height:14px;margin-left:-7px;border-radius:50%;background:#fff;border:3px solid var(--c);box-sizing:border-box}
        .set button{width:60px;height:52px;touch-action:manipulation}
        .modes button.ask{color:var(--c);font-weight:600;box-shadow:inset 0 0 0 2px var(--c)}
      </style><ha-card><button class="head"><span class="ico"><ha-icon icon="${esc(c.icon)}"></ha-icon></span><span class="t"><b></b><span class="st"></span></span><span class="now"><b></b>now</span></button>
        <div class="set"><button data-d="-1" aria-label="Lower"><ha-icon icon="mdi:minus"></ha-icon></button><div class="goal"></div><button data-d="1" aria-label="Higher"><ha-icon icon="mdi:plus"></ha-icon></button></div>
        <div class="slide"><div class="track"></div><div class="here"></div><div class="aim"></div></div><div class="modes"></div></ha-card>`;
      const $ = q => root.querySelector(q);
      $('.head').addEventListener('click', () => this.dispatchEvent(new CustomEvent('hass-more-info', { bubbles: true, composed: true, detail: { entityId: c.entity } })));
      $('.set').addEventListener('click', e => { const b = e.target.closest('button'); if (b) this._want(this._goal() + b.dataset.d * this._step()); });
      $('.modes').addEventListener('click', e => {
        const b = e.target.closest('button'); if (!b || b.classList.contains('on')) return;
        // A mode needs a second tap, so a stray touch cannot stop the heating.
        const sure = this._ask === b.dataset.p; clearTimeout(this._askEnd); this._ask = sure ? null : b.dataset.p;
        if (sure) this._call('set_preset_mode', { preset_mode: b.dataset.p });
        else this._askEnd = setTimeout(() => { this._ask = null; this._update(); }, 4000);
        this._update();
      });
    }
    _attr() { return this._hass?.states[this._config.entity]?.attributes || {}; }
    _step() { return this._attr().target_temp_step || 0.5; }
    _goal() { return this._pending ?? this._attr().temperature ?? null; }
    // Show the new target at once and send it after the last tap.
    _want(t) {
      const a = this._attr(), st = this._step();
      if (!Number.isFinite(t)) return;
      this._pending = Math.min(Math.max(Math.round(t / st) * st, a.min_temp ?? 5), a.max_temp ?? 35);
      clearTimeout(this._timer); clearTimeout(this._expire);
      this._timer = setTimeout(() => this._send(), 700);
      this._update();
    }
    _send() {
      this._timer = null;
      const t = this._pending; if (t === null || t === undefined) return;
      this._call('set_temperature', { temperature: t });
      // If the thermostat does not take it over, go back to what it reports.
      this._expire = setTimeout(() => { this._pending = null; this._update(); }, 15000);
    }
    _call(service, data) {
      Promise.resolve(this._hass.callService('climate', service, { entity_id: this._config.entity, ...data }))
        .catch(e => { console.warn('room-thermostat-card', e); this._pending = null; this._update(); });
    }
    _update() {
      const root = this.shadowRoot, c = this._config, st = this._hass?.states[c.entity]; if (!root || !root.firstChild) return;
      const a = st?.attributes || {}, $ = q => root.querySelector(q), gone = !st || ['unavailable', 'unknown'].includes(st.state);
      if (!this._timer && this._pending === a.temperature) { this._pending = null; clearTimeout(this._expire); }
      const goal = this._goal(), now = a.current_temperature, hot = a.hvac_action === 'heating';
      const num = x => typeof x === 'number' ? x.toFixed(1) : '–', at = x => Math.min(Math.max((x - c.min) / (c.max - c.min), 0), 1);
      const card = $('ha-card'); card.classList.toggle('hot', hot); card.classList.toggle('off', gone);
      $('.t b').textContent = c.name || a.friendly_name || c.entity;
      $('.st').textContent = gone ? 'Offline' : hot ? 'Heating' : a.hvac_action === 'off' ? 'Off' : 'Idle';
      $('.now b').textContent = `${num(now)}°`;
      $('.goal').innerHTML = `${num(goal)}<small>°C</small>`;
      const here = $('.here'); here.style.display = typeof now === 'number' ? '' : 'none';
      here.style.left = `calc(14px + (100% - 28px) * ${at(now ?? 0).toFixed(4)})`; here.title = `Now ${num(now)}°`;
      const aim = $('.aim'); aim.style.display = typeof goal === 'number' ? '' : 'none'; aim.style.left = `calc(14px + (100% - 28px) * ${at(goal ?? 0).toFixed(4)})`;
      const modes = (a.preset_modes || []).filter(p => p !== 'none').map(p => { const [n, i] = PRESETS[p] || [p, 'mdi:tune-variant'];
        return `<button data-p="${esc(p)}" class="${p === a.preset_mode ? 'on' : p === this._ask ? 'ask' : ''}" aria-pressed="${p === a.preset_mode}"><ha-icon icon="${i}"></ha-icon>${p === this._ask ? 'Tap again' : esc(n)}</button>`; }).join('');
      if (this._modes !== modes || !$('.modes').firstChild) { this._modes = modes; $('.modes').innerHTML = modes; }
    }
  }
  if (!customElements.get('room-thermostat-card')) customElements.define('room-thermostat-card', RoomThermostatCard);

  // ---------------------------------------------------------------------------------------------------------------
  // room-control-card: one control in the same look, by the entity's domain:
  //   light: switch and brightness slider   cover: up/stop/down   select: one button per option   others: status only
  //   type: custom:room-control-card   entity   name, icon, color   path (open on tap)
  //   info: [{ entity, prefix, suffix, hide_zero }] (status line)   action: { entity: button.x, name, icon }   progress, finish (status only)
  const OPTION_ICONS = { auto: 'mdi:fan-auto', low: 'mdi:fan-speed-1', normal: 'mdi:fan-speed-2', boost: 'mdi:fan-speed-3', purge: 'mdi:weather-windy', max: 'mdi:fan-plus' };
  const CTRL_COLORS = { light: '#e0a500', cover: '#2a9d8f', select: '#6c7bd4' };
  const DEAD = ['unavailable', 'unknown'];
  class RoomControlCard extends HTMLElement {
    setConfig(config) {
      if (!config.entity) throw new Error('entity is required');
      this._config = config; this._domain = config.entity.split('.')[0]; this._opt = null;
      if (this.shadowRoot) { this._fill(); this._update(); }
    }
    getCardSize() { return 2; }
    getGridOptions() { return { columns: 12, min_columns: 6 }; }
    disconnectedCallback() { clearTimeout(this._expire); clearTimeout(this._flash); }
    _ids() { const c = this._config; return [c.entity, c.progress, c.finish, c.action?.entity, ...(c.info || []).map(x => x.entity)].filter(Boolean); }
    set hass(hass) {
      const old = this._hass; this._hass = hass;
      if (!this.shadowRoot) { this.attachShadow({ mode: 'open' }); this._fill(); }
      const members = hass.states[this._config.entity]?.attributes.entity_id;
      const ids = Array.isArray(members) ? [...this._ids(), ...members] : this._ids();
      if (!old || ids.some(id => old.states[id] !== hass.states[id])) this._update();
    }
    _fill() {
      const root = this.shadowRoot, c = this._config, d = this._domain;
      const icon = (data, i, label) => `<button data-s="${data}" aria-label="${label}"><ha-icon icon="${i}"></ha-icon></button>`;
      const right = d === 'light' ? '<button class="sw" role="switch" aria-label="On or off"><i></i></button>'
        : d === 'cover' ? `<div class="btns">${icon('open_cover', 'mdi:arrow-up', 'Open')}${icon('stop_cover', 'mdi:stop', 'Stop')}${icon('close_cover', 'mdi:arrow-down', 'Close')}</div>`
        : c.action ? `<button class="pill"><ha-icon icon="${esc(c.action.icon || 'mdi:play')}"></ha-icon><span>${esc(c.action.name || 'Start')}</span></button>` : '';
      root.innerHTML = `<style>${CTRL_CSS}
        ha-card{height:100%;box-sizing:border-box;justify-content:center;transition:background .2s}
        .row{display:flex;align-items:center;gap:10px}.row .head{flex:1;min-width:0;width:auto}
        .st{display:block}
        .sw{flex:none;position:relative;width:54px;height:32px;border-radius:16px;background:color-mix(in srgb,var(--primary-text-color) 18%,transparent);transition:background .2s}
        .sw::after{content:'';position:absolute;inset:-8px}
        .sw i{position:absolute;left:4px;top:4px;width:24px;height:24px;border-radius:50%;background:#fff;box-shadow:0 1px 4px rgba(0,0,0,.3);transition:transform .2s}
        .sw.on{background:var(--c)}.sw.on i{transform:translateX(22px)}
        .btns{display:flex;gap:7px}
        .btns button{width:46px;height:44px;border-radius:14px;display:flex;align-items:center;justify-content:center;--mdc-icon-size:22px;color:var(--c);background:color-mix(in srgb,var(--c) 14%,transparent);transition:transform .1s,background .15s}
        .btns button:hover{background:color-mix(in srgb,var(--c) 26%,transparent)}.btns button:active,.pill:active{transform:scale(.94)}
        .pill{flex:none;display:flex;align-items:center;gap:5px;height:40px;padding:0 13px;border-radius:14px;font-size:12.5px;font-weight:600;--mdc-icon-size:18px;color:var(--c);background:color-mix(in srgb,var(--c) 14%,transparent);white-space:nowrap}
        .pill.sent{color:#fff;background:#2e9e5b}
        .slide .track.lit{background:linear-gradient(90deg,var(--c) var(--p),color-mix(in srgb,var(--primary-text-color) 14%,transparent) var(--p))}
        .modes.many{grid-auto-flow:row;grid-template-columns:repeat(3,minmax(0,1fr))}
        .prog{height:8px;border-radius:4px;overflow:hidden;background:color-mix(in srgb,var(--primary-text-color) 12%,transparent)}.prog i{display:block;height:100%;border-radius:4px;background:var(--c)}
        .half .t b{white-space:normal;line-height:17px}
        [hidden]{display:none!important}
        @media (max-width:420px){.btns{gap:5px}.btns button{width:44px}.row{gap:8px}.half .ico{width:32px;height:32px;--mdc-icon-size:18px}.half .head{gap:8px}.half .t b{font-size:13.5px}.half .st{font-size:12px}ha-card.half{padding:12px 10px}}
      </style><ha-card class="${c.half ? 'half' : ''}"><div class="row"><button class="head"><span class="ico"><ha-icon></ha-icon></span><span class="t"><b></b><span class="st"></span></span></button>${right}</div>
        ${d === 'light' ? '<div class="slide" hidden><div class="track lit"></div><input type="range" min="1" max="100" aria-label="Brightness"></div>' : ''}
        ${d === 'select' ? '<div class="modes many"></div>' : ''}${c.progress ? '<div class="prog" hidden><i></i></div>' : ''}</ha-card>`;
      this._modes = null;
      const $ = q => root.querySelector(q);
      $('.head').addEventListener('click', () => {
        if (c.path) { history.pushState(null, '', c.path); window.dispatchEvent(new CustomEvent('location-changed', { detail: { replace: false } })); return; }
        this.dispatchEvent(new CustomEvent('hass-more-info', { bubbles: true, composed: true, detail: { entityId: c.entity } }));
      });
      $('.sw')?.addEventListener('click', () => { const on = !this._light().on; this._set({ on }, 'light', on ? 'turn_on' : 'turn_off'); });
      const input = $('input');
      input?.addEventListener('input', () => { this._drag = +input.value; this._update(); });
      input?.addEventListener('change', () => { const pct = +input.value; this._drag = null; this._set({ on: true, pct }, 'light', 'turn_on', { brightness_pct: pct }); });
      $('.btns')?.addEventListener('click', e => { const b = e.target.closest('button'); if (b) this._call('cover', b.dataset.s); });
      $('.modes')?.addEventListener('click', e => { const b = e.target.closest('button'); if (b && !b.classList.contains('on')) this._set({ option: b.dataset.p }, 'select', 'select_option', { option: b.dataset.p }); });
      $('.pill')?.addEventListener('click', () => {
        const p = $('.pill'); p.classList.add('sent'); clearTimeout(this._flash); this._flash = setTimeout(() => p.classList.remove('sent'), 1500);
        this._call('button', 'press', {}, c.action.entity);
      });
    }
    // Show the choice at once; drop it when the entity reports it, when the command fails, or after 10 s.
    _set(opt, domain, service, data) {
      this._opt = opt; clearTimeout(this._expire);
      this._expire = setTimeout(() => { this._opt = null; this._update(); }, 10000);
      this._update(); this._call(domain, service, data);
    }
    _call(domain, service, data, entity) {
      Promise.resolve(this._hass.callService(domain, service, { entity_id: entity || this._config.entity, ...data }))
        .catch(e => { console.warn('room-control-card', e); this._opt = null; this._update(); });
    }
    _light() {
      const st = this._hass.states[this._config.entity], ids = st?.attributes.entity_id;
      // A group can still say "on" when none of its lights can be reached.
      const lost = !st || DEAD.includes(st.state) || (Array.isArray(ids) && ids.length > 0 && ids.every(id => this._hass.states[id]?.state === 'unavailable'));
      const on = st?.state === 'on' && !lost, pct = typeof st?.attributes.brightness === 'number' ? Math.max(Math.round(st.attributes.brightness / 2.55), 1) : null;
      const o = this._opt;
      if (o && o.on === on && (o.pct === undefined || Math.abs(o.pct - pct) <= 1)) { this._opt = null; clearTimeout(this._expire); }
      const now = this._opt || {};
      return { lost, on: now.on ?? on, pct: this._drag ?? now.pct ?? pct ?? 100, dim: (st?.attributes.supported_color_modes || []).some(m => m !== 'onoff') };
    }
    _text(id) { const st = this._hass.states[id]; return !st ? '–' : this._hass.formatEntityState ? this._hass.formatEntityState(st) : st.state; }
    _update() {
      const root = this.shadowRoot, c = this._config, d = this._domain, hass = this._hass; if (!root || !hass) return;
      const st = hass.states[c.entity], $ = q => root.querySelector(q), a = st?.attributes || {};
      let color = c.color || CTRL_COLORS[d] || '#4a90d9', act = false, text = '', icon = c.icon || a.icon || 'mdi:circle-outline';
      if (d === 'light') {
        const l = this._light(); act = l.on;
        text = l.lost && !l.on ? 'Not reachable' : l.on ? (l.dim ? `On · ${l.pct}%` : 'On') : 'Off';
        $('.sw').classList.toggle('on', l.on); $('.sw').setAttribute('aria-checked', l.on);
        $('.slide').hidden = !(l.on && l.dim); $('.track').style.setProperty('--p', `calc(14px + (100% - 28px) * ${(l.pct - 1) / 99})`);
        if (this._drag === null || this._drag === undefined) $('input').value = l.pct;
      } else if (d === 'cover') {
        const pos = a.current_position; act = st?.state === 'opening' || st?.state === 'closing';
        text = !st || st.state === 'unavailable' ? 'Not reachable' : st.state === 'unknown' ? 'Position unknown' : this._text(c.entity) + (typeof pos === 'number' && pos > 0 && pos < 100 ? ` · ${pos}%` : '');
      } else if (d === 'select') {
        if (this._opt?.option === st?.state) { this._opt = null; clearTimeout(this._expire); }
        const cur = this._opt?.option ?? st?.state; text = DEAD.includes(cur) || !st ? 'Not reachable' : cur; act = !!st && !DEAD.includes(cur) && cur !== (a.options || [])[0];
        const html = (a.options || []).map(o => `<button data-p="${esc(o)}" class="${o === cur ? 'on' : ''}" aria-pressed="${o === cur}"><ha-icon icon="${OPTION_ICONS[o.toLowerCase()] || 'mdi:tune-variant'}"></ha-icon>${esc(o)}</button>`).join('');
        if (html !== this._modes) { this._modes = html; $('.modes').innerHTML = html; }
      } else {
        const v = st?.state, dead = !st || DEAD.includes(v); text = dead ? 'Not reachable' : this._text(c.entity).replace(/^./, x => x.toUpperCase());
        if (dead) color = '#8a8a8a';
        else if (d === 'binary_sensor') { act = v === 'on'; color = act ? '#d9480f' : '#2e9e5b'; }
        else if (d === 'alarm_control_panel') { act = ['triggered', 'pending', 'arming'].includes(v); color = act ? '#d9480f' : v === 'disarmed' ? '#8a8a8a' : '#2e9e5b'; }
        else if (c.finish) act = !['off', ...DEAD].includes(String(hass.states[c.finish]?.state).toLowerCase()) && !!hass.states[c.finish];
        if (act && c.finish) { const f = hass.states[c.finish].state; text += / left$/i.test(f) ? ` · ${f}` : ` · ends ${f}`; }
        if (c.progress) { const p = parseFloat(hass.states[c.progress]?.state); $('.prog').hidden = !(act && p >= 0); $('.prog i').style.width = `${Math.min(p || 0, 100)}%`; }
      }
      if (c.info) {
        const parts = c.info.map(x => { const v = hass.states[x.entity]?.state, n = parseFloat(v); if (v === undefined || DEAD.includes(v) || (x.hide_zero && n === 0)) return '';
          return `${x.prefix || ''}${Number.isFinite(n) ? Math.round(n) : v}${x.suffix || ''}`; }).filter(Boolean);
        if (parts.length) text = parts.join(' · ');
      }
      const card = $('ha-card'); card.style.setProperty('--c', color); card.classList.toggle('act', act);
      if ($('.ico ha-icon').getAttribute('icon') !== icon) $('.ico ha-icon').setAttribute('icon', icon);
      $('.t b').textContent = c.name || a.friendly_name || c.entity; $('.st').textContent = text;
    }
  }
  if (!customElements.get('room-control-card')) customElements.define('room-control-card', RoomControlCard);
  window.customCards = window.customCards || [];
  window.customCards.push({ type: 'room-temp-card', name: 'Room temperature card', description: 'Rooms coloured by average temperature, with every sensor listed.' });

  window.customCards = window.customCards || [];
  window.customCards.push({ type: 'usage-period-card', name: 'Usage period card', description: 'Energy usage by period with live Today totals.' });
})();

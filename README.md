# EV period tile

A small Lovelace helper for sigenergy-flow-card's
`sigenergy-flow-statistics` card. It makes the **EV** and **Load** overlay tiles follow the card's date/range picker, makes them (and Forecast) open more-info on tap, and shortens the card's tile captions.

It looks for a markdown card in the same stack as the statistics card containing an `<li>` whose
`<span>` reads `EV`. It then fills that tile's `<b>` with the change in
`sensor.zappi_23970618_myenergi_zappi_23970618_energy_used_today` over the selected Day/Week/Month/Year/Lifetime
window, using Home Assistant's long-term statistics.

To use a different sensor, edit the `EV` constant at the top of `ev-period-tile.js`.

## usage-period-card

`type: custom:usage-period-card` — an energy usage page: period tabs (Today, Yesterday, Week, 7 days, Month,
Last month, Year), a headline (house, EV and battery kWh, solar/battery/grid share, cost from the tariff below and
`input_number.electricity_export_rate`, change vs the previous period) and Came from / Went to / By device tiles.
Totals come from long-term statistics; for periods running up to now the live sensor states are added on top, so
Today updates instantly. Source sensors are the `SRC` map in the script.

Order: headline, chart, Came from, Went to, By device, By tariff.

House is the plant's load without the EV charger. House, EV and battery charging each have their own tile, chart colour
and By tariff column. The source bar (solar/battery/grid) covers house and EV together.

**By tariff** splits house, EV, battery charging, grid import and grid cost into peak, off-peak and EV boost hours, and shows
the share of peak use covered without the grid. The
headline cost uses these rates too. Defaults are Electric Ireland Home Electric+ Night Boost (January 2027, including VAT
and the 5.5% discount). Hours are `[from, to)`; rates are in €/kWh. To change them:

```yaml
type: custom:usage-period-card
tariff:
  peak: [8, 23]
  ev: [2, 4]
  peak_rate: 0.3760
  off_peak_rate: 0.1854
  ev_rate: 0.1088
```

## live-period-tile

`type: custom:live-period-tile` — a tile showing how much a cumulative counter grew over `period`
(`today`, `yesterday`, `week`, `month`). Replaces daily utility-meter helpers; `today` updates instantly.
Options: `entity` (required), `period`, `name`, `icon`, `color` (HA colour name or CSS), `vertical`, `unit`, `decimals`.

## heat-pump-card

`type: custom:heat-pump-card` — Ecodan heat pump page in the same style: live status and Now tiles, hot water and
zones, a Day/Week/Month/Year picker with date stepper (electricity, heating, hot water, heat made, COP, cost and an
electricity-vs-heat bar chart; today is live), and health tiles (`health: false` hides them). Entities are the `HP` map in the script.

## room-temp-card

`type: custom:room-temp-card`: one tile per room, 3 per row. Each tile shows the average of the room's sensors, coloured
blue below `cold` (default 18), green up to `warm` (default 21) and orange above it, and lists every sensor with its reading.
Offline sensors are left out of the average. Tap a sensor to open its history. The bottom line shows open
doors and windows, the heating target, humidity and motion, for rooms that set them.

```yaml
type: custom:room-temp-card
rooms:
  - name: Kitchen
    icon: mdi:countertop
    climate: climate.kitchen          # optional: heating target, "Heating to" while it heats
    humidity: sensor.kitchen_humidity # optional
    motion: binary_sensor.kitchen     # optional: shown while on
    sensors:
      - entity: sensor.kitchen_temperature
        name: Thermostat
        icon: mdi:thermostat          # optional, hidden on phones
      - entity: sensor.kitchen_window_temperature
        name: Window
        icon: mdi:window-closed-variant
        icon_open: mdi:window-open-variant
        contact: binary_sensor.kitchen_window # optional: on = open
```

## room-thermostat-card

`type: custom:room-thermostat-card`: a slim thermostat with the temperature now, − / + buttons and the preset modes.
Taps are sent once, after the last tap. The bar only shows the target (dot) and the temperature now (mark); touching it does nothing.
A mode needs a second tap within 4 seconds.

```yaml
type: custom:room-thermostat-card
entity: climate.kitchen
name: Kitchen          # optional
icon: mdi:countertop   # optional
min: 10                # optional: range of the bar
max: 28
```

## room-control-card

`type: custom:room-control-card`: one control in the same look as the thermostat card. What it shows depends on the entity:
a light gets a switch and a brightness slider, a cover up/stop/down, a select one button per option, anything else its status.

```yaml
type: custom:room-control-card
entity: select.ventilation_mode
name: Ventilation                  # optional, as are all below
icon: mdi:fan
color: "#5c6bc0"
path: /lovelace/ventilation        # open this page on tap instead of the details
info:                              # status line
  - entity: sensor.ventilation_humidity
    suffix: "% humidity"
action:                            # extra button
  entity: button.ventilation_boost
  name: 15 min
progress: sensor.washer_progress   # status only: bar while running
finish: sensor.washer_finish       # status only: "Off" means not running
half: true                         # tighter on phones, for two per row
```

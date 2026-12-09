# EV period tile

A small Lovelace helper for sigenergy-flow-card's
`sigenergy-flow-statistics` card. It makes the **EV** and **Load** overlay tiles follow the card's date/range picker, makes them (and Forecast) open more-info on tap, and shortens the card's tile captions.

It looks for a markdown card in the same stack as the statistics card containing an `<li>` whose
`<span>` reads `EV`. It then fills that tile's `<b>` with the change in
`sensor.zappi_23970618_myenergi_zappi_23970618_energy_used_today` over the selected Day/Week/Month/Year/Lifetime
window, using Home Assistant's long-term statistics.

To use a different sensor, edit the `EV` constant at the top of `ev-period-tile.js`.

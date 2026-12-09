# EV period tile

A small Lovelace helper for sigenergy-flow-card's
`sigenergy-flow-statistics` card. It makes an **EV** tile follow the card's date/range picker.

It looks for a markdown card in the same stack as the statistics card containing an `<li>` whose
`<span>` reads `EV`. It then fills that tile's `<b>` with the change in
`sensor.zappi_23970618_myenergi_zappi_23970618_energy_used_today` over the selected Day/Week/Month/Year/Lifetime
window, using Home Assistant's long-term statistics.

To use a different sensor, edit the `EV` constant at the top of `ev-period-tile.js`.

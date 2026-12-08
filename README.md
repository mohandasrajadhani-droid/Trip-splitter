# Trip Expense Splitter

A group travel fund app for Android and iOS. The organiser collects advances, records expenses, and splits each one equally, by units, or by exact amounts, with any member excluded. A member who pays from their own money is credited for it. The Settle tab shows who pays and who gets money back, with WhatsApp summaries, member statements and a CSV export.

**Open the app:** https://mohandasrajadhani-droid.github.io/trip-splitter/

## Install on a phone

- **Android (Chrome):** open the link, tap ⋮, then **Install app** or **Add to Home screen**.
- **iPhone (Safari):** open the link, tap **Share**, then **Add to Home Screen**.

The app works offline. Data stays on the phone and is not uploaded anywhere. New versions pushed to this repo reach the phone the next time it is online, and saved trips are kept.

## Files

| File | Purpose |
| --- | --- |
| `index.html` | The whole app (HTML, CSS, JavaScript) |
| `sw.js` | Service worker for offline use and updates |
| `manifest.webmanifest` | Name, icons and colours for the installed app |
| `icons/` | Home-screen icons |

## Publishing

GitHub Pages serves the `main` branch from the repository root (Settings → Pages → Deploy from a branch → `main` / root).

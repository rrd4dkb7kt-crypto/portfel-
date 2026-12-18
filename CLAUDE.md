# Portfel – zasady dla Claude

## PRYWATNOŚĆ – NAJWAŻNIEJSZA ZASADA

Repozytorium jest **publiczne**. Trafiają do niego wyłącznie:
- kod aplikacji i skryptów,
- lista instrumentów (`data/instruments.json`),
- rynkowe kursy zamknięcia i kursy walut (`data/prices.json`).

**Nigdy** nie commituj:
- transakcji, ilości, cen zakupu, prowizji ani wartości portfela użytkownika,
- plików kopii zapasowej (`portfel-kopia-*.json` i podobnych eksportów),
- klucza Alpha Vantage ani żadnych innych sekretów (klucz jest tylko w sekrecie
  repozytorium `ALPHA_VANTAGE_KEY` i jest czytany wyłącznie w GitHub Actions).

Dane portfela żyją tylko w `localStorage` na urządzeniu użytkownika. Dane w trybie
demo są fikcyjne i generowane w kodzie (`js/demo.js`). Przykładowe dane do testów
(`tests/fixtures/`) też muszą być fikcyjne. Skrypty nie mogą logować URL-i z kluczem.

## Technologia
- Czysty HTML/CSS/JS (moduły ES), bez kroku budowania; GitHub Pages serwuje `main` z katalogu głównego.
- Zgodność z Safari na iOS 26.0 – nie używaj świeżych funkcji JS/CSS bez sprawdzenia obsługi.
- Chart.js leży w `vendor/` (działa offline).
- Ścieżki względne (strona działa pod `/portfel-/`).

## Alpha Vantage
- Tylko funkcje dostępne na darmowym kluczu (TIME_SERIES_DAILY compact, TIME_SERIES_WEEKLY,
  SMA, FX_DAILY compact, FX_WEEKLY). Nie używaj funkcji płatnych (np. *_ADJUSTED, outputsize=full dla FX).
- Limit: maks. 25 zapytań dziennie (na klucz!) i 5 na minutę – skrypt czeka 15 s między zapytaniami.
- Nie testuj API na żywo – testy używają `tests/fixtures/`.

## Praca
- Przed każdym commitem: `npm test` (testy bez zależności, `node --test`).
- Obliczenia są w `js/calc.js` (czyste funkcje, testowane w Node).
- Po każdej zmianie plików aplikacji podbij `VERSION` w `sw.js` (inaczej urządzenia zostaną przy starej wersji z cache).
- Ikony: `NODE_PATH=$(npm root -g) node scripts/make-icons.mjs` (Playwright, tylko lokalnie).

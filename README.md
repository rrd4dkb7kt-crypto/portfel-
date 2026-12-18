# Portfel

Prywatna aplikacja webowa (PWA) do śledzenia portfela inwestycyjnego w PLN: transakcje, pozycje z rozbiciem zysku na wpływ ceny i kursu walut, podział core/satellite, wykres wartości, stopa zwrotu TWR na tle S&P 500 i MSCI World, watchlista i tryb demo.

**Prywatność:** transakcje, ilości i wartości portfela są zapisane tylko na urządzeniu (localStorage). W repozytorium są wyłącznie kod, lista instrumentów i rynkowe kursy (`data/prices.json`, aktualizowane przez GitHub Actions z Alpha Vantage).

## Uruchomienie na GitHub Pages

1. Scal zmiany do gałęzi `main`.
2. Repozytorium → **Settings → Pages** → *Source: Deploy from a branch* → gałąź `main`, folder `/ (root)` → **Save**.
3. Po minucie aplikacja będzie pod adresem `https://<użytkownik>.github.io/portfel-/`.

## Ręczne uruchomienie workflowów

Oba workflowy czytają klucz z sekretu `ALPHA_VANTAGE_KEY` (Settings → Secrets and variables → Actions).

1. Wejdź w zakładkę **Actions** repozytorium.
2. Z listy po lewej wybierz workflow:
   - **„Kursy – jednorazowe pobranie historii”** – uruchom **raz**, na początku. Pobiera historię od 20.10.2025 (SMA z `time_period=1`, a gdy symbol go nie obsługuje – dane tygodniowe). Zużywa do ~20 zapytań, a darmowy klucz ma limit **25 zapytań dziennie na cały klucz** – uruchom go w dniu, w którym nie działała codzienna aktualizacja (np. w weekend).
   - **„Kursy – codzienna aktualizacja”** – działa sam w dni robocze o 22:30 UTC; ręcznie uruchamiasz go tylko w razie potrzeby (9 zapytań).
3. Kliknij **Run workflow** → gałąź `main` → **Run workflow**.
4. Po zakończeniu workflow commituje `data/prices.json`. W logu kroku „Pobierz…” widać, które symbole się udały (`OK`), a które nie (`BŁĄD`, ostrzeżenie w podsumowaniu). Nieudany symbol nie blokuje pozostałych; datę ostatniej udanej aktualizacji pokazuje ekran główny aplikacji, a stan każdego symbolu – zakładka *Ustawienia → Kursy*.

Uwagi: GitHub uruchamia zaplanowane workflowy z opóźnieniem (czasem kilkadziesiąt minut). Harmonogram działa tylko na gałęzi domyślnej (`main`).

## Dodanie aplikacji do ekranu początkowego (iPhone i iPad)

1. Otwórz adres aplikacji w **Safari**.
2. Stuknij **Udostępnij** (kwadrat ze strzałką; na iPadzie na górnym pasku).
3. Wybierz **Do ekranu początkowego** → (opcjonalnie włącz *Otwórz jako aplikację internetową*) → **Dodaj**.
4. Uruchamiaj aplikację z ikony „Portfel” – działa pełnoekranowo i offline (ostatnie kursy są w pamięci podręcznej).

## Przenoszenie danych między iPhonem a iPadem

*Ustawienia → Kopia zapasowa → Eksportuj JSON* (zapisz w Plikach lub wyślij AirDropem), a na drugim urządzeniu *Importuj JSON*. Import zastępuje dane na urządzeniu. Plików kopii nie dodawaj do repozytorium (`.gitignore` je wyklucza).

## Watchlista – nowe instrumenty

W aplikacji możesz obserwować instrumenty z `data/instruments.json`, których nie masz w portfelu. Aby dodać nowy ticker, dopisz go do listy `instruments`, np.:

```json
{ "symbol": "MSFT", "ticker": "MSFT", "name": "Microsoft", "exchange": "Nasdaq", "currency": "USD", "group": "watchlist" }
```

Symbol musi być w formacie Alpha Vantage (np. `XXX.LON` dla Londynu, `XXX.AMS` dla Amsterdamu). Każdy instrument to +1 zapytanie dziennie – przy 25 zapytaniach na klucz zostaje miejsce na ok. 10 dodatkowych. Potem uruchom workflow historii dla nowego symbolu (pozostałe symbole też zostaną odpytane – licz się z limitem).

## Obliczenia

- Średnia cena: średnia ważona, z prowizją zakupu (PLN przeliczone po kursie transakcji); sprzedaż nie zmienia średniej.
- Zysk/strata w PLN = wpływ ceny `(wartość − koszt w walucie) × średni kurs zakupu` + wpływ waluty `wartość w walucie × (kurs dziś − średni kurs zakupu)`.
- TWR: dzienne stopy łańcuchowane, `(V_t + wypłaty) / (V_{t−1} + wpłaty) − 1`; benchmarki (SPXS.LON, URTH) przeliczone na PLN.

## Rozwój

- `npm test` – testy obliczeń, skryptu kursów (na fikcyjnych odpowiedziach API w `tests/fixtures/`) i kopii zapasowej. Brak zależności.
- Podgląd lokalny: `python3 -m http.server` w katalogu repozytorium.
- Po zmianie plików aplikacji podbij `VERSION` w `sw.js`.
- Zasady pracy i prywatności: `CLAUDE.md`.

Wykresy: [Chart.js](https://www.chartjs.org) (MIT, `vendor/`).

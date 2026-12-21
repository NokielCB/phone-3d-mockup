# 📱 Mockup 3D

Aplikacja w przeglądarce, która wstawia **zrzut ekranu, wideo albo całą stronę WWW na ekran iPhone'a 16 Pro w 3D** i eksportuje gotową animację do MP4, WebM lub PNG.

*A browser app that puts your screenshot, video or live website on a 3D iPhone and exports it as a video or PNG.*

![Edytor z telefonem 3D i listą animacji](docs/screenshot.png)

## Co potrafi

- **Obrazy i wideo**: przeciągnij plik (PNG, JPG, WebP, MP4, WebM, MOV) prosto na telefon.
- **Strony WWW**: wpisz adres albo wczytaj własny plik `.html` lub folder ze stroną. Strona renderuje się tak, jak na iPhonie, z paskiem Safari i płynnym lub krokowym przewijaniem. Banery cookies można ukryć.
- **Strony po zalogowaniu**: otwórz okno przeglądarki, ustaw stronę tak, jak ma wyglądać, i zrób z niego zrzut.
- **12 trybów animacji**: m.in. obrót 360°, lewitacja, najazd na ekran, orbita kamery i swobodna kamera sterowana myszką.
- **Animacja „Responsywność”**: iPhone zmienia się w iPada Pro 11″, a potem w MacBooka Air 13″, a strona na bieżąco dopasowuje układ.
- **Scena**: 4 kolory obudowy, tło lub własny gradient, oświetlenie, zoom i cień.
- **Eksport**: 1080p, 1440p lub 4K, 30 albo 60 kl./s, w formatach 9:16, 4:5, 1:1 i 16:9.

## Uruchomienie

Potrzebujesz **Node.js 22.12 lub nowszego**. Do wczytywania stron WWW także przeglądarki Chrome, Edge lub Brave.

```bash
git clone https://github.com/NokielCB/phone-3d-mockup.git
cd phone-3d-mockup
npm install
npm run dev
```

Potem otwórz adres, który poda Vite (zwykle `http://localhost:5173`).

Jeśli aplikacja nie znajdzie przeglądarki, wskaż ją zmienną środowiskową `CHROME_PATH`.

> Wczytywanie stron WWW działa tylko z lokalnym serwerem (`npm run dev` lub `npm run preview`). Po wrzuceniu samego folderu `dist` na hosting ta funkcja będzie niedostępna.

## Prywatność

Wszystko dzieje się na Twoim komputerze, a pliki nie są nigdzie wysyłane. Sesje z okna przeglądarki (cookies, logowania) są zapisane w `~/.phone-mockup/browser-profile`. Usuwa je przycisk „Wyczyść sesje”.

## Jak to działa

- **Three.js** rysuje modele urządzeń. Powstają w kodzie, na podstawie prawdziwych wymiarów w milimetrach.
- **Puppeteer** steruje zainstalowaną przeglądarką i renderuje strony w rozmiarze ekranu iPhone'a (402 pt szerokości).
- **WebCodecs** i **mp4-muxer** kodują MP4 klatka po klatce, więc film jest płynny nawet na wolnym komputerze.

```
index.html          interfejs
server/capture.js   renderowanie stron WWW (wtyczka do Vite)
src/
  main.js           scena i obsługa interfejsu
  phone.js          model iPhone'a
  laptop.js         model MacBooka
  devices.js        wymiary i przejścia między urządzeniami
  animations.js     animacje
  responsive.js     układy strony dla animacji „Responsywność”
  web.js            strona na ekranie i przewijanie
  exporter.js       eksport wideo
```

---

Projekt nie jest powiązany z Apple. iPhone, iPad, MacBook i Safari to znaki towarowe Apple Inc.

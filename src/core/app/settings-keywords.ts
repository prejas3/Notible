/**
 * Words people type for a setting that are not on screen (NO-263).
 *
 * Settings search reads every row's label, hint, group and section, in English
 * and in the interface language, from settings-index.generated.json (built from
 * the Settings screens by scripts/settings-index.mjs). This file only adds the
 * synonyms: "zoom" for Interface size, "dźwięk" for Notification sound. Keys are
 * a row's English label, or a section id for the section itself; words are
 * lower case and may be written without Polish letters (search folds them).
 * scripts/settings-search-check.mjs fails on a key that matches no row.
 */
export const SECTION_KEYWORDS: Record<string, string> = {
  appearance: "look theme colour color wyglad motyw",
  languages: "language translation polish english pack jezyk jezyki tlumaczenie polski angielski pakiet",
  editor: "writing edytor pisanie",
  hotkeys: "hotkeys keys keyboard shortcuts skroty klawisze klawiatura",
  plugins: "plugins extensions market install catalogue wtyczki rozszerzenia sklep instalacja katalog",
  "ai-cleanup": "ai mcp server assistant claude codex cursor model serwer asystent sztuczna inteligencja",
  recovery: "backup restore trash recovery kopia zapasowa przywroc kosz odzyskiwanie",
  about: "about version update upgrade feedback bug wersja aktualizacja o programie blad opinia",
  sync: "sync synchronise synchronize devices google drive cloud synchronizacja urzadzenia chmura dysk",
};

export const SETTING_KEYWORDS: Record<string, string> = {
  Theme: "dark light night midnight daylight follow system mode ciemny jasny noc tryb",
  "Notification sound": "sound chime bell audio ping dzwiek powiadomienie",
  "Interface size": "zoom scale bigger smaller font size text size powiekszenie rozmiar wiekszy mniejszy",
  Density: "compact comfortable spacing gestosc kompaktowy",
  "Sidebar tree": "expand collapse folders auto rozwijanie foldery drzewo",
  "Install a pack from GitHub…": "translation download install pakiet jezykowy pobierz",
  "Backlinks and document stats": "word count words characters links liczba slow znaki odnosniki",
  "Check spelling": "spellcheck spelling typos dictionary pisownia slownik literowki",
  "Code blocks": "code programming monospace kod programowanie",
  "Code font size": "code font monospace czcionka kodu",
  "Long code lines": "wrap scroll zawijanie",
  "Tab width": "tabs indent indentation wciecie tabulator",
  "Print and PDF": "print printing pdf export paper drukuj druk eksport",
  "PDF page margin": "margin margines",
  "Core shortcuts": "hotkeys keys skroty",
  "Plugin shortcuts": "hotkeys keys record change skroty zmien",
  "Corner helper": "nib helper assistant mascot pomocnik",
  "Let plugins read pasted images": "images pictures screenshots media sync reports permission obrazy zdjecia zrzuty uprawnienie",
  "Let plugins read your calendars": "calendar google outlook events permission kalendarz wydarzenia uprawnienie",
  "Linked folders": "folder unlink granted access foldery odlacz dostep",
  "Allow edits": "write change edit zapis edycja",
  "Include finance data": "finance money expenses budget finanse pieniadze wydatki budzet",
  "Database backup": "backup copy kopia zapasowa",
  "Keep newest backups": "retention how many limit ile kopii",
  "Unused pasted images": "cleanup orphan media disk space sprzatanie miejsce",
  Trash: "deleted bin restore kosz usuniete przywroc",
  "Check for updates": "update upgrade new version aktualizacja nowa wersja",
  "Launch at startup": "startup autostart boot login sign in uruchamianie start systemu",
  "Release notes": "changelog what's new co nowego zmiany",
  "Found a bug?": "bug report issue problem blad zglos",
  "Have an idea?": "feedback suggestion idea pomysl sugestia opinia",
};

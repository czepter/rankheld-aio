/* German country names that take an article: "für die Schweiz". */
const ARTICLE: Record<string, string> = {
  are: "die",
  che: "die",
  dom: "die",
  gbr: "das",
  irn: "den",
  irq: "den",
  lbn: "den",
  mng: "die",
  nld: "die",
  phl: "die",
  sdn: "den",
  svk: "die",
  tur: "die",
  ukr: "die",
  usa: "die",
  yem: "den",
};

export function countryWithArticle(code: string, name: string, locale: string) {
  const article = ARTICLE[code];
  return locale === "de" && article ? `${article} ${name}` : name;
}

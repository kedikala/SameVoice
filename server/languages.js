export const SUPPORTED_LANGUAGES = [
  { code: "en", label: "English" },
  { code: "es", label: "Spanish" },
  { code: "fr", label: "French" },
  { code: "de", label: "German" },
  { code: "hi", label: "Hindi" },
  { code: "it", label: "Italian" },
  { code: "ja", label: "Japanese" },
  { code: "pt", label: "Portuguese" },
];

const languageMap = new Map(SUPPORTED_LANGUAGES.map((language) => [language.code, language]));

export function isSupportedLanguage(code) {
  return languageMap.has(code);
}

export function getLanguage(code) {
  return languageMap.get(code) || null;
}

export function getLanguageLabel(code) {
  return getLanguage(code)?.label || code;
}

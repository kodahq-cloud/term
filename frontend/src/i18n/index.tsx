import React, { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from "react";
import { en } from "./en";
import { id } from "./id";
import { LANGUAGE_STORAGE_KEY, SUPPORTED_LANGUAGES, type Language, type LanguageOption } from "./types";

export { LANGUAGE_STORAGE_KEY, SUPPORTED_LANGUAGES, type Language, type LanguageOption };

const translations: Record<Language, Record<string, string>> = {
  en,
  id,
};

export function normalizeLanguage(raw?: string | null): Language | null {
  if (!raw) return null;
  const v = raw.trim().toLowerCase();
  if (v === "id" || v.startsWith("id-")) return "id";
  if (v === "en" || v.startsWith("en-")) return "en";
  return null;
}

export function getStoredLanguage(): Language {
  try {
    const stored = normalizeLanguage(localStorage.getItem(LANGUAGE_STORAGE_KEY));
    if (stored) return stored;
    const browser = normalizeLanguage(navigator.language);
    if (browser) return browser;
  } catch {
    // ignore storage errors
  }
  return "en";
}

export function translate(
  key: string,
  lang: Language = getStoredLanguage(),
  vars?: Record<string, string | number>,
): string {
  const raw = translations[lang]?.[key] ?? translations.en[key] ?? key;
  if (!vars) return raw;
  return raw.replace(/\{(\w+)\}/g, (_, name: string) =>
    vars[name] !== undefined ? String(vars[name]) : `{${name}}`,
  );
}

interface I18nContextType {
  language: Language;
  setLanguage: (lang: Language) => void;
  t: (key: string, vars?: Record<string, string | number>) => string;
}

const I18nContext = createContext<I18nContextType>({
  language: "en",
  setLanguage: (lang: Language) => {
    try {
      localStorage.setItem(LANGUAGE_STORAGE_KEY, lang);
    } catch {
      // ignore
    }
    document.documentElement.setAttribute("lang", lang);
  },
  t: (key: string, vars?: Record<string, string | number>) => translate(key, getStoredLanguage(), vars),
});

export const I18nProvider: React.FC<{ children: ReactNode }> = ({ children }) => {
  const [language, setLanguageState] = useState<Language>(getStoredLanguage);

  const setLanguage = useCallback((lang: Language) => {
    setLanguageState(lang);
    try {
      localStorage.setItem(LANGUAGE_STORAGE_KEY, lang);
    } catch {
      // ignore
    }
    document.documentElement.setAttribute("lang", lang);
  }, []);

  useEffect(() => {
    document.documentElement.setAttribute("lang", language);
  }, [language]);

  const t = useCallback(
    (key: string, vars?: Record<string, string | number>) => translate(key, language, vars),
    [language],
  );

  return (
    <I18nContext.Provider value={{ language, setLanguage, t }}>
      {children}
    </I18nContext.Provider>
  );
};

export const useI18n = () => useContext(I18nContext);

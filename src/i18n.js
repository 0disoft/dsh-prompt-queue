import { messages } from "./messages.js";

export const languages = {
  en: "English",
  "zh-Hans": "简体中文",
  es: "Español",
  fr: "Français",
  hi: "हिन्दी",
  ko: "한국어",
};
const codes = Object.keys(languages);
// The host creates canonical Korean presets. Only the web client selects a locale.
let language = "ko";

/** @param {string} tag */
export function resolveLanguage(tag) {
  const base = tag.toLowerCase().split(/[-_]/)[0];
  if (base === "zh") return "zh-Hans";
  return codes.includes(base) ? base : "en";
}
/** @param {string} tag */
export function setLanguage(tag) {
  language = resolveLanguage(tag);
  return language;
}
export const currentLanguage = () => language;
/** @type {Map<string,Record<string,string>>} */
const catalog = new Map(Object.entries(messages));

/** @param {string} source @param {...(string|number)} values */
export function t(source, ...values) {
  const key = source.trim();
  const translation =
    language === "ko" ? undefined : catalog.get(key)?.[language];
  const text =
    translation === undefined ? source : source.replace(key, () => translation);
  let i = 0;
  return values.length
    ? text.replaceAll("{}", () => String(values[i++]))
    : text;
}

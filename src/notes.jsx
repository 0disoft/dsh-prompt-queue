import { currentLanguage } from "./i18n.js";

export function Notes({ children, warn = false }) {
  const sentences = new Intl.Segmenter(currentLanguage(), {
    granularity: "sentence",
  });
  return (
    <p className={warn ? "pq-notes pq-notes-warn" : "pq-notes"}>
      {Array.from(sentences.segment(children), ({ segment, index }) => (
        <span key={index}>{segment}</span>
      ))}
    </p>
  );
}

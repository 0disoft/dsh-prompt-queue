import { currentLanguage } from "./i18n.js";

export function Notes({ children }) {
  const sentences = new Intl.Segmenter(currentLanguage(), {
    granularity: "sentence",
  });
  return (
    <p className="pq-notes">
      {Array.from(sentences.segment(children), ({ segment, index }) => (
        <span key={index}>{segment}</span>
      ))}
    </p>
  );
}

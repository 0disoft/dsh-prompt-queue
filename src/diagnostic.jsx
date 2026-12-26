import { useState } from "react";
import { version } from "../package.json";
import { diagnostic } from "./execution.js";
import { t } from "./i18n.js";
export function Diagnostic({ mode, step, code }) {
  const [result, setResult] = useState(null);
  const text = JSON.stringify({ version, ...diagnostic(mode, step, code) });
  return (
    <div className="pq-diagnostic">
      <button
        type="button"
        className="pq-link"
        onClick={async () => {
          try {
            await navigator.clipboard.writeText(text);
            setResult({ text, ok: true });
          } catch {
            setResult({ text, ok: false });
          }
        }}
      >
        {t("진단 정보 복사")}
      </button>
      {result?.text === text &&
        (result.ok ? (
          <small role="status">{t("복사됨")}</small>
        ) : (
          <code>{text}</code>
        ))}
    </div>
  );
}

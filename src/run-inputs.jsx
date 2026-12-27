import { Notes } from "./notes.jsx";
import { useState } from "react";
import { t } from "./i18n.js";

export function FillProgress({ completed, total }) {
  return (
    <div className="pq-fill-progress">
      <progress
        aria-label={t("실행 입력")}
        value={completed}
        max={Math.max(1, total)}
      />
      <small>
        {completed} / {total}
      </small>
    </div>
  );
}
export function RunInputs({ name, keys, prepare, cancel }) {
  const [values, setValues] = useState(() => new Map());
  const [page, setPage] = useState(0);
  const [error, fail] = useState("");
  const size = 6;
  const first = page * size;
  const missing = keys.findIndex((key) => !values.get(key)?.trim());
  function preview() {
    try {
      prepare(values);
    } catch (e) {
      fail(e.message);
    }
  }
  return (
    <>
      <main className="pq-fill pq-inputs" key={page}>
        <strong>
          {t("실행 입력")} · {name}
        </strong>
        <FillProgress
          completed={keys.filter((key) => values.get(key)?.trim()).length}
          total={keys.length}
        />
        <Notes warn>
          {t(
            "같은 이름은 한 번만 입력하세요. 실행 시 완성된 본문이 모델로 전송되고 복구용으로 평문 저장됩니다. 비밀값은 입력하지 마세요.",
          )}
        </Notes>
        {keys.slice(first, first + size).map((key, i) => (
          <label key={key}>
            {key}
            <textarea
              autoFocus={i === 0}
              autoComplete="off"
              spellCheck={false}
              rows={2}
              value={values.get(key) ?? ""}
              onChange={(e) => {
                setValues(new Map(values).set(key, e.target.value));
                fail("");
              }}
            />
          </label>
        ))}
        {keys.length > size && (
          <div>
            <button disabled={!page} onClick={() => setPage(page - 1)}>
              {t("이전")}
            </button>
            {page + 1} / {Math.ceil(keys.length / size)}
            <button
              disabled={first + size >= keys.length}
              onClick={() => setPage(page + 1)}
            >
              {t("다음")}
            </button>
          </div>
        )}
      </main>
      <footer>
        {error && (
          <small className="pq-footer-status" role="alert">
            {error}
          </small>
        )}
        <div className="pq-actions">
          <button onClick={cancel}>{t("취소")}</button>
          {missing !== -1 && Math.floor(missing / size) !== page && (
            <button onClick={() => setPage(Math.floor(missing / size))}>
              {t("빈칸으로 이동")}
            </button>
          )}
          <button className="start" disabled={missing !== -1} onClick={preview}>
            {t("미리보기")}
          </button>
        </div>
      </footer>
    </>
  );
}

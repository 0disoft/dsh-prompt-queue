import { t } from "./i18n.js";
import { useState, useRef } from "react";
import { move, resolvePreset } from "./library.js";
import { compilePlan } from "./presets.js";
import { encode, prepareImport, limit } from "./transfer.js";
import { starterLists } from "./starter.js";

export function Parts({ parts, partIds, list, change, count }) {
  return (
    <>
      <p>
        {t("연결된 목록의 최신 저장 또는 편집 내용을 순서대로 실행합니다.")}
      </p>
      {parts.map((id, i) => (
        <section key={i}>
          <div>
            <select
              aria-label={i + 1 + t("번째 목록")}
              value={id}
              onChange={(e) =>
                change({
                  partIds: partIds.with(i, crypto.randomUUID()),
                  parts: parts.with(i, e.target.value),
                })
              }
            >
              {list.map((p) => (
                <option key={p.id} value={p.id}>
                  {i + 1}. {p.name} · {count(p)}
                  {t("턴")}
                </option>
              ))}
            </select>
            <button
              aria-label={i + 1 + t("번째 목록 위로")}
              disabled={!i}
              onClick={() =>
                change({
                  partIds: move(partIds, i, -1),
                  parts: move(parts, i, -1),
                })
              }
            >
              ↑
            </button>
            <button
              aria-label={i + 1 + t("번째 목록 아래로")}
              disabled={i === parts.length - 1}
              onClick={() =>
                change({
                  partIds: move(partIds, i, 1),
                  parts: move(parts, i, 1),
                })
              }
            >
              ↓
            </button>
            <button
              disabled={parts.length === 1}
              onClick={() =>
                change({
                  partIds: partIds.toSpliced(i, 1),
                  parts: parts.toSpliced(i, 1),
                })
              }
            >
              {t("제거")}
            </button>
          </div>
        </section>
      ))}
      <button
        disabled={parts.length >= 100}
        onClick={() =>
          change({
            partIds: [...partIds, crypto.randomUUID()],
            parts: [...parts, list[0].id],
          })
        }
      >
        {t("＋ 목록 연결")}
      </button>
    </>
  );
}

export function Transfer({ sessionId, doc, id, stage, say }) {
  const input = useRef(null);
  function download(selected) {
    try {
      const json = encode(doc, selected, sessionId);
      const file = new Blob([json], { type: "application/json" });
      const anchor = document.createElement("a");
      anchor.href = URL.createObjectURL(file);
      anchor.download = selected
        ? "prompt-queue-selection.json"
        : "prompt-queue-backup.json";
      anchor.click();
      setTimeout(() => URL.revokeObjectURL(anchor.href), 30000);
    } catch (e) {
      say(e.message);
    }
  }
  return (
    <details>
      <summary>{t("JSON 가져오기 · 내보내기")}</summary>
      <p>
        {t(
          "선택한 목록의 연결 원문도 포함합니다. 본문 속 개인정보·경로는 자동으로 제거되지 않습니다.",
        )}
      </p>
      <div>
        <button onClick={() => download(id)}>{t("선택 내보내기")}</button>
        <button onClick={() => download()}>{t("전체 내보내기")}</button>
        <button onClick={() => input.current.click()}>
          {t("JSON 가져오기")}
        </button>
        <button
          onClick={() => {
            try {
              const json = encode(starterLists(), undefined, sessionId);
              stage(prepareImport(doc, json, sessionId), doc);
            } catch (e) {
              say(e instanceof Error ? e.message : String(e));
            }
          }}
        >
          {t("기본 목록 추가")}
        </button>
        <input
          hidden
          ref={input}
          type="file"
          accept=".json,application/json"
          style={{ display: "none" }}
          aria-label={t("JSON 파일")}
          onChange={async (e) => {
            const file = e.target.files[0];
            e.target.value = "";
            if (!file) return;
            if (file.size > limit)
              return say(t("2 MiB 이하의 JSON 파일을 선택하세요."));
            try {
              stage(prepareImport(doc, await file.text(), sessionId), doc);
            } catch (e) {
              say(e.message);
            }
          }}
        />
      </div>
    </details>
  );
}

export function ImportReview({ sessionId, incoming, accept, cancel }) {
  const { list, combos, library, conflicts } = incoming;
  const [selected, select] = useState(null);
  const sources = new Map(library.map((x) => [x.id, x]));
  const presets = new Map(list.map((p) => [p.id, p]));
  const entries = [...combos, ...list];
  return (
    <>
      <main>
        <strong>{t("가져오기 미리보기")}</strong>
        <p>
          {t("목록")} {list.length}
          {t("개 · 조합")} {combos.length}
          {t("개 · 독립 원문")} {library.length}
          {t("개")}
        </p>
        {conflicts.length > 0 && (
          <details open>
            <summary>{t("같은 이름은 사본으로 추가합니다.")}</summary>
            {conflicts.map(({ name, next }) => (
              <p key={next}>
                {name} → {next}
              </p>
            ))}
          </details>
        )}
        <p>
          {t(
            "이름을 눌러 실제 전송될 문구를 확인하세요. 추가한 뒤 저장해야 프로필에 반영됩니다.",
          )}
        </p>
        <nav>
          {entries.map((p) => (
            <button
              key={p.id}
              aria-pressed={selected === p}
              onClick={() => select(p)}
            >
              {p.name}
            </button>
          ))}
        </nav>
        {!!selected && (
          <ol>
            {compilePlan(resolvePreset(selected, sources, presets), {
              session: sessionId,
            }).items.map(({ text }, i) => (
              <li key={i}>{text}</li>
            ))}
          </ol>
        )}
        <details>
          <summary>{t("원문 전체 확인")}</summary>
          {library.map((x) => (
            <details key={x.id}>
              <summary>{x.title}</summary>
              <p style={{ whiteSpace: "pre-wrap" }}>{x.text}</p>
            </details>
          ))}
        </details>
      </main>
      <footer>
        <div>
          <button onClick={cancel}>{t("가져오기 취소")}</button>
          <button className="start" onClick={() => accept(entries[0].id)}>
            {t("목록에 추가")}
          </button>
        </div>
      </footer>
    </>
  );
}

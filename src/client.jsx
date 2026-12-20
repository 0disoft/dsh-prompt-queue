import { useState, useRef, useSyncExternalStore } from "react";
import { createQueue } from "./runner.js";
import { defaults, expand } from "./presets.js";

const blank = () => ({ name: "", rows: [{ text: "", repeat: 1 }] });
async function storage(doc) {
  const response = await fetch("./prompt-queue/presets", {
    method: doc ? "POST" : "GET",
    headers: { "X-Prompt-Queue": "1", "Content-Type": "application/json" },
    redirect: "error",
    signal: AbortSignal.timeout(8000),
    body: doc ? JSON.stringify(doc) : undefined,
  });
  if (!response.ok)
    throw Error(
      "저장소를 확인하세요. 다른 창에서 변경했다면 다시 열어 주세요.",
    );
  return response.json();
}

function Composer({ sessionId, queue }) {
  const dialog = useRef(null);
  const run = useSyncExternalStore(queue.subscribe, () => queue.get(sessionId));
  const active = !!run?.controller;
  const [doc, setDoc] = useState(null);
  const saved = doc?.list ?? [];
  const [preset, setPreset] = useState(defaults[0]);
  const [message, say] = useState("");
  const [preview, show] = useState(false);
  function select(next) {
    setPreset(next);
    say("");
    show(false);
  }
  async function open() {
    dialog.current.showModal();
    setDoc(null);
    try {
      setDoc(await storage());
      say("");
    } catch {
      say("프로필 저장소를 열 수 없습니다. 기본 목록은 실행 가능합니다.");
    }
  }
  async function save() {
    try {
      expand(preset);
      const name = preset.name.trim();
      if (defaults.some((p) => p.name === name))
        return say("기본 프리셋은 다른 이름으로 저장하세요.");
      const next = [...saved];
      const index = next.findIndex((p) => p.name === name);
      if (index >= 0 && !confirm("같은 이름의 저장본을 교체할까요?")) return;
      next[index < 0 ? next.length : index] = { ...preset, name };
      setDoc(await storage({ revision: doc.revision, list: next }));
      say("DSH 프로필에 저장했습니다.");
    } catch (e) {
      say(e.message);
    }
  }
  function change(i, patch) {
    select({
      ...preset,
      rows: preset.rows.map((row, j) => (j === i ? { ...row, ...patch } : row)),
    });
  }
  let items = [],
    error;
  try {
    items = expand(preset);
  } catch (e) {
    error = e.message;
  }
  return (
    <>
      <button
        type="button"
        title="Prompt Queue"
        onClick={open}
        style={{
          borderRadius: 10,
          padding: "4px 9px",
          background: "color-mix(in srgb,currentColor 9%,transparent)",
          color: "inherit",
          fontSize: 12,
          cursor: "pointer",
        }}
      >
        PQ{run ? " " + run.completed + "/" + run.total : ""}
      </button>
      <dialog
        ref={dialog}
        className="pq-window"
        onKeyDown={(e) => e.stopPropagation()}
      >
        <style>{styles}</style>
        <header>
          <strong>Prompt Queue</strong>
          <button onClick={() => dialog.current.close()}>닫기</button>
        </header>
        {run && (
          <section role="status">
            <b>{run.name}</b> · {run.completed}/{run.total} · {run.status}
            <progress value={run.completed} max={run.total} />
            {active && (
              <button onClick={() => queue.stop(sessionId)}>
                남은 전송 중단
              </button>
            )}
          </section>
        )}
        <main>
          <nav>
            {[...defaults, ...saved].map((p) => (
              <button
                key={p.name}
                aria-pressed={preset === p}
                onClick={() => select(p)}
              >
                {p.name} · {expand(p).length}
              </button>
            ))}
            <button onClick={() => select(blank())}>＋ 새 목록</button>
          </nav>
          {preview ? (
            <ol>
              {items.map((text, i) => (
                <li key={i}>{text}</li>
              ))}
            </ol>
          ) : (
            <>
              <input
                aria-label="목록 이름"
                placeholder="목록 이름"
                value={preset.name}
                onChange={(e) => select({ ...preset, name: e.target.value })}
              />
              {preset.rows.map(({ text, repeat }, i) => (
                <section key={i}>
                  <div>
                    <b>{i + 1}번</b>
                    <label>
                      반복{" "}
                      <input
                        type="number"
                        min="1"
                        max="100"
                        value={repeat || ""}
                        onChange={(e) =>
                          change(i, { repeat: Number(e.target.value) })
                        }
                      />
                    </label>
                    <button
                      disabled={preset.rows.length === 1}
                      onClick={() =>
                        select({
                          ...preset,
                          rows: preset.rows.filter((_, j) => i !== j),
                        })
                      }
                    >
                      삭제
                    </button>
                  </div>
                  <textarea
                    aria-label={i + 1 + "번 프롬프트"}
                    value={text}
                    rows={text.length > 100 ? 5 : 2}
                    onChange={(e) => change(i, { text: e.target.value })}
                  />
                </section>
              ))}
              <button
                disabled={preset.rows.length >= 100}
                onClick={() =>
                  select({ ...preset, rows: [...preset.rows, ...blank().rows] })
                }
              >
                ＋ 프롬프트
              </button>
            </>
          )}
        </main>
        <footer>
          <small>
            {message ||
              error ||
              "현재 세션에서 순서대로 실행합니다. 창을 닫아도 계속되며 새로고침하면 중단됩니다."}
          </small>
          <div>
            <button disabled={!!error || !doc} onClick={save}>
              저장
            </button>
            <button disabled={!!error} onClick={() => show(!preview)}>
              {preview ? "편집" : "미리보기"}
            </button>
            <button
              className="start"
              disabled={active || !!error}
              onClick={() => queue.start(sessionId, preset)}
            >
              {items.length}턴 실행
            </button>
          </div>
        </footer>
      </dialog>
    </>
  );
}
const styles = `
.pq-window{margin:auto;border:1px solid #8885;background:Canvas;color:CanvasText;color-scheme:light dark;border-radius:18px;width:min(600px,94vw);max-height:85vh;padding:0;font:14px/1.5 system-ui;box-shadow:0 15px 70px #0003}
.pq-window[open]{display:flex;flex-direction:column}
.pq-window::backdrop{background:#1117}
.pq-window :is(header,footer,main,section){padding:14px 18px}
.pq-window :is(header,div,nav){display:flex;align-items:center;gap:8px;flex-wrap:wrap}
.pq-window :is(header,div){justify-content:space-between}
.pq-window main{overflow:auto;min-height:0}
.pq-window :is(header,section){border-bottom:1px solid #8884}
.pq-window footer{border-top:1px solid #8884}
.pq-window :is(small,nav){display:block;margin-bottom:12px}
.pq-window nav button{margin:0 5px 5px 0}
.pq-window main section{padding:12px 0}
.pq-window :is(input,textarea,button){background:transparent;color:inherit;font:inherit;border:1px solid #8886;border-radius:9px;padding:6px 10px}
.pq-window button{cursor:pointer}
.pq-window :is([aria-pressed=true],button:hover){background:#5488ee25}
.pq-window button.start{background:#275bd8;color:white}
.pq-window button:disabled{opacity:.45;cursor:default}
.pq-window :is(input,textarea,progress){display:block;width:100%;box-sizing:border-box}
.pq-window input[type=number]{display:inline;width:78px}
.pq-window textarea{resize:vertical;margin:8px 0}
.pq-window li{white-space:pre-wrap;overflow-wrap:anywhere;list-style:decimal;margin:0 0 14px 25px}
`;
export const inject = ["slots", "sessions"];
export function apply(ctx) {
  const queue = createQueue(ctx.sessions);
  ctx.effect(() => () => queue.dispose());
  ctx.slots.inject("conversation.input.right", () =>
    ctx.slots.register(
      { name: "conversation.input.right", id: "prompt-queue" },
      ({ sessionId }) => (
        <Composer key={sessionId} queue={queue} sessionId={sessionId} />
      ),
    ),
  );
}

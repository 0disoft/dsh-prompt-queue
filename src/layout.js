export const layout = `
.pq-window{
  --pq-bg:Canvas;
  --pq-fg:CanvasText;
  --pq-mid:color-mix(in srgb,CanvasText 86%,Canvas);
  --pq-quiet:color-mix(in srgb,CanvasText 64%,Canvas);
  --pq-faint:color-mix(in srgb,CanvasText 5%,Canvas);
  --pq-surface-bar:color-mix(in srgb,CanvasText 3%,Canvas);
  --pq-surface-side:color-mix(in srgb,CanvasText 3%,Canvas);
  --pq-btn-bg:color-mix(in srgb,CanvasText 6%,Canvas);
  --pq-btn-hover:color-mix(in srgb,CanvasText 11%,Canvas);
  --pq-line:color-mix(in srgb,CanvasText 12%,Canvas);
  --pq-line-strong:color-mix(in srgb,CanvasText 24%,Canvas);
  --pq-blue:light-dark(#1d4ed8,#93b4ff);
  --pq-primary:light-dark(#2457c8,#3d6fe6);
  --pq-primary-hover:light-dark(#1d4bb3,#5080f0);
  --pq-primary-fg:#ffffff;
  --pq-tint:light-dark(#e9f0ff,#1f2d47);
  --pq-tint-soft:light-dark(#f2f6ff,#192336);
  --pq-green:light-dark(#046c4e,#78dfc1);
  --pq-leaf:light-dark(#e3f5ef,#15352d);
  --pq-danger:light-dark(#a12814,#ff9e8a);
  --pq-danger-soft:light-dark(#fdf1ef,#3a1e1a);
  --pq-warn:light-dark(#8a4b08,#f5b96b);
  --pq-warn-soft:light-dark(#fcf5ea,#332616);
  --pq-backdrop:light-dark(rgba(15,23,42,.38),rgba(0,0,0,.62));
  --pq-picker-backdrop:rgba(0,0,0,.35);
  --pq-font:"Geist Sans","Noto Sans KR",system-ui,sans-serif;
  --pq-fs-xs:12px;
  --pq-fs-sm:13px;
  --pq-fs-md:14px;
  --pq-fs-lg:16px;
  --pq-lh:1.58;
  --pq-sp-1:4px;
  --pq-sp-2:8px;
  --pq-sp-3:12px;
  --pq-sp-4:16px;
  --pq-sp-5:20px;
  --pq-sp-6:24px;
  --pq-radius-sm:5px;
  --pq-radius-md:8px;
  --pq-radius-lg:10px;
  --pq-z-toast:40;
  width:min(870px,95vw);
  font:var(--pq-fs-md)/var(--pq-lh) var(--pq-font);
  letter-spacing:-.15px;
  border:0;
  max-height:90dvh;
  box-sizing:border-box;
  container-type:inline-size;
  text-align:left;
}
.pq-window *{box-sizing:border-box}
.pq-window :is(p,ol,ul,pre,textarea,small,label,td,th,li){line-height:var(--pq-lh);text-align:left}
.pq-window :is(article,section,nav,div,header,main,footer,fieldset,label){min-width:0}
.pq-window :is(p,pre,li,.pq-notes){max-inline-size:68ch;overflow-wrap:anywhere}
.pq-window:lang(ko) :is(p,pre,li,.pq-notes){max-inline-size:48em;word-break:keep-all}
.pq-window :is(p,ol,ul){margin:var(--pq-sp-1) 0 var(--pq-sp-3)}
.pq-window :is(ol,ul){padding:0}
.pq-window strong,.pq-window b{font-weight:650}
.pq-window p,.pq-window .pq-notes{color:var(--pq-mid);font-size:var(--pq-fs-md)}
.pq-window small{font-size:var(--pq-fs-xs);color:var(--pq-quiet);margin:0}

/* Controls & button affordance */
.pq-window button{
  font-size:var(--pq-fs-sm);
  font-weight:500;
  display:inline-flex;
  align-items:center;
  justify-content:center;
  gap:6px;
  min-height:32px;
  padding:5px var(--pq-sp-3);
  border:0;
  border-radius:var(--pq-radius-sm);
  background:var(--pq-btn-bg);
  color:var(--pq-fg);
  cursor:pointer;
  overflow-wrap:anywhere;
}
.pq-window button:not(.start):not([aria-pressed=true]):not([aria-selected=true]):not(:disabled):hover{
  background:var(--pq-btn-hover);
}
.pq-window button:disabled{opacity:.42;cursor:default}
.pq-window button.start{
  padding:6px var(--pq-sp-4);
  background:var(--pq-primary);
  color:var(--pq-primary-fg);
  font-weight:600;
}
.pq-window button.start:not(:disabled):hover{background:var(--pq-primary-hover)}
.pq-window button.pq-link{
  background:transparent;
  color:var(--pq-blue);
  padding-inline:var(--pq-sp-2);
}
.pq-window button.pq-link:not(:disabled):hover{
  background:var(--pq-tint);
}
.pq-window button.pq-danger:not(:disabled){
  color:var(--pq-danger);
  background:var(--pq-danger-soft);
}
.pq-window button.pq-danger:not(:disabled):hover{
  background:color-mix(in srgb,var(--pq-danger) 16%,var(--pq-bg));
}
.pq-window button svg,.pq-window svg{flex:none}
.pq-window :is(input,textarea,select){border:0;min-width:0}
.pq-window input:where(:not([type=checkbox])),
.pq-window textarea,
.pq-window select:not(.pq-language){
  background-color:var(--pq-faint);
  border-radius:var(--pq-radius-sm);
}
.pq-window input:where(:not([type=checkbox])):focus-visible,
.pq-window textarea:focus-visible,
.pq-window select:focus-visible,
.pq-window button:focus-visible,
.pq-window summary:focus-visible{
  outline:2px solid var(--pq-blue);
  outline-offset:1px;
}

/* Header & Footer */
.pq-window>header{
  display:flex;
  align-items:center;
  justify-content:flex-start;
  flex-wrap:wrap;
  gap:var(--pq-sp-2);
  padding:var(--pq-sp-3) 18px;
  background:var(--pq-surface-bar);
  border-bottom:1px solid var(--pq-line);
}
.pq-window>header>strong{
  margin-right:auto;
  font-size:var(--pq-fs-lg);
  font-weight:700;
  letter-spacing:-.25px;
  color:var(--pq-fg);
}
.pq-window>header>button,.pq-window select.pq-language{
  font-size:var(--pq-fs-xs);
  font-weight:500;
  color:var(--pq-mid);
  background:var(--pq-btn-bg);
  margin:0;
  min-height:30px;
  padding:4px 10px;
  border-radius:var(--pq-radius-sm);
}
.pq-window>header>button:not(:disabled):hover,.pq-window select.pq-language:hover{
  background:var(--pq-btn-hover);
  color:var(--pq-fg);
}
.pq-window>main{min-height:0;overflow:auto;overscroll-behavior:contain}
.pq-window>footer{
  display:flex;
  flex-direction:column;
  gap:var(--pq-sp-2);
  border-top:1px solid var(--pq-line);
  padding:var(--pq-sp-3) 18px;
  background:var(--pq-surface-bar);
}
.pq-window .pq-actions{
  display:flex;
  gap:var(--pq-sp-2);
  align-items:center;
  justify-content:flex-end;
  flex-wrap:wrap;
}
.pq-window>footer.pq-actions{
  flex-direction:row;
}
.pq-window .pq-actions>.pq-link:first-child,
.pq-window .pq-actions>small:first-child{margin-right:auto}
.pq-window .pq-actions>small:first-child{flex:1 1 130px;min-width:0}
.pq-window .pq-actions small{margin:0}
.pq-window .pq-readout{
  display:flex;
  align-items:baseline;
  justify-content:space-between;
  gap:var(--pq-sp-2) var(--pq-sp-4);
  flex-wrap:wrap;
  padding-bottom:var(--pq-sp-2);
  border-bottom:1px solid var(--pq-line);
  font-size:var(--pq-fs-xs);
  color:var(--pq-quiet);
}
.pq-window .pq-readout small{
  margin:0;
  max-width:100%;
  overflow-wrap:anywhere;
  max-height:15dvh;
  overflow:auto;
  font-variant-numeric:tabular-nums;
}
.pq-window .pq-readout label{
  display:inline-flex;
  align-items:center;
  gap:6px;
  color:var(--pq-mid);
  cursor:pointer;
}
.pq-window .pq-footer-status{
  display:block;
  margin:0;
  padding:2px 0 2px 10px;
  border-inline-start:2px solid var(--pq-line-strong);
  font-size:var(--pq-fs-xs);
  color:var(--pq-mid);
}
.pq-window .pq-footer-status[role=alert]{
  border-inline-start-color:var(--pq-danger);
  background:var(--pq-danger-soft);
  padding:6px 10px;
  color:var(--pq-danger);
  font-weight:600;
}
.pq-window>small[role=status],
.pq-window>small[role=alert]{
  display:block;
  margin:0;
  padding:var(--pq-sp-2) 18px var(--pq-sp-3);
  border-top:1px solid var(--pq-line);
  background:var(--pq-surface-bar);
}
.pq-window .pq-target{
  overflow:hidden;
  white-space:nowrap;
  text-overflow:ellipsis;
  font-variant-numeric:tabular-nums;
}

/* Conditions, caveats & alerts (flat: left rule + subtle tone, no card border) */
.pq-window .pq-notes{
  display:block;
  margin:var(--pq-sp-2) 0 var(--pq-sp-3);
  padding:var(--pq-sp-2) var(--pq-sp-3);
  border-inline-start:2px solid var(--pq-line-strong);
  background:var(--pq-faint);
  font-size:var(--pq-fs-sm);
  color:var(--pq-mid);
}
.pq-window .pq-notes>span{display:block;margin-block:2px}
.pq-window .pq-notes-warn{
  border-inline-start-color:var(--pq-warn);
  background:var(--pq-warn-soft);
  color:var(--pq-fg);
}
.pq-window [role=alert]{
  color:var(--pq-danger);
  font-weight:600;
  overflow-wrap:anywhere;
}
.pq-window p[role=alert],
.pq-window main[role=alert]{
  margin:var(--pq-sp-2) 0;
  padding:var(--pq-sp-2) var(--pq-sp-3);
  border-inline-start:2px solid var(--pq-danger);
  background:var(--pq-danger-soft);
  font-size:var(--pq-fs-sm);
}

/* Toast notifications (fixed, 4s auto-dismiss, zero layout shift) */
.pq-window .pq-toast-stack{
  position:fixed;
  top:58px;
  inset-inline-end:16px;
  z-index:var(--pq-z-toast);
  display:flex;
  flex-direction:column;
  align-items:flex-end;
  gap:var(--pq-sp-2);
  max-width:min(360px,calc(100% - 32px));
  pointer-events:none;
}
.pq-window .pq-toast{
  pointer-events:auto;
  display:flex;
  align-items:flex-start;
  gap:var(--pq-sp-2);
  padding:var(--pq-sp-2) var(--pq-sp-3);
  background:var(--pq-bg);
  color:var(--pq-fg);
  border:1px solid var(--pq-line-strong);
  border-inline-start:3px solid var(--pq-blue);
  border-radius:var(--pq-radius-sm);
  font-size:var(--pq-fs-sm);
  font-weight:500;
  line-height:1.45;
  overflow-wrap:anywhere;
}
.pq-window .pq-toast[data-tone=success]{
  border-inline-start-color:var(--pq-green);
  background:var(--pq-leaf);
  color:var(--pq-green);
}
.pq-window .pq-toast[data-tone=error]{
  border-inline-start-color:var(--pq-danger);
  background:var(--pq-danger-soft);
  color:var(--pq-danger);
}
.pq-window .pq-toast[data-tone=warn]{
  border-inline-start-color:var(--pq-warn);
  background:var(--pq-warn-soft);
  color:var(--pq-warn);
}

/* Quick launcher */
.pq-window:has(>.pq-quick){width:min(640px,94vw)}
.pq-window main.pq-quick{padding:0}
.pq-window .pq-search{
  display:flex;
  align-items:center;
  gap:var(--pq-sp-3);
  padding:var(--pq-sp-3) 18px;
  border-bottom:1px solid var(--pq-line);
  color:var(--pq-quiet);
}
.pq-window .pq-search input{
  border:0;
  outline:none;
  background:transparent;
  font-size:var(--pq-fs-lg);
  color:var(--pq-fg);
  padding:var(--pq-sp-1) 0;
}
.pq-window .pq-search input:focus-visible{outline:none}
.pq-window .pq-search:focus-within{
  color:var(--pq-blue);
  border-bottom-color:var(--pq-blue);
}
.pq-window .pq-results{margin:0;max-height:none;display:block}
.pq-window .pq-quick .pq-results{max-height:46dvh;overflow:auto;padding:var(--pq-sp-2) var(--pq-sp-3) var(--pq-sp-3)}
.pq-window .pq-results section{padding:0;border:0}
.pq-window .pq-results strong{
  display:block;
  font-size:var(--pq-fs-xs);
  font-weight:600;
  color:var(--pq-quiet);
  padding:10px 10px 4px;
}
.pq-window .pq-results button,
.pq-window .pq-steps button{
  display:flex;
  width:100%;
  justify-content:flex-start;
  align-items:center;
  gap:10px;
  padding:9px 10px;
  text-align:left;
  background:transparent;
  font-weight:400;
  border:0;
  margin:0 0 2px;
  min-height:38px;
}
.pq-window .pq-quick .pq-results button{
  font-size:var(--pq-fs-md);
  min-height:42px;
  padding-inline:12px;
  gap:var(--pq-sp-3);
}
.pq-window :is(.pq-results,.pq-steps) button span:not(.pq-index){
  flex:1;
  min-width:0;
  overflow:hidden;
  text-overflow:ellipsis;
  white-space:nowrap;
}
.pq-window :is(.pq-results,.pq-steps) button svg{color:var(--pq-quiet)}
.pq-window :is(.pq-results,.pq-steps) button small{
  margin:0;
  white-space:nowrap;
  text-align:right;
  font-variant-numeric:tabular-nums;
  color:var(--pq-quiet);
}
.pq-window .pq-results button:is([aria-pressed=true],[aria-selected=true]){
  font-weight:600;
  background:var(--pq-tint);
  color:var(--pq-blue);
}
.pq-window .pq-results button:is([aria-pressed=true],[aria-selected=true]) :is(svg,small){color:inherit}
.pq-window .pq-summary{
  display:flex;
  align-items:baseline;
  justify-content:space-between;
  gap:var(--pq-sp-1) var(--pq-sp-4);
  flex-wrap:wrap;
  padding:10px 18px;
  border-top:1px solid var(--pq-line);
  background:var(--pq-faint);
  font-size:var(--pq-fs-xs);
  color:var(--pq-quiet);
}
.pq-window .pq-summary span{flex:1 1 130px;min-width:0;overflow-wrap:anywhere}
.pq-window .pq-summary strong{
  font-weight:600;
  color:var(--pq-fg);
  font-variant-numeric:tabular-nums;
  text-align:right;
}
.pq-window .pq-admission{display:block;flex-basis:100%;line-height:1.5;font-size:var(--pq-fs-sm);overflow-wrap:anywhere;color:var(--pq-mid);font-variant-numeric:tabular-nums}
.pq-window .pq-admission[role=alert]{color:var(--pq-fg);font-weight:600}
.pq-window .pq-diagnostic{display:flex;align-items:center;gap:8px;flex-wrap:wrap;overflow-wrap:anywhere}
.pq-window .pq-diagnostic code{white-space:pre-wrap;overflow-wrap:anywhere}
.pq-window .pq-keys{margin-right:var(--pq-sp-2);color:var(--pq-quiet)}

/* Settings & Manager workspace */
.pq-window.pq-settings{
  display:flex;
  flex-direction:column;
  width:100%;
  min-width:0;
  max-width:100%;
  height:clamp(450px,68vh,740px);
  max-height:none;
  overflow:hidden;
  margin:0;
}
.pq-window main.pq-manager{padding:0}
.pq-window .pq-workspace{
  display:grid;
  grid-template-columns:minmax(190px,28%) minmax(0,1fr);
  height:clamp(320px,62dvh,650px);
  min-height:0;
}
.pq-settings main.pq-manager{flex:1}
.pq-settings .pq-workspace{height:100%}
.pq-window .pq-workspace.pq-detail{grid-template-columns:minmax(204px,34%) minmax(0,1fr)}
.pq-window .pq-side,.pq-window .pq-pane{min-width:0;overflow:auto;overscroll-behavior:contain}
.pq-window .pq-side{
  background:var(--pq-surface-side);
  border-inline-end:1px solid var(--pq-line);
  padding:var(--pq-sp-3) 10px;
  display:flex;
  flex-direction:column;
  gap:var(--pq-sp-1);
}
.pq-window .pq-side>*{flex:none}
.pq-window .pq-removal{overflow-wrap:anywhere;max-height:75dvh}
.pq-window .pq-removal p,.pq-window .pq-removal ul,.pq-window .pq-removal dl{margin:10px 0 18px}
.pq-window .pq-removal li{margin-bottom:6px}
.pq-window .pq-removal dt{font-weight:600;margin:12px 0 3px}
.pq-window .pq-removal dd{margin:0;color:var(--pq-mid);line-height:1.6}
.pq-window .pq-removal .pq-actions{justify-content:flex-end;flex-wrap:wrap}
.pq-window .pq-side>button.pq-danger{color:var(--pq-danger);background:none}
.pq-window .pq-side>input{
  font-size:var(--pq-fs-sm);
  background:var(--pq-bg);
  border:1px solid var(--pq-line);
  height:36px;
  padding-inline:10px;
  margin-bottom:var(--pq-sp-1);
}
.pq-window .pq-side>.pq-results,.pq-window .pq-side>.pq-steps{
  flex:1 0 auto;
  padding:var(--pq-sp-1) 0;
  margin:0;
}
.pq-window .pq-side>.pq-results section{margin-bottom:var(--pq-sp-2)}
.pq-window .pq-side>.pq-results button{font-size:var(--pq-fs-sm);padding:7px 8px;gap:7px;min-height:36px}
.pq-window .pq-side>strong{
  padding:var(--pq-sp-1) var(--pq-sp-2);
  font-size:var(--pq-fs-sm);
  overflow-wrap:anywhere;
}
.pq-window .pq-side>button{
  justify-content:flex-start;
  text-align:left;
  background:transparent;
  font-size:var(--pq-fs-sm);
  padding:6px var(--pq-sp-2);
}
.pq-window .pq-side>.pq-create{
  margin-top:var(--pq-sp-2);
  padding-top:10px;
  border-top:1px solid var(--pq-line);
  border-radius:0;
  color:var(--pq-blue);
  background:transparent;
}
.pq-window .pq-side>.pq-create:not(:disabled):hover{
  background:var(--pq-tint);
  border-radius:var(--pq-radius-sm);
}
.pq-window .pq-pane{padding:18px 22px}
.pq-window .pq-title{
  display:flex;
  align-items:baseline;
  justify-content:space-between;
  gap:var(--pq-sp-2);
  flex-wrap:wrap;
  margin-bottom:var(--pq-sp-3);
  padding-bottom:var(--pq-sp-2);
  border-bottom:1px solid var(--pq-line);
}
.pq-window .pq-title input{
  font-size:var(--pq-fs-lg);
  font-weight:700;
  background:transparent;
  flex:1 0 120px;
  padding:2px 4px;
  max-width:100%;
}
.pq-window .pq-title .pq-pin{
  color:var(--pq-blue);
  background:var(--pq-tint-soft);
  font-size:var(--pq-fs-xs);
  min-height:28px;
  padding:4px 10px;
}
.pq-window .pq-detail .pq-title strong{
  font-size:var(--pq-fs-xs);
  font-weight:600;
  color:var(--pq-green);
  white-space:nowrap;
  font-variant-numeric:tabular-nums;
}

/* Step list */
.pq-window .pq-steps{display:block;padding:0;margin-bottom:var(--pq-sp-2)}
.pq-window .pq-steps .pq-step{
  min-height:40px;
  height:auto;
  font-size:var(--pq-fs-md);
  color:var(--pq-mid);
  border-bottom:1px solid color-mix(in srgb,var(--pq-line) 60%,transparent);
  border-radius:0;
}
.pq-window .pq-steps .pq-step:last-child{border-bottom:0}
.pq-window .pq-steps .pq-step:not(:disabled):hover{
  background:var(--pq-faint);
  border-radius:var(--pq-radius-sm);
}
.pq-window .pq-index{
  font:600 var(--pq-fs-xs)/calc(var(--pq-fs-md) * var(--pq-lh)) var(--pq-font);
  font-variant-numeric:tabular-nums;
  text-align:right;
  color:var(--pq-quiet);
  width:20px;
  flex:none;
}
.pq-window .pq-side .pq-steps{border:0;padding:0}
.pq-window .pq-side .pq-step{padding:7px 8px;gap:7px;font-size:var(--pq-fs-sm)}
.pq-window .pq-detail .pq-steps button[aria-pressed=true]{
  background:var(--pq-leaf);
  color:var(--pq-green);
  border-radius:var(--pq-radius-sm);
  border-bottom-color:transparent;
}
.pq-window .pq-detail .pq-steps button[aria-pressed=true] .pq-index{color:var(--pq-green)}
.pq-window .pq-detail .pq-link{color:var(--pq-green)}
.pq-window .pq-detail .pq-link:not(:disabled):hover{background:var(--pq-leaf)}
.pq-window .pq-steps .pq-step[data-expanded=true]{
  align-items:flex-start;
  padding-block:9px;
}
.pq-window .pq-steps .pq-step[data-expanded=true] svg{margin-top:2px}
.pq-window .pq-steps .pq-step[data-expanded=true] small{line-height:calc(var(--pq-fs-sm) * var(--pq-lh))}
.pq-window .pq-steps .pq-step[data-expanded=true] span.pq-caption{
  white-space:normal;
  overflow-wrap:anywhere;
}
.pq-window .pq-caption em{
  display:-webkit-box;
  -webkit-box-orient:vertical;
  -webkit-line-clamp:2;
  overflow:hidden;
  font-style:normal;
  font-size:var(--pq-fs-xs);
  font-weight:400;
  line-height:1.5;
  margin-top:3px;
  color:var(--pq-quiet);
}
.pq-window .pq-caption em:has(bdi){display:block;white-space:nowrap;text-overflow:ellipsis}
.pq-window .pq-caption bdi{display:inline}

/* Row inspector */
.pq-window .pq-inspect{
  display:flex;
  flex-direction:column;
  gap:var(--pq-sp-3);
  padding:var(--pq-sp-1) 0;
}
.pq-window .pq-inspect-source{
  order:-3;
  display:flex;
  align-items:center;
  justify-content:space-between;
  gap:var(--pq-sp-2);
  flex-wrap:wrap;
}
.pq-window .pq-inspect-source>button:first-child{
  justify-content:flex-start;
  text-align:left;
  flex:1;
  min-width:110px;
  max-width:100%;
  overflow-wrap:anywhere;
  background:var(--pq-faint);
}
.pq-window .pq-row-notes{
  order:-2;
  display:flex;
  flex-direction:column;
  gap:3px;
  padding:var(--pq-sp-2) var(--pq-sp-3);
  border-inline-start:2px solid var(--pq-line-strong);
  background:var(--pq-faint);
}
.pq-window .pq-row-notes>small{
  display:block;
  margin:0;
  font-size:var(--pq-fs-xs);
  line-height:1.5;
  color:var(--pq-mid);
}
.pq-window .pq-inspect>textarea{
  order:-1;
  line-height:1.62;
  background:var(--pq-faint);
  padding:var(--pq-sp-3);
  min-height:140px;
  margin:0;
}
.pq-window .pq-inspect-controls{
  display:flex;
  flex-direction:column;
  gap:var(--pq-sp-3);
}
.pq-window .pq-inspect-flags{
  display:flex;
  align-items:center;
  justify-content:flex-start;
  flex-wrap:wrap;
  gap:var(--pq-sp-2) 14px;
  font-size:var(--pq-fs-sm);
}
.pq-window .pq-inspect-flags label{
  display:inline-flex;
  align-items:center;
  gap:6px;
  cursor:pointer;
}
.pq-window .pq-inspect-flags input[type=number]{
  width:58px;
  padding:4px 8px;
  text-align:right;
  font-variant-numeric:tabular-nums;
}
.pq-window .pq-inspect-actions{
  display:flex;
  align-items:center;
  justify-content:flex-start;
  flex-wrap:wrap;
  gap:6px;
  padding-top:var(--pq-sp-2);
  border-top:1px solid var(--pq-line);
}

/* Gates & Tools sections */
.pq-window :is(.pq-gates,.pq-tools,.pq-impact,.pq-remaining,.pq-current,.pq-pending,.pq-import-sources){
  margin-top:var(--pq-sp-5);
  padding:var(--pq-sp-4) 0 0;
  border-top:1px solid var(--pq-line);
}
.pq-window :is(.pq-tools,.pq-gates,.pq-impact,.pq-import-sources)>strong{
  display:block;
  margin-bottom:var(--pq-sp-1);
  font-size:var(--pq-fs-md);
  color:var(--pq-fg);
}
.pq-window .pq-gates p,.pq-window .pq-tools p{
  font-size:var(--pq-fs-xs);
  margin:2px 0 var(--pq-sp-2);
  color:var(--pq-quiet);
}
.pq-window .pq-gate{
  display:grid;
  grid-template-columns:minmax(90px,1fr) minmax(120px,2fr) auto;
  align-items:center;
  margin-block:var(--pq-sp-2);
  gap:var(--pq-sp-2);
}
.pq-window .pq-gate select{width:100%;margin:0}
.pq-window .pq-gates>button,.pq-window .pq-tools>div{margin-top:var(--pq-sp-2)}
.pq-window .pq-gates>button{color:var(--pq-blue);background:var(--pq-tint-soft)}
.pq-window .pq-tools>div{
  display:flex;
  align-items:center;
  justify-content:flex-start;
  flex-wrap:wrap;
  gap:var(--pq-sp-2);
}
.pq-window .pq-pane>.pq-link{margin-top:var(--pq-sp-1);padding-inline:var(--pq-sp-2)}

/* Source editor & Impact */
.pq-window .pq-source,
.pq-window .pq-preview,
.pq-window .pq-restore,
.pq-window .pq-fill{padding:18px 22px 24px}
.pq-window .pq-source-header{
  display:flex;
  align-items:center;
  justify-content:space-between;
  gap:var(--pq-sp-2);
  margin-bottom:var(--pq-sp-3);
}
.pq-window .pq-source>input{margin-top:0;font-weight:600}
.pq-window .pq-source>textarea{margin-top:var(--pq-sp-2)}
.pq-window .pq-source>.pq-impact{margin:var(--pq-sp-5) 0}
.pq-window .pq-source-actions{
  display:flex;
  align-items:center;
  justify-content:flex-start;
  flex-wrap:wrap;
  gap:var(--pq-sp-2);
  padding-top:var(--pq-sp-3);
  border-top:1px solid var(--pq-line);
}
.pq-window .pq-impact{font-size:var(--pq-fs-sm);overflow-wrap:anywhere}
.pq-window .pq-impact>small{display:block;margin:2px 0 var(--pq-sp-2);color:var(--pq-quiet)}
.pq-window .pq-impact article{
  display:grid;
  grid-template-columns:minmax(0,1fr) auto;
  align-items:baseline;
  gap:2px var(--pq-sp-3);
  padding:var(--pq-sp-2) 0;
  border-top:1px solid color-mix(in srgb,var(--pq-line) 70%,transparent);
}
.pq-window .pq-impact>strong{
  display:block;
  text-align:left;
  color:var(--pq-fg);
  font-weight:650;
}
.pq-window .pq-impact article strong{
  color:var(--pq-fg);
  font-weight:600;
  text-align:right;
  font-variant-numeric:tabular-nums;
}
.pq-window .pq-impact article small{
  grid-column:1/-1;
  margin:0;
  color:var(--pq-quiet);
  font-variant-numeric:tabular-nums;
}
.pq-window .pq-impact b{font-weight:600;color:var(--pq-green)}
.pq-window .pq-impact>div{
  display:flex;
  align-items:center;
  justify-content:flex-start;
  gap:var(--pq-sp-2);
  margin-top:var(--pq-sp-2);
  font-variant-numeric:tabular-nums;
}

/* Preview & Fill */
.pq-window .pq-preview>section{
  padding:var(--pq-sp-4) 0 0;
  margin-top:var(--pq-sp-4);
  border-top:1px solid var(--pq-line);
  overflow-wrap:anywhere;
}
.pq-window .pq-preview>small{display:block;margin:var(--pq-sp-1) 0}
.pq-window .pq-preview textarea{
  display:block;
  padding:10px var(--pq-sp-3);
  field-sizing:content;
  height:auto;
  min-height:4.25em;
  max-width:100%;
  font-weight:400;
}
.pq-window .pq-preview label{
  display:inline-flex;
  align-items:center;
  gap:6px;
  width:fit-content;
  color:var(--pq-mid);
  font-size:var(--pq-fs-sm);
  cursor:pointer;
}
.pq-window .pq-fill label{display:block;overflow-wrap:anywhere;margin-block:var(--pq-sp-3)}
.pq-window .pq-fill textarea{display:block;width:100%;margin-top:var(--pq-sp-1);resize:vertical;max-width:100%;font-weight:400}
.pq-window .pq-source textarea{max-width:100%;font-weight:400}
dialog.pq-window:has(>.pq-preview,>.pq-source,>.pq-fill,>.pq-restore){width:min(690px,94vw)}
.pq-settings :is(.pq-preview,.pq-source,.pq-fill){width:min(100%,740px)}

/* History & Run Comparison */
.pq-window .pq-picker.pq-history{
  width:min(620px,94vw);
  box-sizing:border-box;
  max-height:85dvh;
  overflow:auto;
}
.pq-window .pq-history-header{
  display:flex;
  align-items:center;
  justify-content:space-between;
  gap:var(--pq-sp-2);
  padding-bottom:var(--pq-sp-2);
  border-bottom:1px solid var(--pq-line);
}
.pq-window .pq-history>small{display:block;margin:var(--pq-sp-1) 0 var(--pq-sp-2)}
.pq-window .pq-history-actions{
  display:flex;
  align-items:center;
  justify-content:space-between;
  gap:var(--pq-sp-2);
  margin:var(--pq-sp-2) 0 var(--pq-sp-3);
}
.pq-window .pq-history-actions label{
  display:inline-flex;
  align-items:center;
  gap:6px;
  cursor:pointer;
}
.pq-window .pq-history .pq-run-compare{
  padding:var(--pq-sp-3) 0;
  margin:var(--pq-sp-2) 0 var(--pq-sp-3);
  border-top:1px solid var(--pq-line);
  border-bottom:1px solid var(--pq-line);
}
.pq-window .pq-run-compare-head{
  display:flex;
  align-items:center;
  justify-content:space-between;
  gap:var(--pq-sp-2);
  margin-bottom:var(--pq-sp-1);
}
.pq-window .pq-run-compare>small{display:block;margin:0 0 var(--pq-sp-2)}
.pq-window .pq-run-compare label{
  display:flex;
  align-items:center;
  gap:10px;
  font-weight:600;
  font-size:var(--pq-fs-sm);
}
.pq-window .pq-run-compare select{margin:3px 0}
.pq-run-compare table{
  width:100%;
  table-layout:fixed;
  border-collapse:collapse;
  font-size:var(--pq-fs-sm);
  font-variant-numeric:tabular-nums;
  margin:var(--pq-sp-3) 0 var(--pq-sp-4);
}
.pq-run-compare caption{
  text-align:left;
  font-weight:650;
  margin:var(--pq-sp-1) 0 var(--pq-sp-2);
}
.pq-run-compare thead th{
  border-bottom:1px solid var(--pq-line-strong);
  font-weight:600;
  font-size:var(--pq-fs-xs);
  color:var(--pq-quiet);
  vertical-align:bottom;
}
.pq-run-compare :is(td,th){
  text-align:right;
  padding:6px 8px;
  overflow-wrap:anywhere;
  border:0;
  vertical-align:baseline;
}
.pq-run-compare th:first-child{text-align:left;width:34%}
.pq-run-compare tbody tr:nth-child(odd){background:var(--pq-faint)}
.pq-run-compare tr>:last-child{
  color:var(--pq-blue);
  background:var(--pq-tint-soft);
  font-weight:600;
}
.pq-run-compare thead tr>:last-child{color:var(--pq-blue)}
.pq-window .pq-totals tbody th{font-weight:400;color:var(--pq-mid)}
.pq-window .pq-step-comparison th:first-child{width:11%;text-align:right;padding-right:10px}
.pq-window .pq-step-comparison tbody th[scope=row]{
  vertical-align:top;
  text-align:right;
  padding-right:10px;
  font-weight:500;
  color:var(--pq-quiet);
}
.pq-window .pq-step-comparison :is(td,th):nth-child(2),
.pq-window .pq-step-comparison :is(td,th):nth-child(3){text-align:left}
.pq-window .pq-step-comparison :last-child:is(th,td){width:22%;vertical-align:top}
.pq-window .pq-step-comparison td{vertical-align:top}
.pq-window .pq-step-cell{
  display:flex;
  flex-direction:column;
  gap:2px;
}
.pq-window .pq-step-cell small{
  display:block;
  margin:0;
  text-align:right;
  font-variant-numeric:tabular-nums;
  color:var(--pq-quiet);
}
.pq-window .pq-history details{
  padding:var(--pq-sp-2) 0;
  border-bottom:1px solid color-mix(in srgb,var(--pq-line) 70%,transparent);
  overflow-wrap:anywhere;
}
.pq-window .pq-history details:last-of-type{border-bottom:0}
.pq-window summary{cursor:pointer;font-size:var(--pq-fs-sm);font-variant-numeric:tabular-nums}
.pq-window .pq-history details[open] ol{
  margin:var(--pq-sp-2) 0 var(--pq-sp-1);
  padding:0;
  color:var(--pq-mid);
  list-style:none;
}
.pq-window .pq-history-step{
  display:grid;
  grid-template-columns:24px minmax(0,1fr) auto;
  align-items:baseline;
  gap:var(--pq-sp-2);
  padding:3px 0;
  margin:0;
  font-size:var(--pq-fs-xs);
  border-top:1px solid color-mix(in srgb,var(--pq-line) 50%,transparent);
}
.pq-window .pq-history-step:first-child{border-top:0}
.pq-window .pq-history-step .pq-index{width:24px;line-height:1.5}
.pq-window .pq-history-step-ms{
  text-align:right;
  font-variant-numeric:tabular-nums;
  color:var(--pq-quiet);
  white-space:nowrap;
}

/* Live run Controls */
.pq-window .pq-run{
  padding:var(--pq-sp-4) 22px;
  border-bottom:1px solid var(--pq-line);
}
.pq-window:has(.pq-run[data-live=true])>.pq-run{max-height:72dvh;border-bottom:0}
.pq-window:has(.pq-run[data-live=true])>:is(main,footer,small){display:none}
.pq-window .pq-append select{display:block;width:100%}
.pq-window .pq-append ol{max-height:30vh;overflow:auto;white-space:pre-wrap}
.pq-window .pq-append .pq-actions{margin-top:16px}
.pq-window .pq-batches{margin:12px 0 18px}
.pq-window .pq-batch{display:flex;align-items:center;gap:6px;margin:4px 0}
.pq-window .pq-batch b{flex:1;overflow-wrap:anywhere;font-size:var(--pq-fs-sm)}
.pq-window .pq-batch button{padding:4px 8px}
.pq-window .pq-run progress{height:6px;margin:var(--pq-sp-2) 0}
.pq-window .pq-run-meta{
  display:flex;
  align-items:baseline;
  justify-content:space-between;
  gap:var(--pq-sp-2) var(--pq-sp-4);
  flex-wrap:wrap;
  font-size:var(--pq-fs-sm);
  color:var(--pq-mid);
  font-variant-numeric:tabular-nums;
}
.pq-window .pq-run-meta b{color:var(--pq-warn)}
.pq-window .pq-run>small{display:block;margin:var(--pq-sp-1) 0}
.pq-window .pq-run textarea{padding:10px}
.pq-window .pq-run .pq-run-actions{
  display:flex;
  align-items:center;
  justify-content:flex-start;
  flex-wrap:wrap;
  gap:var(--pq-sp-2);
  margin:var(--pq-sp-3) 0 var(--pq-sp-2);
}
.pq-window .pq-current p,
.pq-window .pq-pending p,
.pq-window .pq-recovery-text,
.pq-window .pq-import-sources p{color:var(--pq-fg);white-space:pre-wrap}
.pq-window .pq-current strong{display:block;font-size:var(--pq-fs-xs);color:var(--pq-quiet);margin-bottom:var(--pq-sp-1)}
.pq-window .pq-pending>article{
  margin-top:var(--pq-sp-3);
  padding-top:var(--pq-sp-3);
  border-top:1px solid color-mix(in srgb,var(--pq-line) 75%,transparent);
}
.pq-window .pq-pending article strong{font-size:var(--pq-fs-xs);color:var(--pq-quiet)}
.pq-window .pq-pending article p{margin:var(--pq-sp-1) 0 var(--pq-sp-2)}
.pq-window .pq-pending article>div{
  display:flex;
  align-items:center;
  justify-content:flex-start;
  flex-wrap:wrap;
  gap:6px;
  font-size:var(--pq-fs-xs);
}
.pq-window .pq-pending article>div label{
  display:inline-flex;
  align-items:center;
  gap:6px;
  margin-right:var(--pq-sp-2);
  cursor:pointer;
}
.pq-window .pq-pending article>div button{margin:0;min-height:28px;padding:3px 9px;font-size:var(--pq-fs-xs)}
.pq-window .pq-run :is(.pq-current,.pq-pending){overflow-wrap:anywhere}
.pq-window .pq-run>small:empty{display:none}
.pq-window .pq-run-draft-actions{
  display:flex;
  align-items:center;
  justify-content:flex-start;
  gap:var(--pq-sp-2);
  margin-bottom:var(--pq-sp-1);
}

/* Conflicts & merge comparison */
.pq-window .pq-conflicts{padding:18px 22px 24px}
.pq-window .pq-conflicts>section{
  padding:var(--pq-sp-4) 0 0;
  margin-top:var(--pq-sp-4);
  border-top:1px solid var(--pq-line);
}
.pq-window .pq-conflicts>section>b{display:block;font-size:var(--pq-fs-md);margin-bottom:var(--pq-sp-2)}
.pq-window .pq-conflict-mark{color:var(--pq-danger)}
.pq-window .pq-combined{
  margin:var(--pq-sp-2) 0 var(--pq-sp-3);
  padding:var(--pq-sp-3);
  border-inline-start:3px solid var(--pq-green);
  background:var(--pq-leaf);
  overflow-wrap:anywhere;
}
.pq-window .pq-combined p{font-size:var(--pq-fs-xs);color:var(--pq-mid);margin:var(--pq-sp-1) 0}
.pq-window .pq-combined button[aria-pressed=true]{background:var(--pq-green);color:var(--pq-bg)}
.pq-window .pq-combined strong{display:block;margin-top:var(--pq-sp-2);font-size:var(--pq-fs-xs);color:var(--pq-green)}
.pq-window .pq-compare{
  display:grid;
  grid-template-columns:repeat(auto-fit,minmax(min(225px,100%),1fr));
  gap:var(--pq-sp-4);
  align-items:start;
  margin-top:var(--pq-sp-3);
}
.pq-window .pq-compare>div{
  display:block;
  min-width:0;
  overflow-wrap:anywhere;
}
.pq-window .pq-compare>div+div{
  border-inline-start:1px solid var(--pq-line);
  padding-inline-start:var(--pq-sp-4);
}
.pq-window .pq-compare button[aria-pressed=true]{
  background:var(--pq-tint);
  color:var(--pq-blue);
  font-weight:600;
}
.pq-window .pq-compare pre,.pq-window .pq-combined pre{
  margin:var(--pq-sp-2) 0 0;
  line-height:1.6;
  padding:0;
  background:transparent;
  max-height:none;
  white-space:pre-wrap;
  font:inherit;
  font-size:var(--pq-fs-sm);
}

/* Restore / Recovery */
.pq-window .pq-restore{overflow-wrap:anywhere}
.pq-window .pq-restore fieldset{min-width:0;border:0;padding:var(--pq-sp-4) 0 0;margin:var(--pq-sp-4) 0 0;border-top:1px solid var(--pq-line)}
.pq-window .pq-restore fieldset>strong{display:block;margin-bottom:var(--pq-sp-2)}
.pq-window .pq-restore-status{
  margin:var(--pq-sp-2) 0;
  padding:var(--pq-sp-2) var(--pq-sp-3);
  border-inline-start:2px solid var(--pq-warn);
  background:var(--pq-warn-soft);
  color:var(--pq-fg);
}
.pq-window .pq-recovery-target{
  margin-top:var(--pq-sp-4);
  padding-top:var(--pq-sp-3);
  border-top:1px solid var(--pq-line);
}
.pq-window .pq-recovery-target strong{display:block;color:var(--pq-blue)}
.pq-window .pq-recovery-target small{display:block;margin:4px 0}
.pq-window .pq-recovery-text{white-space:pre-wrap;margin:var(--pq-sp-2) 0}
.pq-window .pq-restore .pq-recovery-option{
  display:grid;
  grid-template-columns:minmax(150px,34%) 1fr;
  align-items:baseline;
  gap:var(--pq-sp-3);
  margin:var(--pq-sp-2) 0;
  padding-bottom:var(--pq-sp-2);
  border-bottom:1px solid color-mix(in srgb,var(--pq-line) 70%,transparent);
}
.pq-window .pq-recovery-option span{
  font-size:var(--pq-fs-sm);
  color:var(--pq-quiet);
  font-variant-numeric:tabular-nums;
}
.pq-window .pq-restore-actions{
  display:flex;
  align-items:center;
  justify-content:flex-start;
  flex-wrap:wrap;
  gap:var(--pq-sp-2);
  margin-top:var(--pq-sp-3);
}
.pq-window .pq-remaining ol{margin-top:var(--pq-sp-2)}

/* Transfer dialog & ImportReview & Parts */
.pq-window .pq-transfer{
  width:min(560px,94vw);
  padding:var(--pq-sp-5);
  max-height:85dvh;
  overflow:auto;
}
.pq-window .pq-transfer-header{
  display:flex;
  align-items:center;
  justify-content:space-between;
  gap:var(--pq-sp-2);
  padding-bottom:var(--pq-sp-3);
  border-bottom:1px solid var(--pq-line);
}
.pq-window .pq-transfer section{
  padding:var(--pq-sp-4) 0;
  margin:0;
  border-bottom:1px solid var(--pq-line);
}
.pq-window .pq-transfer section:last-of-type{border-bottom:0}
.pq-window .pq-transfer-row{
  display:flex;
  align-items:center;
  justify-content:flex-start;
  flex-wrap:wrap;
  gap:var(--pq-sp-2);
  margin-top:var(--pq-sp-2);
}
.pq-window .pq-transfer section:last-of-type .pq-transfer-row{
  display:grid;
  grid-template-columns:auto 1fr;
  align-items:baseline;
  gap:var(--pq-sp-2) 14px;
}
.pq-window .pq-transfer-row small{margin:0;font-variant-numeric:tabular-nums}
.pq-window .pq-transfer button{overflow-wrap:anywhere;height:auto;white-space:normal}
.pq-window .pq-transfer-footer{
  display:flex;
  align-items:center;
  justify-content:flex-start;
  flex-wrap:wrap;
  gap:var(--pq-sp-2);
  background:var(--pq-surface-bar);
  border-top:1px solid var(--pq-line);
  margin:var(--pq-sp-2) calc(var(--pq-sp-5) * -1) calc(var(--pq-sp-5) * -1);
  padding:var(--pq-sp-3) var(--pq-sp-5);
}
.pq-window .pq-import-review{padding:18px 22px 24px}
.pq-window .pq-import-conflicts{
  padding:var(--pq-sp-2) var(--pq-sp-3);
  margin:var(--pq-sp-2) 0 var(--pq-sp-3);
  border-inline-start:2px solid var(--pq-warn);
  background:var(--pq-warn-soft);
}
.pq-window .pq-import-conflicts>strong{display:block;font-size:var(--pq-fs-sm);margin-bottom:var(--pq-sp-1)}
.pq-window .pq-import-conflicts p{
  margin:2px 0;
  font-size:var(--pq-fs-xs);
  color:var(--pq-mid);
}
.pq-window .pq-import-tabs{
  display:flex;
  flex-wrap:wrap;
  gap:var(--pq-sp-1);
  border-bottom:1px solid var(--pq-line);
  margin:var(--pq-sp-3) 0;
  padding:0;
}
.pq-window .pq-import-tabs button{
  background:transparent;
  color:var(--pq-quiet);
  border-radius:var(--pq-radius-sm) var(--pq-radius-sm) 0 0;
  border-bottom:2px solid transparent;
  margin:0 0 -1px;
  padding:6px 10px;
}
.pq-window .pq-import-tabs button:not(:disabled):hover{
  background:var(--pq-faint);
  color:var(--pq-fg);
}
.pq-window .pq-import-tabs button[aria-pressed=true]{
  color:var(--pq-blue);
  font-weight:650;
  background:var(--pq-tint-soft);
  border-bottom-color:var(--pq-blue);
}
.pq-window .pq-import-sources article{
  padding:var(--pq-sp-3) 0 0;
  margin-top:var(--pq-sp-3);
  border-top:1px solid color-mix(in srgb,var(--pq-line) 70%,transparent);
  overflow-wrap:anywhere;
}
.pq-window .pq-import-sources article:first-of-type{border-top:0;margin-top:var(--pq-sp-2);padding-top:0}
.pq-window .pq-parts-row{
  display:flex;
  align-items:center;
  justify-content:flex-start;
  gap:6px;
  padding:var(--pq-sp-2) 0;
  border-bottom:1px solid color-mix(in srgb,var(--pq-line) 70%,transparent);
}
.pq-window .pq-parts-row select{margin:0;flex:1}
.pq-window .pq-parts-row button{min-height:32px;padding:4px 9px}

/* Undo / redo group */
.pq-window .pq-undo{display:inline-flex;gap:2px}
.pq-window .pq-undo button{
  padding:5px 7px;
  color:var(--pq-blue);
  background:transparent;
}
.pq-window .pq-undo button:not(:disabled):hover{background:var(--pq-tint)}
.pq-window .pq-undo button:disabled{color:var(--pq-quiet);background:transparent}

/* Responsive */
@container (max-width:660px){
  .pq-window .pq-pane{padding:14px}
  .pq-window .pq-side{padding:10px 8px}
  .pq-window .pq-side .pq-step{gap:6px;padding:5px 4px}
  .pq-window .pq-side .pq-step svg{display:none}
  .pq-window .pq-workspace,
  .pq-window .pq-workspace.pq-detail{grid-template-columns:172px minmax(0,1fr)}
  .pq-window .pq-title input{font-size:var(--pq-fs-lg)}
  .pq-window .pq-title .pq-pin{padding:4px 8px}
  .pq-window .pq-inspect textarea{min-height:130px}
  .pq-window .pq-inspect-flags{gap:6px 10px;font-size:var(--pq-fs-xs)}
  .pq-window .pq-actions>small{max-width:50%}
  .pq-window .pq-gate{grid-template-columns:minmax(0,1fr) auto}
  .pq-window .pq-gate select{grid-row:2;grid-column:1/-1}
}
@container (max-width:475px){
  .pq-window .pq-workspace,
  .pq-window .pq-workspace.pq-detail{
    grid-template-columns:100%;
    grid-template-rows:auto 1fr;
  }
  .pq-window .pq-side{
    max-height:165px;
    border-inline-end:0;
    border-bottom:1px solid var(--pq-line);
  }
  .pq-window .pq-side>.pq-results,
  .pq-window .pq-side>.pq-steps{flex:auto;min-height:76px;overflow:auto}
  .pq-window .pq-pane{padding:var(--pq-sp-3)}
  .pq-window .pq-compare>div+div{
    border-inline-start:0;
    padding-inline-start:0;
    border-top:1px solid var(--pq-line);
    padding-top:var(--pq-sp-3);
  }
}
@media(max-width:600px){
  .pq-window .pq-keys{display:none}
  .pq-window .pq-actions{gap:4px}
  .pq-window .pq-actions button{padding:5px 8px}
}
@media(max-width:520px){
  .pq-window>header{padding:var(--pq-sp-2) 10px;gap:4px}
  .pq-window>header>strong{font-size:var(--pq-fs-md)}
  .pq-window>header>button,.pq-window select.pq-language{padding:4px 7px}
  .pq-window>footer{padding:10px var(--pq-sp-3)}
  .pq-window .pq-totals :is(th,td){padding:5px 4px}
  .pq-window .pq-run{padding:var(--pq-sp-3)}
  .pq-window :is(.pq-source,.pq-preview,.pq-restore,.pq-fill,.pq-conflicts,.pq-import-review){padding:var(--pq-sp-3) 14px}
  .pq-window .pq-restore .pq-recovery-option,
  .pq-window .pq-transfer section:last-of-type .pq-transfer-row{grid-template-columns:1fr;gap:4px}
  .pq-window .pq-transfer section:last-of-type small{margin-bottom:6px}
  .pq-window .pq-run-compare :is(th,td){font-size:var(--pq-fs-xs)}
}
`;

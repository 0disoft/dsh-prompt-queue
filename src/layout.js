import icon from "../icon.svg";
export const layout = `
.pq-window{
  --pq-line:color-mix(in srgb,CanvasText 13%,Canvas);
  --pq-faint:color-mix(in srgb,CanvasText 5%,Canvas);
  --pq-quiet:color-mix(in srgb,CanvasText 68%,Canvas);
  --pq-blue:light-dark(#2452bb,#a2bfff);
  --pq-tint:light-dark(#e9f0ff,#23324e);
  --pq-green:light-dark(#05694f,#78dfc1);
  --pq-leaf:light-dark(#def6ef,#163b33);
  width:min(870px,95vw);font:14px/1.52 "Noto Sans KR",system-ui,sans-serif;letter-spacing:-.2px;
  border:1px solid var(--pq-line);max-height:90dvh;box-sizing:border-box
}
.pq-window *{box-sizing:border-box}
.pq-window button{font-size:13px;display:inline-flex;align-items:center;justify-content:center;gap:6px;min-height:34px;border-color:var(--pq-line);font-weight:500}
.pq-window button svg,.pq-window svg{flex:none}
.pq-window :is(input,textarea,select){border-color:var(--pq-line);min-width:0}
.pq-window button:focus-visible,.pq-window input:focus-visible,.pq-window summary:focus-visible{outline:2px solid var(--pq-blue);outline-offset:1px}
.pq-window small{font-size:12px;color:var(--pq-quiet);margin:0}
.pq-window>header{padding:12px 18px;gap:7px;justify-content:flex-start;border-color:var(--pq-line)}
.pq-window>header strong{margin-right:auto;font-size:16px;display:flex;align-items:center;gap:10px}
.pq-window>header strong:before{content:"";width:25px;height:25px;background-image:url("data:image/svg+xml,${encodeURIComponent(icon)}");background-size:contain}
.pq-window>header>button,.pq-window select.pq-language{border:0;background:transparent;font-size:12px;color:var(--pq-quiet);margin:0;min-height:30px;padding:4px 8px}
.pq-window>header>button:hover{background:var(--pq-faint)}
.pq-window>main{min-height:0;overflow:auto;overscroll-behavior:contain}
.pq-window>footer{border-color:var(--pq-line);padding:12px 18px}
.pq-window .pq-actions{display:flex;gap:8px;align-items:center;justify-content:flex-end}
.pq-window .pq-actions>.pq-link:first-child,.pq-window .pq-actions>small:first-child{margin-right:auto}
.pq-window button.start{padding:8px 16px;background:light-dark(#2457c8,#4375eb);border:0;color:#fff;font-weight:600}
.pq-window button.start:hover{background:#305fd2}
.pq-window .pq-link{color:var(--pq-blue);border-color:transparent}
.pq-window .pq-readout{margin-bottom:9px;font-size:12px;color:var(--pq-quiet)}
.pq-window .pq-readout small{max-width:100%;overflow-x:auto;white-space:nowrap}
.pq-window [role=status]:is(small){padding:3px 0 9px}
.pq-window>small[role=status]{padding:0 22px 12px}
.pq-window .pq-target{overflow:hidden;white-space:nowrap;text-overflow:ellipsis}
.pq-window:has(>.pq-quick){width:min(640px,94vw)}
.pq-window main.pq-quick{padding:0}
.pq-window .pq-search{display:flex;align-items:center;gap:12px;padding:14px 22px;border-bottom:1px solid var(--pq-line);color:var(--pq-quiet)}
.pq-window .pq-search input{border:0;outline:none;font-size:16px;color:CanvasText;padding:4px 0}
.pq-window .pq-search:focus-within{box-shadow:inset 0 -2px var(--pq-blue)}
.pq-window .pq-results{margin:0;max-height:none}
.pq-window .pq-quick .pq-results{max-height:46dvh;overflow:auto;padding:0 12px 12px}
.pq-window .pq-results section{padding:0;border:0}
.pq-window .pq-results strong{display:block;font-size:12px;font-weight:500;color:var(--pq-quiet);padding:13px 10px 7px}
.pq-window .pq-results button,.pq-window .pq-steps button{display:flex;width:100%;justify-content:flex-start;gap:10px;padding:10px 11px;text-align:left;border:0;margin:0 0 2px;min-height:41px}
.pq-window .pq-quick .pq-results button{font-size:15px;min-height:48px;padding-inline:14px;gap:14px}
.pq-window :is(.pq-results,.pq-steps) button span:not(.pq-index){flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.pq-window :is(.pq-results,.pq-steps) button svg{color:var(--pq-quiet)}
.pq-window :is(.pq-results,.pq-steps) button small{white-space:nowrap}
.pq-window .pq-results button:is([aria-pressed=true],[aria-selected=true]){background:var(--pq-tint);color:var(--pq-blue)}
.pq-window .pq-results button:is([aria-pressed=true],[aria-selected=true]) :is(svg,small){color:inherit}
.pq-window .pq-summary{display:flex;align-items:center;justify-content:space-between;gap:4px 14px;flex-wrap:wrap;padding:10px 22px;background:var(--pq-faint);font-size:12px;color:var(--pq-quiet)}
.pq-window .pq-summary span{flex:1 1 130px;min-width:0;white-space:nowrap;text-overflow:ellipsis;overflow:hidden}
.pq-window .pq-summary strong{font-weight:500;color:CanvasText}
.pq-window .pq-keys{margin-right:8px}
.pq-window.pq-settings{display:flex;flex-direction:column;width:100%;min-width:0;max-width:100%;height:clamp(450px,68vh,740px);max-height:none;overflow:hidden;box-shadow:none;margin:0;container-type:inline-size}
.pq-window main.pq-manager{padding:0;container-type:inline-size}
.pq-window .pq-workspace{display:grid;grid-template-columns:minmax(185px,28%) minmax(0,1fr);height:clamp(320px,56dvh,585px);min-height:0}
.pq-settings main.pq-manager{flex:1}
.pq-settings .pq-workspace{height:100%}
.pq-window .pq-workspace.pq-detail{grid-template-columns:minmax(194px,34%) minmax(0,1fr)}
.pq-window .pq-side,.pq-window .pq-pane{min-width:0;overflow:auto;overscroll-behavior:contain}
.pq-window .pq-side{background:color-mix(in srgb,CanvasText 2%,Canvas);padding:16px 12px;border-right:1px solid var(--pq-line);display:flex;flex-direction:column;gap:7px}
.pq-window .pq-side>*{flex:none}
.pq-window .pq-side>input{font-size:13px;background:var(--pq-faint);height:37px}
.pq-window .pq-side>.pq-results,.pq-window .pq-side>.pq-steps{flex:1 0 auto;padding:4px 0}
.pq-window .pq-side>.pq-results section{margin-bottom:7px}
.pq-window .pq-side>.pq-results button{font-size:13px;padding:8px;gap:7px}
.pq-window .pq-side>strong{padding:3px 8px;overflow-wrap:anywhere}
.pq-window .pq-side>.pq-create{color:var(--pq-blue);background:var(--pq-tint);border:0}
.pq-window .pq-side>details{padding:6px 4px;font-size:12px;color:var(--pq-quiet)}
.pq-window .pq-picker.pq-history{width:min(600px,94vw);box-sizing:border-box;max-height:85dvh;overflow:auto}
.pq-window .pq-history .pq-run-compare{padding:12px 0;margin:12px 0;border-top:1px solid var(--pq-line)}
.pq-window .pq-run-compare label{display:flex;align-items:center;gap:10px}
.pq-window .pq-run-compare strong:before{display:none}
.pq-run-compare table{width:100%;table-layout:fixed;border-collapse:collapse;font-size:13px;font-variant-numeric:tabular-nums;margin:8px 0}
.pq-run-compare :is(td,th){text-align:right;padding:5px 3px;overflow-wrap:anywhere;border-bottom:1px solid var(--pq-line)}
.pq-run-compare th:first-child{text-align:left;width:31%}
.pq-run-compare tr>:last-child{color:var(--pq-blue);background:var(--pq-tint)}
.pq-history details{padding:6px 0;overflow-wrap:anywhere}
.pq-window summary{cursor:pointer}
.pq-window .pq-pane{padding:20px 22px}
.pq-window .pq-title{margin-bottom:13px;flex-wrap:wrap;align-items:center}
.pq-window .pq-title input{font-size:19px;font-weight:650;border-color:transparent;flex:1 0 120px;padding:4px;max-width:100%}
.pq-window .pq-title input:hover{border-color:var(--pq-line)}
.pq-window .pq-title .pq-pin{border:0;color:var(--pq-blue)}
.pq-window .pq-steps{border:1px solid var(--pq-line);border-radius:12px;padding:4px;margin-bottom:5px}
.pq-window .pq-steps .pq-step{height:47px;font-size:14px}
.pq-window .pq-index{font:600 12px system-ui;display:grid;place-items:center;color:var(--pq-quiet);background:var(--pq-faint);border-radius:7px;width:26px;height:26px}
.pq-window .pq-side .pq-steps{border:0;padding:0}
.pq-window .pq-side .pq-step{padding:7px;gap:7px;font-size:13px}
.pq-window .pq-detail .pq-index{border-radius:50%}
.pq-window .pq-detail .pq-steps button[aria-pressed=true]{background:var(--pq-leaf);color:var(--pq-green)}
.pq-window .pq-detail .pq-steps button[aria-pressed=true] .pq-index{background:var(--pq-green);color:Canvas}
.pq-window .pq-detail .pq-link,.pq-window .pq-detail .pq-title strong{color:var(--pq-green)}
.pq-window .pq-detail .pq-title strong{font-size:12px;white-space:nowrap}
.pq-window .pq-pane>details{padding:12px 4px;border-top:1px solid var(--pq-line);font-size:13px;color:var(--pq-quiet)}
.pq-window .pq-pane>details:first-of-type{margin-top:9px}
.pq-window .pq-pane>details[open]{color:CanvasText}
.pq-window .pq-pane>details>div{justify-content:flex-start;margin-top:10px}
.pq-window .pq-pane section{border-color:var(--pq-line)}
.pq-window .pq-inspect{display:flex;flex-direction:column;gap:12px}
.pq-window .pq-inspect>div{justify-content:flex-start;gap:12px;font-size:13px}
.pq-window .pq-inspect>div:nth-child(2){order:-3}
.pq-window .pq-inspect>div:nth-child(2)>button:first-child{flex:1;min-width:90px;max-width:100%;overflow-wrap:anywhere}
.pq-window .pq-inspect>small{order:-2}
.pq-window .pq-inspect>textarea{order:-1;line-height:1.65;background:var(--pq-faint);padding:12px;min-height:130px;margin:0}
.pq-window .pq-inspect>div:first-child>div{width:100%;justify-content:flex-start;border-top:1px solid var(--pq-line);padding-top:12px}
.pq-window:has(.pq-run[data-live=true])>.pq-run{max-height:72dvh}
.pq-window:has(.pq-run[data-live=true])>:is(main,footer,small){display:none}
.pq-window .pq-run{border-bottom:1px solid var(--pq-line)}
@container (max-width:660px){
.pq-window .pq-pane{padding:14px}
.pq-window .pq-side{padding:12px 8px}
.pq-window .pq-side .pq-step{gap:6px;padding:4px}
.pq-window .pq-side .pq-step svg{display:none}
.pq-window .pq-workspace{grid-template-columns:172px minmax(0,1fr)}
.pq-window .pq-workspace.pq-detail{grid-template-columns:172px minmax(0,1fr)}
.pq-window .pq-title input{font-size:16px}
.pq-window .pq-title .pq-pin{padding:4px}
.pq-window .pq-steps .pq-step{height:42px;font-size:13px}
.pq-window .pq-inspect textarea{height:145px}
.pq-window .pq-inspect>div{gap:6px;font-size:12px}
.pq-window .pq-actions>small{max-width:50%}
}
@container (max-width:475px){
 .pq-window .pq-workspace,.pq-window .pq-workspace.pq-detail{grid-template-columns:100%;grid-template-rows:auto 1fr}
 .pq-window .pq-side{max-height:175px;border-right:0;border-bottom:1px solid var(--pq-line)}
 .pq-window .pq-side>.pq-results,.pq-window .pq-side>.pq-steps{flex:auto;min-height:80px;overflow:auto}
 .pq-window .pq-pane{padding:12px}
 .pq-window .pq-side>button,.pq-window .pq-side>details{align-self:flex-start}
}
.pq-window .pq-steps .pq-step[data-expanded=true]{height:auto;align-items:flex-start;padding-block:10px}
.pq-window .pq-steps .pq-step[data-expanded=true] span.pq-caption{white-space:normal;overflow-wrap:anywhere}
.pq-window .pq-caption em{display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:2;overflow:hidden;font-style:normal;font-size:12px;font-weight:400;line-height:1.5;margin-top:4px;color:var(--pq-quiet)}
.pq-window .pq-caption em:has(bdi){display:block;white-space:nowrap;text-overflow:ellipsis}
.pq-window .pq-caption bdi{display:flex;justify-content:flex-end;overflow:hidden}
.pq-window .pq-actions{flex-wrap:wrap}
.pq-window .pq-combined{background:var(--pq-faint);border-radius:10px;margin-top:10px;padding:12px;overflow-wrap:anywhere}
.pq-window .pq-combined p{font-size:13px;margin:6px 0}
.pq-window .pq-combined summary{font-size:13px;color:var(--pq-blue)}
.pq-window .pq-combined button[aria-pressed=true]{background:var(--pq-leaf);color:var(--pq-green)}
.pq-window .pq-combined pre{white-space:pre-wrap;font:inherit;font-size:13px;max-height:220px;overflow:auto}
.pq-window .pq-restore{overflow-wrap:anywhere}
.pq-window .pq-restore fieldset{min-width:0;border:0;padding:0}
.pq-window .pq-recovery-target{padding:14px;background:var(--pq-faint);border:1px solid var(--pq-line);border-radius:12px}
.pq-window .pq-recovery-target strong{color:var(--pq-blue)}
.pq-window .pq-recovery-target small{margin:5px 0}
.pq-window .pq-recovery-text{white-space:pre-wrap;max-height:9em;overflow:auto;margin:8px 0}
.pq-window .pq-recovery-option{margin:8px 0;padding-bottom:8px;border-bottom:1px solid var(--pq-line)}
.pq-window .pq-recovery-option span{font-size:13px;color:var(--pq-quiet)}
.pq-window .pq-transfer>div{align-items:stretch;flex-direction:column;gap:5px;margin-block:9px}
.pq-window .pq-transfer button{overflow-wrap:anywhere;height:auto;white-space:normal}
.pq-window .pq-transfer small{margin-bottom:6px}
.pq-window .pq-fill label{display:block;overflow-wrap:anywhere;margin-block:10px}
.pq-window .pq-fill textarea{display:block;width:100%;margin-top:4px;resize:vertical}
.pq-window .pq-impact{margin:12px 0;padding:10px 14px;border:1px solid var(--pq-line);border-radius:10px;font-size:13px;overflow-wrap:anywhere}
.pq-window .pq-impact summary{color:var(--pq-blue);font-weight:500}
.pq-window .pq-impact>small{margin:6px 0}
.pq-window .pq-impact article{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:3px 10px;padding:9px 0;border-top:1px solid var(--pq-line)}
.pq-window .pq-impact strong{color:var(--pq-blue);font-weight:500}
.pq-window .pq-impact article small{grid-column:1/-1}
.pq-window .pq-impact b{font-weight:500;color:var(--pq-green)}
.pq-window .pq-undo{display:inline-flex;gap:2px}
.pq-window .pq-undo button{padding:5px 7px;border-color:transparent;color:var(--pq-blue)}
.pq-window .pq-undo button:disabled{color:var(--pq-quiet)}
.pq-window .pq-actions>small:first-child{flex:1 1 130px;min-width:0}
@media(max-width:600px){.pq-window .pq-keys,.pq-window .pq-target{display:none}.pq-window .pq-actions{padding-inline:10px;gap:4px}.pq-window .pq-actions button{padding:6px 8px}}
`;

import icon from "../icon.svg";
export const layout = `
.pq-window{
  --pq-mid:color-mix(in srgb,CanvasText 84%,Canvas);
  --pq-faint:color-mix(in srgb,CanvasText 5%,Canvas);
  --pq-quiet:color-mix(in srgb,CanvasText 68%,Canvas);
  --pq-blue:light-dark(#2452bb,#a2bfff);
  --pq-tint:light-dark(#e9f0ff,#23324e);
  --pq-green:light-dark(#05694f,#78dfc1);
  --pq-leaf:light-dark(#def6ef,#163b33);
  width:min(870px,95vw);font:14px/1.62 "Noto Sans KR",system-ui,sans-serif;letter-spacing:-.2px;
  border:0;max-height:90dvh;box-sizing:border-box
}
.pq-window *{box-sizing:border-box}
.pq-window button{font-size:13px;display:inline-flex;align-items:center;justify-content:center;gap:6px;min-height:34px;border:0;font-weight:400}
.pq-window button svg,.pq-window svg{flex:none}
.pq-window :is(input,textarea,select){border:0;min-width:0}
.pq-window button:focus-visible,.pq-window input:focus-visible,.pq-window summary:focus-visible{outline:2px solid var(--pq-blue);outline-offset:1px}
.pq-window small{font-size:12px;color:var(--pq-quiet);margin:0}
.pq-window>header{padding:12px 18px;background:var(--pq-faint);gap:7px;justify-content:flex-start;border:0}
.pq-window>header>strong{margin-right:auto;font-size:16px;display:flex;align-items:center;gap:10px}
.pq-window>header>strong:before{content:"";width:25px;height:25px;background-image:url("data:image/svg+xml,${encodeURIComponent(icon)}");background-size:contain}
.pq-window>header>button,.pq-window select.pq-language{border:0;background:transparent;font-size:12px;color:var(--pq-quiet);margin:0;min-height:30px;padding:4px 8px}
.pq-window>header>button:hover{background:var(--pq-faint)}
.pq-window>main{min-height:0;overflow:auto;overscroll-behavior:contain}
.pq-window>footer{border:0;padding:12px 18px;background:var(--pq-faint)}
.pq-window .pq-actions{display:flex;gap:8px;align-items:center;justify-content:flex-end}
.pq-window .pq-actions>.pq-link:first-child,.pq-window .pq-actions>small:first-child{margin-right:auto}
.pq-window button.start{padding:8px 16px;background:light-dark(#2457c8,#4375eb);border:0;color:#fff;font-weight:600}
.pq-window button.start:hover{background:#305fd2}
.pq-window .pq-link{color:var(--pq-blue);border-color:transparent}
.pq-window .pq-readout{margin-bottom:9px;font-size:12px;color:var(--pq-quiet)}
.pq-window .pq-readout small{max-width:100%;overflow-wrap:anywhere;max-height:15dvh;overflow:auto}
.pq-window [role=status]:is(small){padding:3px 0 9px}
.pq-window>small[role=status]{padding:0 22px 12px}
.pq-window .pq-target{overflow:hidden;white-space:nowrap;text-overflow:ellipsis}
.pq-window:has(>.pq-quick){width:min(640px,94vw)}
.pq-window main.pq-quick{padding:0}
.pq-window .pq-search{display:flex;align-items:center;gap:12px;padding:14px 22px;border:0;color:var(--pq-quiet)}
.pq-window .pq-search input{border:0;outline:none;font-size:16px;color:CanvasText;padding:4px 0}
.pq-window .pq-search:focus-within{color:var(--pq-blue)}
.pq-window .pq-results{margin:0;max-height:none}
.pq-window .pq-quick .pq-results{max-height:46dvh;overflow:auto;padding:0 12px 12px}
.pq-window .pq-results section{padding:0;border:0}
.pq-window .pq-results strong{display:block;font-size:12px;font-weight:500;color:var(--pq-quiet);padding:13px 10px 7px}
.pq-window .pq-results button,.pq-window .pq-steps button{display:flex;width:100%;justify-content:flex-start;gap:10px;padding:10px 11px;text-align:left;border:0;margin:0 0 2px;min-height:41px}
.pq-window .pq-quick .pq-results button{font-size:14px;min-height:46px;padding-inline:14px;gap:14px}
.pq-window :is(.pq-results,.pq-steps) button span:not(.pq-index){flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.pq-window :is(.pq-results,.pq-steps) button svg{color:var(--pq-quiet)}
.pq-window :is(.pq-results,.pq-steps) button small{white-space:nowrap}
.pq-window .pq-results button:is([aria-pressed=true],[aria-selected=true]){font-weight:600;background:var(--pq-tint);color:var(--pq-blue)}
.pq-window .pq-results button:is([aria-pressed=true],[aria-selected=true]) :is(svg,small){color:inherit}
.pq-window .pq-summary{display:flex;align-items:center;justify-content:space-between;gap:4px 14px;flex-wrap:wrap;padding:10px 22px;background:var(--pq-faint);font-size:12px;color:var(--pq-quiet)}
.pq-window .pq-summary span{flex:1 1 130px;min-width:0;overflow-wrap:anywhere}
.pq-window .pq-summary strong{font-weight:500;color:CanvasText}
.pq-window .pq-keys{margin-right:8px}
.pq-window.pq-settings{display:flex;flex-direction:column;width:100%;min-width:0;max-width:100%;height:clamp(450px,68vh,740px);max-height:none;overflow:hidden;box-shadow:none;margin:0;container-type:inline-size}
.pq-window main.pq-manager{padding:0;container-type:inline-size}
.pq-window .pq-workspace{display:grid;grid-template-columns:minmax(185px,28%) minmax(0,1fr);height:clamp(320px,62dvh,650px);min-height:0}
.pq-settings main.pq-manager{flex:1}
.pq-settings .pq-workspace{height:100%}
.pq-window .pq-workspace.pq-detail{grid-template-columns:minmax(194px,34%) minmax(0,1fr)}
.pq-window .pq-side,.pq-window .pq-pane{min-width:0;overflow:auto;overscroll-behavior:contain}
.pq-window .pq-side{background:color-mix(in srgb,CanvasText 2%,Canvas);padding:16px 12px;border:0;display:flex;flex-direction:column;gap:7px}
.pq-window .pq-side>*{flex:none}
.pq-window .pq-side>input{font-size:13px;background:var(--pq-faint);height:37px}
.pq-window .pq-side>.pq-results,.pq-window .pq-side>.pq-steps{flex:1 0 auto;padding:4px 0}
.pq-window .pq-side>.pq-results section{margin-bottom:7px}
.pq-window .pq-side>.pq-results button{font-size:13px;padding:8px;gap:7px}
.pq-window .pq-side>strong{padding:3px 8px;overflow-wrap:anywhere}
.pq-window .pq-side>.pq-create{color:var(--pq-blue);background:var(--pq-tint);border:0}
.pq-window .pq-picker.pq-history{width:min(600px,94vw);box-sizing:border-box;max-height:85dvh;overflow:auto}
.pq-window .pq-history .pq-run-compare{padding:12px 0;margin:12px 0;border:0}
.pq-window .pq-run-compare label{display:flex;align-items:center;gap:10px}
.pq-run-compare table{width:100%;table-layout:fixed;border-collapse:collapse;font-size:13px;font-variant-numeric:tabular-nums;margin:8px 0}
.pq-run-compare :is(td,th){text-align:right;padding:5px 3px;overflow-wrap:anywhere;border:0}
.pq-run-compare th:first-child{text-align:left;width:31%}
.pq-run-compare tr>:last-child{color:var(--pq-blue);background:var(--pq-tint)}
.pq-history details{padding:6px 0;overflow-wrap:anywhere}
.pq-window summary{cursor:pointer}
.pq-window .pq-pane{padding:20px 22px}
.pq-window .pq-title{margin-bottom:13px;flex-wrap:wrap;align-items:center}
.pq-window .pq-title input{font-size:16px;font-weight:650;border-color:transparent;flex:1 0 120px;padding:4px;max-width:100%}
.pq-window .pq-title .pq-pin{border:0;color:var(--pq-blue)}
.pq-window .pq-steps{padding:0;margin-bottom:5px}
.pq-window .pq-steps .pq-step{height:42px;font-size:14px;color:var(--pq-mid)}
.pq-window .pq-index{font:600 12px system-ui;display:grid;place-items:center;color:var(--pq-quiet);width:22px;height:26px}
.pq-window .pq-side .pq-steps{border:0;padding:0}
.pq-window .pq-side .pq-step{padding:7px;gap:7px;font-size:13px}
.pq-window .pq-detail .pq-steps button[aria-pressed=true]{background:var(--pq-leaf);color:var(--pq-green)}
.pq-window .pq-detail .pq-steps button[aria-pressed=true] .pq-index{color:var(--pq-green)}
.pq-window .pq-detail .pq-link,.pq-window .pq-detail .pq-title strong{color:var(--pq-green)}
.pq-window .pq-detail .pq-title strong{font-size:12px;white-space:nowrap}
.pq-window .pq-inspect{display:flex;flex-direction:column;gap:12px}
.pq-window .pq-inspect>div{justify-content:flex-start;gap:12px;font-size:13px}
.pq-window .pq-inspect>div:nth-child(2){order:-3}
.pq-window .pq-inspect>div:nth-child(2)>button:first-child{justify-content:flex-start;text-align:left;padding-left:0;flex:1;min-width:90px;max-width:100%;overflow-wrap:anywhere}
.pq-window .pq-inspect>small{order:-2}
.pq-window .pq-inspect>textarea{order:-1;line-height:1.65;background:var(--pq-faint);padding:12px;min-height:130px;margin:0}
.pq-window .pq-inspect>div:first-child>div{width:100%;justify-content:flex-start;border:0;padding-top:0}
.pq-window:has(.pq-run[data-live=true])>.pq-run{max-height:72dvh}
.pq-window:has(.pq-run[data-live=true])>:is(main,footer,small){display:none}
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
 .pq-window .pq-side{max-height:175px;border:0}
 .pq-window .pq-side>.pq-results,.pq-window .pq-side>.pq-steps{flex:auto;min-height:80px;overflow:auto}
 .pq-window .pq-pane{padding:12px}
}
.pq-window .pq-steps .pq-step[data-expanded=true]{height:auto;align-items:flex-start;padding-block:10px}
.pq-window .pq-steps .pq-step[data-expanded=true] span.pq-caption{white-space:normal;overflow-wrap:anywhere}
.pq-window .pq-caption em{display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:2;overflow:hidden;font-style:normal;font-size:12px;font-weight:400;line-height:1.5;margin-top:4px;color:var(--pq-quiet)}
.pq-window .pq-caption em:has(bdi){display:block;white-space:nowrap;text-overflow:ellipsis}
.pq-window .pq-caption bdi{display:flex;justify-content:flex-end;overflow:hidden}
.pq-window .pq-actions{flex-wrap:wrap}
.pq-window .pq-combined{margin-top:12px;overflow-wrap:anywhere}
.pq-window .pq-combined p{font-size:13px;margin:6px 0}
.pq-window .pq-combined button[aria-pressed=true]{background:var(--pq-leaf);color:var(--pq-green)}
.pq-window .pq-combined pre{white-space:pre-wrap;font:inherit;font-size:13px}
.pq-window .pq-restore{overflow-wrap:anywhere}
.pq-window .pq-restore fieldset{min-width:0;border:0;padding:0}
.pq-window .pq-recovery-target{margin-top:20px}
.pq-window .pq-recovery-target strong{color:var(--pq-blue)}
.pq-window .pq-recovery-target small{margin:5px 0}
.pq-window .pq-recovery-text{white-space:pre-wrap;margin:8px 0}
.pq-window .pq-recovery-option{margin:8px 0;padding-bottom:8px;border:0}
.pq-window .pq-recovery-option span{font-size:13px;color:var(--pq-quiet)}
.pq-window .pq-transfer button{overflow-wrap:anywhere;height:auto;white-space:normal}
.pq-window .pq-fill label{display:block;overflow-wrap:anywhere;margin-block:10px}
.pq-window .pq-fill textarea{display:block;width:100%;margin-top:4px;resize:vertical}
.pq-window .pq-impact{margin:12px 0;font-size:13px;overflow-wrap:anywhere}
.pq-window .pq-impact>small{margin:6px 0}
.pq-window .pq-impact article{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:3px 10px;padding:8px 0}
.pq-window .pq-impact strong{color:var(--pq-blue);font-weight:500}
.pq-window .pq-impact article small{grid-column:1/-1}
.pq-window .pq-impact b{font-weight:500;color:var(--pq-green)}
.pq-window .pq-undo{display:inline-flex;gap:2px}
.pq-window .pq-undo button{padding:5px 7px;border-color:transparent;color:var(--pq-blue)}
.pq-window .pq-undo button:disabled{color:var(--pq-quiet)}
.pq-window .pq-actions>small:first-child{flex:1 1 130px;min-width:0}
@media(max-width:600px){.pq-window .pq-keys{display:none}.pq-window .pq-actions{padding-inline:10px;gap:4px}.pq-window .pq-actions button{padding:6px 8px}}

.pq-window :is(p,li,pre,textarea,small,label,td,th){line-height:1.62}
.pq-window :is(article,section,nav,div,header,main,footer,fieldset,label){min-width:0}
.pq-window :is(p,pre,li,.pq-notes){max-inline-size:68ch;overflow-wrap:anywhere}
.pq-window:lang(ko) :is(p,pre,li,.pq-notes){max-inline-size:48em;word-break:keep-all}
.pq-window :is(p,ol,ul){margin:6px 0 12px}
.pq-window :is(ol,ul){padding:0}
.pq-window strong,.pq-window b{font-weight:650}
.pq-window p,.pq-window .pq-notes{color:var(--pq-mid);font-size:14px}
.pq-window .pq-notes{display:block;margin:6px 0 14px}
.pq-window .pq-notes>span{display:block;margin-block:3px}
.pq-window [role=alert]{color:light-dark(#9f3119,#ffb39f);font-weight:600;overflow-wrap:anywhere}
.pq-window :is(button,input,select,textarea):focus-visible{outline:2px solid var(--pq-blue);outline-offset:1px}
.pq-window button:not(.start):not([aria-pressed=true]):not([aria-selected=true]):hover{background:var(--pq-faint);color:var(--pq-blue)}
.pq-window input:where(:not([type=checkbox])),.pq-window textarea,.pq-window select:not(.pq-language){background-color:var(--pq-faint)}
.pq-window .pq-search input,.pq-window .pq-title input{background:transparent}
.pq-window :is(.pq-gates,.pq-tools,.pq-impact,.pq-remaining,.pq-current,.pq-pending,.pq-import-sources){margin-top:22px;padding:0}
.pq-window :is(.pq-tools,.pq-gates,.pq-impact,.pq-import-sources)>strong{display:block;margin-bottom:6px}
.pq-window :is(.pq-tools,.pq-gates,.pq-pending,.pq-run,.pq-restore,.pq-transfer) div{justify-content:flex-start}
.pq-window .pq-gates p,.pq-window .pq-tools p{font-size:13px;margin:2px 0;color:var(--pq-quiet)}
.pq-window .pq-gate{display:grid;grid-template-columns:minmax(90px,1fr) minmax(120px,2fr) auto;margin-block:8px;gap:8px}
.pq-window .pq-gate select{width:100%;margin:0}
.pq-window .pq-gates>button,.pq-window .pq-tools>div{margin-top:9px}
.pq-window .pq-gates>button{color:var(--pq-blue)}
.pq-window .pq-tools button:last-child:enabled{color:light-dark(#9e3620,#ffb3a0)}
.pq-window .pq-source,.pq-window .pq-preview,.pq-window .pq-restore,.pq-window .pq-fill{padding:18px 24px 26px}
.pq-window .pq-source>input{margin-top:15px}
.pq-window .pq-source>.pq-impact{margin:20px 0 24px}
.pq-window .pq-preview>section,.pq-window .pq-import-sources article{padding:0;margin-top:22px;overflow-wrap:anywhere}
.pq-window .pq-preview textarea{display:block;padding:10px 12px;min-height:6.5em}
.pq-window .pq-preview label{display:block;color:var(--pq-mid);font-size:13px}
.pq-window .pq-history-actions,.pq-window .pq-history .pq-run-compare>div{margin-bottom:8px}
.pq-window .pq-run-compare table{margin:10px 0 16px}
.pq-window .pq-totals :is(th,td){padding:5px 10px}
.pq-window .pq-totals tbody th{font-weight:400;color:var(--pq-mid)}
.pq-window .pq-run-compare .pq-step-comparison td{padding:6px}
.pq-window .pq-history .pq-run-compare{padding-top:8px}
.pq-window .pq-history .pq-notes{font-size:13px;margin-bottom:6px}
.pq-window .pq-history-actions{margin-top:6px}
.pq-window .pq-run-compare select{margin:3px 0}
.pq-window .pq-run-compare>small{margin:0 0 6px}
.pq-window .pq-side>button{justify-content:flex-start;text-align:left}
.pq-window .pq-side .pq-create{color:var(--pq-blue);background:transparent}
.pq-window .pq-tools>div>button:first-child,.pq-window .pq-gates>button,.pq-window .pq-pane>.pq-link{padding-left:0}
.pq-window .pq-current strong{display:block}
.pq-window .pq-run textarea{padding:10px}
.pq-window .pq-run .pq-pending article>div button{margin:0}
.pq-window .pq-run progress{height:6px}
.pq-window .pq-run{padding:18px 24px}
.pq-window .pq-inspect>small{font-size:13px}
.pq-window .pq-run-compare td:last-child{padding-right:8px}
dialog.pq-window:has(>.pq-preview,>.pq-source,>.pq-fill,>.pq-restore){width:min(690px,94vw)}
.pq-settings :is(.pq-preview,.pq-source,.pq-fill){width:min(100%,740px)}
.pq-window .pq-preview textarea,.pq-window .pq-source textarea,.pq-window .pq-fill textarea{max-width:100%;font-weight:400}
.pq-window .pq-preview label{width:fit-content}
.pq-window .pq-preview textarea{field-sizing:content;height:auto;min-height:4.25em}
.pq-window .pq-compare button[aria-pressed=true]{color:var(--pq-blue)}
.pq-window .pq-run-actions>button{margin-top:0}
@media(max-width:520px){
 .pq-window>header{padding:8px 10px;gap:3px}
 .pq-window>header>strong{font-size:14px;gap:5px}
 .pq-window>header>strong:before{display:none}
 .pq-window>header>button,.pq-window select.pq-language{padding:4px}
 .pq-window>footer{padding:10px 12px}
 .pq-window .pq-totals :is(th,td){padding:5px 3px}
 .pq-window .pq-run{padding:12px}
}
.pq-window .pq-run-compare tbody tr:nth-child(odd){background:var(--pq-faint)}
.pq-window .pq-run-compare caption{text-align:left;font-weight:650;margin:6px 0}
.pq-window .pq-step-comparison th:first-child{width:12%}
.pq-window .pq-step-comparison :is(td,th):not(:last-child){text-align:left}
.pq-window .pq-step-comparison :last-child:is(th,td){width:22%}
.pq-window .pq-step-comparison td{vertical-align:top}
.pq-window .pq-history details{margin-top:8px}
.pq-window .pq-history details[open] ol{margin-top:8px;color:var(--pq-mid)}
.pq-window .pq-history details li{margin-bottom:4px}
.pq-window .pq-transfer{width:min(550px,94vw);padding:20px;max-height:85dvh;overflow:auto}
.pq-window .pq-transfer>div:first-child{justify-content:space-between}
.pq-window .pq-transfer section{padding:0;margin:20px 0 26px}
.pq-window .pq-transfer section:last-of-type p{font-weight:600;color:CanvasText}
.pq-window .pq-transfer section:last-of-type div{display:grid;grid-template-columns:auto 1fr;gap:8px 14px}
.pq-window .pq-transfer section button:first-child{color:var(--pq-blue)}
.pq-window .pq-transfer>div:last-child{background:var(--pq-faint);margin:0 -20px -20px;padding:12px 20px}
.pq-window .pq-current p,.pq-window .pq-pending p,.pq-window .pq-recovery-text,.pq-window .pq-import-sources p{color:CanvasText;white-space:pre-wrap}
.pq-window .pq-run .pq-run-actions{margin:10px 0;gap:4px 8px}
.pq-window .pq-pending>article{margin-top:22px}
.pq-window .pq-pending article strong,.pq-window .pq-current strong{font-size:13px;color:var(--pq-mid)}
.pq-window .pq-pending article div{font-size:13px;gap:4px}
.pq-window .pq-pending article p{margin:4px 0}
.pq-window .pq-run :is(.pq-current,.pq-pending) {overflow-wrap:anywhere}
.pq-window .pq-run>small:empty{display:none}
.pq-window .pq-remaining ol{margin-top:10px}
.pq-window .pq-restore fieldset{margin:22px 0 0}
.pq-window .pq-restore .pq-recovery-option{display:grid;grid-template-columns:minmax(145px,32%) 1fr;gap:12px}
.pq-window .pq-combined strong{display:block;margin-top:12px}
.pq-window .pq-compare>div{overflow-wrap:anywhere}
.pq-window .pq-compare pre,.pq-window .pq-combined pre{margin:6px 0 16px;line-height:1.62;padding:0;background:transparent;max-height:none}
@container (max-width:660px){
.pq-window .pq-gate{grid-template-columns:minmax(0,1fr) auto}
.pq-window .pq-gate select{grid-row:2;grid-column:1/-1}
}
@media(max-width:520px){
.pq-window :is(.pq-source,.pq-preview,.pq-restore,.pq-fill){padding:12px 14px}
.pq-window .pq-restore .pq-recovery-option,.pq-window .pq-transfer section:last-of-type div{grid-template-columns:1fr;gap:4px}
.pq-window .pq-transfer section:last-of-type small{margin-bottom:8px}
.pq-window .pq-run-compare :is(th,td){font-size:12px}
}
`;

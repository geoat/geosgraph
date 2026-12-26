export function adminPage(id) {
  const ready = /^[\w-]+\.apps\.googleusercontent\.com$/.test(id);
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Reading statistics | geosgraph</title>
<style>
*{box-sizing:border-box}body{margin:0;background:#fbfaf6;color:#24271f;font:16px/1.55 system-ui}
main{max-width:900px;margin:auto;padding:32px 5%}header{display:flex;justify-content:space-between;align-items:center;border-bottom:1px solid #dedcd5;padding-bottom:18px}
a{color:inherit;text-decoration:none;font:bold 29px Georgia;letter-spacing:-1px}
h1{font:normal clamp(30px,5vw,46px) Georgia;margin:44px 0 12px}
p{color:#606357}button{background:none;border:1px solid #ccc;border-radius:20px;padding:8px 16px;cursor:pointer}
.cards{display:grid;grid-template-columns:repeat(3,1fr);gap:8px;margin:26px 0}
.cards div{padding:14px 8px;border:1px solid #ddd9ce;border-radius:10px;text-align:center;font-size:14px}
strong{display:block;color:#a54726;font:32px Georgia}
table{width:100%;border-collapse:collapse;font-size:14px;font-variant-numeric:tabular-nums}
th,td{text-align:right;border-bottom:1px solid #dedcd5;padding:12px 3px}
th:first-child,td:first-child{text-align:left;overflow-wrap:anywhere;width:45%}
small{display:block;color:#606357}footer{margin-top:24px;font-size:14px;color:#606357}
</style></head>
<body><main><header><a href="/">geosgraph</a><button type="button" hidden>Sign out</button></header>
<h1>Reading statistics</h1>
<p role="status">${ready ? "Sign in with the administrator Google account." : "Google sign-in is awaiting configuration."}</p>
${
  ready
    ? `<div id="login"><div id="g_id_onload" data-client_id="${id}" data-callback="showReport" data-auto_prompt="false"></div>
<div class="g_id_signin" data-type="standard"></div></div>
<section hidden>
<div class="cards"><div><strong></strong>Views</div><div><strong></strong>Reads</div><div><strong></strong>Finishes</div></div>
<table><thead><tr><th>Day / article</th><th>Views</th><th>Reads</th><th>Finishes</th></tr></thead><tbody></tbody></table>
<footer>A read means the page was visible for 30 seconds. A finish also requires reaching 90% of the article. Reloads count separately.</footer>
</section>
<script>
const statusLine=document.querySelector("p"), signout=document.querySelector("button");
function clearReport(){location.replace("/admin")}
signout.onclick=clearReport;
window.addEventListener("pageshow",e=>{if(e.persisted)clearReport()});
async function showReport({credential}){
 statusLine.textContent="Loading…";
 try {
 const response=await fetch("/api/stats",{method:"POST",headers:{Authorization:"Bearer "+credential},cache:"no-store"});
 if(!response.ok){statusLine.textContent=response.status===401?"Access denied. Sign in with the administrator account.":"Statistics unavailable. Please try again.";return}
 const rows=await response.json();
 document.querySelector("#login").hidden=true;
 statusLine.textContent="Last 30 days · UTC"+(rows.length?"":" · No activity yet");
 const metrics=["views","reads","finishes"];
 document.querySelectorAll(".cards strong").forEach((el,i)=>{el.textContent=rows.reduce((n,r)=>n+r[metrics[i]],0).toLocaleString()});
 const body=document.querySelector("tbody");
 body.replaceChildren();
 for(const r of rows){
 const row=body.insertRow(),cell=row.insertCell();
 cell.textContent=r.day;
 const caption=document.createElement("small");
 caption.textContent=r.path;cell.append(caption);
 for(const key of metrics)row.insertCell().textContent=r[key].toLocaleString();
 }
 document.querySelector("section").hidden=signout.hidden=false;
 setTimeout(clearReport,900000);
 }catch{statusLine.textContent="Statistics unavailable. Please try again."}
}
</script><script src="https://accounts.google.com/gsi/client" async></script>`
    : ""
}
</main></body></html>`;
}

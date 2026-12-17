export const panel = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Backups · Notible Server</title><link rel="stylesheet" href="/backups.css"></head>
<body><header>Notible Server <button hidden id="logout">Sign out</button></header>
<main><h1>Backups and storage</h1>
<p id="message" role="status"></p>
<form id="login"><h2>Sign in as the owner</h2>
<label>Username<input name="username" autocomplete="username" required></label>
<label>Password<input type="password" name="password" autocomplete="current-password" required></label>
<label>Authenticator code, if enabled<input name="totp" autocomplete="one-time-code" inputmode="numeric"></label>
<button>Sign in</button></form>
<section hidden id="dashboard"><button id="save">Back up now</button> <button id="refresh">Refresh</button>
<h2>Schedule and health</h2><div id="health"></div>
<h2>Versions</h2><p>Restore pauses sync and signs everyone out. Keep your workspace key separately and pair devices again after restoring.</p>
<div id="items"></div>
<h2>Storage</h2><div id="paths"></div><p>Only destinations allowed by the host are shown. Moving blobs keeps the original files. Changing the backup destination leaves existing versions on the old volume.</p>
</section></main><script src="/backups.js"></script></body></html>`;
export const css = `body{font:16px/1.5 system-ui;color:#192f34;background:#f7faf9;margin:auto;max-width:60rem;padding:1.5rem}
header,article{display:flex;align-items:center;gap:.6rem;flex-wrap:wrap;border-bottom:1px solid #cddbd7;padding:1rem 0}
header{justify-content:space-between;font-weight:650}h1{letter-spacing:-.04em}h2{font-size:1.15rem;margin-top:2rem}
form{max-width:23rem}label{display:grid;gap:.3rem;margin-bottom:1rem}input,button{padding:.6rem .9rem;border:1px solid #aebfba;font:inherit;border-radius:.5rem;background:white;color:inherit}
button{cursor:pointer}button:hover{border-color:#146659}button:disabled{opacity:.55}
form button,#save{background:#146659;color:white}article span{flex:1;min-width:12rem}
p{color:#415e61}#message{font-weight:600;white-space:pre-wrap}div{overflow-wrap:anywhere}`;
export const script = `
const el=id=>document.getElementById(id)
const text=(parent,value,tag="div")=>{
 const node=document.createElement(tag);node.textContent=value;parent.append(node);return node
}
const when=ms=>ms?new Date(ms).toLocaleString():"Not yet"
function signed(value){
 el("login").hidden=value
 el("dashboard").hidden=el("logout").hidden=!value
}
async function request(path,data){
 const response=await fetch("/admin/api/"+path,data?{method:"POST",headers:{"X-Notible-Admin":"1","Content-Type":"application/json"},body:JSON.stringify(data)}:{})
 if(response.status===401)signed(false)
 const result=await response.json()
 if(!response.ok)throw Error(result.error||"Request failed")
 return result
}
async function run(fn){
 const controls=Array.from(document.querySelectorAll("button"))
 controls.forEach(b=>b.disabled=true)
 el("message").textContent="Working…"
 try{el("message").textContent=await fn()||""}catch(error){el("message").textContent=error.message}
 finally{controls.forEach(b=>b.disabled=false)}
}
function action(parent,label,fn){
 const b=text(parent,label,"button");b.onclick=()=>run(fn)
}
async function refresh(){
 const {status:s,items}=await request("backups")
 signed(true)
 const health=el("health")
 health.replaceChildren()
 text(health,"Daily schedule · "+s.backupTime+" (server time)")
 text(health,"Last backup · "+when(s.last?.created))
 text(health,"Last successful test restore · "+when(s.lastTest))
 if(s.error)text(health,s.error)
 for(const warning of s.warnings)text(health,warning)
 for(const [name,n] of Object.entries(s.freeBytes))text(health,name+" · "+(n==null?"Unavailable":(n/1073741824).toFixed(2)+" GiB free"))
 if(s.retired)action(health,"Reclaim old generations ("+s.retired+")",async()=>{
  if(!confirm("Have you verified the active data and an independent backup? Permanently delete previously indexed blobs from all retired generations?"))return
  const result=await request("backups/reclaim",{confirm:"reclaim"})
  await refresh()
  return "Removed "+result.removed+" old blobs. Generations pending: "+result.pending
 })
 const list=el("items")
 list.replaceChildren()
 if(!items.length)text(list,"No complete backups here yet.")
 for(const v of items){
  const row=text(list,"","article")
  text(row,when(v.created)+" · "+v.kind+" · "+v.id,"span")
  for(const name of ["verify","test","restore"])action(row,{verify:"Verify",test:"Test restore",restore:"Restore"}[name],async()=>{
   if(name==="restore"&&!confirm("Replace live accounts and data with "+v.id+"? A safety backup will be created. All sessions and tokens will be revoked."))return
   const result=await request("backups/"+name,{id:v.id,confirm:v.id})
   if(name==="restore"){signed(false);return "Restored. Sign in again. Safety backup "+result.safety}
   await refresh()
   return name==="test"?"Test restore passed.":"Verified."
  })
 }
 el("paths").replaceChildren()
 for(const key of ["blobDir","backupDir"]){
  const row=text(el("paths"),"","article")
  text(row,(key==="blobDir"?"Blobs":"Backups")+" · "+s[key]+(s.locked[key]?" (locked)":""),"span")
  if(!s.locked[key])for(const target of s.targets)if(target!==s[key])action(row,"Use "+target,async()=>{
   if(!confirm("Pause sync and switch "+key+" to "+target+"?"))return
   await request("storage",{key,target});await refresh();return "Storage switched."
  })
 }
}
el("login").onsubmit=e=>{
 e.preventDefault()
 run(async()=>{
  const data=Object.fromEntries(new FormData(e.target))
  e.target.reset()
  await request("login",data)
  await refresh()
 })
}
el("refresh").onclick=()=>run(refresh)
el("save").onclick=()=>run(async()=>{await request("backups",{});await refresh();return "Backup verified."})
el("logout").onclick=()=>run(async()=>{await request("logout",{});signed(false)})
run(async()=>{try{await refresh()}catch(e){if(!el("login").hidden&&e.message==="Invalid credentials")return;throw e}})
`;

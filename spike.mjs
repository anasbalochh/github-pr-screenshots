import {readFileSync} from 'node:fs'
const R=process.env.GITHUB_REPOSITORY,T=process.env.GITHUB_TOKEN
const api=async(m,p,b)=>{const r=await fetch('https://api.github.com/repos/'+R+p,{method:m,headers:{authorization:'Bearer '+T,accept:'application/vnd.github.full+json'},body:b&&JSON.stringify(b)});const j=await r.json().catch(()=>({}));console.log(m,p.slice(0,60),r.status,j.message??'');return j}
const blob=await api('POST','/git/blobs',{content:readFileSync('t.png').toString('base64'),encoding:'base64'})
const tree=await api('POST','/git/trees',{tree:[{path:'t.png',mode:'100644',type:'blob',sha:blob.sha}]})
const c=await api('POST','/git/commits',{message:'pr images',tree:tree.sha,parents:[]})
await api('POST','/git/refs',{ref:'refs/pr-screenshots/spike-'+process.env.GITHUB_RUN_ID,sha:c.sha})
const url=`https://github.com/${R}/blob/${c.sha}/t.png?raw=true`
const i=await api('POST',`/issues/${process.env.PR}/comments`,{body:`![shot](${url})`})
console.log(i.body_html); console.log('SHA',c.sha)

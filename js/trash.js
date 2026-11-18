// ══════════ RECYCLE BIN (סל מיחזור) ══════════
// A deleted model / category / sub-category is NOT erased: a record is written to the
// Firestore collection "trash" and the item can be restored from the sidebar → 🗑️ סל מיחזור.
// • top-level models keep their parts/images in their own  parts/{id}  document, which is left
//   untouched until the item is deleted permanently from the bin (the trash record only keeps a small "shell").
// • models inside sub-categories live inside the meta document, so they are stored in full in the trash record.

function modelShell(m){
  return {_shell:true,id:m.id,name:m.name,hidden:!!m.hidden,synonyms:m.synonyms||[],notes:m.notes||'',columns:m.columns||DCOLS()};
}
const sumParts = models => (models||[]).reduce((n,m)=>n+((m.parts||[]).length),0);

// spec: {kind:'model'|'category'|'subcategory', b, c, sc, item, index}
function buildTrashEntry(s, actor){
  const {kind,b,c,sc,item,index} = s;
  let payload, topMids=[], modelCount=0, partCount=0;
  if(kind==='model'){
    modelCount=1; partCount=(item.parts||[]).length;
    if(sc){ payload=item; } else { payload=modelShell(item); topMids=[item.id]; }
  } else if(kind==='subcategory'){
    payload=item; modelCount=(item.models||[]).length; partCount=sumParts(item.models);
  } else {
    payload={...item, models:(item.models||[]).map(modelShell), subCategories:item.subCategories||[]};
    topMids=(item.models||[]).map(m=>m.id);
    modelCount=(item.models||[]).length+(item.subCategories||[]).reduce((n,x)=>n+(x.models||[]).length,0);
    partCount=sumParts(item.models)+(item.subCategories||[]).reduce((n,x)=>n+sumParts(x.models),0);
  }
  return {
    kind, name:item.name||'', index:index||0,
    brandId:b.id, brandName:b.name||'', brandColor:b.color||'', brandLight:b.light||'',
    catId:kind==='category'?item.id:(c?c.id:''), catName:kind==='category'?(item.name||''):(c?(c.name||''):''),
    subId:sc?sc.id:'', subName:sc?(sc.name||''):'',
    payload:JSON.stringify(payload), topMids, modelCount, partCount, actor:actor||''
  };
}
// top-level models (those whose parts live in parts/{id}) affected by a spec
function trashTopModels(s){
  if(s.kind==='model' && !s.sc) return [s.item];
  if(s.kind==='category') return s.item.models||[];
  return [];
}

// ── Firestore ──
async function fbWritePartsNow(models){
  for(const m of models){
    const payload={parts:m.parts||[],images:m.images||[],columns:m.columns||DCOLS(),synonyms:m.synonyms||[],notes:m.notes||''};
    if(fsBytes(payload)>FS_DOC_LIMIT) throw new Error('הדגם "'+m.name+'" גדול מדי (מעל ~1MB, בדרך כלל בגלל תמונות). הקטן או הסר תמונות ונסה שוב.');
    await db.collection('parts').doc(m.id).set(payload);
  }
}
async function fbTrashAdd(entries){
  const ids=[];
  for(const e of entries){
    if(fsBytes(e)>FS_DOC_LIMIT-20000) throw new Error('"'+e.name+'" גדול מדי להעברה לסל המיחזור (מעל ~1MB).');
  }
  const CHUNK=25;
  for(let i=0;i<entries.length;i+=CHUNK){
    const batch=db.batch();
    entries.slice(i,i+CHUNK).forEach(e=>{
      const ref=db.collection('trash').doc(); ids.push(ref.id);
      batch.set(ref,{...e,ts:firebase.firestore.FieldValue.serverTimestamp()});
    });
    await batch.commit();
  }
  return ids;
}
async function fbGetTrash(){
  try{
    const s=await db.collection('trash').orderBy('ts','desc').limit(300).get();
    return s.docs.map(d=>{const x=d.data();return {id:d.id,...x,tsText:x.ts?.toDate?.()?.toLocaleString('he-IL')||''};});
  }catch(e){ console.error('[trash] load failed',e); return []; }
}
// purge=true → also deletes the parts/{id} documents (permanent). `protect` = ids that must NOT be purged.
async function fbTrashRemove(entries, purge, protect){
  const refs=[];
  entries.forEach(e=>{
    refs.push(db.collection('trash').doc(e.id));
    if(purge) (e.topMids||[]).forEach(mid=>{ if(!protect||!protect.has(mid)) refs.push(db.collection('parts').doc(mid)); });
  });
  const CHUNK=450;
  for(let i=0;i<refs.length;i+=CHUNK){
    const batch=db.batch(); refs.slice(i,i+CHUNK).forEach(r=>batch.delete(r)); await batch.commit();
  }
}

// ── Restore ──
async function hydrateShells(shells){
  const out=[];
  for(let i=0;i<shells.length;i+=20){
    const ch=shells.slice(i,i+20);
    const docs=await Promise.all(ch.map(m=>db.collection('parts').doc(m.id).get()));
    ch.forEach((m,j)=>{
      const pd=docs[j].exists?docs[j].data():null;
      out.push({
        id:m.id,name:m.name,hidden:!!m.hidden,
        synonyms:(pd&&pd.synonyms)||m.synonyms||[],
        notes:pd?(pd.notes||''):(m.notes||''),
        columns:(pd&&pd.columns)||m.columns||DCOLS(),
        images:(pd&&pd.images)||[],
        parts:((pd&&pd.parts)||[]).map(p=>({discontinued:false,tags:'',pinned:false,comments:[],hidden:false,...p}))
      });
    });
  }
  return out;
}
async function trashLoadItem(e){
  const p=JSON.parse(e.payload);
  if(e.kind==='model') return p._shell ? (await hydrateShells([p]))[0] : p;
  if(e.kind==='subcategory') return p;
  p.models=await hydrateShells(p.models||[]);
  p.subCategories=p.subCategories||[];
  return p;
}
function trashTopMidsOf(e,item){
  if(e.kind==='model') return [item.id];
  if(e.kind==='category') return (item.models||[]).map(m=>m.id);
  return [];
}
function catalogHasModel(d,id){
  return d.brands.some(b=>b.categories.some(c=>(c.models||[]).some(m=>m.id===id)||(c.subCategories||[]).some(sc=>(sc.models||[]).some(m=>m.id===id))));
}
const placeAt=(arr,x,idx)=>{const n=[...arr];n.splice(Math.min(Math.max(idx||0,0),n.length),0,x);return n;};
// Pure function: returns a new catalog `d` with the trashed item put back. Missing parents are re-created; same-id parents are merged.
function trashInsert(d,e,item){
  let brands=[...d.brands];
  let bi=brands.findIndex(b=>b.id===e.brandId);
  if(bi<0){ brands.push({id:e.brandId,name:e.brandName||'מותג משוחזר',color:e.brandColor||'#607d8b',light:e.brandLight||'#eceff1',categories:[]}); bi=brands.length-1; }
  const b=brands[bi];
  let cats=[...b.categories];
  if(e.kind==='category'){
    const ci=cats.findIndex(c=>c.id===item.id);
    if(ci<0) cats=placeAt(cats,item,e.index);
    else{
      const ex=cats[ci];
      const haveM=new Set((ex.models||[]).map(m=>m.id)), haveS=new Set((ex.subCategories||[]).map(s=>s.id));
      cats[ci]={...ex,models:[...(ex.models||[]),...item.models.filter(m=>!haveM.has(m.id))],subCategories:[...(ex.subCategories||[]),...(item.subCategories||[]).filter(s=>!haveS.has(s.id))]};
    }
  } else {
    let ci=cats.findIndex(c=>c.id===e.catId);
    if(ci<0){ cats.push({id:e.catId||gid(),name:e.catName||'קטגוריה משוחזרת',models:[],subCategories:[]}); ci=cats.length-1; }
    const c=cats[ci];
    if(e.kind==='subcategory'){
      const subs=c.subCategories||[]; const si=subs.findIndex(s=>s.id===item.id);
      if(si<0) cats[ci]={...c,subCategories:placeAt(subs,item,e.index)};
      else{
        const have=new Set((subs[si].models||[]).map(m=>m.id));
        const nsubs=[...subs]; nsubs[si]={...subs[si],models:[...(subs[si].models||[]),...item.models.filter(m=>!have.has(m.id))]};
        cats[ci]={...c,subCategories:nsubs};
      }
    } else if(e.subId){
      let subs=[...(c.subCategories||[])]; let si=subs.findIndex(s=>s.id===e.subId);
      if(si<0){ subs.push({id:e.subId,name:e.subName||'תת-קטגוריה משוחזרת',models:[]}); si=subs.length-1; }
      subs[si]={...subs[si],models:placeAt(subs[si].models||[],item,e.index)};
      cats[ci]={...c,subCategories:subs};
    } else {
      cats[ci]={...c,models:placeAt(c.models||[],item,e.index)};
    }
  }
  brands[bi]={...b,categories:cats};
  return {...d,brands};
}

// ── UI ──
const TRASH_KIND = {model:{icon:'❄️',label:'דגם'},category:{icon:'📁',label:'קטגוריה'},subcategory:{icon:'📂',label:'תת-קטגוריה'}};
function TrashModal({items,onRestore,onPurge,onEmpty,onClose}){
  const [q,setQ]=useState('');
  const [busy,setBusy]=useState(null);
  const list=items.filter(e=>!q.trim()||[e.name,e.brandName,e.catName,e.subName].some(s=>String(s||'').toLowerCase().includes(q.trim().toLowerCase())));
  const run=async(e,fn)=>{ if(busy)return; setBusy(e.id); try{await fn(e);}finally{setBusy(null);} };
  return(
    <Modal onClose={onClose} wide title={'🗑️ סל מיחזור'+(items.length?' ('+items.length+')':'')}>
      <div style={{fontSize:12.5,color:'var(--sub)',marginBottom:12,lineHeight:1.6}}>
        דגמים, קטגוריות ותתי-קטגוריות שנמחקו נשמרים כאן. לחץ <strong>↩ שחזר</strong> כדי להחזיר אותם למקום המקורי (עם כל החלקים והתמונות). רק "מחק לצמיתות" מוחק באמת.
      </div>
      {items.length>0&&(
        <div style={{display:'flex',gap:8,marginBottom:12,flexWrap:'wrap'}}>
          <input value={q} onChange={e=>setQ(e.target.value)} placeholder="🔍 חיפוש בסל..." style={{flex:1,minWidth:120,...INS,padding:'7px 12px'}}/>
          <button onClick={onEmpty} style={sB('var(--red)')}>🗑 רוקן את הסל</button>
        </div>
      )}
      <div style={{maxHeight:'55vh',overflowY:'auto'}}>
        {!items.length&&<div className="empty-state"><div className="icon">🗑️</div>סל המיחזור ריק</div>}
        {items.length>0&&!list.length&&<div style={{textAlign:'center',color:'var(--sub)',padding:24}}>לא נמצאו תוצאות</div>}
        {list.map(e=>{
          const k=TRASH_KIND[e.kind]||TRASH_KIND.model;
          const path=[e.brandName,e.kind==='category'?null:e.catName,e.subName].filter(Boolean).join(' › ');
          return(
            <div key={e.id} style={{display:'flex',gap:10,alignItems:'center',padding:'10px 12px',borderRadius:10,border:'1px solid var(--border)',marginBottom:8,background:'var(--card)',opacity:busy===e.id?.5:1,flexWrap:'wrap'}}>
              <span style={{fontSize:22,flexShrink:0}}>{k.icon}</span>
              <div style={{flex:'1 1 160px',minWidth:0}}>
                <div style={{fontWeight:800,fontSize:13.5,color:'var(--text)',wordBreak:'break-word'}}>
                  {e.name} <span className="badge" style={{background:'var(--primary-light)',color:'var(--primary)',marginRight:4}}>{k.label}</span>
                </div>
                <div className="tc-meta">{path}{e.kind!=='model'?' · '+e.modelCount+' דגמים':''} · {e.partCount.toLocaleString()} חלקים</div>
                <div className="tc-meta">נמחק: {e.tsText||'עכשיו'}{e.actor?' · '+e.actor:''}</div>
              </div>
              <div style={{display:'flex',gap:6,flexShrink:0}}>
                <button disabled={!!busy} onClick={()=>run(e,onRestore)} style={{...sB('var(--green)'),padding:'7px 14px',fontSize:12.5}}>↩ שחזר</button>
                <button disabled={!!busy} onClick={()=>run(e,onPurge)} style={{...sB('var(--red)'),padding:'7px 12px',fontSize:12.5}}>✕ מחק לצמיתות</button>
              </div>
            </div>
          );
        })}
      </div>
      <button onClick={onClose} style={{width:'100%',marginTop:12,...BST}}>סגור</button>
    </Modal>
  );
}

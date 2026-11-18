// ══════════ FULL BACKUP (ZIP) — structure + parts list + Excel + all images ══════════
// ZIP layout:
//   backup-data.json   ← the whole catalog (brands/categories/models/parts/settings); images are file paths
//   parts-list.xlsx    ← readable parts list (one sheet per brand + "כל הנתונים")
//   README.txt         ← short explanation
//   images/<brand>/<category>[/<sub-category>]/<model>/<n>.jpg
// Restore: menu → "שחזור מגיבוי ZIP" (rebuilds the catalog + the images from this very ZIP).

// Walks every model — top-level models of a category AND models inside sub-categories.
function forEachModel(data, fn){
  (data.brands||[]).forEach(b=>(b.categories||[]).forEach(c=>{
    (c.models||[]).forEach(m=>fn(b,c,null,m));
    (c.subCategories||[]).forEach(sc=>(sc.models||[]).forEach(m=>fn(b,c,sc,m)));
  }));
}
function countCatalog(data){
  let models=0,parts=0,images=0;
  forEachModel(data,(b,c,sc,m)=>{models++;parts+=(m.parts||[]).length;images+=(m.images||[]).length;});
  return {brands:(data.brands||[]).length,models,parts,images};
}
const safeName = s => {
  let t=String(s==null?'':s).replace(/[\\\/:*?"<>|\u0000-\u001f]/g,'_').replace(/\s+/g,' ').trim().replace(/[. ]+$/,'');
  if(t.length>60)t=t.slice(0,60).trim();
  return t||'_';
};
const MIME_EXT = {'image/jpeg':'jpg','image/jpg':'jpg','image/png':'png','image/webp':'webp','image/gif':'gif','image/svg+xml':'svg','image/bmp':'bmp'};
const EXT_MIME = {jpg:'image/jpeg',jpeg:'image/jpeg',png:'image/png',webp:'image/webp',gif:'image/gif',svg:'image/svg+xml',bmp:'image/bmp'};

// Builds the Excel workbook of the entire catalog (also used by the "ייצוא ל-Excel" menu item).
function buildCatalogWorkbook(data){
  const wb = XLSX.utils.book_new();
  const defaultOrder = ['ref','nameHe','nameEn','mfgPn','tadPn'];
  const colNameMap = {};
  DCOLS().forEach(c=>{colNameMap[c.id]=c.name;});
  const extraIds = [];
  forEachModel(data,(b,c,sc,m)=>{
    (m.columns||[]).forEach(col=>{
      if(!colNameMap[col.id]) colNameMap[col.id]=col.name;
      if(!defaultOrder.includes(col.id) && !extraIds.includes(col.id)) extraIds.push(col.id);
    });
  });
  const colIds   = [...defaultOrder, ...extraIds];
  const colNames = colIds.map(id=>colNameMap[id]||id);
  const fixedHead = ['שם דגם','שמות נרדפים','הערות דגם','מספר שרטוטים/תמונות'];
  const allHeader = ['מותג','קטגוריה', ...fixedHead, ...colNames, 'נפוץ','סטטוס'];
  const allRows = [allHeader];
  const usedNames = new Set();
  (data.brands||[]).forEach(b=>{
    const brandHeader = ['קטגוריה', ...fixedHead, ...colNames, 'נפוץ','סטטוס'];
    const brandRows = [brandHeader];
    let brandHasParts = false;
    (b.categories||[]).forEach(cat=>{
      const lists = [{label:cat.name,models:cat.models||[]}, ...(cat.subCategories||[]).map(sc=>({label:cat.name+' / '+sc.name,models:sc.models||[]}))];
      lists.forEach(({label,models})=>models.forEach(m=>{
        if(!(m.parts||[]).length) return;
        brandHasParts = true;
        const modelInfo = [m.name, (m.synonyms||[]).join(' | '), m.notes||'', (m.images||[]).length||0];
        m.parts.forEach(p=>{
          const vals = colIds.map(id=>(p.values&&p.values[id])||'');
          const tail = [p.pinned?'נפוץ':'', p.discontinued?'הופסק לייצור':''];
          brandRows.push([label, ...modelInfo, ...vals, ...tail]);
          allRows.push([b.name, label, ...modelInfo, ...vals, ...tail]);
        });
      }));
    });
    if(!brandHasParts) return;
    const ws = XLSX.utils.aoa_to_sheet(brandRows);
    ws['!cols'] = brandHeader.map(()=>({wch:18}));
    let sheetName = String(b.name).replace(/[\\\/:*?\[\]]/g,'').slice(0,31) || 'מותג';
    if(usedNames.has(sheetName.toLowerCase())) sheetName = sheetName.slice(0,25)+gid().slice(0,5);
    usedNames.add(sheetName.toLowerCase());
    XLSX.utils.book_append_sheet(wb, ws, sheetName);
  });
  const wsAll = XLSX.utils.aoa_to_sheet(allRows);
  wsAll['!cols'] = allHeader.map(()=>({wch:18}));
  XLSX.utils.book_append_sheet(wb, wsAll, 'כל הנתונים');
  return wb;
}

const yieldUI = () => new Promise(r=>setTimeout(r,0));

async function fetchImageBytes(url){
  const ctl = (typeof AbortController!=='undefined') ? new AbortController() : null;
  const timer = ctl ? setTimeout(()=>ctl.abort(),15000) : null;
  try{
    const resp = await fetch(url, ctl?{signal:ctl.signal}:undefined);
    if(!resp.ok) throw new Error('HTTP '+resp.status);
    const type = (resp.headers.get('content-type')||'').split(';')[0].trim().toLowerCase();
    const buf = await resp.arrayBuffer();
    return {buf,type};
  } finally { if(timer) clearTimeout(timer); }
}

// onProgress(percent 0-100, message)
async function buildFullBackupZip(data, onProgress){
  const report = (p,m)=>{ if(onProgress) onProgress(Math.max(0,Math.min(100,Math.round(p))), m||''); };
  const zip = new JSZip();
  const stats = countCatalog(data);
  const usedFolders = new Set();
  let done = 0, saved = 0, linked = 0;
  const failed = [];
  report(1,'מכין את מבנה הגיבוי...');
  const brands = [];
  for(const b of (data.brands||[])){
    const cats = [];
    for(const c of (b.categories||[])){
      const mapModel = async (m, sc) => {
        const refs = [];
        const imgs = m.images||[];
        if(imgs.length){
          let folder = ['images', safeName(b.name), safeName(c.name)];
          if(sc) folder.push(safeName(sc.name));
          folder.push(safeName(m.name));
          let folderPath = folder.join('/');
          if(usedFolders.has(folderPath)) folderPath += '__'+String(m.id).slice(0,6);
          usedFolders.add(folderPath);
          for(let i=0;i<imgs.length;i++){
            const src = imgs[i];
            const n = i+1;
            try{
              if(typeof src==='string' && src.startsWith('data:')){
                const mm = /^data:([^;,]+)(;base64)?,/.exec(src);
                if(!mm) throw new Error('פורמט תמונה לא מוכר');
                const ext = MIME_EXT[mm[1].toLowerCase()]||'jpg';
                const path = folderPath+'/'+n+'.'+ext;
                const payload = src.slice(src.indexOf(',')+1);
                if(mm[2]) zip.file(path, payload, {base64:true, compression:'STORE'});
                else zip.file(path, decodeURIComponent(payload), {compression:'STORE'});
                refs.push(path); saved++;
              } else if(typeof src==='string' && /^https?:\/\//i.test(src)){
                try{
                  const {buf,type} = await fetchImageBytes(src);
                  const urlExt = (src.split('?')[0].split('.').pop()||'').toLowerCase();
                  const ext = MIME_EXT[type] || (EXT_MIME[urlExt]?urlExt:'jpg');
                  const path = folderPath+'/'+n+'.'+ext;
                  zip.file(path, buf, {compression:'STORE'});
                  refs.push(path); saved++;
                } catch(e){
                  // external image that the browser is not allowed to download — keep the link itself
                  refs.push(src); linked++; failed.push(m.name+' — '+src);
                }
              } else { refs.push(src); }
            } catch(e){ refs.push(src); failed.push(m.name+' — '+(e.message||e)); }
            done++;
            if(done%8===0){ report(5+85*(done/Math.max(1,stats.images)), 'מוסיף תמונות... '+done+' / '+stats.images); await yieldUI(); }
          }
        }
        return {...m, images:refs};
      };
      const models = [];
      for(const m of (c.models||[])) models.push(await mapModel(m,null));
      const subs = [];
      for(const sc of (c.subCategories||[])){
        const sm = [];
        for(const m of (sc.models||[])) sm.push(await mapModel(m,sc));
        subs.push({...sc, models:sm});
      }
      cats.push({...c, models, subCategories:subs});
    }
    brands.push({...b, categories:cats});
  }
  report(91,'כותב את קובץ הנתונים...');
  const out = {...data, brands, _backup:{version:2, created:new Date().toISOString(), stats, imagesFolder:'images/'}};
  zip.file('backup-data.json', JSON.stringify(out,null,2));
  report(93,'יוצר קובץ Excel עם רשימת החלקים...');
  await yieldUI();
  try{
    const wb = buildCatalogWorkbook(data);
    zip.file('parts-list.xlsx', XLSX.write(wb,{type:'array',bookType:'xlsx'}));
  } catch(e){ failed.push('Excel — '+(e.message||e)); }
  const dt = new Date();
  const readme = [
    'גיבוי מלא של קטלוג חלקי החילוף',
    'נוצר: '+dt.toLocaleDateString('he-IL')+' '+dt.toLocaleTimeString('he-IL'),
    '',
    'תוכן הגיבוי:',
    '• backup-data.json  — כל הקטלוג: מותגים, קטגוריות, דגמים, רשימות חלקי חילוף והגדרות. התמונות מופיעות בו כנתיב לקובץ בתיקיית images.',
    '• parts-list.xlsx   — רשימת חלקי החילוף בצורה קריאה (גליון לכל מותג + גליון "כל הנתונים").',
    '• images/           — כל התמונות והשרטוטים, מסודרים לפי מותג / קטגוריה / דגם.',
    '',
    'סטטיסטיקה: '+stats.brands+' מותגים · '+stats.models+' דגמים · '+stats.parts+' חלקים · '+stats.images+' תמונות',
    '',
    'שחזור: באתר → תפריט ⋮ → "שחזור מגיבוי ZIP" ובחירת הקובץ הזה (אין לחלץ אותו לפני כן).',
    failed.length?('\nשים לב — '+failed.length+' תמונות לא נכנסו כקובץ (נשמר רק הקישור):\n'+failed.join('\n')):''
  ].join('\n');
  zip.file('README.txt', readme);
  report(95,'דוחס ויוצר את קובץ ה-ZIP...');
  const blob = await zip.generateAsync({type:'blob', compression:'DEFLATE', compressionOptions:{level:6}, streamFiles:true}, meta=>report(95+4*(meta.percent/100),'דוחס ויוצר את קובץ ה-ZIP...'));
  report(100,'הגיבוי מוכן');
  const stamp = dt.toISOString().slice(0,10);
  return {blob, fileName:'ac-full-backup-'+stamp+'.zip', stats, savedImages:saved, linkedImages:linked, failed, size:blob.size};
}

// Reads a ZIP created by buildFullBackupZip and returns a catalog `data` object with images restored.
async function readFullBackupZip(file){
  const zip = await JSZip.loadAsync(file);
  const jf = zip.file('backup-data.json');
  if(!jf) throw new Error('הקובץ אינו גיבוי מלא תקין (חסר backup-data.json)');
  const d = JSON.parse(await jf.async('string'));
  if(!d || !Array.isArray(d.brands)) throw new Error('קובץ הנתונים בגיבוי פגום');
  delete d._backup;
  const resolve = async src => {
    if(typeof src!=='string' || !src.startsWith('images/')) return src;
    const f = zip.file(src);
    if(!f) return null;
    const ext = (src.split('.').pop()||'jpg').toLowerCase();
    const b64 = await f.async('base64');
    return 'data:'+(EXT_MIME[ext]||'image/jpeg')+';base64,'+b64;
  };
  let missing = 0, n = 0;
  const fix = async m => {
    const out = [];
    for(const s of (m.images||[])){
      const r = await resolve(s);
      if(r==null) missing++; else out.push(r);
      if(++n%10===0) await yieldUI();
    }
    m.images = out;
  };
  for(const b of d.brands) for(const c of (b.categories||[])){
    for(const m of (c.models||[])) await fix(m);
    for(const sc of (c.subCategories||[])) for(const m of (sc.models||[])) await fix(m);
  }
  d._missingImages = missing;
  return d;
}

function downloadBlob(blob, fileName){
  const a = document.createElement('a');
  const url = URL.createObjectURL(blob);
  a.href = url; a.download = fileName;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(()=>URL.revokeObjectURL(url), 60000);
}
const fmtBytes = n => n>=1048576 ? (n/1048576).toFixed(1)+' MB' : Math.max(1,Math.round(n/1024))+' KB';

// ── Modal ──
function FullBackupModal({data,onClose}){
  const [state,setState] = useState('idle'); // idle | running | done | error
  const [pct,setPct] = useState(0);
  const [msg,setMsg] = useState('');
  const [res,setRes] = useState(null);
  const [err,setErr] = useState('');
  const stats = useMemo(()=>countCatalog(data),[data]);
  const start = async () => {
    setState('running'); setPct(0); setMsg('מתחיל...'); setErr('');
    try{
      const r = await buildFullBackupZip(data,(p,m)=>{setPct(p);setMsg(m);});
      downloadBlob(r.blob, r.fileName);
      setRes(r); setState('done');
    } catch(e){ console.error(e); setErr(e.message||String(e)); setState('error'); }
  };
  const running = state==='running';
  return(
    <Modal onClose={running?()=>{}:onClose} title="🗜️ גיבוי מלא (ZIP)">
      <div style={{fontSize:13,color:'var(--text2)',lineHeight:1.7,marginBottom:12}}>
        קובץ ZIP אחד עם <strong>כל הקטלוג</strong>: רשימות חלקי החילוף, המבנה (מותגים / קטגוריות / דגמים), קובץ Excel וכל <strong>התמונות</strong> (מסודרות בתיקיות לפי מותג וקטגוריה ודגם).
      </div>
      <div style={{display:'grid',gridTemplateColumns:'repeat(4,1fr)',gap:8,marginBottom:14}}>
        {[['🏷️','מותגים',stats.brands],['❄️','דגמים',stats.models],['🔩','חלקים',stats.parts],['🖼️','תמונות',stats.images]].map(([ic,lb,v])=>(
          <div key={lb} style={{background:'var(--row2)',borderRadius:10,padding:'10px 6px',textAlign:'center',border:'1px solid var(--border)'}}>
            <div style={{fontSize:18}}>{ic}</div>
            <div style={{fontWeight:800,fontSize:16,color:'var(--text)'}}>{v.toLocaleString()}</div>
            <div className="tc-meta">{lb}</div>
          </div>
        ))}
      </div>
      {running&&(
        <div style={{marginBottom:14}}>
          <div style={{height:12,background:'var(--border)',borderRadius:8,overflow:'hidden',marginBottom:6}}>
            <div style={{height:'100%',width:pct+'%',background:'var(--primary)',transition:'width .2s',borderRadius:8}}/>
          </div>
          <div style={{fontSize:12,color:'var(--sub)',display:'flex',justifyContent:'space-between'}}><span>{msg}</span><strong>{pct}%</strong></div>
        </div>
      )}
      {state==='done'&&res&&(
        <div style={{background:'var(--green-bg)',border:'1px solid var(--green)',borderRadius:10,padding:'12px 14px',marginBottom:14,fontSize:13,color:'var(--green)',lineHeight:1.7}}>
          <div style={{fontWeight:800}}>✅ הגיבוי ירד למחשב</div>
          <div>{res.fileName} · {fmtBytes(res.size)}</div>
          <div>{res.savedImages.toLocaleString()} תמונות נשמרו כקבצים</div>
          {res.failed.length>0&&<div style={{color:'var(--orange)',marginTop:4}}>⚠ {res.failed.length} תמונות חיצוניות לא ניתנו להורדה — נשמר רק הקישור שלהן (פירוט בקובץ README.txt)</div>}
        </div>
      )}
      {state==='error'&&<div style={{background:'var(--red-bg)',border:'1px solid var(--red)',borderRadius:10,padding:'12px 14px',marginBottom:14,fontSize:13,color:'var(--red)'}}>❌ הגיבוי נכשל: {err}</div>}
      <div style={{display:'flex',gap:8}}>
        {state!=='done'&&<button onClick={start} disabled={running} style={{flex:1,...BPr(running?'#9aa5b1':'var(--primary)')}}>{running?'⏳ יוצר גיבוי...':state==='error'?'↻ נסה שוב':'🗜️ צור והורד גיבוי'}</button>}
        <button onClick={onClose} disabled={running} style={{flex:state==='done'?1:undefined,...BST,padding:'11px 18px',opacity:running?.5:1}}>{state==='done'?'סגור':'ביטול'}</button>
      </div>
    </Modal>
  );
}

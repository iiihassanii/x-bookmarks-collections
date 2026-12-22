import {ACCOUNT, POST, categories, loadData, assignment} from './model.js';
import {UUID, MAX_RULES, MAX_CONDITIONS, cleanCondition, smartMatch} from './organization.js';
import {readTagStyles} from './tag-style.js';
import {MAX_TAGS, MAX_POST_TAGS, metadata, normalized} from './productivity.js';

export const MAX_BACKUP_BYTES=4*1024*1024, MAX_BACKUP_POSTS=20000;
const FORMAT='x-bookmarks-collections', MAX_FOLDERS=30, DAY=86400000;
const fail=(code='backupInvalid')=>{throw new Error(code);};
const object=v=>v!==null && typeof v==='object' && Object.getPrototypeOf(v)===Object.prototype;
const keys=(v,k)=>object(v)&&Object.keys(v).length===k.length&&k.every(x=>Object.hasOwn(v,x));
const validId=v=>typeof v==='string' && POST.test(v);
const validUuid=v=>typeof v==='string' && UUID.test(v);
const validName=v=>typeof v==='string' && v.length<=32 && !!normalized(v);
const validTime=(v,now)=>Number.isSafeInteger(v)&&v>0&&v<=now+DAY;
const folderKey=id=>`xbc:folder:${id}`, postKey=id=>`xbc:post:${id}`;
const exactKeys={text:['kind','value'],author:['kind','value'],tag:['kind','value'],unread:['kind'],date:['kind','start','end']};

// Backups hold local metadata only. Indexed posts contribute IDs, never cached content.
export function makeBackup(data,owner,now=Date.now()) {
  const ids=new Set([...data.known,...data.index.map(([id])=>id)]);
  const removed=new Set(data.removed.filter(([,at])=>at>now-DAY&&at<=now).map(([id])=>id));
  const bookmarks=[];
  for (const id of ids) {
    if (removed.has(id)) continue;
    const m=metadata(data,id);
    bookmarks.push({id,folder:assignment(data,id),tags:m.tags,read:m.read,archived:m.archived,savedAt:m.savedAt});
  }
  const styled=Object.keys(data.tagStyles).length!==0;
  const doc={format:FORMAT,version:styled?2:1,owner,createdAt:now,collections:categories(data),tags:Object.entries(data.tags),bookmarks,smart:data.organization.smart,quick:data.organization.quick,...(styled?{tagStyles:data.tagStyles}:{})};
  const text=JSON.stringify(doc,null,2);
  parseBackup(text,owner,now);
  return text;
}

export function parseBackup(text,owner,now=Date.now()) {
  if (typeof text!=='string'||!text.trim()) fail();
  if (text.length>MAX_BACKUP_BYTES || new TextEncoder().encode(text).length>MAX_BACKUP_BYTES) fail('backupTooLarge');
  let doc;
  try { doc=JSON.parse(text); } catch { fail(); }
  if (!object(doc)||doc.format!==FORMAT) fail();
  if (![1,2].includes(doc.version)) fail('backupVersion');
  const fields=['format','version','owner','createdAt','collections','tags','bookmarks','smart','quick'];
  if (doc.version===2) fields.push('tagStyles');
  if (!keys(doc,fields)||
      typeof doc.owner!=='string'||!ACCOUNT.test(doc.owner)||!validTime(doc.createdAt,now)) fail();
  if (doc.owner!==owner) fail('backupOwner');
  const entities=(value,limit,folder)=>{
    if (!Array.isArray(value)||value.length>limit) fail();
    const ids=new Set(),names=new Set();
    return new Map(value.map(pair=>{
      if (!Array.isArray(pair)||pair.length!==2||!validUuid(pair[0])||!validName(pair[1])) fail();
      const [id,name]=pair,key=normalized(name);
      if (ids.has(id)||names.has(key)||(folder&&key===normalized('الكل'))) fail();
      ids.add(id); names.add(key); return [id,name.trim()];
    }));
  };
  const collections=entities(doc.collections,MAX_FOLDERS,true), tags=entities(doc.tags,MAX_TAGS,false);
  const tagStyles=doc.version===2?readTagStyles(doc.tagStyles,Object.fromEntries(tags),'backupInvalid'):{};
  if (!Array.isArray(doc.bookmarks)) fail();
  if (doc.bookmarks.length>MAX_BACKUP_POSTS) fail('backupTooLarge');
  const posts=new Map(); let duplicateRows=0;
  for (const p of doc.bookmarks) {
    if (!keys(p,['id','folder','tags','read','archived','savedAt'])||!validId(p.id)||
        (p.folder!==null&&!collections.has(p.folder))||!Array.isArray(p.tags)||p.tags.length>MAX_POST_TAGS||
        new Set(p.tags).size!==p.tags.length||p.tags.some(tag=>!tags.has(tag))||typeof p.read!=='boolean'||
        typeof p.archived!=='boolean'||(p.savedAt!==null&&!validTime(p.savedAt,now))) fail();
    if (posts.has(p.id)) duplicateRows++; else posts.set(p.id,p);
  }
  const condition=c=>{
    if (!object(c)||typeof c.kind!=='string'||!Object.hasOwn(exactKeys,c.kind)||!keys(c,exactKeys[c.kind])) fail();
    return cleanCondition(c,'backupInvalid');
  };
  const rules=(value,smart)=>{
    if (!Array.isArray(value)||value.length>MAX_RULES) fail();
    const ids=new Set(),names=new Set();
    return value.map(r=>{
      if (!keys(r,smart?['id','label','mode','conditions']:['id','label','folder','enabled','condition'])||!validUuid(r.id)||!validName(r.label)) fail();
      const label=r.label.trim(), name=normalized(label);
      if (ids.has(r.id)||names.has(name)) fail();
      ids.add(r.id); names.add(name);
      if (smart) {
        if (!['all','any'].includes(r.mode)||!Array.isArray(r.conditions)||!r.conditions.length||r.conditions.length>MAX_CONDITIONS) fail();
        return {id:r.id,label,mode:r.mode,conditions:r.conditions.map(condition)};
      }
      if (!validUuid(r.folder)||typeof r.enabled!=='boolean') fail();
      const c=condition(r.condition);
      if (!['text','author'].includes(c.kind)) fail();
      return {id:r.id,label,folder:r.folder,enabled:r.enabled,condition:c};
    });
  };
  return {owner,createdAt:doc.createdAt,collections,tags,tagStyles,posts,duplicateRows,smart:rules(doc.smart,true),quick:rules(doc.quick,false)};
}

// Pure, deterministic merge. Existing known records, rules, preview choices, and presentation are not replaced.
export function planRestore(data,file,now=Date.now()) {
  const next=loadData(data);
  const details={folders:[],tags:[],rules:[]};
  const stats={createdAt:file.createdAt,createdFolders:0,matchedFolders:0,createdTags:0,matchedTags:0,
    importedPosts:0,keptPosts:0,skippedPosts:0,duplicateRows:file.duplicateRows,createdRules:0,skippedRules:0};
  const mergeEntities=(source,prior,target,key,cap,added,matched,group)=>{
    const dest=new Map(prior), names=new Map([...dest].map(([id,label])=>[normalized(label),id]));
    const map=new Map();
    // Reserve explicit stable IDs before matching names and then adding genuinely new values.
    for (const [id] of source) if (dest.has(id)) {map.set(id,id);stats[matched]++;details[group].push({from:source.get(id),to:dest.get(id)});}
    for (const [id,name] of source) {
      if (map.has(id)) continue;
      const same=names.get(normalized(name));
      if (same) {map.set(id,same);stats[matched]++;details[group].push({from:name,to:dest.get(same)});continue;}
      if (dest.size>=cap) fail('backupCapacity');
      dest.set(id,name); names.set(normalized(name),id); map.set(id,id); target[key(id)]=name; stats[added]++; details[group].push({from:name,to:null});
    }
    return map;
  };
  const folders=mergeEntities(file.collections,categories(next),next.folders,folderKey,MAX_FOLDERS,'createdFolders','matchedFolders','folders');
  const oldTagIds=new Set(Object.keys(next.tags));
  const tags=mergeEntities(file.tags,Object.entries(next.tags),next.tags,id=>id,MAX_TAGS,'createdTags','matchedTags','tags');
  for (const [id,style] of Object.entries(file.tagStyles||{})) if (!oldTagIds.has(tags.get(id))) next.tagStyles[tags.get(id)]={...style};
  const known=new Set(next.known), removed=new Set(next.removed.filter(([,at])=>at>now-DAY&&at<=now).map(([id])=>id));
  for (const [id,p] of file.posts) {
    if (removed.has(id)) {stats.skippedPosts++;continue;}
    if (known.has(id)) {stats.keptPosts++;continue;}
    known.add(id); stats.importedPosts++;
    if (p.folder!==null) next.folders[postKey(id)]=folders.get(p.folder);
    const mapped=[...new Set(p.tags.map(t=>tags.get(t)))];
    if (mapped.length||p.read||p.archived||p.savedAt) next.meta[id]={tags:mapped,...(p.read?{read:true}:{}),...(p.archived?{archived:true}:{}),...(p.savedAt?{savedAt:p.savedAt}:{})};
  }
  next.known=[...known];
  for (const kind of ['smart','quick']) {
    const dest=next.organization[kind], ids=new Set(dest.map(r=>r.id)), names=new Set(dest.map(r=>normalized(r.label)));
    for (const r of file[kind]) {
      const name=normalized(r.label);
      if (ids.has(r.id)||names.has(name)||(kind==='smart'?r.conditions.some(c=>c.kind==='tag'&&!tags.has(c.value)):!folders.has(r.folder))) {stats.skippedRules++;details.rules.push({name:r.label,action:'skipped'});continue;}
      if (dest.length>=MAX_RULES) fail('backupCapacity');
      const mapped=kind==='smart'?{...r,conditions:r.conditions.map(c=>c.kind==='tag'?{...c,value:tags.get(c.value)}:c)}:{...r,folder:folders.get(r.folder)};
      dest.push(mapped); ids.add(r.id); names.add(name); stats.createdRules++; details.rules.push({name:r.label,action:'added'});
    }
  }
  const changed=Boolean(stats.createdFolders||stats.createdTags||stats.importedPosts||stats.createdRules);
  if (changed) next.revision++;
  return {data:next,summary:{...stats,changed,details}};
}

export function statistics(items,folders,now=Date.now(),smart=[]) {
  const known=new Map(items.map(p=>[p.id,p])), counts=new Map(folders.map(([id,name])=>[id,{name,count:0}]));
  const authors=new Map(), months=new Map(), smartCounts=smart.map(rule=>({rule,count:0})); let unread=0, archived=0, unassigned=0, withAuthor=0, withDate=0;
  const current=new Date(now);
  for (let i=5;i>=0;i--) {
    const month=new Date(current.getFullYear(),current.getMonth()-i,1);
    months.set(`${month.getFullYear()}-${month.getMonth()}`,{at:month.valueOf(),count:0});
  }
  for (const p of known.values()) {
    if (!p.read) unread++;
    if (p.archived) archived++;
    else for (const entry of smartCounts) if (smartMatch(entry.rule,p)) entry.count++;
    if (counts.has(p.folder)) counts.get(p.folder).count++; else unassigned++;
    if (typeof p.handle==='string'&&/^@[a-z0-9_]{1,15}$/i.test(p.handle)) {
      const h=p.handle.toLowerCase(); withAuthor++; authors.set(h,(authors.get(h)||0)+1);
    }
    if (Number.isSafeInteger(p.savedAt)&&p.savedAt>0&&p.savedAt<=now) {
      const d=new Date(p.savedAt); withDate++;
      const month=months.get(`${d.getFullYear()}-${d.getMonth()}`); if (month) month.count++;
    }
  }
  return {total:known.size,unread,archived,unassigned,collections:[...counts.values()],smartCollections:smartCounts.map(({rule,count})=>({name:rule.label,count})),withAuthor,withDate,
    authors:withAuthor>=2?[...authors].sort((a,b)=>b[1]-a[1]||(a[0]<b[0]?-1:1)).slice(0,5):[],
    months:[...months.values()].some(m=>m.count>0)?[...months.values()]:[]};
}

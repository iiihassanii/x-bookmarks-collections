import {cleanTagStyle,readTagStyles,sameTagStyle} from './tag-style.js';

export const ID = /^\d{1,25}$/;
const TAG = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
export const MAX_TAGS = 100, MAX_POST_TAGS = 30, MAX_BULK = 100;
export const VIEWS = ['grid','list'], SORTS = ['default','newest','oldest','author'];
export const defaultPresentation = () => ({view:'grid',sort:'default'});
const fail = (code='invalidStorage') => { throw new Error(code); };
const object = v => v !== null && typeof v === 'object' && Object.getPrototypeOf(v) === Object.prototype;
const validId = id => typeof id === 'string' && ID.test(id);
const tagId = id => typeof id === 'string' && TAG.test(id);
const tagName = s => typeof s === 'string' && s.length <= 32 && normalized(s).length > 0;
export const normalized = s => s.normalize('NFKC').toLowerCase().replace(/[\u064B-\u065F\u0670\u0640]/g,'').trim();
const savedDate = v => Number.isSafeInteger(v) && v > 0 && v <= 8640000000000000;

export function loadProductivity(data, raw, known) {
  if (![2,3].includes(raw.version)) {
    if (['tags','tagStyles','meta','presentation'].some(key=>Object.hasOwn(raw,key))) fail();
    return;
  }
  if (!object(raw.tags) || !object(raw.meta) || !object(raw.presentation) || !VIEWS.includes(raw.presentation.view) || !SORTS.includes(raw.presentation.sort)) fail();
  if (Object.keys(raw.tags).length > MAX_TAGS) fail();
  const names=new Set();
  for (const [id,label] of Object.entries(raw.tags)) {
    if (!tagId(id) || !tagName(label) || names.has(normalized(label))) fail();
    data.tags[id]=label; names.add(normalized(label));
  }
  if (Object.hasOwn(raw,'tagStyles')) {
    if (raw.version!==3) fail();
    data.tagStyles=readTagStyles(raw.tagStyles,data.tags,'invalidStorage');
  }
  for (const [id,p] of Object.entries(raw.meta)) {
    if (!validId(id) || !object(p) || (p.read !== undefined && typeof p.read !== 'boolean') || (p.archived !== undefined && (raw.version!==3 || typeof p.archived!=='boolean')) || (p.savedAt !== undefined && !savedDate(p.savedAt))) fail();
    const tags = p.tags ?? [];
    if (!Array.isArray(tags) || tags.length > MAX_POST_TAGS || new Set(tags).size !== tags.length || tags.some(t=>!tagId(t)||!Object.hasOwn(data.tags,t))) fail();
    if (tags.length || p.read || p.savedAt || p.archived) {
      data.meta[id]={tags:[...tags],...(p.read ? {read:true} : {}),...(p.savedAt ? {savedAt:p.savedAt} : {}),...(p.archived ? {archived:true} : {})};
      known.add(id);
    }
  }
  data.presentation={view:raw.presentation.view,sort:raw.presentation.sort};
}

const checkedName = (data,input,except) => {
  if (!tagName(input)) fail('tagNameInvalid');
  if (Object.entries(data.tags).some(([id,label])=>id!==except && normalized(label)===normalized(input))) fail('tagNameTaken');
  return input.trim();
};
const tagList = (data,values) => {
  if (!Array.isArray(values) || values.some(id=>!tagId(id) || !Object.hasOwn(data.tags,id))) fail('staleTag');
  const ids=[...new Set(values)].sort();
  if (ids.length>MAX_POST_TAGS) fail('postTagLimit');
  return ids;
};
const same = (a,b) => a.length===b.length && a.every((id,i)=>id===b[i]);
const getMeta = (data,id) => data.meta[id] || {tags:[]};
function putMeta(data,id,value,known) {
  if (value.tags.length || value.read || value.savedAt || value.archived) { data.meta[id]=value; known.add(id); }
  else delete data.meta[id];
}
export function recordSave(data,id,known,now) {
  if (!savedDate(now)) return false;
  const meta=getMeta(data,id);
  if (meta.savedAt===now) return false;
  putMeta(data,id,{...meta,savedAt:now},known); return true;
}
export const removeProductivity = (data,id) => { delete data.meta[id]; };
export function metadata(data,id) {
  const m=getMeta(data,id);
  return {tags:m.tags,read:!!m.read,savedAt:m.savedAt||null,archived:!!m.archived};
}

export const readLaterIds = items => items.filter(item=>!item.read&&!item.archived).map(item=>item.id);
export function markReadLater(data, ids, known) {
  for (const id of ids) putMeta(data,id,{...getMeta(data,id),read:true},known);
  return ids.length>0;
}

export function applyProductivity(data,command,known,isEligible,folderAction) {
  const {op,id}=command;
  if (op==='tagCreate') {
    if (Object.keys(data.tags).length>=MAX_TAGS) fail('tagLimit');
    const name=checkedName(data,command.label), style=cleanTagStyle(command.style===undefined?{}:command.style), id=crypto.randomUUID();
    data.tags[id]=name;
    if (style.color||style.icon) data.tagStyles[id]=style;
    return true;
  }
  if (['tagRename','tagEdit','tagDelete'].includes(op)) {
    if (!tagId(id) || !Object.hasOwn(data.tags,id) || data.tags[id]!==command.expected) fail('staleTag');
    const current=data.tagStyles[id];
    if ((op==='tagEdit' || command.expectedStyle!==undefined) && !sameTagStyle(current,cleanTagStyle(command.expectedStyle))) fail('staleTag');
    if (op==='tagRename' || op==='tagEdit') {
      const name=checkedName(data,command.label,id), style=op==='tagEdit'?cleanTagStyle(command.style):(current||{});
      if (name===data.tags[id] && sameTagStyle(current,style)) return false;
      data.tags[id]=name;
      if (style.color||style.icon) data.tagStyles[id]=style; else delete data.tagStyles[id];
      return true;
    }
    const linked=Object.entries(data.meta).filter(([,m])=>m.tags.includes(id));
    if (linked.length!==command.expectedCount) fail('staleTag');
    for (const [post,m] of linked) putMeta(data,post,{...m,tags:m.tags.filter(t=>t!==id)},known);
    delete data.tags[id]; delete data.tagStyles[id]; return true;
  }
  if (op==='presentation') {
    const {field,value}=command;
    if (!(field==='view'&&VIEWS.includes(value) || field==='sort'&&SORTS.includes(value))) fail('badInput');
    if (data.presentation[field]===value) return false;
    data.presentation[field]=value; return true;
  }
  if (op==='postTags') {
    if (!isEligible(id)) fail('staleSelection');
    const prior=getMeta(data,id), selected=tagList(data,command.tags), expected=tagList(data,command.expectedTags);
    if (!same([...prior.tags].sort(),expected)) fail('staleTag');
    if (same([...prior.tags].sort(),selected)) return false;
    putMeta(data,id,{...prior,tags:selected},known); return true;
  }
  const ids=['read','archive'].includes(op)?[id]:command.ids;
  if (!['read','archive','bulk'].includes(op) || !Array.isArray(ids) || !ids.length || ids.length>MAX_BULK || new Set(ids).size!==ids.length || ids.some(v=>!isEligible(v))) fail('staleSelection');
  const action=op==='bulk'?command.action:op;
  if (action==='move' || action==='unassign') return folderAction(ids,action==='move'?command.folder:null,action==='move');
  if (action==='read' || action==='archive') {
    const field=action==='read'?'read':'archived';
    if (typeof command.value!=='boolean') fail('badInput');
    let change=false;
    for (const post of ids) {
      const prior=getMeta(data,post);
      if (!!prior[field]===command.value) continue;
      const next={...prior};
      if (command.value) next[field]=true; else delete next[field];
      putMeta(data,post,next,known); change=true;
    }
    return change;
  }
  if (action==='tag') {
    const added=tagList(data,command.tags);
    if (!added.length) fail('badInput');
    const checked=ids.map(post=>{
      const prior=getMeta(data,post), next=tagList(data,[...prior.tags,...added]);
      return [post,prior,next];
    });
    let change=false;
    for (const [post,prior,next] of checked) if (!same([...prior.tags].sort(),next)) { putMeta(data,post,{...prior,tags:next},known); change=true; }
    return change;
  }
  fail('badInput');
}

export function sortItems(items, key, locale) {
  if (!SORTS.includes(key) || key==='default') return items;
  const collator=new Intl.Collator(locale, {sensitivity:'base',numeric:true});
  const tie=(a,b)=>a.id.length-b.id.length || a.id.localeCompare(b.id,'en');
  if (key==='author') return [...items].sort((a,b)=>{
    const left=a.title||a.handle, right=b.title||b.handle;
    return Number(!left)-Number(!right) || (left && right ? collator.compare(left,right) : 0) || tie(a,b);
  });
  return [...items].sort((a,b)=>Number(!a.savedAt)-Number(!b.savedAt) || (a.savedAt && b.savedAt ? (key==='newest'?b.savedAt-a.savedAt:a.savedAt-b.savedAt) : 0) || tie(a,b));
}

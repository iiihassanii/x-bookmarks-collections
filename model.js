import {loadOrganization,changeRules} from './organization.js';
import {defaultPresentation, loadProductivity, applyProductivity, recordSave, removeProductivity, metadata, readLaterIds, markReadLater} from './productivity.js';

export const ACCOUNT = /^(x\.com|twitter\.com):[a-z0-9_]{1,15}$/;
export const POST = /^\d{1,25}$/;
const FOLDER = /^xbc:folder:([a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12})$/;
const ASSIGN = /^xbc:post:(\d{1,25})$/;
const DAY = 86400000, PREVIEW_CAP = 900, REMOVAL_CAP = 512;
export const storageKey = owner => `xbc:account:${owner}`;
export const normalize = value => value.normalize('NFKC').toLowerCase().replace(/[\u064B-\u065F\u0670\u0640]/g, '').trim();
const fail = (code = 'invalidStorage') => { throw new Error(code); };
const object = v => v !== null && typeof v === 'object' && Object.getPrototypeOf(v) === Object.prototype;
const safe = (v, max) => typeof v === 'string' && v.length <= max;
const counter = v => Number.isSafeInteger(v) && v >= 0 && v < Number.MAX_SAFE_INTEGER;
export const categories = data => Object.entries(data.folders).filter(([key]) => FOLDER.test(key)).map(([key, name]) => [key.slice(11), name]);
const folderKey = id => `xbc:folder:${id}`;
const postKey = id => `xbc:post:${id}`;
export const assignment = (data, id) => data.folders[postKey(id)] || null;

export function validPreview(id, p, max = 360) {
  return typeof id === 'string' && POST.test(id) && object(p) && safe(p.title, 130) && safe(p.handle, 32) && safe(p.text, max) &&
    typeof p.href === 'string' && /^\/(?:[\w]+|i\/web)\/status\/\d{1,25}\/?$/.test(p.href) && p.href.replace(/\/$/, '').endsWith(`/${id}`);
}
const previewOf = (id, p) => ({id, title:p.title, handle:p.handle, text:p.text.slice(0, 360), href:p.href});
const empty = () => ({version:3, revision:0, folders:{}, retainPreviews:true, removalRevision:0, index:[], known:[], removed:[], tags:{}, tagStyles:{}, meta:{}, presentation:defaultPresentation(), organization:{smart:[],quick:[]}, duplicateReview:{}});

export function loadData(raw) {
  if (raw === undefined) return empty();
  if (!object(raw) || (raw.version !== undefined && ![1,2,3].includes(raw.version)) || !object(raw.folders) ||
      (raw.retainPreviews !== undefined && typeof raw.retainPreviews !== 'boolean') ||
      (raw.removalRevision !== undefined && !counter(raw.removalRevision)) ||
      (raw.revision !== undefined && !counter(raw.revision)) || !Array.isArray(raw.index)) fail();
  const out = empty();
  out.revision = raw.revision ?? 0;
  out.removalRevision = raw.removalRevision ?? 0;
  out.retainPreviews = raw.retainPreviews !== false;
  const known = new Set();
  for (const [key, value] of Object.entries(raw.folders)) {
    const id = ASSIGN.exec(key)?.[1];
    if (FOLDER.test(key)) {
      if (!safe(value, 32) || !normalize(value)) fail();
    } else if (id) {
      if (typeof value !== 'string' || !FOLDER.test(folderKey(value)) || !Object.hasOwn(raw.folders, folderKey(value))) fail();
      known.add(id);
    } else fail();
    out.folders[key] = value;
  }
  if (raw.known !== undefined) {
    if (!Array.isArray(raw.known) || raw.known.some(id => typeof id !== 'string' || !POST.test(id))) fail();
    for (const id of raw.known) known.add(id);
  }
  loadProductivity(out,raw,known);
  loadOrganization(out,raw);
  out.known = [...known];
  const previews = new Map();
  const appendCopy = (id,p) => {
    const list=out.duplicateReview[id] || (out.duplicateReview[id]=[]);
    if (list.length>=16 || Object.keys(out.duplicateReview).length>64) fail();
    list.push(previewOf(id,p));
  };
  if (raw.version===3) {
    if (!object(raw.duplicateReview)) fail();
    for (const [id,items] of Object.entries(raw.duplicateReview)) {
      if (!Array.isArray(items) || !items.length || items.length>16 || items.some(p=>!validPreview(id,p))) fail();
      if (out.retainPreviews) for (const p of items) appendCopy(id,p);
    }
  }
  for (const entry of raw.index) {
    if (!Array.isArray(entry) || !validPreview(entry[0], entry[1])) fail();
    if (!out.retainPreviews) continue;
    const [id,p]=entry;
    if (previews.has(id)) appendCopy(id,p);
    else previews.set(id,previewOf(id,p));
  }
  out.index = [...previews];
  if (raw.removed !== undefined) {
    if (!Array.isArray(raw.removed) || raw.removed.some(e => !Array.isArray(e) || typeof e[0] !== 'string' || !POST.test(e[0]) || !counter(e[1]))) fail();
    out.removed = raw.removed;
  }
  return out;
}

const checkName = (data, label, except = '') => {
  if (!safe(label, 32) || !normalize(label) || normalize(label) === normalize('الكل')) fail('folderNameInvalid');
  if (categories(data).some(([id, name]) => id !== except && normalize(name) === normalize(label))) fail('nameTaken');
  return label.trim();
};
const expire = (removed, now) => removed.filter(([,at]) => at > now - DAY && at <= now);
const getFolder = (data, id) => typeof id === 'string' && FOLDER.test(folderKey(id)) && data.folders[folderKey(id)];

// Callers supply a validated account snapshot and tab context. Mutates only that snapshot.
// The caller persists at most one complete value after checking the context again.
export function update(data, command, context, now = Date.now()) {
  const removed = new Map(expire(data.removed, now));
  const index = new Map(data.index), known = new Set(data.known);
  const folders = data.folders;
  let changed = false;
  const put = p => {
    if (!data.retainPreviews || removed.has(p.id)) return;
    const entry = previewOf(p.id, p), prev = index.get(p.id);
    // Preserve an existing local candidate while exact-ID duplicate review is pending.
    if (prev && data.duplicateReview[p.id]) return;
    if (prev && prev.title === entry.title && prev.handle === entry.handle && prev.text === entry.text && prev.href === entry.href) return;
    index.delete(p.id); index.set(p.id, entry); changed = true;
  };
  const validId = id => typeof id === 'string' && POST.test(id);
  const liveIds = new Set((context.live || []).map(p=>p.id));
  const isEligible = id => validId(id) && !removed.has(id) && (known.has(id) || index.has(id) || liveIds.has(id) || context.pickerId === id);
  const bulkFolder = (ids,folder,move) => {
    if (move && !getFolder(data,folder)) fail('staleCollection');
    let changed=false;
    for (const id of ids) {
      if (assignment(data,id) === folder) continue;
      if (folder===null) delete folders[postKey(id)]; else folders[postKey(id)]=folder;
      known.add(id); changed=true;
    }
    return changed;
  };
  switch (command.op) {
    case 'scan':
      if (!Array.isArray(command.rows) || command.rows.length > 100) fail('badInput');
      for (const p of command.rows) { if (!validPreview(p?.id,p,2500)) fail('badInput'); put(p); }
      break;
    case 'nativeSave':
      if (!validId(command.id)) fail('badInput');
      if (removed.delete(command.id)) changed = true;
      if (recordSave(data,command.id,known,now)) changed = true;
      if (command.row && command.row.id === command.id && validPreview(command.id, command.row,2500)) put(command.row);
      break;
    case 'nativeRemove':
      if (!validId(command.id)) fail('badInput');
      removed.delete(command.id); removed.set(command.id, now);
      delete folders[postKey(command.id)]; known.delete(command.id); index.delete(command.id); removeProductivity(data,command.id); delete data.duplicateReview[command.id];
      data.removalRevision++; changed = true;
      break;
    case 'create': {
      const name = checkName(data, command.label);
      if (categories(data).length >= 30) fail('folderLimit');
      if (command.id !== undefined && !isEligible(command.id)) fail('accountUnavailable');
      const id = crypto.randomUUID();
      folders[folderKey(id)] = name;
      if (command.id !== undefined) { folders[postKey(command.id)] = id; known.add(command.id); }
      if (context.preview && context.preview.id === command.id) put(context.preview);
      changed = true;
      break;
    }
    case 'rename': {
      if (typeof command.expected !== 'string' || getFolder(data, command.folder) !== command.expected) fail('staleCollection');
      const name = checkName(data, command.label, command.folder);
      if (name !== command.expected) { folders[folderKey(command.folder)] = name; changed = true; }
      break;
    }
    case 'delete': {
      if (typeof command.expected !== 'string' || getFolder(data, command.folder) !== command.expected) fail('staleCollection');
      const links = Object.keys(folders).filter(key => ASSIGN.test(key) && folders[key] === command.folder);
      if (links.length !== command.expectedCount) fail('staleCollection');
      delete folders[folderKey(command.folder)];
      for (const key of links) delete folders[key];
      changed = true;
      break;
    }
    case 'assign':
      if (!isEligible(command.id)) fail('accountUnavailable');
      if (command.folder === null) {
        if (Object.hasOwn(folders, postKey(command.id))) { delete folders[postKey(command.id)]; changed = true; }
      } else {
        if (!getFolder(data, command.folder)) fail('staleCollection');
        if (assignment(data, command.id) !== command.folder) { folders[postKey(command.id)] = command.folder; changed = true; }
      }
      if (changed || known.has(command.id)) known.add(command.id);
      if (context.preview && context.preview.id === command.id) put(context.preview);
      break;
    case 'markReadLater':
      changed=markReadLater(data,confirmReadLater(data,context.live||[],command.expected,now),known);
      break;
    case 'preview':
      if (typeof command.enabled !== 'boolean') fail('badInput');
      changed = data.retainPreviews !== command.enabled;
      data.retainPreviews = command.enabled;
      if (!command.enabled) { index.clear(); data.duplicateReview={}; }
      else for (const p of context.live || []) put(p);
      break;
    case 'ruleSave': case 'ruleDelete': case 'ruleToggle':
      changed=changeRules(data,command,id=>!!getFolder(data,id));
      break;
    case 'duplicateResolve': {
      const {id,expected,ordinal}=command;
      if (!isEligible(id) && !(validId(id) && !removed.has(id) && data.duplicateReview[id])) fail('duplicateStale');
      const list=storedReview(data).find(group=>group.id===id);
      if (!data.retainPreviews || !list || list.expected!==expected || !Number.isInteger(ordinal) || !list.copies[ordinal]) fail('duplicateStale');
      const chosen=list.copies[ordinal];
      index.delete(id); index.set(id,previewOf(id,chosen)); delete data.duplicateReview[id]; changed=true;
      break;
    }
    default: changed=applyProductivity(data,command,known,isEligible,bulkFolder);
  }
  if (!changed) return false;
  data.revision++;
  data.known = [...known];
  data.index = [...index].slice(-PREVIEW_CAP);
  data.removed = [...removed].slice(-REMOVAL_CAP);
  return true;
}

export function viewFor(data, rows, now = Date.now()) {
  const hidden = new Set(expire(data.removed, now).map(([id]) => id));
  const output = new Map();
  for (const p of rows) if (validPreview(p?.id,p,2500) && !hidden.has(p.id)) output.set(p.id,{...p,source:'visible',folder:assignment(data,p.id)});
  for (const [id,p] of data.index) if (!hidden.has(id) && !output.has(id)) output.set(id,{...p,source:'cached',folder:assignment(data,id)});
  for (const id of data.known) if (!hidden.has(id) && !output.has(id)) output.set(id,{id,title:'',handle:'',text:'',href:`/i/web/status/${id}`,source:'id',folder:assignment(data,id)});
  return {folders:categories(data), tags:Object.entries(data.tags), tagStyles:data.tagStyles, items:[...output.values()].map(p=>({...p,...metadata(data,p.id)})), presentation:data.presentation, organization:data.organization, retainPreviews:data.retainPreviews, revision:data.revision};
}

export function confirmReadLater(data, rows, expected, now=Date.now()) {
  if (!Array.isArray(expected) || expected.some(id=>typeof id!=='string'||!POST.test(id))) fail('badInput');
  const actual=readLaterIds(viewFor(data,rows,now).items), set=new Set(expected);
  if (set.size!==expected.length || actual.length!==set.size || actual.some(id=>!set.has(id))) fail('readLaterChanged');
  return actual;
}

export function storedReview(data) {
  if (!data.retainPreviews) return [];
  const preferred=new Map(data.index);
  return Object.entries(data.duplicateReview).map(([id,alternates])=>{
    const copies=[...(preferred.has(id)?[preferred.get(id)]:[]),...alternates];
    return {id,copies,count:copies.length,expected:JSON.stringify(copies)};
  });
}

export function updateStatus(data, id, now = Date.now()) {
  return expire(data.removed, now).some(([removed]) => removed === id);
}

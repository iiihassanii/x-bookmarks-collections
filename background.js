import {protectLocalStorage} from './storage-protection.js';
import {makeBackup, parseBackup, planRestore, MAX_BACKUP_BYTES} from './data-tools.js';
import {quickMatches,liveReview} from './organization.js';
import {ACCOUNT, POST, storageKey, loadData, update, viewFor, updateStatus, assignment, validPreview, storedReview, confirmReadLater} from './model.js';

const UI = chrome.runtime.getURL('panel.html');
const LANGUAGE_KEY = 'xbc:preferences:language';
const LANGUAGES = new Set(['auto','en','ar']);
async function languagePreference() {
  const choice=(await chrome.storage.local.get(LANGUAGE_KEY))[LANGUAGE_KEY];
  return LANGUAGES.has(choice) ? choice : 'auto';
}
const SESSION_MS = 8 * 60 * 60 * 1000;
const sessionKey = tabId => `panel:${tabId}`;
const restoreKey = session => `restore:${session.token}`;
const REVIEW_MS=10*60*1000;
const backupDigest=async text=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(text))), v=>v.toString(16).padStart(2,'0')).join('');
const bad = code => { throw new Error(code); };
const workingErrors = new Set(['accountUnavailable','invalidStorage','staleCollection','folderNameInvalid','folderLimit','nameTaken','popupFailure','badInput','busy','tagNameInvalid','tagNameTaken','tagStyleInvalid','tagLimit','postTagLimit','staleTag','staleSelection','ruleInvalid','ruleTarget','ruleStale','ruleLimit','ruleNameTaken','duplicateStale','backupInvalid','backupTooLarge','backupVersion','backupOwner','backupCapacity','backupStale','storageProtectionUnavailable','languageStorageFull','readLaterChanged']);
const protection = protectLocalStorage(chrome.storage?.local);
let writer = Promise.resolve(), windowsQueue = Promise.resolve();
function serial(kind, fn) {
  const next = (kind === 'window' ? windowsQueue : writer).then(fn);
  if (kind === 'window') windowsQueue = next.catch(() => {});
  else writer = next.catch(() => {});
  return next;
}
const isPost = id => typeof id === 'string' && POST.test(id);
function contentOrigin(sender) {
  if (sender.id !== chrome.runtime.id || sender.frameId !== 0 || !Number.isInteger(sender.tab?.id)) return null;
  try { const u = new URL(sender.url); return u.protocol === 'https:' && /^(x\.com|twitter\.com)$/.test(u.host) ? u.origin : null; }
  catch { return null; }
}
async function tabCall(tabId,message) {
  let timer;
  try { return await Promise.race([chrome.tabs.sendMessage(tabId,message,{frameId:0}),
    new Promise((_,reject) => { timer = setTimeout(() => reject(new Error('accountUnavailable')), 1800); })]);
  } finally { clearTimeout(timer); }
}
function isPanel(sender) {
  return sender.id === chrome.runtime.id && sender.frameId === 0 && typeof sender.url === 'string' && sender.url.split('#')[0] === UI && Number.isInteger(sender.tab?.id);
}
async function readContext(tabId, bind, options = {}) {
  if (!bind || typeof bind.owner !== 'string' || !ACCOUNT.test(bind.owner) || typeof bind.epoch !== 'string' || typeof bind.route !== 'string') bad('accountUnavailable');
  let state;
  try {
    state = await tabCall(tabId,{scope:'xbc:worker',op:'context',rows:!!options.rows,id:options.id,sightings:!!options.sightings});
  } catch { bad('accountUnavailable'); }
  if (!state || state.owner !== bind.owner || state.epoch !== bind.epoch || state.route !== bind.route || state.origin !== bind.origin ||
      !state.owner.startsWith(`${new URL(state.origin).host}:`)) bad('accountUnavailable');
  if (options.dashboard && !state.dashboard) bad('accountUnavailable');
  return {live: Array.isArray(state.live) ? state.live.filter(p => validPreview(p?.id,p,2500)).slice(0,2000) : [],
    seenRevision:state.seenRevision,
    sightings:Array.isArray(state.sightings) ? state.sightings.filter(p=>validPreview(p?.id,p,2500)).slice(0,2000) : [],limited:state.limited===true,
    preview: validPreview(options.id,state.preview,2500) ? state.preview : null, isSaved:state.isSaved === true, lang:state.lang === 'ar' ? 'ar' : 'en',
    theme:['dark','dim'].includes(state.theme) ? state.theme : 'light'};
}
async function readLocal(owner) {
  if (!(await protection)) bad('storageProtectionUnavailable');
  const key = storageKey(owner);
  return [key,loadData((await chrome.storage.local.get(key))[key])];
}
async function getSession(tabId) {
  const key = sessionKey(tabId);
  return (await chrome.storage.session.get(key))[key];
}
async function openPanel(sender, origin, request) {
  const bind = {...request.bind,origin}, sourceId = sender.tab.id;
  const mode = request.mode;
  if (!['dashboard','move','save'].includes(mode) || (mode !== 'dashboard' && !isPost(request.id))) bad('badInput');
  const ctx = await readContext(sourceId, bind, {dashboard:mode === 'dashboard',id:mode === 'dashboard' ? undefined : request.id});
  if (mode === 'move' && !ctx.isSaved) bad('accountUnavailable');
  const source = await chrome.tabs.get(sourceId);
  if (!source.active) bad('accountUnavailable');
  let suggestions=[];
  if (mode !== 'dashboard') {
    const [,data] = await readLocal(bind.owner);
    if (updateStatus(data, request.id)) bad('accountUnavailable');
    if (mode==='save') {
      const observed=validPreview(request.id,request.row,2500) ? request.row : ctx.preview;
      suggestions=quickMatches(data.organization.quick,observed,folder=>!!data.folders[`xbc:folder:${folder}`]);
    }
  }
  const previous = await getSession(sourceId);
  if (previous?.windowId) {
    try {
      const existing = await chrome.windows.get(previous.windowId);
      if (existing) {
        const same = previous.bind.epoch === bind.epoch && previous.bind.owner === bind.owner && previous.bind.route === bind.route;
        if (same) { await chrome.windows.update(previous.windowId,{focused:true}); return {}; }
        await chrome.windows.remove(previous.windowId);
      }
    } catch { /* A stale window ID is safe to replace. */ }
  }
  const token = crypto.randomUUID();
  const session = {token,sourceId,sourceWindow:source.windowId,bind,mode,id:request.id || null,
    expires:Date.now() + SESSION_MS, lang:ctx.lang,theme:ctx.theme, requireSaved:!!request.requireSaved,suggestions};
  const sk = sessionKey(sourceId);
  await chrome.storage.session.set({[sk]:session});
  const opts = {url:`${UI}#${sourceId}:${token}`,type:'popup',focused:true,width:mode === 'dashboard' ? 1100 : 500,height:mode === 'dashboard' ? 760 : 525,incognito:!!source.incognito};
  try {
    const main = await chrome.windows.get(source.windowId);
    if (mode === 'save' && !main.focused) { await chrome.storage.session.remove(sk); return {}; }
    if ([main.left,main.top,main.width,main.height].every(Number.isInteger)) {
      opts.width = Math.max(360, Math.min(opts.width, main.width - 24));
      opts.height = Math.max(365, Math.min(opts.height, main.height - 32));
      opts.left = Math.round(main.left + (main.width - opts.width)/2);
      opts.top = Math.round(main.top + (main.height - opts.height)/2);
    }
    let popup;
    try { popup = await chrome.windows.create(opts); }
    catch {
      const {url,type,focused,incognito} = opts;
      popup = await chrome.windows.create({url,type,focused,incognito});
    }
    await chrome.storage.session.set({[sk]:{...session,windowId:popup.id,panelTab:popup.tabs?.[0]?.id}});
  } catch {
    await chrome.storage.session.remove(sk);
    bad('popupFailure');
  }
  return {};
}
async function panelSession(request, sender) {
  const hash = /^#(\d+):([a-f\d-]{36})$/.exec(new URL(sender.url).hash);
  if (!hash) bad('accountUnavailable');
  const sourceId = Number(hash[1]);
  const state = await getSession(sourceId);
  if (!state || state.token !== hash[2] || state.expires < Date.now()) bad('accountUnavailable');
  if (!state.windowId) bad('busy');
  if (state.windowId !== sender.tab.windowId || (state.panelTab !== undefined && sender.tab.id !== state.panelTab)) bad('accountUnavailable');
  return state;
}
async function closePanel(session) {
  await chrome.storage.session.remove([sessionKey(session.sourceId),restoreKey(session)]);
  try {
    const tab = await chrome.tabs.get(session.sourceId);
    if (tab.active && tab.windowId === session.sourceWindow) {
      await chrome.windows.update(tab.windowId,{focused:true});
      await tabCall(tab.id,{scope:'xbc:worker',op:'focus',bind:session.bind,id:session.id});
    }
  } catch { /* Originating tab may have gone away. */ }
  try { await chrome.windows.remove(session.windowId); } catch { /* Already closed. */ }
  return {};
}
async function panelRequest(request, sender) {
  const session = await panelSession(request, sender);
  if (request.op === 'close') return serial('window', () => closePanel(session));
  const {sourceId,bind,mode,id,requireSaved} = session;
  const context = (rows = false, target = id) => readContext(sourceId,bind,{rows,dashboard:mode === 'dashboard',id:target || undefined});
  if (request.op === 'ping') {
    const ctx = await context(false);
    return {theme:ctx.theme, seenRevision:ctx.seenRevision};
  }
  if (request.op === 'language') {
    const choice=request.command?.choice;
    if (mode!=='dashboard' || !LANGUAGES.has(choice)) bad('badInput');
    return serial('write',async()=>{
      if (!(await protection)) bad('storageProtectionUnavailable');
      await context(false);
      try {
        if (choice==='auto') await chrome.storage.local.remove(LANGUAGE_KEY);
        else await chrome.storage.local.set({[LANGUAGE_KEY]:choice});
      } catch (error) {
        if (/quota/i.test(error?.message||'')) bad('languageStorageFull');
        throw error;
      }
      return {};
    });
  }
  if (['backupExport','backupPreview','backupRestore'].includes(request.op)) {
    if (mode!=='dashboard') bad('badInput');
    return serial('write', async()=>{
      await context(false);
      const [key,data]=await readLocal(bind.owner), ticketKey=restoreKey(session);
      if (request.op==='backupExport') {
        const text=makeBackup(data,bind.owner);
        await context(false);
        return {text};
      }
      const {text,token}=request.command||{};
      if (typeof text!=='string'||text.length>MAX_BACKUP_BYTES) bad(typeof text==='string'?'backupTooLarge':'backupInvalid');
      const now=Date.now();
      if (request.op==='backupPreview') {
        await chrome.storage.session.remove(ticketKey);
        const file=parseBackup(text,bind.owner,now);
        const planned=planRestore(data,file,now);
        const digest=await backupDigest(text), token=crypto.randomUUID();
        await context(false);
        await chrome.storage.session.set({[ticketKey]:{token,digest,asOf:now,revision:data.revision}});
        return {token,summary:planned.summary};
      }
      const ticket=(await chrome.storage.session.get(ticketKey))[ticketKey];
      if (!ticket||ticket.token!==token||now<ticket.asOf||now-ticket.asOf>REVIEW_MS||ticket.revision!==data.revision||ticket.digest!==await backupDigest(text)) bad('backupStale');
      const file=parseBackup(text,bind.owner,ticket.asOf), planned=planRestore(data,file,ticket.asOf);
      await context(false);
      await chrome.storage.session.remove(ticketKey);
      await context(false);
      if (planned.summary.changed) await chrome.storage.local.set({[key]:planned.data});
      return planned.summary;
    });
  }
  if (request.op==='duplicates') {
    if (mode!=='dashboard') bad('badInput');
    const ctx=await readContext(sourceId,bind,{dashboard:true,sightings:true});
    const [,data]=await readLocal(bind.owner);
    await context(false);
    const live=liveReview(ctx.sightings.filter(p=>!updateStatus(data,p.id)));
    return {stored:storedReview(data),live:live.groups,limited:!!(live.more||ctx.limited)};
  }
  if (request.op === 'state') {
    const ctx = await context(true);
    const [,data] = await readLocal(bind.owner);
    const language=await languagePreference();
    await context(false);
    if (id && updateStatus(data,id)) bad('accountUnavailable');
    const suggestions=mode==='save' ? [...new Set((session.suggestions||[]).filter(s=>
      !!data.folders[`xbc:folder:${s.folder}`] && data.organization.quick.some(r=>r.enabled&&r.id===s.id&&JSON.stringify(r)===s.revision)).map(s=>s.folder))] : [];
    return {protocol:6,mode,id,lang:language==='auto' ? ctx.lang : language,language,theme:ctx.theme,owner:bind.owner,seenRevision:ctx.seenRevision,...viewFor(data,ctx.live),current:id ? assignment(data,id) : null,suggestions};
  }
  if (request.op !== 'mutate' || !request.command) bad('badInput');
  return serial('write', async () => {
    const command = request.command;
    if (mode !== 'dashboard') {
      if (!['create','assign'].includes(command.op) || command.id !== id) bad('badInput');
    } else if (!['create','rename','delete','assign','preview','tagCreate','tagRename','tagEdit','tagDelete','postTags','read','markReadLater','bulk','presentation','archive','ruleSave','ruleDelete','ruleToggle','duplicateResolve'].includes(command.op) || (command.op === 'create' && command.id !== undefined)) bad('badInput');
    const target = (['assign','postTags','read','archive'].includes(command.op) || mode !== 'dashboard') ? command.id || id : undefined;
    const ctx = await context(['assign','preview','postTags','read','markReadLater','bulk','archive'].includes(command.op),target);
    if (mode !== 'dashboard' && requireSaved && !ctx.isSaved) bad('accountUnavailable');
    const [key,data] = await readLocal(bind.owner);
    if (command.op==='markReadLater') {
      const check=await context(true);
      confirmReadLater(data,ctx.live,command.expected);
      const changed=update(data,command,check);
      if (changed) await chrome.storage.local.set({[key]:data});
      return {};
    }
    const changed = update(data,command,{...ctx,pickerId:id});
    const check = await context(false,target);
    if (mode !== 'dashboard' && requireSaved && !check.isSaved) bad('accountUnavailable');
    if (changed) await chrome.storage.local.set({[key]:data});
    return {};
  });
}
async function contentRequest(request,sender,origin) {
  if (!(await protection)) bad('storageProtectionUnavailable');
  const bind = {...request.bind,origin}, id = sender.tab.id;
  if (request.op === 'invalidate') {
    const existing = await getSession(id), old = request.old;
    if (existing && old?.epoch === existing.bind.epoch && old?.owner === existing.bind.owner && old?.route === existing.bind.route && origin === existing.bind.origin) {
      void chrome.runtime.sendMessage({scope:'xbc:panel-invalid',key:`${id}:${existing.token}`}).catch(() => {});
    }
    return {};
  }
  if (request.op === 'open') return serial('window', () => openPanel(sender,origin,request));
  if (!['scan','nativeSave','nativeRemove'].includes(request.op)) bad('badInput');
  return serial('write', async () => {
    await readContext(id,bind,{dashboard:request.op === 'scan'});
    const [key,data] = await readLocal(bind.owner);
    const changed = update(data,request,{});
    await readContext(id,bind,{dashboard:request.op === 'scan'});
    if (changed) await chrome.storage.local.set({[key]:data});
    return {};
  });
}
chrome.runtime.onMessage.addListener((request,sender,reply) => {
  if (!request || typeof request !== 'object') return false;
  let job;
  const origin = contentOrigin(sender);
  if (request.scope === 'xbc:content' && origin) job = contentRequest(request,sender,origin);
  else if (request.scope === 'xbc:panel' && isPanel(sender)) job = panelRequest(request,sender);
  else return false;
  job.then(value => reply({ok:true,value}), err => reply({ok:false,error:workingErrors.has(err?.message) ? err.message : 'writeFailure'}));
  return true;
});
chrome.windows.onRemoved.addListener(id => {
  void serial('window', async () => {
    const sessions = await chrome.storage.session.get(null);
    const now=Date.now();
    const keys = Object.entries(sessions).flatMap(([key,s])=>key.startsWith('panel:') && (s.windowId===id||s.sourceWindow===id||s.expires<now)?[key,restoreKey(s)]:key.startsWith('restore:')&&s.asOf+REVIEW_MS<now?[key]:[]);
    if (keys.length) await chrome.storage.session.remove(keys);
  }).catch(() => {});
});

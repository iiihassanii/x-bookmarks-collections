import {MAX_BACKUP_BYTES, statistics} from './data-tools.js';
import {sortItems, MAX_BULK, readLaterIds} from './productivity.js';
import {PALETTE, TAG_ICONS, validTagColor, validTagIcon} from './tag-style.js';
import {smartMatch, MAX_CONDITIONS, conditionKinds} from './organization.js';

(() => {
  'use strict';
  const root = document.querySelector('#app');
  let lang = 'en', state, ui, busy = false, terminal = false, syncing = false, rerun = false, probeActive = false;
  let chosen = 'ALL', query = '', tagFilter = '', colorFilter = '', reading = '', limit = 12, edit = null, pickerSelection = '';
  let settingsOpen = false, selecting = false, localePending = false, languageDraft = '';
  const LANGUAGE_KEY = 'xbc:preferences:language';
  const LANGUAGES=new Set(['auto','ar','en']);
  const refreshWaiters=new Set();
  let review=null, reviewPending=false, backup=null;
  const isSmart = key => key.startsWith('S:');
  const selection = new Set();
  const tagGlyphs=new Map([
    ['⭐',['tagIconStar','m12 3 2.6 5.6 6.2.8-4.5 4.4 1.1 6.2-5.4-3-5.4 3 1.1-6.2-4.5-4.4 6.2-.8z']],
    ['📌',['tagIconPin','m8 4 8 0-1 5 3 3v2H6v-2l3-3zM12 14v7']],
    ['📚',['tagIconBook','M4 5h15v12H7a3 3 0 0 0-3 3V5zm0 15h15M8 5v12']],
    ['💡',['tagIconIdea','M9 17v-2c-2-1-3-3-3-5a6 6 0 0 1 12 0c0 2-1 4-3 5v2zm1 4h4']],
    ['✅',['tagIconCheck','m5 12 4 4 10-10']],
    ['🎯',['tagIconTarget','M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0zm-4 0a5 5 0 1 1-10 0 5 5 0 0 1 10 0zm-4 0a1 1 0 1 1-2 0 1 1 0 0 1 2 0z']]
  ]);
  const colorNames=new Map(PALETTE.map(([key,hex])=>[hex,key]));
  let numberFormat, dateFormat, formatLang;
  const t = (key,...args) => XBCText.translate(lang,key,...args);
  const n = value => numberFormat.format(value);
  const dateText = value => dateFormat.format(value);
  function localeFormats() {
    if (lang === formatLang) return;
    formatLang=lang;
    numberFormat=new Intl.NumberFormat(lang==='ar'?'ar-u-nu-arab':'en');
    dateFormat=new Intl.DateTimeFormat(lang==='ar'?'ar-u-ca-gregory-nu-arab':'en',{year:'numeric',month:'short',day:'numeric'});
  }
  localeFormats();
  const normalize = s => s.normalize('NFKC').toLowerCase().replace(/[\u064B-\u065F\u0670\u0640]/g, '').trim();
  const node = (tag, cls, text) => {
    const el = document.createElement(tag);
    if (cls) el.className = cls;
    if (text !== undefined) el.textContent = text;
    return el;
  };
  const btn = (cls,text,key) => { const el = node('button',cls,text); el.type='button'; if (key) el.dataset.action=key; return el; };
  const shapes = {tag:'M3 4h8l10 10-7 7L3 10zm4 3h.01',folder:'M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v9a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1z',bookmark:'M6 4h12a1 1 0 0 1 1 1v15l-7-4-7 4V5a1 1 0 0 1 1-1z',search:'M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14zm5-2 4 4',plus:'M12 5v14M5 12h14',close:'m6 6 12 12M18 6 6 18',clock:'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0zm-9-5v5l3 2',archive:'M4 4h16v5H4zm2 5v11h12V9m-8 4h4',duplicate:'M8 8h12v12H8zM4 16V4h12',smart:'M12 3l2.4 6.6L21 12l-6.6 2.4L12 21l-2.4-6.6L3 12l6.6-2.4z',backup:'M4 12v7h16v-7M12 3v11m-4-4 4 4 4-4',stats:'M4 20h16M6 17v-5m6 5V5m6 12V9',settings:'M9 3h6l1 3 3 1 2 5-2 5-3 1-1 3H9l-1-3-3-1-2-5 2-5 3-1zm6 9a3 3 0 1 0-6 0 3 3 0 0 0 6 0z',external:'M13 5h6v6m0-6-8 8m-2-7H6a1 1 0 0 0-1 1v11a1 1 0 0 0 1 1h11a1 1 0 0 0 1-1v-3'};
  function icon(name) {
    const svg=document.createElementNS('http://www.w3.org/2000/svg','svg'); svg.setAttribute('class','symbol'); svg.setAttribute('viewBox','0 0 24 24'); svg.setAttribute('aria-hidden','true');
    const p=document.createElementNS(svg.namespaceURI,'path'); for (const [key,val] of Object.entries({d:shapes[name],fill:'none',stroke:'currentColor','stroke-width':'1.7','stroke-linecap':'round','stroke-linejoin':'round'})) p.setAttribute(key,val);
    svg.append(p); return svg;
  }
  const setStyle = theme => { document.documentElement.dataset.theme = theme || 'light'; };
  function applyLocale(s) {
    lang = s.lang === 'ar' ? 'ar' : 'en'; localeFormats();
    const el=document.documentElement; el.lang=lang; el.dir=lang === 'ar' ? 'rtl' : 'ltr';
    document.title=t('collections'); setStyle(s.theme);
  }
  async function ask(op,command) {
    let response;
    try { response=await chrome.runtime.sendMessage({scope:'xbc:panel',op,command}); }
    catch (error) { if (op==='language') throw new Error('reloadVersion'); throw error; }
    if (op==='language' && (!response || response.error==='badInput')) throw new Error('reloadVersion');
    if (!response?.ok) throw new Error(response?.error || 'accountUnavailable');
    return response.value;
  }
  async function close() { try { await ask('close'); } catch { window.close(); } }
  function closeControl(cls='dash-close') { const b=btn(cls,undefined,'close'); b.append(icon('close'),node('span','',t('close'))); b.onclick=close; return b; }
  function lock(error) {
    terminal=true; settingsOpen=selecting=false; selection.clear();
    state=ui=edit=review=backup=null; root.setAttribute('aria-busy','false');
    const view=node('section','pop-status'), notice=node('p','',t(error)), dismiss=closeControl();
    notice.setAttribute('role','alert'); view.append(notice,dismiss); root.replaceChildren(view); dismiss.focus({preventScroll:true});
  }
  const errKey = e => ['storageProtectionUnavailable','invalidStorage','accountUnavailable','folderNameInvalid','folderLimit','nameTaken','writeFailure','tagNameInvalid','tagNameTaken','tagStyleInvalid','tagLimit','postTagLimit','staleTag','staleSelection','readLaterChanged','languageStorageFull','reloadVersion','ruleInvalid','ruleTarget','ruleLimit','ruleNameTaken','ruleStale','duplicateStale','backupInvalid','backupTooLarge','backupVersion','backupOwner','backupCapacity','backupStale'].includes(e.message) ? e.message : 'saveError';
  function status(text) { if (ui?.status) { ui.status.textContent=text; ui.status.hidden=!text; } }
  async function refresh(initial=false, fresh=false) {
    if (terminal) return false;
    if (syncing) {
      if (fresh) {
        await new Promise(resolve=>refreshWaiters.add(resolve));
        return refresh(initial,true);
      }
      rerun=true; return true;
    }
    syncing=true;
    try {
      const s=await ask('state');
      if (terminal) return false;
      if (s.protocol!==6 || !s.presentation || !s.organization || !Array.isArray(s.tags) || !LANGUAGES.has(s.language) || !s.tagStyles || typeof s.tagStyles!=='object' || Array.isArray(s.tagStyles)) { applyLocale(s); lock('reloadVersion'); return false; }
      const first=!state, localeChanged=lang!==s.lang;
      if (localeChanged && edit) localePending=true;
      else {
        localePending=false;
        applyLocale(s);
      }
      state=s; if (!s.retainPreviews && review) { review.stored=[]; }
      if (first) { if (s.mode==='dashboard') dashboard(); else picker(); }
      else if (localeChanged && !edit) {
        const wasSettings=chosen==='SETTINGS', focus=document.activeElement?.dataset.action, rawQuery=ui.search?.value;
        if (s.mode==='dashboard') {
          dashboard(); if (rawQuery!==undefined) ui.search.value=rawQuery;
          if (chosen==='BACKUP') drawBackupReview();
          if (wasSettings) { if (focus==='language-choice' || busy) ui.languageChoice.focus(); else ui.general.focus(); }
        } else {
          const oldSelection=pickerSelection, newName=ui.name.value, inlineName=ui.addName.value;
          const nameFocused=document.activeElement===ui.name, inlineFocused=document.activeElement===ui.addName;
          const oldError=ui.pickerError;
          picker(); pickerSelection=oldSelection; ui.name.value=newName; ui.addName.value=inlineName;
          pickerProblem(oldError);
          if (nameFocused || inlineFocused) { drawPicker(); (inlineFocused?ui.addName:ui.name).focus({preventScroll:true}); }
        }
      }
      if (state.mode==='dashboard') { render(); edit?.refresh?.(); } else if (!busy) drawPicker();
      root.setAttribute('aria-busy','false'); return true;
    } catch(e) {
      if (initial && e.message==='busy') return false;
      lock(errKey(e)); return false;
    } finally {
      syncing=false;
      for (const resolve of refreshWaiters) resolve();
      refreshWaiters.clear();
      if (rerun) { rerun=false; queueMicrotask(() => void refresh()); }
    }
  }
  async function mutate(command, success, onSuccess=undefined) {
    if (busy || terminal) return false;
    busy=true; status(''); root.setAttribute('aria-busy','true');
    if (state.mode==='dashboard') render(); else drawPicker();
    try {
      await ask('mutate',command);
      if (terminal) return false;
      onSuccess?.();
      if (state?.mode==='dashboard') { await refresh(); if (!terminal) status(typeof success==='function'?success():success?t(success):''); }
      return true;
    } catch(e) {
      if (terminal) return false;
      if (['accountUnavailable','invalidStorage','storageProtectionUnavailable'].includes(e.message)) { lock(errKey(e)); return false; }
      const key=e.message==='staleCollection'?'staleCollection':errKey(e);
      if (state.mode==='dashboard') status(t(key)); else pickerProblem(key);
      if (['staleCollection','staleTag','staleSelection','readLaterChanged','ruleInvalid','ruleTarget','ruleLimit','ruleNameTaken','ruleStale','duplicateStale'].includes(e.message)) await refresh();
      return false;
    } finally {
      busy=false; root.setAttribute('aria-busy','false');
      if (!terminal) { if (state.mode==='dashboard') render(); else drawPicker(); }
    }
  }
  function dashboard() {
    const page=node('section','dashboard'), top=node('header','dash-top'), brand=node('div','dash-brand'), mark=node('span','brand-symbol'); mark.append(icon('folder'));
    const title=node('div'); title.append(node('h2','',t('collections')),node('p','source-account',t('sourceAccount',`\u2066@${state.owner.split(':')[1]}\u2069`))); brand.append(mark,title); top.append(brand,closeControl());
    const body=node('div','dash-body'), side=node('nav','side'); side.setAttribute('aria-label',t('collections'));
    const sideContent=node('div','side-content');
    const sideTop=node('div','side-top'), add=btn('new-folder',undefined,'create'); add.append(icon('plus'),node('span','',t('newCollection'))); sideTop.append(node('h3','',t('collections')),add);
    add.onclick=()=>openName(null);
    const folders=node('div','folders'), groupSettings=node('div','group-settings'), actions=node('div','collection-actions');
    actions.id='collection-actions'; actions.setAttribute('aria-label',t('collectionActions'));
    const gear=btn('new-folder',undefined,'collection-settings'); gear.append(icon('settings'),node('span','',t('collectionSettings')));
    gear.setAttribute('aria-controls',actions.id); gear.setAttribute('aria-expanded','false');
    gear.onclick=()=>{ settingsOpen=!settingsOpen; renderSettings(); };
    const rename=btn('new-folder',t('renameCollection'),'rename'), del=btn('new-folder danger',t('deleteCollection'),'delete');
    rename.onclick=()=>{settingsOpen=false;renderSettings();openName(new Map(state.folders).get(chosen),gear);};
    del.onclick=()=>{settingsOpen=false;renderSettings();openDelete(gear);}; actions.append(rename,del); groupSettings.append(gear,actions);
    const onboarding=node('p','side-help',t('onboarding')), prefs=node('details','preview-prefs'), preference=btn('new-folder',undefined,'previews');
    prefs.append(node('summary','',t('previewPrivacy')),node('p','',t('previewArchiveHelp')),preference); preference.onclick=()=>{
      const enabled=!state.retainPreviews; void mutate({op:'preview',enabled},enabled?'previewEnabled':'previewCleared');
    };
    const smartHead=node('div','side-top smart-head'), smartAdd=btn('new-folder',undefined,'smart-create'); smartAdd.append(icon('plus'),node('span','',t('smartNew')));
    smartAdd.onclick=()=>editRule('smart',null); smartHead.append(node('h3','',t('smartCollections')),smartAdd);
    const smartFolders=node('div','folders smart-folders'), smartActions=node('div','collection-actions smart-actions');
    const smartEdit=btn('new-folder',t('smartEdit'),'smart-edit'), smartDelete=btn('new-folder danger',t('smartDelete'),'smart-delete');
    smartEdit.onclick=()=>editRule('smart',activeSmart()); smartDelete.onclick=()=>deleteRule('smart',activeSmart()); smartActions.append(smartEdit,smartDelete);
    const quick=btn('new-folder',t('quickRules'),'quick-manager'); quick.onclick=openQuick;
    const dataNav=node('div','folders data-nav');
    const sideFooter=node('div','side-footer'), general=btn('folder-btn settings-link');
    general.dataset.folder='SETTINGS'; general.onclick=()=>routeTo('SETTINGS');
    general.append(icon('settings'),node('span','folder-name',t('generalSettings')));
    sideContent.append(sideTop,folders,groupSettings,onboarding,smartHead,smartFolders,smartActions,quick,prefs,dataNav);
    sideFooter.append(general); side.append(sideContent,sideFooter);
    const workspace=node('section','workspace'), wt=node('div','workspace-top'), searchBox=node('div','searchbox'), s=node('input');
    s.type='search'; s.placeholder=t('searchWithTags'); s.setAttribute('aria-label',t('search')); s.dir='auto'; searchBox.append(icon('search'),s);
    s.oninput=()=>{query=normalize(s.value); filterChanged();};
    const tools=makeToolbar();
    const results=node('div','results'), resultTitle=node('h3'), summary=node('p'), markAll=btn('new-folder read-all',undefined,'read-all');
    resultTitle.dir='auto'; markAll.hidden=true; markAll.onclick=openReadAll; results.append(resultTitle,summary,markAll);
    const info=node('p','dash-notice'); info.setAttribute('role','status'); info.hidden=true;
    wt.append(searchBox,tools.bar,tools.bulk,results,info);
    const scroll=node('div','card-scroll'), cards=node('ul','cards'), empty=node('p','dash-empty'), more=btn('ghost more-cards',t('more'),'more');
    more.onclick=()=>{limit+=12; render();}; scroll.append(cards,empty,more);
    const note=node('p','feed-note',`${t('knownOnly')} ${t('feedNote')}`), duplicates=node('div','card-scroll duplicate-pane');
    duplicates.hidden=true;
    const backup=backupScreen(), stats=node('section','card-scroll data-pane stats-pane'); backup.pane.hidden=stats.hidden=true;
    const {panel:settings,choice:languageChoice,apply:languageApply}=generalSettings(); settings.hidden=true;
    workspace.append(wt,scroll,duplicates,backup.pane,stats,settings,note); body.append(side,workspace); page.append(top,body);
    ui={folders,dataNav,backup,stats,general,settings,languageChoice,languageApply,groupSettings,gear,actions,onboarding,rename,del,add,preference,search:s,searchBox,resultTitle,summary,markAll,status:info,scroll,cards,empty,more,note,duplicates,smartAdd,smartFolders,smartActions,smartEdit,smartDelete,quick,...tools}; root.replaceChildren(page);
    s.focus({preventScroll:true});
  }
  function generalSettings() {
    const panel=node('section','card-scroll data-pane general-settings'), form=node('form','data-block language-settings');
    const label=node('label','field-select'), choice=node('select'), apply=btn('solid',t('applySettings'),'language-apply');
    choice.dataset.action='language-choice'; apply.type='submit';
    label.append(node('span','',t('interfaceLanguage')),choice);
    choiceList(choice,[['auto',t('languageAuto')],['ar','العربية'],['en','English']],languageDraft||state.language||'auto');
    choice.options[1].lang='ar'; choice.options[1].dir='rtl'; choice.options[2].lang='en'; choice.options[2].dir='ltr';
    choice.onchange=()=>{languageDraft=choice.value; apply.disabled=busy || choice.value===(state.language||'auto');};
    form.onsubmit=async e=>{
      e.preventDefault(); if (busy||terminal||choice.value===(state.language||'auto')) return;
      busy=true; status(''); root.setAttribute('aria-busy','true'); render();
      try {
        await ask('language',{choice:choice.value}); languageDraft='';
        if (await refresh(false,true)) status(t('languageSaved'));
      } catch(e) {
        if (['accountUnavailable','storageProtectionUnavailable'].includes(e.message)) lock(errKey(e));
        else status(t(errKey(e)));
      } finally {
        busy=false; root.setAttribute('aria-busy','false');
        if (!terminal) { render(); if (chosen==='SETTINGS') ui.languageChoice.focus({preventScroll:true}); }
      }
    };
    form.append(node('h4','',t('interfaceLanguage')),node('p','',t('languageHelp')),label,apply); panel.append(form);
    return {panel,choice,apply};
  }
  function backupScreen() {
    const pane=node('section','card-scroll data-pane'), exportSection=node('section','data-block'), importSection=node('section','data-block');
    const owner=node('p','data-owner',t('backupFor',`\u2066@${state.owner.split(':')[1]}\u2069`));
    const download=btn('solid',t('exportBackup'),'backup-export');
    download.onclick=async()=>{
      if (busy || terminal) return;
      busy=true; download.disabled=true; status('');
      try {
        const {text}=await ask('backupExport');
        if (terminal || chosen!=='BACKUP') return;
        const blob=new Blob([text],{type:'application/json;charset=utf-8'}), url=URL.createObjectURL(blob);
        const save=node('a'); save.href=url; save.download=`x-bookmarks-collections-backup-${new Date().toISOString().slice(0,10)}.json`;
        pane.append(save); save.click(); save.remove(); setTimeout(()=>URL.revokeObjectURL(url),10000);
        status(t('backupExportReady'));
      } catch(e) { backupFailure(e); }
      finally { busy=false; if (!terminal) render(); }
    };
    const file=node('input'); file.type='file'; file.accept='.json,application/json'; file.dataset.action='backup-file';
    const label=node('label','file-label'); label.append(node('span','',t('chooseBackup')),file);
    const reviewBox=node('section','backup-review'), refresh=btn('new-folder',t('backupReviewAgain'),'backup-review-again');
    reviewBox.hidden=refresh.hidden=true;
    const cancel=btn('new-folder',t('cancel'),'backup-cancel'), confirm=btn('solid',t('restoreBackup'),'backup-restore');
    cancel.onclick=()=>{clearBackup(); status(t('backupCanceled'));};
    confirm.onclick=()=>openRestoreConfirmation();
    importSection.append(node('h4','',t('restoreBackup')),node('p','',t('backupImportExplain')),label,refresh,reviewBox);
    exportSection.append(node('h4','',t('exportBackup')),node('p','',t('backupExportExplain')),owner,download);
    pane.append(exportSection,importSection);
    const output={pane,download,file,reviewBox,refresh,cancel,confirm};
    refresh.onclick=()=>void reviewBackup();
    file.onchange=async()=>{
      const picked=file.files?.[0];
      clearBackup(false); status('');
      if (!picked) return;
      if (!picked.size) { status(t('backupInvalid')); return; }
      if (picked.size>MAX_BACKUP_BYTES) { status(t('backupTooLarge')); return; }
      try {
        const text=await picked.text();
        if (terminal || chosen!=='BACKUP'||file.files?.[0]!==picked) return;
        backup={text}; await reviewBackup();
      } catch(e) { backupFailure(e); }
    };
    return output;
  }
  function clearBackup(resetFile=true) {
    backup=null;
    if (!ui?.backup) return;
    const controls=ui.backup;
    if (resetFile) controls.file.value='';
    controls.reviewBox.hidden=true; controls.reviewBox.replaceChildren(); controls.refresh.hidden=true;
  }
  function backupFailure(e) {
    if (terminal) return;
    if (['accountUnavailable','invalidStorage','storageProtectionUnavailable'].includes(e.message)) lock(errKey(e));
    else status(t(errKey(e)));
  }
  function listMetric(items) {
    const dl=node('dl','metric-list');
    for (const [label,count] of items) {
      const row=node('div','metric-row'), dt=node('dt'), dd=node('dd','',n(count));
      dt.append(node('bdi','',label)); row.append(dt,dd); dl.append(row);
    }
    return dl;
  }
  function drawBackupReview() {
    if (!ui?.backup || !backup?.summary) return;
    const {summary}=backup, {reviewBox,confirm,cancel}=ui.backup;
    const p=node('p','',t('backupMadeOn',dateText(summary.createdAt)));
    const groups=node('div','backup-counts');
    groups.append(listMetric([
      [t('backupNewCollections'),summary.createdFolders],[t('backupMatchedCollections'),summary.matchedFolders],
      [t('backupNewTags'),summary.createdTags],[t('backupMatchedTags'),summary.matchedTags],
      [t('backupNewRules'),summary.createdRules],[t('backupSkippedRules'),summary.skippedRules]
    ]),listMetric([
      [t('backupNewPosts'),summary.importedPosts],[t('backupKeptPosts'),summary.keptPosts],
      [t('backupSkippedPosts'),summary.skippedPosts],[t('backupDuplicatePosts'),summary.duplicateRows]
    ]));
    const details=node('details','backup-details'); details.append(node('summary','',t('backupDetailTitle')));
    for (const [heading,rows] of [['collections',summary.details.folders],['tags',summary.details.tags],['ruleNames',summary.details.rules]]) {
      if (!rows.length) continue;
      const list=node('ul');
      for (const r of rows) { const line=node('li','',r.name ? t(r.action==='added'?'backupAddName':'backupSkipName',r.name) : r.to===null?t('backupAddName',r.from):r.to===r.from?t('backupReuseName',r.to):t('backupMapName',r.from,r.to)); line.dir='auto'; list.append(line); }
      details.append(node('h5','',t(heading)),list);
    }
    details.hidden=![...Object.values(summary.details)].some(x=>x.length);
    const actions=node('div','data-actions'); actions.append(cancel); if (summary.changed) actions.append(confirm);
    reviewBox.replaceChildren(node('h5','',t('backupReviewTitle')),p,groups,details,node('p','',t(summary.changed?'backupReviewSafety':'backupNothing')),actions);
    reviewBox.hidden=false; confirm.disabled=busy;
  }
  async function reviewBackup() {
    if (busy || terminal || chosen!=='BACKUP'||!backup?.text) return;
    const original=backup;
    busy=true; status(t('backupChecking')); ui.backup.reviewBox.hidden=true; ui.backup.refresh.hidden=true;
    ui.backup.file.disabled=ui.backup.download.disabled=true;
    try {
      const response=await ask('backupPreview',{text:original.text});
      if (terminal || chosen!=='BACKUP'||backup!==original) return;
      backup={...original,...response}; status(''); drawBackupReview(); ui.backup.reviewBox.scrollIntoView({block:'nearest'});
    } catch(e) { if (backup===original) clearBackup(false); backupFailure(e); }
    finally { busy=false; if (!terminal) render(); }
  }
  function openRestoreConfirmation() {
    if (!backup?.token||!backup.summary.changed || busy) return;
    const current=backup, parts=modal(t('backupConfirmTitle'),{label:t('restoreBackup')},ui.backup.confirm);
    if (!parts) return;
    const {dialog,form,menu}=parts;
    form.append(node('p','',t('backupConfirmBody')),menu);
    form.onsubmit=async e=>{
      e.preventDefault(); dialog.close();
      if (busy||terminal||backup!==current) return;
      busy=true; status(''); render();
      try {
        const summary=await ask('backupRestore',{text:current.text,token:current.token});
        if (terminal) return;
        clearBackup(); await refresh();
        if (!terminal) status(t('backupRestored',n(summary.importedPosts)));
      } catch(e) {
        if (terminal) return;
        if (backup===current) {
          backup={text:current.text}; ui.backup.reviewBox.hidden=true; ui.backup.reviewBox.replaceChildren(); ui.backup.refresh.hidden=false;
        }
        backupFailure(e);
      } finally { busy=false; if (!terminal) render(); }
    };
    dialog.showModal();
  }
  function drawStatistics() {
    const s=statistics(state.items,state.folders,Date.now(),state.organization.smart), top=node('div','stats-totals');
    for (const [key,count] of [['statsTotal',s.total],['statsCollectionCount',s.collections.length+s.smartCollections.length],['statsUnread',s.unread],['archiveView',s.archived]]) {
      const tile=node('div','stat-tile'); tile.append(node('span','',t(key)),node('strong','',n(count))); top.append(tile);
    }
    const grid=node('div','stats-grid'), section=(key)=>{const el=node('section','data-block');el.append(node('h4','',t(key)));return el;};
    const byFolder=section('statsByCollection');
    byFolder.append(node('p','',t('statsCollectionScope')),listMetric([...s.collections.map(({name,count})=>[name,count]),[t('unassigned'),s.unassigned]]));
    if (s.smartCollections.length) byFolder.append(node('h5','',t('smartCollections')),node('p','',t('statsSmartScope')),listMetric(s.smartCollections.map(({name,count})=>[name,count])));
    const authors=section('statsAuthors'); authors.append(node('p','',t('statsAuthorCoverage',n(s.withAuthor),n(s.total))));
    authors.append(s.authors.length?listMetric(s.authors):node('p','data-empty',t('statsAuthorEmpty')));
    grid.append(byFolder,authors);
    const timeline=section('statsActivity'); timeline.append(node('p','',t('statsDateCoverage',n(s.withDate),n(s.total))));
    if (s.months.length) {
      const fmt=new Intl.DateTimeFormat(lang==='ar'?'ar-u-ca-gregory-nu-arab':'en',{month:'short',year:'numeric'}), max=Math.max(...s.months.map(m=>m.count));
      const list=node('ul','month-list');
      for (const m of s.months) {
        const row=node('li','month-row'), bar=node('span','month-bar'), fill=node('span');
        bar.setAttribute('aria-hidden','true'); fill.style.width=`${(m.count/max)*100}%`; bar.append(fill);
        row.append(node('span','',fmt.format(m.at)),bar,node('strong','',n(m.count))); list.append(row);
      }
      timeline.append(list);
    } else { timeline.append(node('p','data-empty',t(s.withDate?'statsNoRecentDates':'statsNoDates'))); }
    ui.stats.replaceChildren(node('p','stats-scope',t('statsScope')),top,grid,timeline);
  }
  function activeSmart() { return isSmart(chosen) ? state.organization.smart.find(r=>`S:${r.id}`===chosen) : undefined; }
  function routeTo(key) {
    if (chosen==='BACKUP'&&key!=='BACKUP') clearBackup();
    chosen=key; settingsOpen=false; reading=''; tagFilter=''; colorFilter=''; languageDraft='';
    if (key==='DUP') { selecting=false; review=null; }
    filterChanged();
    if (key==='DUP') void reloadReview();
  }
  function render() {
    if (!ui?.folders) return;
    const map=new Map(state.folders);
    if (!['ALL','LATER','ARCHIVE','DUP','BACKUP','STATS','SETTINGS'].includes(chosen) && !map.has(chosen) && !activeSmart()) { chosen='ALL'; settingsOpen=false; edit?.dialog?.close(); }
    const focus=document.activeElement?.dataset, openMenu=activeCardMenu()?.dataset.cardMenu;
    const tags=new Map(state.tags);
    if (tagFilter && !tags.has(tagFilter)) tagFilter='';
    const colors=new Set([...tags.keys()].map(id=>tagStyle(id).color || 'neutral'));
    if (colorFilter && !colors.has(colorFilter)) colorFilter='';
    const counts=new Map(); let unread=0, arch=0, active=0; const smart=activeSmart();
    for (const p of state.items) { if (p.archived) { arch++; continue; } active++; counts.set(p.folder,(counts.get(p.folder)||0)+1); if (!p.read) unread++; }
    const matches=sortItems(state.items.filter(p=>{
      const context=chosen==='ARCHIVE' ? p.archived : !p.archived && (chosen==='ALL' || (chosen==='LATER' ? !p.read : smart ? smartMatch(smart,p) : chosen===p.folder));
      const flag=chosen==='LATER' || !reading || (p.read ? reading==='read' : reading==='unread');
      return context && flag && (!tagFilter || p.tags.includes(tagFilter)) && (!colorFilter || p.tags.some(id=>(tagStyle(id).color||'neutral')===colorFilter)) && (!query || normalize(`${p.title} ${p.handle} ${p.text} ${p.tags.map(id=>tags.get(id)||'').join(' ')}`).includes(query));
    }),state.presentation.sort,lang);
    const visible=matches.slice(0,limit), matchingIds=new Set(matches.map(p=>p.id));
    for (const id of selection) if (!matchingIds.has(id)) selection.delete(id);
    const makeNav=([key,name,glyph,count])=>{
      const b=btn('folder-btn'); const label=node('bdi','folder-name',name);
      b.append(icon(glyph),label,node('span','folder-count',count===undefined?'':n(count)));
      b.dataset.folder=key; b.setAttribute('aria-pressed',String(chosen===key)); b.onclick=()=>routeTo(key); return b;
    };
    ui.folders.replaceChildren(...[['ALL',t('allBookmarks'),'bookmark',active],['LATER',t('readLater'),'clock',unread],['ARCHIVE',t('archiveView'),'archive',arch],['DUP',t('duplicateView'),'duplicate'],...state.folders.map(([id,name])=>[id,name,'folder',counts.get(id)||0])].map(makeNav));
    ui.dataNav.replaceChildren(...[['BACKUP',t('backupView'),'backup'],['STATS',t('statsView'),'stats']].map(makeNav));
    ui.smartFolders.replaceChildren(...state.organization.smart.map(r=>makeNav([`S:${r.id}`,r.label,'smart'])));
    ui.smartActions.hidden=!smart; ui.smartEdit.disabled=ui.smartDelete.disabled=ui.quick.disabled=ui.smartAdd.disabled=busy;
    renderSettings(); ui.add.disabled=ui.preference.disabled=busy;
    ui.preference.textContent=state.retainPreviews?t('clearPreviews'):t('resumePreviews'); ui.onboarding.hidden=!!map.size;
    const duplicate=chosen==='DUP', isBackup=chosen==='BACKUP', isStats=chosen==='STATS', isSettings=chosen==='SETTINGS', special=duplicate||isBackup||isStats||isSettings;
    ui.resultTitle.textContent=chosen==='ALL'?t('allBookmarks'):chosen==='LATER'?t('readLater'):chosen==='ARCHIVE'?t('archiveView'):duplicate?t('duplicateView'):isBackup?t('backupView'):isStats?t('statsView'):isSettings?t('generalSettings'):smart?smart.label:map.get(chosen);
    ui.searchBox.hidden=ui.bar.hidden=ui.scroll.hidden=special; ui.duplicates.hidden=!duplicate;
    ui.backup.pane.hidden=!isBackup; ui.stats.hidden=!isStats; ui.settings.hidden=!isSettings; ui.note.hidden=isBackup||isStats||isSettings;
    ui.markAll.hidden=chosen!=='LATER'; ui.markAll.disabled=busy||!unread;
    ui.markAll.textContent=t('readAllButton',n(unread));
    ui.general.setAttribute('aria-pressed',String(isSettings)); ui.general.disabled=busy;
    ui.summary.textContent=special?'':t('results',n(matches.length),n(chosen==='ARCHIVE'?arch:chosen==='LATER'?unread:active));
    ui.note.textContent=chosen==='ARCHIVE'?t('archiveNote'):smart?t('smartExplain'):duplicate?t('duplicatePartial'):`${t('knownOnly')} ${t('feedNote')}`;
    if (duplicate) { ui.bulk.hidden=true; ui.cards.replaceChildren(); drawReview(); if (focus?.folder) ui.folders.querySelector('[data-folder=DUP]').focus({preventScroll:true}); return; }
    if (isSettings) {
      ui.bulk.hidden=true; ui.cards.replaceChildren();
      ui.languageChoice.value=languageDraft||state.language||'auto';
      ui.languageChoice.disabled=busy;
      ui.languageApply.disabled=busy||ui.languageChoice.value===(state.language||'auto');
      return;
    }
    if (isBackup||isStats) {
      ui.bulk.hidden=true; ui.cards.replaceChildren();
      if (isBackup) {
        ui.backup.download.disabled=ui.backup.file.disabled=ui.backup.refresh.disabled=ui.backup.confirm.disabled=ui.backup.cancel.disabled=busy;
      } else drawStatistics();
      if (focus?.folder) ui.dataNav.querySelector(`[data-folder=${chosen}]`).focus({preventScroll:true});
      return;
    }
    ui.empty.hidden=!!matches.length; ui.more.hidden=matches.length<=limit;
    ui.empty.textContent=query||tagFilter||colorFilter||reading?t('resultFilterEmpty'):chosen==='LATER'?t('readLaterEmpty'):chosen==='ARCHIVE'?t('archiveEmpty'):smart?t('smartEmpty'):chosen==='ALL'?t('noPosts'):t('filterEmpty');
    renderToolbar(tags,visible,colors);
    ui.cards.classList.toggle('list-view',state.presentation.view==='list');
    ui.cards.replaceChildren(...visible.map(p=>card(p,map,tags)));
    if (openMenu && !busy && !edit) document.getElementById(`bookmark-actions-${openMenu}`)?.showPopover();
    if (focus?.focusKey) {
      ([...ui.cards.querySelectorAll('[data-focus-key]')].find(e=>e.dataset.focusKey===focus.focusKey)||ui.search).focus({preventScroll:true});
    } else if (focus?.folder || focus?.post) {
      const nodes = focus.folder ? [...ui.folders.children,...ui.smartFolders.children,...ui.dataNav.children] : ui.cards.querySelectorAll('select');
      ([...nodes].find(e=>e.dataset.folder===focus.folder && focus.folder || e.dataset.post===focus.post && focus.post) || ui.search).focus({preventScroll:true});
    }
  }
  function filterChanged() {
    dismissCardMenu(); selection.clear(); limit=12; ui.scroll.scrollTop=0; status(''); render();
  }
  function openReadAll() {
    if (chosen!=='LATER'||busy||terminal) return;
    const expected=readLaterIds(state.items);
    if (!expected.length) return;
    const obj=modal(t('readAllHeading'),{label:t('readAllCommit')},ui.markAll); if (!obj) return;
    const {dialog,form,menu}=obj;
    form.append(node('p','read-all-total',t('readAllTotal',n(expected.length))),node('p','',t('readAllScope')),menu);
    form.onsubmit=async e=>{
      e.preventDefault(); dialog.close();
      if (await mutate({op:'markReadLater',expected},()=>t('readAllComplete',n(expected.length))) && chosen==='LATER') ui.search.focus({preventScroll:true});
    };
    dialog.showModal();
  }
  function renderSettings() {
    const isCollection=state.folders.some(([id])=>id===chosen);
    ui.groupSettings.hidden=!isCollection; ui.gear.disabled=busy;
    ui.actions.hidden=!isCollection || !settingsOpen;
    ui.gear.setAttribute('aria-expanded',String(isCollection && settingsOpen));
    ui.rename.disabled=ui.del.disabled=busy;
  }
  function choiceList(control,items,selected) {
    control.replaceChildren(...items.map(([value,label])=>{ const op=node('option','',label); op.value=value; return op; }));
    control.value=selected;
  }
  function selectField(key,action) {
    const label=node('label','field-select'), title=node('span','',t(key)), input=node('select');
    if (action) input.dataset.action=action;
    label.append(title,input); return {label,input};
  }
  function makeToolbar() {
    const bar=node('div','control-bar'), filters=node('div','filter-controls'), view=node('div','view-switch');
    const sort=selectField('sortBy','sort'), readingFilter=selectField('readStatus','reading-filter'), tag=selectField('tags','tag-filter'), color=selectField('tagColor','tag-color-filter');
    color.label.classList.add('tag-color-filter');
    const sortLabels={default:'defaultSort',newest:'sortNewest',oldest:'sortOldest',author:'sortAuthor'};
    choiceList(sort.input,Object.entries(sortLabels).map(([k,v])=>[k,t(v)]),'default');
    choiceList(readingFilter.input,[['',t('anyStatus')],['unread',t('unread')],['read',t('read')]],'');
    sort.input.onchange=()=>void mutate({op:'presentation',field:'sort',value:sort.input.value});
    readingFilter.input.onchange=()=>{reading=readingFilter.input.value;filterChanged();};
    tag.input.onchange=()=>{tagFilter=tag.input.value;filterChanged();};
    color.input.onchange=()=>{colorFilter=color.input.value;filterChanged();};
    const grid=btn('view-btn',t('gridView'),'grid-view'), list=btn('view-btn',t('listView'),'list-view');
    view.setAttribute('role','group'); view.setAttribute('aria-label',t('viewType')); view.append(grid,list);
    grid.onclick=()=>void mutate({op:'presentation',field:'view',value:'grid'}); list.onclick=()=>void mutate({op:'presentation',field:'view',value:'list'});
    const tagAdmin=btn('new-folder',t('manageTags'),'tag-manager'); tagAdmin.onclick=openTags;
    const selectMode=btn('new-folder',t('selectPosts'),'select-mode'); selectMode.onclick=()=>{selecting=!selecting;selection.clear();status('');render();};
    const tools=node('div','view-controls'); tools.append(view,tagAdmin,selectMode);
    filters.append(sort.label,readingFilter.label,tag.label,color.label); bar.append(filters,tools);
    const bulk=node('div','bulk-bar'); bulk.hidden=true;
    const selected=node('span','bulk-count'); selected.setAttribute('role','status');
    const selectVisible=btn('new-folder',t('selectVisible'),'select-visible'), clear=btn('new-folder',t('clearSelection'),'clear-selection'), action=btn('solid',t('bulkActions'),'bulk-actions');
    clear.onclick=()=>{selection.clear();status('');render();}; action.onclick=openBulk;
    bulk.append(selected,selectVisible,clear,action);
    return {bar,bulk,sort:sort.input,readingLabel:readingFilter.label,readingFilter:readingFilter.input,tagFilter:tag.input,colorFilter:color.input,colorLabel:color.label,grid,list,tagAdmin,selectMode,selected,selectVisible,clear,bulkAction:action};
  }
  function renderToolbar(tags,visible,colors) {
    ui.sort.value=state.presentation.sort; ui.readingLabel.hidden=chosen==='LATER'; ui.readingFilter.value=reading;
    const labels=[...tags].sort((a,b)=>a[1].localeCompare(b[1],lang));
    choiceList(ui.tagFilter,[['',t('allTags')],...labels],tagFilter);
    ui.tagFilter.disabled=busy || !labels.length;
    ui.colorLabel.hidden=!labels.length;
    const ordered=[...PALETTE.map(([,hex])=>hex).filter(hex=>colors.has(hex)),...
      [...colors].filter(hex=>hex!=='neutral'&&!colorNames.has(hex)).sort(),...(colors.has('neutral')?['neutral']:[])];
    choiceList(ui.colorFilter,[['',t('tagAllColors')],...ordered.map(value=>[value,tagColorLabel(value)])],colorFilter);
    ui.colorFilter.disabled=busy||!ordered.length;
    setTagHue(ui.colorLabel,colorFilter);
    setTagHue(ui.tagFilter.closest('label'),tagStyle(tagFilter).color);
    ui.tagFilter.closest('label').classList.add('tag-color-filter');
    ui.grid.setAttribute('aria-pressed',String(state.presentation.view==='grid')); ui.list.setAttribute('aria-pressed',String(state.presentation.view==='list'));
    ui.sort.disabled=ui.readingFilter.disabled=ui.grid.disabled=ui.list.disabled=ui.selectMode.disabled=ui.tagAdmin.disabled=busy;
    ui.selectMode.setAttribute('aria-pressed',String(selecting)); ui.selectMode.textContent=t(selecting?'stopSelecting':'selectPosts');
    ui.bulk.hidden=!selecting; ui.selected.textContent=t('selectedCount',n(selection.size));
    ui.selectVisible.disabled=busy || !visible.length; ui.clear.disabled=ui.bulkAction.disabled=busy || !selection.size;
    ui.selectVisible.onclick=()=>{
      let capped=false;
      for (const item of visible) {
        if (!selection.has(item.id) && selection.size>=MAX_BULK) { capped=true; break; }
        selection.add(item.id);
      }
      status(capped?t('bulkCap'):''); render();
    };
  }
  function tagStyle(id) { return state.tagStyles?.[id] || {}; }
  function tagColorLabel(color) { return color==='neutral' || !color ? t('tagNeutral') : colorNames.has(color) ? t(colorNames.get(color)) : t('tagCustom',`\u2066${color}\u2069`); }
  function setTagHue(el,color) {
    if (validTagColor(color)) { el.style.setProperty('--tag-hue',color); el.classList.add('has-tag-hue'); }
    else { el.style.removeProperty('--tag-hue'); el.classList.remove('has-tag-hue'); }
  }
  function makeTagIcon(value) {
    const mark=node('span','tag-icon'); mark.setAttribute('aria-hidden','true'); mark.dataset.icon=value;
    const known=tagGlyphs.get(value);
    if (!known) { mark.textContent=value; return mark; }
    const svg=document.createElementNS('http://www.w3.org/2000/svg','svg'); svg.setAttribute('viewBox','0 0 24 24');
    const path=document.createElementNS(svg.namespaceURI,'path');
    for (const [key,val] of Object.entries({d:known[1],fill:'none',stroke:'currentColor','stroke-width':'1.8','stroke-linecap':'round','stroke-linejoin':'round'})) path.setAttribute(key,val);
    svg.append(path); mark.append(svg); return mark;
  }
  function decorateTag(el,label,style,labelClass='') {
    el.classList.add('tag-pill');
    setTagHue(el,style.color); el.replaceChildren();
    if (style.icon && validTagIcon(style.icon)) el.append(makeTagIcon(style.icon));
    el.append(node('bdi',labelClass,label));
    return el;
  }
  function checkboxes(parent,labels,checked,onchange) {
    for (const [id,label] of labels) {
      const item=node('label','tag-choice'), box=node('input'); box.type='checkbox'; box.value=id; box.checked=checked.has(id);
      box.onchange=()=>{ if (box.checked) checked.add(id); else checked.delete(id); onchange?.(); };
      item.append(box,decorateTag(node('span'),label,tagStyle(id))); parent.append(item);
    }
  }
  function openTags() {
    const obj=modal(t('manageTags'),{noCommit:true,cancelLabel:t('close')},ui.tagAdmin); if (!obj) return;
    const {dialog,form,menu}=obj; dialog.classList.add('tag-dialog');
    const add=btn('new-folder tag-manager-add',undefined,'tag-create'); add.append(icon('plus'),node('span','',t('addTag'))); add.onclick=()=>{dialog.close();openTagName(null);};
    const intro=node('p','tag-admin-intro',t('tagStyleIntro'));
    const items=node('ul','tag-admin-list'); const empty=node('p','tag-empty',t('noTags'));
    function fill() {
      const list=[...state.tags].sort((a,b)=>a[1].localeCompare(b[1],lang)); empty.hidden=!!list.length;
      const prior=items.contains(document.activeElement) ? document.activeElement : null;
      const restore=prior && [prior.closest('[data-tag-id]')?.dataset.tagId,prior.dataset.action];
      items.replaceChildren(...list.map(([id,label])=>{
        const row=node('li','tag-admin-row'), name=decorateTag(node('span'),label,tagStyle(id),'tag-admin-name'), actions=node('div','tag-admin-actions');
        row.dataset.tagId=id;
        const rename=btn('new-folder',t('editTagAppearance'),'tag-rename'), del=btn('new-folder danger',t('deleteTag'),'tag-delete');
        rename.onclick=()=>{dialog.close();openTagName(id);}; del.onclick=()=>{dialog.close();openTagDelete(id);};
        actions.append(rename,del); row.append(name,actions); return row;
      }));
      if (restore) ([...items.children].find(row=>row.dataset.tagId===restore[0])?.querySelector(`[data-action="${restore[1]}"]`)||add).focus({preventScroll:true});
    }
    fill(); edit.refresh=fill;
    form.append(intro,add,empty,items,menu); form.onsubmit=e=>e.preventDefault(); dialog.showModal(); add.focus();
  }
  function openTagName(id) {
    const saved=id===null?null:new Map(state.tags).get(id), expectedStyle=id===null?{}:tagStyle(id);
    if (id!==null && !saved) { openTags(); status(t('staleTag')); return; }
    const obj=modal(t(id===null?'addTag':'editTagAppearance'),{label:t('save')},ui.tagAdmin); if (!obj) return;
    const {dialog,form,menu,commit}=obj; dialog.classList.add('tag-editor');
    const input=node('input','name'); input.required=true; input.maxLength=32; input.dir='auto'; input.dataset.action='tag-name';
    input.placeholder=t('tagName'); input.setAttribute('aria-label',t('tagName')); input.value=saved||'';
    const colors=node('fieldset','tag-style-field'), palette=node('div','tag-palette'), custom=node('div','tag-custom-field');
    colors.append(node('legend','',t('tagColor')),palette,custom);
    const hex=node('input','tag-input'); hex.inputMode='text'; hex.maxLength=7; hex.dir='ltr'; hex.autocomplete='off'; hex.spellcheck=false;
    hex.placeholder='#4779b8'; hex.dataset.action='tag-hex'; hex.value=expectedStyle.color||'';
    const hexLabel=node('label','tag-field-label'); hexLabel.append(node('span','',t('tagHex')),hex);
    const picker=node('input','tag-native-color'); picker.type='color'; picker.dataset.action='tag-custom-color';
    picker.setAttribute('aria-label',t('tagCustomPicker')); picker.title=t('tagCustomPicker');
    const nativeLabel=node('label','tag-field-label'); nativeLabel.append(node('span','',t('tagCustomPicker')),picker);
    custom.append(hexLabel,nativeLabel);
    const swatches=[['',t('tagNeutral')],...PALETTE.map(([key,value])=>[value,t(key)])].map(([value,label])=>{
      const button=btn('tag-swatch',undefined,'tag-palette'); button.dataset.color=value; button.setAttribute('aria-label',label); button.title=label;
      setTagHue(button,value); button.append(node('span','swatch-preview'));
      button.onclick=()=>{hex.value=value; paint();}; palette.append(button); return button;
    });
    const icons=node('fieldset','tag-style-field'), presets=node('div','tag-icon-list'), iconInput=node('input','tag-input tag-emoji-input');
    iconInput.setAttribute('aria-label',t('tagIcon')); iconInput.dataset.action='tag-emoji'; iconInput.dir='auto'; iconInput.maxLength=32;
    iconInput.value=expectedStyle.icon||''; iconInput.autocomplete='off'; iconInput.spellcheck=false;
    const emojiHelp=node('p','tag-style-help',t('tagIconHint')); emojiHelp.id='tag-emoji-hint'; iconInput.setAttribute('aria-describedby',emojiHelp.id);
    const emojiButtons=['',...TAG_ICONS].map(value=>{
      const button=btn('tag-emoji-option',value?'':'∅','tag-emoji-preset'); button.dataset.icon=value;
      const label=value?t(tagGlyphs.get(value)[0]):t('tagNoIcon'); button.setAttribute('aria-label',label); button.title=label;
      if (value) button.append(makeTagIcon(value));
      button.onclick=()=>{iconInput.value=value;paint();}; presets.append(button); return button;
    });
    icons.append(node('legend','',t('tagIcon')),emojiHelp,presets,iconInput);
    const preview=node('div','tag-live-preview'), pill=node('span'), error=node('p','tag-form-error');
    preview.append(node('span','',t('tagPreview')),pill); error.hidden=true; error.setAttribute('role','alert');
    function paint() {
      const color=hex.value.trim().toLowerCase(), icon=iconInput.value.trim();
      const goodColor=!color||validTagColor(color), goodIcon=validTagIcon(icon);
      hex.setCustomValidity(goodColor?'':t('tagHexInvalid')); iconInput.setCustomValidity(goodIcon?'':t('tagIconInvalid'));
      hex.setAttribute('aria-invalid',String(!goodColor)); iconInput.setAttribute('aria-invalid',String(!goodIcon));
      const issue=!goodColor?t('tagHexInvalid'):!goodIcon?t('tagIconInvalid'):'';
      error.textContent=issue; error.hidden=!issue;
      if (goodColor) picker.value=color||'#4779b8';
      swatches.forEach(button=>button.setAttribute('aria-pressed',String(goodColor&&button.dataset.color===color)));
      emojiButtons.forEach(button=>button.setAttribute('aria-pressed',String(goodIcon&&button.dataset.icon===icon)));
      decorateTag(pill,input.value.trim()||t('tagName'),{color:goodColor?color:'',icon:goodIcon?icon:''});
      return {color,icon};
    }
    input.oninput=hex.oninput=iconInput.oninput=paint;
    picker.oninput=()=>{hex.value=picker.value;paint();};
    form.append(input,colors,icons,preview,error,menu); paint();
    form.onsubmit=async e=>{
      e.preventDefault(); if (busy || terminal || !form.reportValidity()) return;
      const label=input.value.trim(), style=paint(); commit.disabled=true;
      const command=id===null?{op:'tagCreate',label,style}:{op:'tagEdit',id,label,expected:saved,expectedStyle,style};
      if (await mutate(command,id===null?'tagCreated':'tagUpdated')) { dialog.close(); openTags(); }
      else if (!terminal && dialog.open) { error.textContent=ui.status.textContent||t('saveError'); error.hidden=false; commit.disabled=false; }
    };
    dialog.showModal(); input.focus();
  }
  function openTagDelete(id) {
    const saved=new Map(state.tags).get(id); if (!saved) { openTags(); status(t('staleTag')); return; }
    const obj=modal(t('deleteTagPrompt',saved),{label:t('deleteTag'),danger:true},ui.tagAdmin); if (!obj) return;
    const {dialog,form,menu}=obj, expectedCount=state.items.filter(p=>p.tags.includes(id)).length;
    form.append(node('p','',t('deleteTagExplanation')),node('p','',t('linkedTagsCount',n(expectedCount))),menu);
    const expectedStyle=tagStyle(id);
    form.onsubmit=async e=>{ e.preventDefault(); dialog.close(); if (await mutate({op:'tagDelete',id,expected:saved,expectedStyle,expectedCount},'tagDeleted')) openTags(); };
    dialog.showModal();
  }
  function openPostTags(p) {
    const returnFocus=()=>[...ui?.cards?.querySelectorAll('[data-action=card-settings]')||[]].find(el=>el.dataset.focusKey===`gear:${p.id}`)||ui?.search;
    if (!state.tags.length) {
      const obj=modal(t('editTags'),{label:t('addTag')},returnFocus); if (!obj) return;
      const {dialog,form,menu}=obj; form.append(node('p','',t('noTagsOnPost')),menu);
      form.onsubmit=e=>{e.preventDefault();dialog.close();openTagName(null);}; dialog.showModal(); return;
    }
    const obj=modal(t('editTags'),{label:t('save')},returnFocus); if (!obj) return;
    const {dialog,form,menu}=obj, current=new Set(p.tags), grid=node('fieldset','tag-choices');
    grid.setAttribute('aria-label',t('tags'));
    checkboxes(grid,[...state.tags].sort((a,b)=>a[1].localeCompare(b[1],lang)),current);
    form.append(grid,menu); form.onsubmit=e=>{e.preventDefault();dialog.close();void mutate({op:'postTags',id:p.id,tags:[...current],expectedTags:p.tags},'postTagsSaved');};
    dialog.showModal();
  }
  function openBulk() {
    if (!selection.size) return;
    const obj=modal(t('bulkActions'),{label:t('apply')},ui.bulkAction); if (!obj) return;
    const {dialog,form,menu,commit}=obj, picks=[...selection], action=selectField('chooseAction','bulk-type'), destination=selectField('chooseFolder','bulk-target');
    const tagPanel=node('fieldset','tag-choices'), pickedTags=new Set(); tagPanel.setAttribute('aria-label',t('tags'));
    const options=[['',t('chooseAction')]];
    if (state.folders.length) options.push(['move',t('bulkMove')]);
    options.push(['unassign',t('bulkUnassign')]);
    if (state.tags.length) options.push(['tag',t('bulkAddTags')]);
    options.push(['mark-read',t('markRead')],['mark-unread',t('markUnread')]);
    options.push(chosen==='ARCHIVE'?['restore',t('bulkRestore')]:['archive',t('bulkArchive')]);
    choiceList(action.input,options,''); choiceList(destination.input,[['',t('chooseFolder')],...state.folders],'');
    function check() {
      const mode=action.input.value;
      destination.label.hidden=mode!=='move'; tagPanel.hidden=mode!=='tag';
      commit.disabled=!mode || (mode==='move'&&!destination.input.value) || (mode==='tag'&&!pickedTags.size);
    }
    checkboxes(tagPanel,[...state.tags].sort((a,b)=>a[1].localeCompare(b[1],lang)),pickedTags,check);
    action.input.onchange=destination.input.onchange=check;
    form.append(node('p','',t('bulkScope',n(picks.length))),action.label,destination.label,tagPanel,menu);
    form.onsubmit=e=>{
      e.preventDefault(); if (commit.disabled) return; const mode=action.input.value; dialog.close();
      const command={op:'bulk',ids:picks,action:mode.startsWith('mark-')?'read':mode==='restore'?'archive':mode};
      if (mode==='move') command.folder=destination.input.value;
      if (mode==='tag') command.tags=[...pickedTags];
      if (mode.startsWith('mark-')) command.value=mode==='mark-read';
      if (['archive','restore'].includes(mode)) command.value=mode==='archive';
      void mutate(command,'bulkDone',()=>{selection.clear();selecting=false;});
    };
    check(); dialog.showModal(); action.input.focus();
  }
  const kindCopy={text:'conditionText',author:'conditionAuthor',tag:'conditionTag',unread:'conditionUnread',date:'conditionDate'};
  function conditionRow(initial,kind,onRemove) {
    const box=node('div','rule-condition');
    const choice=selectField('conditionKind','condition-kind');
    const valid=kind==='smart'?conditionKinds:['text','author'];
    choiceList(choice.input,valid.map(v=>[v,t(kindCopy[v])]),initial.kind);
    const values=node('div','condition-values'), remove=btn('new-folder',t('removeCondition'),'condition-remove');
    box.append(choice.label,values); if (onRemove) {remove.onclick=()=>onRemove(box);box.append(remove);}
    let read=()=>({kind:choice.input.value});
    function inputs(seed) {
      const k=choice.input.value; values.replaceChildren();
      if (k==='unread') { read=()=>({kind:k}); return; }
      if (k==='tag') {
        const tag=selectField('chooseTag','condition-value'); tag.input.required=true;
        const list=[['',t('chooseTag')],...state.tags];
        if (seed.value && !state.tags.some(([id])=>id===seed.value)) list.push([seed.value,t('missingTag')]);
        choiceList(tag.input,list,seed.value||'');
        const chosenTag=node('span','tag-condition-preview');
        const paint=()=>{
          const name=new Map(state.tags).get(tag.input.value); chosenTag.hidden=!name;
          if (name) decorateTag(chosenTag,name,tagStyle(tag.input.value));
        }; tag.input.onchange=paint; paint(); values.append(tag.label,chosenTag);
        read=()=>({kind:k,value:tag.input.value}); return;
      }
      if (k==='date') {
        const lower=ruleField('dateStart','condition-start','date'), upper=ruleField('dateEnd','condition-end','date');
        lower.input.value=seed.start||''; upper.input.value=seed.end||'';
        values.append(lower.label,upper.label); read=()=>({kind:k,start:lower.input.value,end:upper.input.value}); return;
      }
      const text=ruleField(k==='author'?'authorHandle':'conditionValue','condition-value');
      text.input.required=true; text.input.maxLength=k==='author'?16:120; text.input.value=seed.value||'';
      values.append(text.label); read=()=>({kind:k,value:text.input.value});
    }
    choice.input.onchange=()=>inputs({kind:choice.input.value}); inputs(initial);
    return {box,remove,read:()=>read()};
  }
  function ruleField(key,action,type='text') {
    const label=node('label','rule-field'), title=node('span','',t(key)), input=node('input','name');
    input.type=type; input.dataset.action=action; if (type==='text') input.dir='auto';
    label.append(title,input); return {label,input};
  }
  function editRule(kind,prior) {
    const quick=kind==='quick';
    const title=t(quick?(prior?'quickEdit':'quickNew'):(prior?'smartEdit':'smartNew'));
    const parts=modal(title,{label:t('save')},quick?ui.quick:prior?ui.smartEdit:ui.smartAdd);
    if (!parts) return;
    const {dialog,form,menu,commit}=parts; dialog.classList.add('rule-dialog');
    const name=ruleField(quick?'ruleName':'smartName','rule-name'); name.input.required=true; name.input.maxLength=32; name.input.value=prior?.label||'';
    const help=node('p','rule-help',t(quick?'quickExplain':'smartExplain'));
    form.append(help,name.label);
    let build;
    if (quick) {
      const target=selectField('quickDestination','rule-destination'); target.input.required=true;
      choiceList(target.input,[['',t('chooseFolder')],...state.folders],prior?.folder||'');
      const enabled=node('input'); enabled.type='checkbox'; enabled.dataset.action='rule-enabled'; enabled.checked=prior?.enabled??true;
      const enableLabel=node('label','rule-toggle'); enableLabel.append(enabled,node('span','',t('quickEnabled')));
      const cond=conditionRow(prior?.condition||{kind:'text'},kind);
      form.append(cond.box,target.label,enableLabel);
      build=()=>({label:name.input.value.trim(),folder:target.input.value,enabled:enabled.checked,condition:cond.read()});
    } else {
      const logic=selectField('logic','rule-logic'); choiceList(logic.input,[['all',t('matchAll')],['any',t('matchAny')]],prior?.mode||'all');
      const list=node('div','rule-conditions'), add=btn('new-folder',t('addCondition'),'condition-add'), rows=[];
      const buttons=()=>{ add.disabled=rows.length>=MAX_CONDITIONS; for (const r of rows) r.remove.disabled=rows.length===1; };
      const append=seed=>{
        const row=conditionRow(seed,kind,box=>{ const i=rows.findIndex(r=>r.box===box); if (i<0||rows.length===1) return; rows.splice(i,1);box.remove();buttons(); });
        rows.push(row); list.append(row.box);buttons();
      };
      for (const cond of prior?.conditions||[{kind:'text'}]) append(cond);
      add.onclick=()=>append({kind:'text'});
      form.append(logic.label,list,add);
      build=()=>({label:name.input.value.trim(),mode:logic.input.value,conditions:rows.map(r=>r.read())});
    }
    const notice=node('p','picker-error'); notice.setAttribute('role','alert'); notice.hidden=true;
    form.append(notice,menu);
    form.onsubmit=async event=>{
      event.preventDefault();
      const command={op:'ruleSave',kind,rule:build(),...(prior?{id:prior.id,expected:JSON.stringify(prior)}:{})};
      commit.disabled=true; notice.hidden=true;
      if (await mutate(command,'ruleSaved')) { dialog.close(); if (quick) openQuick(); }
      else if (!terminal) { notice.textContent=ui.status.textContent; notice.hidden=false; commit.disabled=false; }
    };
    dialog.showModal(); name.input.focus();
  }
  function deleteRule(kind,prior) {
    if (!prior) return;
    const smart=kind==='smart';
    const parts=modal(t(smart?'smartDeletePrompt':'quickDeletePrompt',prior.label),{label:t(smart?'smartDelete':'quickDelete'),danger:true},smart?ui.smartDelete:ui.quick);
    if (!parts) return;
    const {dialog,form,menu}=parts; form.append(node('p','',t(smart?'smartExplain':'quickExplain')),menu);
    form.onsubmit=async event=>{
      event.preventDefault(); dialog.close();
      if (await mutate({op:'ruleDelete',kind,id:prior.id,expected:JSON.stringify(prior)},smart?'smartDeleted':'quickDeleted',()=>{if (smart) {chosen='ALL';tagFilter='';reading='';}}) && !smart) openQuick();
    };
    dialog.showModal();
  }
  function openQuick() {
    const parts=modal(t('quickRules'),{noCommit:true,cancelLabel:t('close')},ui.quick); if (!parts) return;
    const {dialog,form,menu}=parts; dialog.classList.add('rule-dialog');
    const add=btn('new-folder',t('quickNew'),'quick-create'), empty=node('p','rule-help'), list=node('ul','rule-list');
    add.onclick=()=>{dialog.close();editRule('quick',null);};
    const fill=()=>{
      const folders=new Map(state.folders), rules=state.organization.quick;
      add.disabled=!folders.size || busy;
      empty.hidden=folders.size>0&&rules.length>0; empty.textContent=t(!folders.size?'quickNoFolders':'quickNoRules');
      list.replaceChildren(...rules.map(rule=>{
        const row=node('li','quick-rule'); row.dataset.rule=rule.id;
        const top=node('div','quick-row-title'), name=node('bdi','',rule.label), flag=node('span','read-chip',t(rule.enabled?'quickEnabled':'quickDisabled'));
        top.append(name,flag);
        const folder=folders.get(rule.folder)||t('quickMissing');
        const desc=node('p','',t('quickRuleSummary',t(kindCopy[rule.condition.kind]),rule.condition.kind==='author'?`@${rule.condition.value}`:rule.condition.value,folder)); desc.dir='auto';
        const actions=node('div','tag-admin-actions');
        const toggle=btn('new-folder',t(rule.enabled?'quickDisable':'quickEnable'),'quick-toggle'), editButton=btn('new-folder',t('quickEdit'),'quick-edit'), del=btn('new-folder danger',t('quickDelete'),'quick-delete');
        toggle.setAttribute('aria-pressed',String(rule.enabled));
        toggle.disabled=busy || !rule.enabled&&!folders.has(rule.folder);
        toggle.onclick=()=>void mutate({op:'ruleToggle',kind:'quick',id:rule.id,expected:JSON.stringify(rule),enabled:!rule.enabled},'quickStateChanged');
        editButton.onclick=()=>{dialog.close();editRule('quick',rule);}; del.onclick=()=>{dialog.close();deleteRule('quick',rule);};
        actions.append(toggle,editButton,del); row.append(top,desc,actions); return row;
      }));
    };
    fill(); edit.refresh=fill; form.append(node('p','rule-help',t('quickExplain')),add,empty,list,menu);
    form.onsubmit=e=>e.preventDefault(); dialog.showModal(); add.disabled?menu.firstElementChild.focus():add.focus();
  }
  async function reloadReview() {
    if (reviewPending || terminal || chosen!=='DUP') return;
    reviewPending=true; drawReview();
    try { const result=await ask('duplicates'); if (!terminal && chosen==='DUP') review={...result,stored:state.retainPreviews?result.stored:[]}; }
    catch(e) { if (['accountUnavailable','invalidStorage','storageProtectionUnavailable'].includes(e.message)) lock(errKey(e)); else status(t(errKey(e))); }
    finally { reviewPending=false; if (chosen==='DUP'&&!terminal) drawReview(); }
  }
  function drawReview() {
    if (!ui?.duplicates) return;
    const refresh=btn('new-folder',t('duplicateRefresh'),'duplicate-refresh'); refresh.disabled=reviewPending||busy; refresh.onclick=()=>void reloadReview();
    const wrap=node('div','duplicate-toolbar'); wrap.append(node('p','',t('duplicateInfo')),refresh);
    if (reviewPending&&!review) { ui.duplicates.replaceChildren(wrap,node('p','',t('duplicateLoading'))); return; }
    if (!review) { ui.duplicates.replaceChildren(wrap); return; }
    const shown=[wrap];
    if (!review.stored.length&&!review.live.length) shown.push(node('p','dash-empty',t('duplicateNone')));
    for (const [title,list,stored] of [['duplicateStored',review.stored,true],['duplicateLive',review.live,false]]) {
      if (!list.length) continue;
      const section=node('section','duplicate-group'); section.append(node('h4','',t(title)));
      for (const entry of list) {
        const box=node('details','duplicate-entry'); box.dataset.duplicateId=entry.id; box.dataset.origin=stored?'stored':'live';
        const title=node('summary','',t('duplicateGroup',entry.id,n(entry.count))); box.append(title);
        const copies=node('ol','duplicate-copies');
        entry.copies.forEach((p,index)=>{
          const article=node('li','duplicate-copy');
          const label=node('h5','',`${t('copyNumber',n(index+1))} · ${p.title||p.handle||t('bookmarkFallback')}`); label.dir='auto';
          const text=node('p','',p.text||t('openForContent')); text.dir='auto';
          const path=node('code','',p.href); path.dir='ltr'; article.append(label,text,path);
          if (stored) {
            const keep=btn('new-folder',t('keepPreview'),'duplicate-keep'); keep.disabled=busy;
            keep.onclick=()=>confirmKeep(entry,index); article.append(keep);
          }
          copies.append(article);
        });
        box.append(copies); section.append(box);
      }
      shown.push(section);
    }
    if (review.limited) shown.push(node('p','feed-note',t('duplicatePartial')));
    const expanded=new Set([...ui.duplicates.querySelectorAll('details[open]')].map(e=>`${e.dataset.origin}:${e.dataset.duplicateId}`));
    ui.duplicates.replaceChildren(...shown);
    for (const e of ui.duplicates.querySelectorAll('details')) e.open=expanded.has(`${e.dataset.origin}:${e.dataset.duplicateId}`);
  }
  function confirmKeep(entry,ordinal) {
    const parts=modal(t('keepPreviewTitle',n(ordinal+1)),{label:t('keepPreview'),danger:true}); if (!parts) return;
    const {dialog,form,menu}=parts;
    form.append(node('p','',t('keepPreviewBody')),menu);
    form.onsubmit=async event=>{
      event.preventDefault(); dialog.close();
      if (await mutate({op:'duplicateResolve',id:entry.id,expected:entry.expected,ordinal},'duplicateResolved')) {review=null;void reloadReview();}
    };
    dialog.showModal();
  }
  function card(p,map,tags) {
    const row=node('li','card'); row.dataset.id=p.id;
    if (selecting) {
      const pick=node('input','post-select'); pick.type='checkbox'; pick.checked=selection.has(p.id); pick.dataset.focusKey=`select:${p.id}`;
      pick.setAttribute('aria-label',t('selectPost',p.title||p.handle||p.id)); pick.disabled=busy;
      pick.onchange=()=>{ if (!pick.checked) selection.delete(p.id); else if (selection.size < MAX_BULK) selection.add(p.id);
        else { pick.checked=false; status(t('bulkCap')); } render(); };
      row.classList.add('selectable'); row.classList.toggle('chosen-card',pick.checked); row.append(pick);
    }
    const a=node('a','post'), external=node('a','card-link');
    for (const link of [a,external]) { link.href=`https://${state.owner.split(':')[0]}${p.href}`; link.target='_blank'; link.rel='noopener noreferrer'; }
    const author=node('span','card-author'), labels=node('span','author-label'), display = p.title || p.handle || t('bookmarkFallback');
    const avatar=node('span','card-avatar',Array.from(display.replace(/^@/,''))[0]?.toUpperCase()||'X'); avatar.setAttribute('aria-hidden','true');
    labels.append(node('bdi','author-name',display)); if (p.handle && p.handle!==p.title) labels.append(node('bdi','author-handle',p.handle));
    if (p.source!=='visible') { const mark=node('span','cached-mark',t(p.source==='id'?'metadataOnly':'cached')); mark.dir=document.documentElement.dir; labels.append(mark); }
    author.append(avatar,labels); const excerpt=node('p','card-text',p.text||t('openForContent')); excerpt.dir='auto'; a.append(author,excerpt);
    external.setAttribute('aria-label',t('openPost',display)); external.append(icon('external'));
    const select=node('select','card-assign'); select.dataset.post=p.id; select.setAttribute('aria-label',t('assignPost',display)); select.disabled=busy || !map.size;
    const none=node('option','',t('unassigned')); none.value=''; select.append(none);
    for (const [key,name] of map) { const op=node('option','',name); op.value=key; select.append(op); }
    select.value=map.has(p.folder)?p.folder:''; select.onchange=()=>{ const folder=select.value||null; void mutate({op:'assign',id:p.id,folder},folder?'moved':'assignmentRemoved'); };
    const footer=node('div','card-footer');
    const details=node('div','card-details'), stamp=node('div','post-stamp');
    const badge=node('span',p.read?'read-chip':'read-chip unread-chip',t(p.read?'read':'unread'));
    const when=node(p.savedAt?'time':'span','saved-date',p.savedAt?t('recordedDateLabel',dateText(p.savedAt)):t('unknownDate'));
    if (p.savedAt) when.dateTime=new Date(p.savedAt).toISOString();
    stamp.append(badge,when); if (p.archived) stamp.append(node('span','read-chip',t('archiveView'))); details.append(stamp);
    const chips=node('div','tag-chips'); chips.setAttribute('aria-label',t('tags'));
    for (const id of p.tags) if (tags.has(id)) {
      const chip=decorateTag(btn('tag-chip'),tags.get(id),tagStyle(id)); chip.setAttribute('aria-label',t('filterTag',tags.get(id))); chip.dataset.tag=id;
      chip.setAttribute('aria-pressed',String(tagFilter===id)); chip.onclick=()=>{tagFilter=tagFilter===id?'':id; filterChanged();}; chips.append(chip);
    }
    if (chips.childElementCount) details.append(chips);
    const gear=btn('card-gear',undefined,'card-settings'); gear.append(icon('settings'));
    gear.dataset.focusKey=`gear:${p.id}`; gear.setAttribute('aria-label',t('cardSettings',display)); gear.title=t('cardSettings',display);
    const options=node('div','card-menu'); options.id=`bookmark-actions-${p.id}`; options.dataset.cardMenu=p.id; options.popover='auto';
    options.setAttribute('role','group'); options.setAttribute('aria-label',t('cardActions'));
    gear.setAttribute('aria-controls',options.id); gear.setAttribute('aria-expanded','false'); gear.popoverTargetElement=options;
    gear.style.setProperty('anchor-name',`--bookmark-gear-${p.id}`); options.style.setProperty('position-anchor',`--bookmark-gear-${p.id}`);
    options.addEventListener('beforetoggle',e=>gear.setAttribute('aria-expanded',String(e.newState==='open')));
    const action=(key,label,glyph,apply)=>{
      const b=btn('card-menu-action',undefined,key); b.append(icon(glyph),node('span','',label));
      b.disabled=busy; b.dataset.focusKey=`${key}:${p.id}`;
      b.onclick=()=>{dismissCardMenu(true); apply();}; return b;
    };
    const mark=action('post-read',t(p.read?'markUnread':'markRead'),'clock',()=>void mutate({op:'read',id:p.id,value:!p.read},'readingUpdated'));
    const editTags=action('post-tags',t('editTags'),'tag',()=>openPostTags(p));
    const archive=action('post-archive',t(p.archived?'restorePost':'archivePost'),'archive',()=>void mutate({op:'archive',id:p.id,value:!p.archived},p.archived?'restoreDone':'archiveDone'));
    options.append(mark,editTags,archive);
    const controls=node('div','card-quick-tools'); controls.append(gear,external); footer.append(select,controls,options);
    row.append(a,details,footer); return row;
  }
  function activeCardMenu() { return ui?.cards?.querySelector('.card-menu:popover-open'); }
  function dismissCardMenu(restore=false) {
    const active=activeCardMenu(); if (!active) return false;
    const gear=active.closest('.card')?.querySelector('[data-action=card-settings]');
    active.hidePopover(); if (restore) gear?.focus({preventScroll:true}); return true;
  }
  function modal(title,buttons,returnFocus) {
    if (edit?.dialog?.open) return null;
    const prior=returnFocus || document.activeElement, dialog=node('dialog','confirm-box'), form=node('form',''), heading=node('h2','',title), menu=node('menu');
    heading.id='confirmation-heading'; dialog.setAttribute('aria-labelledby',heading.id);
    const cancel=btn('ghost',buttons.cancelLabel || t('cancel'),'cancel'); cancel.autofocus=true; cancel.onclick=()=>dialog.close();
    const commit=btn(buttons.danger?'ghost danger':'solid',buttons.label,'confirm'); commit.type='submit'; menu.append(cancel); if (!buttons.noCommit) menu.append(commit);
    form.append(heading); dialog.append(form); root.append(dialog); edit={dialog};
    dialog.addEventListener('close',()=>{
      if (edit?.dialog===dialog) { edit=null; const target=typeof prior==='function'?prior():prior; if (target?.isConnected) target.focus({preventScroll:true}); }
      dialog.remove();
    },{once:true});
    return {dialog,form,menu,commit};
  }
  function openName(current,returnFocus) {
    const k=chosen;
    const obj=modal(t(current===null?'newCollection':'renameCollection'),{label:t('save')},returnFocus); if (!obj) return;
    const {dialog,form,menu}=obj;
    const name=node('input','name'); name.placeholder=t('name'); name.setAttribute('aria-label',t('name')); name.maxLength=32; name.dir='auto'; name.required=true; name.value=current||'';
    form.append(name,menu); form.onsubmit=e=>{e.preventDefault(); const label=name.value.trim(); dialog.close(); void mutate(current===null?{op:'create',label}:{op:'rename',folder:k,expected:current,label},current===null?'folderCreated':'renamedCollection');};
    dialog.showModal(); name.focus();
  }
  function openDelete(returnFocus) {
    const k=chosen, current=new Map(state.folders).get(k); if (!current) return;
    const obj=modal(t('deletePrompt',current),{label:t('deleteCollection'),danger:true},returnFocus); if (!obj) return;
    const {dialog,form,menu}=obj;
    const expectedCount=state.items.filter(p=>p.folder===k).length;
    form.append(node('p','',t('deleteExplanation')),node('p','',t('assignmentsCount',n(expectedCount))),menu);
    form.onsubmit=e=>{e.preventDefault(); dialog.close(); void mutate({op:'delete',folder:k,expected:current,expectedCount},'deletedCollection',()=>{chosen='ALL'; limit=12; ui.scroll.scrollTop=0;});};
    dialog.showModal();
  }
  function pickerProblem(key) {
    ui.pickerError=key;
    status(key?t(key):'');
  }
  function picker() {
    const page=node('section','picker-frame'), wrap=node('div','picker-body'), head=node('header','picker-head'), words=node('div');
    const title=node('h2'), eyebrow=node('p','eyebrow',t('collections')); words.append(eyebrow,title); head.append(words,closeControl());
    const help=node('p','picker-help',t('chooseHint')), current=node('p','picker-help'), suggest=node('p','suggestions-help',t('suggestionHint')), form=node('form',''), name=node('input','name');
    form.id='picker-choice-form';
    const configureName=(field)=>{
      field.placeholder=t('name'); field.setAttribute('aria-label',t('name')); field.maxLength=32; field.dir='auto';
      field.oninput=()=>{pickerProblem(''); drawPicker();};
    };
    configureName(name);
    const addForm=node('form','picker-add-form'), addRow=node('div','picker-add-row'), addName=node('input','name'), add=btn('ghost',undefined,'picker-add');
    configureName(addName); addName.required=true; add.type='submit';
    add.append(icon('plus'),node('span','',t('pickerAddCollection')));
    const addHint=node('p','picker-add-hint',t('pickerAddCollectionHint')); addHint.id='picker-add-hint';
    addName.setAttribute('aria-describedby',addHint.id);
    addRow.append(addName,add); addForm.append(addRow,addHint);
    const grid=node('fieldset','picker-grid'); grid.setAttribute('aria-label',t('collection'));
    const actions=node('div','picker-actions'), skip=btn('ghost',t(state.mode==='move'?'cancel':'skip'),'skip'), commit=btn('solid',undefined,'pick'); commit.type='submit'; skip.onclick=close;
    const error=node('p','picker-error'); error.setAttribute('role','alert'); error.hidden=true;
    commit.setAttribute('form',form.id);
    actions.append(commit,skip); form.append(name,grid); wrap.append(head,help,current,suggest,form,addForm,error,actions,node('p','picker-private',t('pickerPrivacy'))); page.append(wrap);
    pickerSelection=state.mode==='move'?state.current||'':'';
    addForm.onsubmit=async e=>{ e.preventDefault();
      if (terminal || busy || addForm.hidden || add.disabled || state.mode!=='move' || !state.folders.length) return;
      pickerProblem('');
      if (await mutate({op:'create',id:state.id,label:ui.addName.value.trim()},null)) await close();
      else if (!terminal && !ui.addForm.hidden) ui.addName.focus({preventScroll:true});
    };
    form.onsubmit=async e=>{ e.preventDefault();
      if (terminal || busy || commit.disabled) return;
      pickerProblem('');
      const command=!state.folders.length?{op:'create',id:state.id,label:name.value.trim()}:{op:'assign',id:state.id,folder:pickerSelection||null};
      if (await mutate(command,null)) await close();
    };
    ui={title,help,current,suggest,name,grid,addForm,addName,add,commit,status:error,pickerError:''}; root.replaceChildren(page); skip.focus({preventScroll:true});
  }
  function drawPicker() {
    if (!ui?.grid) return;
    const zero=!state.folders.length, moving=state.mode==='move', current=state.current && new Map(state.folders).get(state.current);
    ui.title.textContent=t(zero?'firstFolder':moving?'moveTo':'chooseFolder'); ui.help.textContent=t(zero?'firstHint':'chooseHint');
    ui.current.hidden=!moving; ui.current.textContent=current?t('current',current):t('uncategorizedSentence');
    ui.name.hidden=!zero; ui.name.required=zero; ui.name.disabled=busy||!zero;
    ui.grid.hidden=zero; ui.grid.disabled=busy;
    ui.addForm.hidden=zero||!moving; ui.addName.disabled=ui.addForm.hidden||busy;
    ui.add.disabled=ui.addName.disabled||!ui.addName.value.trim();
    ui.commit.textContent=t(zero?'createAndAdd':moving?'movePost':'addToFolder');
    ui.commit.disabled=busy || (zero?!ui.name.value.trim():moving?(pickerSelection||null)===state.current:!pickerSelection);
    const recommendations=new Set(moving ? [] : state.suggestions||[]); ui.suggest.hidden=!recommendations.size;
    const ordered=[...state.folders].sort((a,b)=>Number(recommendations.has(b[0]))-Number(recommendations.has(a[0])));
    const options=moving&&current?[['',t('unassigned')],...ordered]:ordered;
    const focus=document.activeElement?.tagName==='INPUT' && document.activeElement.name==='collection' ? document.activeElement.value : undefined;
    ui.grid.replaceChildren(...options.map(([id,label])=>{const el=node('label','picker-option'), r=node('input'); r.type='radio'; r.name='collection'; r.value=id; r.checked=pickerSelection===id;
      r.onchange=()=>{pickerSelection=id; pickerProblem(''); drawPicker();}; el.append(r,node('bdi','',label)); if (recommendations.has(id)) el.append(node('span','recommended',t('suggested'))); return el;}));
    if (focus!==undefined) [...ui.grid.querySelectorAll('input')].find(r=>r.value===focus)?.focus({preventScroll:true});
  }
  async function probe() {
    if (probeActive || terminal || !state || document.hidden) return;
    probeActive=true;
    try { const next=await ask('ping'); if (!terminal) { setStyle(next.theme); if (next.seenRevision!==state.seenRevision || (localePending&&!edit&&!busy)) await refresh(); } }
    catch(e) { lock(errKey(e)); }
    finally { probeActive=false; }
  }
  chrome.storage.onChanged.addListener((changes,area)=>{
    if (area!=='local' || !state || terminal) return;
    if (Object.hasOwn(changes,LANGUAGE_KEY)) { localePending=true; if (!busy&&!edit) void refresh(); }
    else if (!busy && Object.hasOwn(changes,`xbc:account:${state.owner}`)) void refresh();
  });
  chrome.runtime.onMessage.addListener((msg,sender)=>{
    if (sender.id===chrome.runtime.id && !sender.tab && msg?.scope==='xbc:panel-invalid' && msg.key===location.hash.slice(1)) lock('accountUnavailable');
  });
  document.addEventListener('keydown',e=>{
    if (e.key==='Escape' && (terminal || !edit && !busy)) {
      e.preventDefault();
      if (terminal) { void close(); return; }
      if (dismissCardMenu(true)) return;
      if (settingsOpen) { settingsOpen=false; renderSettings(); ui.gear.focus(); }
      else if (selecting) { selecting=false; selection.clear(); render(); ui.selectMode.focus(); }
      else void close();
    }
  });
  document.addEventListener('visibilitychange',()=>{if (!document.hidden) void probe();});
  const wait=node('p','pop-status',t('loading')); wait.setAttribute('role','status'); root.append(wait);
  void (async()=>{
    for (let retry=0; retry<10 && !terminal; retry++) {
      if (await refresh(true)) { setInterval(probe,850); return; }
      await new Promise(r=>setTimeout(r,120));
    }
    if (!terminal) lock('accountUnavailable');
  })();
})();

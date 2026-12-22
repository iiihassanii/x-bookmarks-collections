import {normalized} from './productivity.js';

export const UUID=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
export const MAX_RULES=24, MAX_CONDITIONS=8;
export const conditionKinds=['text','author','tag','unread','date'];
const fail=(code='invalidStorage')=>{throw new Error(code);};
const obj=v=>v!==null && typeof v==='object' && Object.getPrototypeOf(v)===Object.prototype;
const uuid=v=>typeof v==='string' && UUID.test(v);
const label=v=>typeof v==='string' && v.length<=32 && !!normalized(v);
const author=v=>typeof v==='string' ? v.trim().replace(/^@/,'').toLowerCase() : '';
const dateIso=v=>{
  if (typeof v!=='string' || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return false;
  const d=new Date(`${v}T00:00:00Z`);
  return !Number.isNaN(d.valueOf()) && d.toISOString().slice(0,10)===v;
};
const localDate=v=>{
  if (!Number.isSafeInteger(v) || v<=0) return '';
  const d=new Date(v); if (Number.isNaN(d.valueOf())) return '';
  return [String(d.getFullYear()).padStart(4,'0'),String(d.getMonth()+1).padStart(2,'0'),String(d.getDate()).padStart(2,'0')].join('-');
};

export function cleanCondition(c, code='ruleInvalid') {
  if (!obj(c) || !conditionKinds.includes(c.kind)) fail(code);
  if (c.kind==='text') {
    if (typeof c.value!=='string' || c.value.length>120 || !normalized(c.value)) fail(code);
    return {kind:c.kind,value:c.value.trim()};
  }
  if (c.kind==='author') {
    const value=author(c.value);
    if (!/^[a-z0-9_]{1,15}$/.test(value)) fail(code);
    return {kind:c.kind,value};
  }
  if (c.kind==='tag') {
    if (!uuid(c.value)) fail(code);
    return {kind:c.kind,value:c.value};
  }
  if (c.kind==='unread') return {kind:'unread'};
  const {start='',end=''}=c;
  if ((!start&&!end) || (start!==''&&!dateIso(start)) || (end!==''&&!dateIso(end)) || (start&&end&&start>end)) fail(code);
  return {kind:'date',start,end};
}
function cleanRule(rule,kind,code) {
  if (!obj(rule) || !uuid(rule.id) || !label(rule.label)) fail(code);
  const base={id:rule.id,label:rule.label.trim()};
  if (kind==='smart') {
    if (!['all','any'].includes(rule.mode) || !Array.isArray(rule.conditions) || !rule.conditions.length || rule.conditions.length>MAX_CONDITIONS) fail(code);
    return {...base,mode:rule.mode,conditions:rule.conditions.map(c=>cleanCondition(c,code))};
  }
  if (!uuid(rule.folder) || typeof rule.enabled!=='boolean') fail(code);
  const condition=cleanCondition(rule.condition,code);
  if (!['text','author'].includes(condition.kind)) fail(code);
  return {...base,folder:rule.folder,enabled:rule.enabled,condition};
}
export function loadOrganization(out,raw) {
  if (raw.version!==3) {
    if (Object.hasOwn(raw,'organization') || Object.hasOwn(raw,'duplicateReview')) fail();
    return;
  }
  if (!obj(raw.organization)) fail();
  for (const kind of ['smart','quick']) {
    const rules=raw.organization[kind];
    if (!Array.isArray(rules)||rules.length>MAX_RULES) fail();
    const ids=new Set(), names=new Set();
    for (const r of rules) {
      const clean=cleanRule(r,kind,'invalidStorage');
      if (ids.has(clean.id)||names.has(normalized(clean.label))) fail();
      ids.add(clean.id); names.add(normalized(clean.label)); out.organization[kind].push(clean);
    }
  }
}
export function changeRules(data,command,folderExists) {
  if (!['smart','quick'].includes(command.kind)) fail('ruleInvalid');
  const {kind}=command, list=data.organization[kind], prior=list.find(r=>r.id===command.id);
  if (command.id && (!prior || command.expected!==JSON.stringify(prior))) fail('ruleStale');
  if (command.op==='ruleDelete') {
    if (!prior) fail('ruleStale');
    data.organization[kind]=list.filter(r=>r.id!==command.id); return true;
  }
  if (command.op==='ruleToggle') {
    if (!prior || kind!=='quick' || typeof command.enabled!=='boolean') fail('ruleStale');
    if (command.enabled && !folderExists(prior.folder)) fail('ruleTarget');
    if (prior.enabled===command.enabled) return false;
    prior.enabled=command.enabled; return true;
  }
  if (command.op!=='ruleSave' || !obj(command.rule)) fail('ruleInvalid');
  if (!prior && list.length>=MAX_RULES) fail('ruleLimit');
  const candidate=cleanRule({...command.rule,id:prior?.id||crypto.randomUUID()},kind,'ruleInvalid');
  if (list.some(r=>r.id!==candidate.id && normalized(r.label)===normalized(candidate.label))) fail('ruleNameTaken');
  if (kind==='quick' && !folderExists(candidate.folder)) fail('ruleTarget');
  if (kind==='smart') {
    const priorTags=new Set(prior?.conditions.filter(c=>c.kind==='tag').map(c=>c.value));
    if (candidate.conditions.some(c=>c.kind==='tag' && !Object.hasOwn(data.tags,c.value) && !priorTags.has(c.value))) fail('ruleTarget');
  }
  if (prior && JSON.stringify(candidate)===JSON.stringify(prior)) return false;
  if (prior) list[list.indexOf(prior)]=candidate; else list.push(candidate);
  return true;
}
export function matches(condition,post) {
  if (condition.kind==='unread') return post.read===false;
  if (condition.kind==='tag') return post.tags?.includes(condition.value) === true;
  if (condition.kind==='author') return !!post.handle && author(post.handle)===condition.value;
  if (condition.kind==='text') return !!post.text && normalized(post.text).includes(normalized(condition.value));
  if (condition.kind==='date') {
    const key=localDate(post.savedAt);
    return !!key && (!condition.start||key>=condition.start) && (!condition.end||key<=condition.end);
  }
  return false;
}
export const smartMatch=(rule,post)=>!post.archived && (rule.mode==='all' ? rule.conditions.every(c=>matches(c,post)) : rule.conditions.some(c=>matches(c,post)));
export const quickMatches=(rules,post,folderExists)=>post ? rules.filter(r=>r.enabled && folderExists(r.folder) && matches(r.condition,post)).map(r=>({id:r.id,folder:r.folder,label:r.label,revision:JSON.stringify(r)})) : [];

// Use string IDs, not text or URL spelling, to group repeated sightings.
export function liveReview(rows) {
  const map=new Map();
  for (const p of rows) {
    let group=map.get(p.id);
    if (!group) { group={id:p.id,count:0,copies:[]}; map.set(p.id,group); }
    group.count++;
    if (group.copies.length<4) group.copies.push(p);
  }
  const repeated=[...map.values()].filter(g=>g.count>1);
  return {groups:repeated.slice(0,40),more:repeated.length>40};
}

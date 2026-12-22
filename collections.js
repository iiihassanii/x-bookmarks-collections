(() => {
  'use strict';
  const uiLanguage = XBCText.language(document.documentElement.lang, chrome.i18n.getUILanguage());
  const t = (key, ...values) => XBCText.translate(uiLanguage, key, ...values);
  const rootId = 'xbc-collections-v2';
  const seen = new Map(), dirty = new Map(), suppressed = new Set(), pendingAdds = new Map();
  const instance = crypto.randomUUID();
  let owner = null, firstOwner = null, reloadAccount = false, accountEpoch = 0, seenRevision = 0;
  let host, ui, scope, observation, pending = false, lastPath = '', cacheTimer, lastArea, lastOnlySaved;
  let fullScan = true;
  const feedRows = new Set();
  const icons = {
    folder: 'M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v9a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1z',
    bookmark: 'M6 4h12a1 1 0 0 1 1 1v15l-7-4-7 4V5a1 1 0 0 1 1-1z',
    search: 'M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14zm5-2 4 4',
    plus: 'M12 5v14M5 12h14', close: 'm6 6 12 12M18 6 6 18', external:'M13 5h6v6m0-6-8 8m-2-7H6a1 1 0 0 0-1 1v11a1 1 0 0 0 1 1h11a1 1 0 0 0 1-1v-3'
  };
  function symbol(name) {
    const svg = document.createElementNS('http://www.w3.org/2000/svg','svg');
    svg.setAttribute('viewBox','0 0 24 24'); svg.setAttribute('class','symbol'); svg.setAttribute('aria-hidden','true');
    const path = document.createElementNS(svg.namespaceURI,'path');
    for (const [key,value] of Object.entries({d:icons[name],fill:'none',stroke:'currentColor','stroke-width':'1.7','stroke-linecap':'round','stroke-linejoin':'round'})) path.setAttribute(key,value);
    svg.append(path); return svg;
  }

  const normalize = (s) => s.normalize('NFKC').toLowerCase().replace(/[\u064B-\u065F\u0670\u0640]/g, '').trim();
  const route = () => {
    const path = location.pathname.replace(/\/$/, '');
    if (path === '/i/bookmarks') return 'legacy';
    if (path === '/i/history' || path === '/i/history/bookmarks') return 'history';
    return null;
  };
  const node = (tag, cls, text) => {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  };
  function btn(cls, label) {
    const b = node('button', cls, label);
    b.type = 'button';
    return b;
  }
  function themeFor(start) {
    let theme = 'light';
    for (let n = start; n; n = n.parentElement) {
      const cs = getComputedStyle(n);
      const rgb = cs.backgroundColor.match(/[\d.]+/g)?.map(Number);
      if (rgb?.length >= 3 && (rgb[3] ?? 1) > 0.75) {
        const [r, g, b] = rgb;
        if (r + g + b < 350) theme = b > r + 12 ? 'dim' : 'dark';
        break;
      }
      if (n === document.documentElement && cs.colorScheme === 'dark') theme = 'dark';
    }
    return theme;
  }
  function updateTheme() {
    if (!host) return;
    const theme = themeFor(scope);
    if (host.getAttribute('theme') !== theme) host.setAttribute('theme', theme);
  }
  function primary() {
    return document.querySelector('main[data-testid="primaryColumn"], main [data-testid="primaryColumn"]');
  }
  const bookmarksText = /bookmarks?|المحفوظات|علامات\s*(?:ال)?مرجعي[ةه]|إشارات\s*(?:ال)?مرجعي[ةه]/iu;
  const bookmarkTabName = /^(?:bookmarks?|المحفوظات|محفوظات|(?:ال)?(?:علامات|إشارات)\s*(?:ال)?مرجعي[ةه])$/iu;
  const visible = (n) => n && !n.closest('[hidden],[aria-hidden="true"],[inert]') && n.getClientRects().length > 0 && getComputedStyle(n).visibility === 'visible';
  const tabName = (tab) => normalize(tab.getAttribute('aria-label') || tab.textContent || '').replace(/\s+/gu, ' ');
  function isBookmarkTab(tab) {
    if (bookmarkTabName.test(tabName(tab))) return true;
    if (!tab.hasAttribute('href')) return false;
    try {
      const link = new URL(tab.getAttribute('href'), location.origin);
      if (link.origin !== location.origin) return false;
      const path = link.pathname.replace(/\/$/, '');
      return path === '/i/bookmarks' || path === '/i/history/bookmarks' ||
        (path === '/i/history' && link.searchParams.get('tab') === 'bookmarks');
    } catch { return false; }
  }
  const isSelected = (tab) => tab.matches('[aria-selected="true"],[aria-current="page"],[aria-current="true"],[aria-pressed="true"],[data-state="active"]');
  const regionSelector = '[role="region"][aria-label],section[aria-label],[aria-label^="Timeline:" i]';
  const feedSelector = `${regionSelector},[role="tabpanel"]`;
  const genericTimeline = /^(?:timeline(?::\s*(?:history|posts|tweets|timeline))?|history|posts|tweets|السجل|المنشورات|الخط الزمني)$/iu;
  const otherTimeline = /\b(?:likes?|(?:long )?videos?|articles?)\b|الإعجابات|اعجابات|الفيديوهات|مقاطع الفيديو|المقالات/iu;
  function bookmarkView(kind, target) {
    const regions = [...target.querySelectorAll(regionSelector)].filter((n) => visible(n) && !n.closest('article, aside, [role="complementary"]'));
    const timeline = regions.find((n) => bookmarksText.test(n.getAttribute('aria-label')));
    if (kind === 'legacy') {
      const heading = target.querySelector('h1,h2,[role="heading"]');
      return { area: timeline || (bookmarksText.test(heading?.textContent || '') ? target : null), feed: timeline };
    }

    const tabs = [...target.querySelectorAll('[role="tablist"]')].find((list) => visible(list) &&
      [...list.querySelectorAll('[role="tab"], a[href], button')].some((tab) => visible(tab) && isBookmarkTab(tab)));
    const controls = [...(tabs || target).querySelectorAll(tabs ? '[role="tab"], a[href], button' : '[role="tab"]')].filter(visible);
    const selected = controls.filter(isSelected);
    const bookmark = selected.find(isBookmarkTab);
    const requestedTab = new URLSearchParams(location.search).get('tab');
    if ((requestedTab && !/^(?:bookmarks?|saved)$/i.test(requestedTab)) || selected.some((tab) => !isBookmarkTab(tab))) return null;
    const explicitlyOther = (n) => otherTimeline.test(n.getAttribute('aria-label') || '') && !bookmarksText.test(n.getAttribute('aria-label') || '');
    if (!bookmark && (!timeline || regions.some(explicitlyOther))) return null;

    const tabBar = tabs || bookmark?.closest('nav') || bookmark;
    const controlled = bookmark && document.getElementById(bookmark.getAttribute('aria-controls') || '');
    const panels = [...target.querySelectorAll('[role="tabpanel"]')].filter((n) => visible(n) && !n.closest('article, aside, [role="complementary"]'));
    const linked = [controlled, ...panels.filter((n) => bookmark?.id && n.getAttribute('aria-labelledby')?.split(/\s+/).includes(bookmark.id))]
      .find((n) => n && n !== target && target.contains(n) && visible(n) && !explicitlyOther(n));
    const usableTimeline = timeline && !timeline.parentElement?.closest('[role="tabpanel"][aria-hidden="true"]');
    const definite = usableTimeline ? timeline : linked;
    if (definite) return { area: definite, header: tabBar, feed: linked || definite };

    // A selected Bookmarks tab can gain an unlabeled feed after loading. Keep the panel
    // mounted independently of feed discovery. Only trust post rows from a single feed
    // below the selected tab; otherwise require a post's own Remove Bookmark control.
    const followsHeader = (n) => tabBar && !tabBar.contains(n) && !n.contains(tabBar) &&
      Boolean(tabBar.compareDocumentPosition(n) & Node.DOCUMENT_POSITION_FOLLOWING);
    const belongsToOtherTab = (n) => controls.some((tab) => !isBookmarkTab(tab) &&
      ((tab.id && n.getAttribute('aria-labelledby')?.split(/\s+/).includes(tab.id)) ||
        (n.id && tab.getAttribute('aria-controls') === n.id)));
    const candidatePanels = panels.filter((n) => followsHeader(n) && !explicitlyOther(n) && !belongsToOtherTab(n));
    const genericRegions = regions.filter((n) => followsHeader(n) && genericTimeline.test((n.getAttribute('aria-label') || '').trim()) &&
      !n.parentElement?.closest('[role="tabpanel"]'));
    const candidates = [...new Set([...candidatePanels, ...genericRegions])];
    const unambiguous = candidates.length === 1 && !regions.some(explicitlyOther) && panels.every((n) => candidates[0].contains(n));
    if (unambiguous) return { area: candidates[0], header: tabBar, feed: candidates[0] };
    return { area: target, header: tabBar, onlySaved: true,
      exclude: (article) => {
        const panel = article.closest('[role="tabpanel"]');
        return panel && (!candidatePanels.includes(panel) || belongsToOtherTab(panel));
      } };
  }
  function previewOf(article) {
    const link = [...article.querySelectorAll('a[href*="/status/"] time')]
      .find((t) => t.closest(postSelector) === article && !t.closest('[data-testid="quoteTweet"]'))?.closest('a');
    if (!link) return null;
    let url;
    try { url = new URL(link.getAttribute('href'), location.origin); } catch { return null; }
    const match = url.protocol === 'https:' && url.origin === location.origin && url.pathname.match(/^\/(?:[\w]+|i\/web)\/status\/(\d{1,25})\/?$/);
    if (!match) return null;
    const id = match[1];
    if (id !== postID(article)) return null;
    const handle = url.pathname.startsWith('/i/web/') ? '' : `@${url.pathname.split('/')[1]}`;
    const own = selector => [...article.querySelectorAll(selector)].find(n => n.closest(postSelector) === article && !n.closest('[data-testid="quoteTweet"]'));
    const userName = own('[data-testid="User-Name"]');
    const raw = userName?.querySelector('[dir="ltr"], [dir="rtl"], [dir="auto"]')?.textContent || userName?.textContent || '';
    const title = raw.trim().replace(/\s+/g,' ').slice(0,130) || handle || t('bookmarkFallback');
    const text = own('[data-testid="tweetText"]')?.textContent?.trim().slice(0, 2500) || '';
    return {id,title,handle,text,href:url.pathname};
  }
  function availablePreview(article,view) {
    if (!view.area.contains(article) || article.closest('[data-testid="quoteTweet"]') || !visible(article) ||
        article.closest('aside, [role="complementary"]') || view.exclude?.(article)) return null;
    if (view.onlySaved && ![...article.querySelectorAll('[data-testid="removeBookmark"]')].some(n=>n.closest(postSelector)===article)) return null;
    for (let n=article.parentElement?.closest(feedSelector); n && (n===view.area || view.area.contains(n)); n=n.parentElement?.closest(feedSelector)) {
      const label=n.getAttribute('aria-label') || '';
      if (otherTimeline.test(label) && !bookmarksText.test(label)) return null;
    }
    const p=previewOf(article);
    // A disappearing row or native control flip is not a confirmed save/unsave.
    if (!p || suppressed.has(p.id) || (pendingAdds.get(p.id)||0)>performance.now() || stateOf(article).action==='add') return null;
    return p;
  }
  function readPosts(view) {
    if (!owner || !view.area) return;
    const rows=fullScan || lastArea!==view.area || lastOnlySaved!==view.onlySaved ? view.area.querySelectorAll(postSelector) : [...feedRows];
    fullScan=false; lastArea=view.area; lastOnlySaved=view.onlySaved; feedRows.clear();
    for (const article of rows) {
      const p=availablePreview(article,view);
      if (!p) continue;
      const prev = seen.get(p.id);
      if (prev?.title === p.title && prev.text === p.text && prev.href === p.href) continue;
      seen.delete(p.id); seen.set(p.id,p); seenRevision++;
      if (seen.size > 2000) seen.delete(seen.keys().next().value);
      dirty.set(p.id,p); scheduleCache();
    }
  }
  function showNotice(key) {
    if (!ui) return;
    ui.notice.hidden = !key;
    ui.notice.textContent = key ? t(key) : '';
  }
  function makePanel() {
    host = node('div'); host.id = rootId;
    const shadow = host.attachShadow({mode:'open'});
    const style = node('style','', `
      :host{display:block;color:#0f1419;background:#fff;font:14px system-ui,sans-serif;--border:#dbe2e7;--bg:#f7f9f9;--text:#0f1419;--soft:#536471;--accent:#006eb8}
      :host([theme=dark]){color:#e7e9ea;background:#000;--border:#2f3336;--bg:#16181c;--text:#e7e9ea;--soft:#a4aab0;--accent:#70c7fa}
      :host([theme=dim]){color:#f7f9f9;background:#15202b;--border:#38444d;--bg:#1e2b37;--text:#f7f9f9;--soft:#aab2be;--accent:#70c7fa}
      .launcher{display:flex;align-items:center;gap:9px;flex-wrap:wrap;padding:7px 14px;border-bottom:1px solid var(--border)}
      .launch{font:inherit;font-weight:700;display:inline-flex;align-items:center;gap:7px;min-height:35px;border:1px solid var(--border);border-radius:9px;padding:0 12px;background:var(--bg);color:var(--text);cursor:pointer}
      .launch:hover{color:var(--accent)}.launch:focus-visible{outline:2px solid var(--accent)}.symbol{width:17px;height:17px;color:var(--accent)}
      .launch-label,.notice{color:var(--soft);font-size:12px}.notice{margin:0;flex-basis:100%}[hidden]{display:none!important}
    `);
    const launch = btn('launch'); launch.append(symbol('folder'),node('bdi','',t('collections')));
    launch.setAttribute('aria-haspopup','dialog');
    const launcher = node('div','launcher'); launcher.lang = uiLanguage; launcher.dir = uiLanguage === 'ar' ? 'rtl' : 'ltr';
    const notice = node('p','notice'); notice.setAttribute('role','status'); notice.hidden = true;
    launcher.append(launch,node('span','launch-label',t('popupHint')),notice);
    shadow.append(style,launcher); ui = {launch,notice};
    launch.onclick = async event => {
      if (!event.isTrusted) return;
      ensureContext();
      if (reloadAccount) { showNotice('accountChanged'); return; }
      if (!owner) { showNotice('noAccount'); return; }
      showNotice('');
      try { await send({op:'open',mode:'dashboard'}); }
      catch (e) { showNotice(['invalidStorage','storageProtectionUnavailable'].includes(e.message) ? e.message : 'popupFailure'); }
    };
  }
  function removePanel() { host?.remove(); host = ui = undefined; }
  function detach() {
    removePanel(); scope = undefined;
    observation?.disconnect(); observation = undefined; feedRows.clear(); fullScan = true; lastArea = undefined;
  }
  const historyHeading = /^(?:history|السجل|سجل النشاط|المحفوظات)$/iu;
  const bodyStart = `${feedSelector},article,[role="article"],[data-testid="cellInnerDiv"],[role="progressbar"]`;
  function afterHeader(header, target) {
    let row = header;
    for (let parent = row.parentElement; parent && parent !== target; parent = row.parentElement) {
      if (parent.matches(bodyStart)) break;
      // Walk out of header-only wrappers (including sticky and horizontal-scroll
      // shells). Stop *before* any following content or spacer, even when it isn't
      // the branch that bookmarkView recognizes as the native feed.
      let next = row.nextElementSibling;
      for (; next; next = next.nextElementSibling) {
        if (next === host || next.closest('[hidden],[aria-hidden="true"],[inert]')) continue;
        if (next.matches(bodyStart) || next.querySelector(bodyStart)) break;
        const style = getComputedStyle(next);
        if (!/^(?:absolute|fixed)$/.test(style.position) && next.getBoundingClientRect().height > 4) break;
      }
      if (next) break;
      row = parent;
    }
    return { parent: row.parentElement, before: row.nextSibling };
  }
  function place(view, target, kind) {
    let parent, before;
    const header = view.header || (kind === 'history' && [...target.querySelectorAll('h1,h2,[role="heading"]')]
      .find((heading) => visible(heading) && !heading.closest('article,[role="article"],aside,[role="complementary"]') &&
        historyHeading.test(normalize(heading.textContent || ''))));
    // Feed recognition is for reading posts, not for placing the History panel.
    // In some layouts the labeled region arrives after other native bookmark rows.
    if (header) ({ parent, before } = afterHeader(header, target));
    else if (kind === 'legacy' && view.feed?.parentElement) { parent = view.feed.parentElement; before = view.feed; }
    else {
      const heading = kind === 'legacy' && target.querySelector('h1,h2,[role="heading"]');
      if (heading) ({ parent, before } = afterHeader(heading, target));
      else { parent = target; before = target.firstChild; }
    }
    if (host.parentNode === parent && (before === host || host.nextSibling === before)) return;
    if (host.isConnected && typeof parent.moveBefore === 'function') parent.moveBefore(host, before);
    else parent.insertBefore(host, before);
  }
  function noteRow(element) {
    if (!(element instanceof Element) || element === host || element.hasAttribute('data-xbc-move')) return;
    const row = element.closest(postSelector);
    if (row) feedRows.add(row);
    else for (const child of element.querySelectorAll(postSelector)) feedRows.add(child);
  }
  function watch(target) {
    observation?.disconnect(); scope = target;
    observation = new MutationObserver(records => {
      let relevant = false;
      for (const r of records) {
        if (r.target === host) continue;
        const changes = [...r.addedNodes,...r.removedNodes];
        if (changes.length && changes.every(n => n === host || (n instanceof Element && n.hasAttribute('data-xbc-move')))) continue;
        const el = r.target instanceof Element ? r.target : r.target.parentElement;
        const row = el?.closest(postSelector);
        if (row) feedRows.add(row);
        else if (r.type !== 'childList' && el?.closest(feedSelector)) noteRow(el);
        else for (const n of r.addedNodes) noteRow(n);
        relevant = true;
      }
      if (relevant) queue();
    });
    observation.observe(scope, { childList:true, subtree:true, characterData:true, attributes:true,
      attributeFilter:['aria-label','aria-labelledby','aria-selected','aria-current','aria-pressed','aria-controls','aria-hidden','id','role','hidden','inert','data-state','data-testid','href','style','class'] });
  }
  function work() {
    ensureContext();
    const kind = route(), target = kind && primary();
    if (!target) { if (scope) detach(); return; }
    if (scope !== target) { detach(); watch(target); }
    const view = bookmarkView(kind,target);
    if (!view) { if (host) removePanel(); lastArea = undefined; fullScan = true; return; }
    if (!host) makePanel();
    place(view,target,kind); updateTheme(); readPosts(view);
    if (reloadAccount) showNotice('accountChanged');
  }
  function queue() {
    if (pending) return;
    pending = true;
    setTimeout(() => { pending = false; work(); }, 120);
  }
  // Observe native X controls. Never cancel, replay, or make a bookmark request.
  const postSelector = 'article[data-testid="tweet"], [role="article"][data-testid="tweet"]';
  const menuSelector = '[role="menu"], [data-testid="Dropdown"]';
  const toastSelector = '[data-testid="toast"]';
  const addLabel = /^(?:(?:add (?:this )?(?:(?:post|tweet) )?to|save to) (?:your )?bookmarks|bookmark(?: (?:post|tweet))?|(?:اضافه|اضافة|إضافة|حفظ)(?: المنشور| التغريدة)? (?:الى|إلى|في) (?:المحفوظات|(?:ال)?(?:علامات|إشارات) (?:ال)?مرجعي[ةه]))$/iu;
  const removeLabel = /^(?:remove (?:this )?(?:(?:post|tweet) )?from (?:your )?bookmarks|remove bookmark|إزالة(?: المنشور| التغريدة)? من (?:المحفوظات|(?:ال)?(?:علامات|إشارات) (?:ال)?مرجعي[ةه]))$/iu;
  const successLabel = /^(?:(?:(?:this |the )?(?:post|tweet) (?:was |has been )?)?(?:added|saved) to (?:your )?bookmarks|تمت? (?:إضافة|اضافة|حفظ)(?: المنشور| التغريدة)? (?:إلى|الى|في) (?:المحفوظات|(?:ال)?(?:علامات|إشارات) (?:ال)?مرجعي[ةه]))(?:[.!؟])?(?:\s+(?:view|show|عرض)(?:\s+(?:all bookmarks|bookmarks|all|المحفوظات))?)?$/iu;
  const removedLabel = /^(?:(?:(?:this |the )?(?:post|tweet) (?:was |has been )?)?removed from (?:your )?bookmarks|bookmark removed|(?:تمت? )?(?:إزالة|ازالة|حذف)(?: المنشور| التغريدة)? من (?:المحفوظات|(?:ال)?(?:علامات|إشارات) (?:ال)?مرجعي[ةه]))(?:[.!؟])?(?:\s+(?:undo|تراجع))?$/iu;
  const labelOf = (n) => normalize(n.getAttribute('aria-label') || n.textContent || '').replace(/\s+/gu, ' ');
  const controlsFor = 'button, [role="button"], [role="menuitem"], [data-testid="bookmark"], [data-testid="removeBookmark"], [data-engagement-action="bookmark"]';
  let menuOrigin, stopChecking, ambiguousUntil = 0;
  const here = () => location.pathname + location.search;

  function postID(article) {
    const ids = new Set();
    for (const time of article.querySelectorAll('a[href*="/status/"] time')) {
      if (time.closest(postSelector) !== article || time.closest('[data-testid="quoteTweet"]')) continue;
      try {
        const link = new URL(time.closest('a').getAttribute('href'), location.origin);
        const id = link.origin === location.origin && link.pathname.match(/^\/(?:[\w]+|i\/web)\/status\/(\d{1,25})\/?$/)?.[1];
        if (id) ids.add(id);
      } catch { /* Not an X post link. */ }
    }
    return ids.size === 1 ? [...ids][0] : undefined;
  }
  function intent(control, inMenu = false) {
    const test = control.getAttribute('data-testid');
    if (test === 'removeBookmark') return 'remove';
    const label = labelOf(control);
    if (control.getAttribute('data-engagement-action') === 'bookmark' && control.getAttribute('aria-pressed') === 'true') return 'remove';
    if (control.getAttribute('aria-pressed') === 'true' && addLabel.test(label)) return 'remove';
    if (removeLabel.test(label)) return 'remove';
    if (test === 'bookmark') return control.getAttribute('aria-pressed') === 'true' ? 'remove' : 'add';
    if (addLabel.test(label) || (inMenu && /^(?:add (?:post|tweet) to bookmarks|حفظ في المحفوظات)$/iu.test(label))) return 'add';
    if (control.getAttribute('data-engagement-action') === 'bookmark' && (control.getAttribute('aria-pressed') === 'false' || /^(?:save|حفظ)$/iu.test(label))) return 'add';
    return undefined;
  }
  function stateOf(article) {
    if (!article?.isConnected) return {};
    for (const control of article.querySelectorAll(controlsFor)) {
      if (control.closest(postSelector) !== article || control.closest(`${menuSelector}, [data-testid="quoteTweet"]`)) continue;
      // A semantic label alone is only trusted in the post's action bar.
      if (!control.matches('[data-testid="bookmark"],[data-testid="removeBookmark"],[data-engagement-action="bookmark"]') && !control.closest('[role="group"]')) continue;
      const action = intent(control);
      if (action && visible(control)) return { action, control };
    }
    return {};
  }
  const moveHosts = new Map(), moveQueue = new Set();
  let moveFrame = 0;
  function refreshMove(article) {
    const old = moveHosts.get(article);
    const { action, control } = stateOf(article);
    const id = action === 'remove' && postID(article);
    if (id && suppressed.has(id)) { old?.host.remove(); moveHosts.delete(article); return; }
    if (!id || !owner) { old?.host.remove(); moveHosts.delete(article); return; }
    if (!old || old.control !== control || old.host.previousElementSibling !== control || old.id !== id) {
      old?.host.remove();
      const moveHost = node('span'); moveHost.dataset.xbcMove = ''; moveHost.lang = uiLanguage;
      const root = moveHost.attachShadow({ mode: 'open' });
      const button = btn('', '');
      const icon = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      icon.setAttribute('viewBox','0 0 24 24'); icon.setAttribute('aria-hidden','true');
      const path = document.createElementNS(icon.namespaceURI,'path');
      path.setAttribute('d', 'M3 7a2 2 0 0 1 2-2h4l2 2h7a2 2 0 0 1 2 2v2M3 7v11a1 1 0 0 0 1 1h9m2-4h7m-3-3 3 3-3 3');
      path.setAttribute('fill','none'); path.setAttribute('stroke','currentColor'); path.setAttribute('stroke-width','1.7'); path.setAttribute('stroke-linejoin','round'); path.setAttribute('stroke-linecap','round');
      icon.append(path); button.append(icon);
      button.addEventListener('click', (event) => {
        if (!event.isTrusted) return;
        event.stopPropagation();
        ensureContext();
        if (!owner || postID(article) !== id || stateOf(article).action !== 'remove') return;
        void send({op:'open',mode:'move',id,requireSaved:true}).catch(() => {});
      });
      root.append(node('style', '', `
        :host{display:inline-flex;flex:none;align-items:center;vertical-align:middle;margin-inline-start:2px;color:inherit}
        button{box-sizing:border-box;display:grid;place-items:center;border:0;border-radius:50%;width:30px;height:30px;padding:4px;background:transparent;color:inherit;cursor:pointer}
        button:hover{color:#1d9bf0;background:#1d9bf01a} button:focus-visible{outline:2px solid #1d9bf0;outline-offset:-2px}
        svg{width:19px;height:19px;display:block}`), button);
      moveHosts.set(article, { host: moveHost, button, control, id });
      control.after(moveHost);
    }
    const entry = moveHosts.get(article);
    entry.button.setAttribute('aria-label',t('moveTo')); entry.button.title = t('moveTo');
  }
  function refreshMoves() { for (const article of moveHosts.keys()) refreshMove(article); }
  function watchMoves() {
    const take = (element) => {
      if (!(element instanceof Element) || element.matches('[data-xbc-move]')) return;
      const article = element.closest(postSelector);
      if (article) moveQueue.add(article);
      for (const nested of element.querySelectorAll(postSelector)) moveQueue.add(nested);
    };
    const schedule = () => {
      if (moveFrame || !moveQueue.size) return;
      moveFrame = requestAnimationFrame(() => {
        moveFrame = 0;
        const batch = [...moveQueue]; moveQueue.clear();
        for (const article of batch) refreshMove(article);
      });
    };
    new MutationObserver((records) => {
      for (const mutation of records) {
        if (mutation.type === 'attributes') { take(mutation.target); continue; }
        const nodes = [...mutation.addedNodes, ...mutation.removedNodes];
        if (nodes.length && nodes.every((n) => n instanceof Element && n.matches('[data-xbc-move]'))) continue;
        const article = mutation.target instanceof Element && mutation.target.closest(postSelector);
        if (article) moveQueue.add(article);
        for (const n of nodes) take(n);
      }
      schedule();
    }).observe(document.body, { childList:true, subtree:true, attributes:true,
      attributeFilter:['data-testid','aria-label','aria-hidden','aria-pressed','role','hidden','href','data-engagement-action'] });
    take(document.body); schedule();
  }
  function findPost(origin, allowScan = true) {
    if (origin.article.isConnected && postID(origin.article) === origin.id) return origin.article;
    if (allowScan) return [...document.querySelectorAll(postSelector)].find((article) => visible(article) && postID(article) === origin.id);
    return undefined;
  }
  function successfulToasts(action) {
    const match = action === 'remove' ? removedLabel : successLabel;
    return [...document.querySelectorAll(toastSelector)].filter((el) =>
      !el.closest(`${postSelector},${menuSelector}`) && visible(el) && match.test(labelOf(el)));
  }
  function checkNativeAction(origin, action, menu) {
    const now = performance.now();
    if (stopChecking) { stopChecking(); ambiguousUntil = now + 5500; }
    if (now < ambiguousUntil || !owner || owner !== profileOwner()) return;
    const epoch = accountEpoch;
    const initial = stateOf(origin.article).action;
    if ((action === 'add' && initial === 'remove') || (action === 'remove' && initial === 'add')) return;
    const oldToasts = new Set(successfulToasts(action));
    const dialogs = new Set([...document.querySelectorAll('[role="dialog"], dialog[open]')].filter(visible));
    const until = now + 5500;
    if (action === 'add') {
      for (const [id, deadline] of pendingAdds) if (deadline <= now) pendingAdds.delete(id);
      pendingAdds.set(origin.id, until);
    }
    const expected = action === 'remove' ? 'add' : 'remove';
    const before = action === 'add' ? previewOf(origin.article) : null;
    const kind = route(), target = kind && primary();
    const source = target && bookmarkView(kind, target);
    const canDisappear = Boolean(source?.area?.contains(origin.article) && !source.exclude?.(origin.article));
    let positiveAt = null, sawToast = false;
    const stop = () => { clearInterval(timer); if (stopChecking === stop) stopChecking = undefined; };
    const timer = setInterval(() => {
      const now = performance.now();
      if (origin.route !== here() || epoch !== accountEpoch || owner !== profileOwner() || now >= until) { stop(); return; }
      if ([...document.querySelectorAll('[role="dialog"], dialog[open]')].some((d) => !dialogs.has(d) && visible(d))) {
        stop(); return; // Do not treat an X login, premium or confirmation dialog as success.
      }
      const article = findPost(origin);
      const current = stateOf(article).action;
      sawToast ||= successfulToasts(action).some((el) => !oldToasts.has(el));
      if (action === 'remove') {
        // No deletion based on an optimistic change, navigation or virtualized row alone.
        if (!sawToast || !(current === expected || (!article && canDisappear) || (menu && !initial && article && !current))) return;
        stop(); suppressed.add(origin.id); seen.delete(origin.id); dirty.delete(origin.id); seenRevision++;
        void send({op:'nativeRemove',id:origin.id}).catch(e => { if (epoch === accountEpoch) showNotice(e.message==='storageProtectionUnavailable'?e.message:'updateError'); });
        if (article) refreshMove(article);
        return;
      }
      const menuToast = sawToast && menu && !initial && !current && origin.article === article;
      if (current !== expected && !menuToast) { positiveAt = null; return; }
      positiveAt ??= now;
      if (!sawToast || now - positiveAt < 180) return;
      stop(); suppressed.delete(origin.id); pendingAdds.delete(origin.id);
      const p = article && previewOf(article) || before;
      if (p?.id === origin.id && route()) { seen.set(p.id,p); seenRevision++; }
      void (async () => {
        try {
          await send({op:'nativeSave',id:origin.id,row:p?.id === origin.id ? p : null});
          if (epoch === accountEpoch && origin.route === here()) await send({op:'open',mode:'save',id:origin.id,row:p?.id===origin.id?p:null,requireSaved:current === expected});
        } catch(e) { if (epoch === accountEpoch) showNotice(e.message==='storageProtectionUnavailable'?e.message:'updateError'); }
      })();
      if (article) refreshMove(article);

    }, 65);
    stopChecking = stop;
  }
  function nativeClick(event) {
    if (!event.isTrusted || event.button !== 0 || !(event.target instanceof Element)) return;
    ensureContext();
    if (!owner) return;
    const target = event.target;
    const priorMenu = menuOrigin; menuOrigin = undefined;
    const control = target.closest(`${controlsFor}, [data-testid="share"], [data-testid="caret"], [data-engagement-action="share"]`);
    if (!control || control.matches(':disabled,[aria-disabled="true"]')) return;
    const article = control.closest(postSelector);
    const menu = control.closest(menuSelector);
    const own = article && !control.closest('[data-testid="quoteTweet"]');
    const action = intent(control, Boolean(menu));
    if (control.matches('[data-testid="share"],[data-testid="caret"],[data-engagement-action="share"]') && own) {
      const id = postID(article);
      if (id) menuOrigin = { id, article, control, route:here(), account:profileOwner(), time:performance.now(),
        before:new Set([...document.querySelectorAll(menuSelector)].filter(visible)) };
      return;
    }
    if (!action) return;
    if (!menu && own) {
      const id = postID(article);
      if (id && stateOf(article).control === control) checkNativeAction({id, article, control, route:here()}, action, false);
      return;
    }
    if (!menu || !priorMenu || priorMenu.account !== profileOwner() || priorMenu.route !== here() || performance.now() - priorMenu.time > 25000 ||
        !visible(menu) || findPost(priorMenu, false) !== priorMenu.article || (article && article !== priorMenu.article)) {
      if (stopChecking) { stopChecking(); ambiguousUntil = performance.now() + 5500; }
      return;
    }
    const controlled = priorMenu.control.getAttribute('aria-controls');
    const controlledNode = controlled && document.getElementById(controlled);
    const related = (controlledNode && controlledNode.contains(control)) || priorMenu.article.contains(menu);
    const conflict = [...document.querySelectorAll(menuSelector)].some((candidate) => candidate !== menu &&
        !candidate.contains(menu) && !menu.contains(candidate) && !priorMenu.before.has(candidate) && visible(candidate));
    // A portal menu is only attributed to the last share/menu button and only when unambiguous.
    if (!related && (priorMenu.before.has(menu) || conflict)) {
      if (stopChecking) { stopChecking(); ambiguousUntil = performance.now() + 5500; }
      return;
    }
    checkNativeAction(priorMenu, action, true);
  }

  const profileOwner = () => {
    const handles = new Set();
    for (const a of document.querySelectorAll('a[data-testid="AppTabBar_Profile_Link"][href]')) {
      if (!visible(a)) continue;
      let url; try { url = new URL(a.getAttribute('href'), location.origin); } catch { continue; }
      const handle = url.origin === location.origin && url.pathname.match(/^\/([a-z\d_]{1,15})\/?$/i)?.[1];
      if (handle) handles.add(handle.toLowerCase());
    }
    return handles.size === 1 ? `${location.hostname}:${[...handles][0]}` : null;
  };
  const binding = () => ({owner,epoch:`${instance}:${accountEpoch}`,route:here(),origin:location.origin});
  function send(command) {
    if (!owner) return Promise.reject(new Error('accountUnavailable'));
    return chrome.runtime.sendMessage({scope:'xbc:content',bind:binding(),...command}).then(r => {
      if (!r?.ok) throw new Error(r?.error || 'popupFailure');
      return r.value;
    });
  }
  function scheduleCache() {
    if (!cacheTimer) cacheTimer = setTimeout(flushCache, 400);
  }
  async function flushCache() {
    cacheTimer = undefined;
    ensureContext();
    if (!dirty.size || !owner || !host) return;
    const epoch = accountEpoch;
    const rows = [...dirty.values()].slice(0,100);
    for (const p of rows) dirty.delete(p.id);
    try { await send({op:'scan',rows}); }
    catch(e) { if (epoch === accountEpoch) showNotice(e.message==='storageProtectionUnavailable'?e.message:'updateError'); }
    if (epoch === accountEpoch && dirty.size) scheduleCache();
  }
  function ensureContext() {
    const detected = profileOwner(), path = here();
    if (detected && firstOwner && detected !== firstOwner) reloadAccount = true;
    if (detected && !firstOwner) firstOwner = detected;
    const current = reloadAccount ? null : detected;
    const accountChanged = current !== owner;
    if (!accountChanged && path === lastPath) return;
    if (owner) void chrome.runtime.sendMessage({scope:'xbc:content',op:'invalidate',old:{...binding(),route:lastPath}}).catch(() => {});
    owner = current; lastPath = path; accountEpoch++; seenRevision++;
    seen.clear(); dirty.clear(); pendingAdds.clear(); clearTimeout(cacheTimer); cacheTimer = undefined;
    stopChecking?.(); menuOrigin = undefined; ambiguousUntil = 0;
    if (accountChanged) {
      suppressed.clear();
      for (const entry of moveHosts.values()) entry.host.remove();
      moveHosts.clear();
    }
    fullScan = true; lastArea = undefined; queue();
  }
  chrome.runtime.onMessage.addListener((message,sender,reply) => {
    if (sender.id !== chrome.runtime.id || sender.tab || message?.scope !== 'xbc:worker') return false;
    ensureContext();
    const current = binding();
    if (message.op === 'context') {
      const kind = route(), target = kind && primary();
      const view=target && host?.isConnected && bookmarkView(kind,target);
      const dashboard=!!view;
      const entry = message.id && [...moveHosts].find(([,v]) => v.id === message.id)?.[0];
      const article = message.id && (entry?.isConnected && postID(entry) === message.id ? entry :
        [...document.querySelectorAll(postSelector)].find(n => postID(n) === message.id));
      const preview = article ? previewOf(article) : null;
      const candidates=message.sightings && view?.area ? [...view.area.querySelectorAll(postSelector)] : [];
      reply({...current,dashboard, lang:uiLanguage, theme:host?.getAttribute('theme') || themeFor(article || document.body), seenRevision,
        isSaved:!!(article && stateOf(article).action === 'remove'), preview,
        ...(message.rows && dashboard ? {live:[...seen.values()]} : {}),
        ...(message.sightings ? {sightings:candidates.slice(0,2000).map(a=>availablePreview(a,view)).filter(Boolean),limited:candidates.length>2000} : {})});
    } else if (message.op === 'focus' && current.owner === message.bind?.owner && current.epoch === message.bind?.epoch && current.route === message.bind?.route) {
      const matching = message.id && [...moveHosts.values()].find(v => v.id === message.id)?.button;
      (matching?.isConnected ? matching : ui?.launch)?.focus({preventScroll:true});
      reply(true);
    }
    return false;
  });
  function boot() {
    document.addEventListener('click',nativeClick,true);
    document.addEventListener('keydown',event => { if (event.key === 'Escape') menuOrigin = undefined; },true);
    window.addEventListener('popstate', queue); window.addEventListener('pageshow', queue);
    ensureContext(); watchMoves(); work();
    const profile = '[data-testid="AppTabBar_Profile_Link"]';
    new MutationObserver(records => {
      if (records.some(r => (r.target instanceof Element && r.target.matches(profile)) ||
        [...r.addedNodes,...r.removedNodes].some(n => n instanceof Element && (n.matches(profile) || n.querySelector(profile))))) {
        ensureContext(); for (const a of document.querySelectorAll(postSelector)) refreshMove(a);
      }
    }).observe(document.body,{subtree:true,childList:true,attributes:true,attributeFilter:['href','data-testid']});
    let lastTarget = scope;
    setInterval(() => {
      const changed = lastPath !== here();
      if (changed) ensureContext();
      const target = route() ? primary() : undefined;
      if (changed || target !== lastTarget || (host && !host.isConnected)) {
        lastTarget = target;
        if (host && !host.isConnected) removePanel();
        queue();
      }
    }, 750);
  }
  boot();
})();

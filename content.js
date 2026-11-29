(() => {
  const IMG_SELECTOR = 'img[src*="pbs.twimg.com/media/"]';
  // 동영상 썸네일 사진과 동영상 플레이어
  const THUMB_SELECTOR = 'img[src*="_video_thumb/"]';
  const MEDIA_SELECTOR = `${IMG_SELECTOR}, ${THUMB_SELECTOR}, video`;
  const BTN_CLASS = 'xps-btn';
  const MIN_SIZE = 80; // 이보다 작은 썸네일에는 버튼을 붙이지 않는다.
  const STATUS_RE = /^\/([^/]+)\/status\/(\d+)(?:\/(?:photo|video)\/(\d+))?/;

  const ICON_DOWNLOAD =
    '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3v11m0 0l-4.5-4.5M12 14l4.5-4.5M5 19h14" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  const ICON_DONE =
    '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  const ICON_FAIL =
    '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"/></svg>';

  function parseStatus(path) {
    const m = STATUS_RE.exec(path || '');
    return m ? { handle: m[1], tweetId: m[2], index: m[3] || '' } : null;
  }

  // 사진이 속한 게시물의 계정·게시물 ID·순번을 찾는다.
  function findMeta(img) {
    // 1) 타임라인/게시물: 사진을 감싼 링크가 /계정/status/ID/photo/N 형태
    const link = img.closest('a[href*="/status/"]');
    if (link) {
      const meta = parseStatus(link.getAttribute('href'));
      if (meta) return meta;
    }
    // 1-2) 새 X 화면: 링크가 사진을 감싸지 않고 사진 위에 따로 덮여 있다.
    //      사진 하나만 담고 있는 가장 가까운 상위 요소에서 그 링크를 찾는다.
    for (let el = img.parentElement, depth = 0; el && depth < 6; el = el.parentElement, depth++) {
      const links = el.querySelectorAll('a[href*="/status/"][href*="/photo/"]');
      if (links.length > 1) break;
      if (links.length === 1) {
        const meta = parseStatus(links[0].getAttribute('href'));
        if (meta) return meta;
        break;
      }
    }
    // 2) 사진 뷰어: 주소창이 /계정/status/ID/photo/N
    if (img.closest('[aria-modal="true"]')) {
      const meta = parseStatus(location.pathname);
      if (meta) return meta;
    }
    // 3) 인용 게시물 등: 가장 가까운 게시물의 시간 링크
    const article = img.closest('article');
    const time = article && article.querySelector('a[href*="/status/"] time');
    if (time) {
      const meta = parseStatus(time.closest('a').getAttribute('href'));
      if (meta) return meta;
    }
    // 4) 새 X 화면에는 시간 링크가 없다. 게시물 안의 첫 게시물 링크를 쓴다.
    if (article) {
      for (const a of article.querySelectorAll('a[href*="/status/"]')) {
        const meta = parseStatus(a.getAttribute('href'));
        if (meta) return { handle: meta.handle, tweetId: meta.tweetId, index: '' };
      }
    }
    return null;
  }

  function flash(btn, state, icon) {
    btn.dataset.state = state;
    btn.innerHTML = icon;
    clearTimeout(btn._xpsTimer);
    btn._xpsTimer = setTimeout(() => {
      delete btn.dataset.state;
      btn.innerHTML = ICON_DOWNLOAD;
    }, 1600);
  }

  // ---- 동영상 주소 ----
  // hook.js가 X의 게시물 데이터에서 읽어 보내 준 동영상 정보. 썸네일 주소로 찾는다.
  const MAX_VIDEOS = 3000;
  const videos = new Map(); // 썸네일 키 -> { url, meta }

  window.addEventListener('message', (e) => {
    if (e.source !== window || !e.data || e.data.source !== 'xps-hook' || !Array.isArray(e.data.items)) return;
    for (const item of e.data.items) {
      if (!item || typeof item.poster !== 'string' || typeof item.url !== 'string') continue;
      const key = XPS.mediaKey(item.poster);
      if (!key || !XPS.isVideoUrl(item.url)) continue;
      let meta = null;
      try {
        meta = parseStatus(new URL(item.page).pathname);
      } catch {}
      videos.set(key, { url: item.url, meta });
    }
    while (videos.size > MAX_VIDEOS) videos.delete(videos.keys().next().value);
    schedule(); // 썸네일이 동영상으로 확인되면 버튼을 붙인다.
  });
  window.postMessage({ source: 'xps-content', type: 'ready' }, location.origin);

  // 버튼이 붙은 요소가 사진인지 동영상인지, 무엇을 받아야 하는지 정리한다.
  function describe(el) {
    const isVideo = el.tagName === 'VIDEO';
    const shown = isVideo ? el.poster : el.currentSrc || el.src;
    const known = videos.get(XPS.mediaKey(shown));
    if (known) return { kind: 'video', url: known.url, poster: shown, meta: known.meta || findMeta(el) };
    if (isVideo) {
      // GIF는 플레이어에 MP4 주소가 그대로 들어 있다. 일반 동영상은 주소를 모르면 background가 찾아본다.
      const src = el.currentSrc || el.src || '';
      return { kind: 'video', url: XPS.isVideoUrl(src) ? src : '', poster: shown, meta: findMeta(el) };
    }
    const gif = /\/tweet_video_thumb\/([^/.?]+)/.exec(shown);
    if (gif) {
      return { kind: 'video', url: 'https://video.twimg.com/tweet_video/' + gif[1] + '.mp4', poster: shown, meta: findMeta(el) };
    }
    return { kind: 'photo', src: shown, meta: findMeta(el) };
  }

  // 버튼이 붙은 사진·동영상에서 저장할 내용을 뽑는다. X가 화면을 다시 그리면 요소가 사라질 수 있으므로
  // 입력창을 열 때 미리 뽑아 둔다.
  function payloadOf(btn) {
    let el = btn._xpsEl;
    if (!el || !el.isConnected) {
      const zone = btn.parentElement;
      el = zone && (zone.querySelector('video') || zone.querySelector(IMG_SELECTOR + ', ' + THUMB_SELECTOR));
    }
    return el ? describe(el) : null;
  }

  async function save(btn, payload, note) {
    if (!payload) return;
    btn.dataset.state = 'busy';
    try {
      const res = await chrome.runtime.sendMessage({
        type: 'xps-download',
        kind: payload.kind,
        src: payload.src || '',
        url: payload.url || '',
        poster: payload.poster || '',
        meta: payload.meta,
        note: note || '',
      });
      if (res && res.ok) {
        flash(btn, 'done', ICON_DONE);
      } else {
        btn.title = (res && res.error) || '저장에 실패했습니다.';
        flash(btn, 'fail', ICON_FAIL);
      }
    } catch (err) {
      // 확장 프로그램을 새로고침한 뒤에는 페이지도 새로고침해야 한다.
      btn.title = '페이지를 새로고침한 뒤 다시 시도하세요.';
      flash(btn, 'fail', ICON_FAIL);
    }
  }

  // ---- 코멘트 입력창 ----
  const POP_WIDTH = 300;
  let pop = null;

  function closePop() {
    if (pop) pop.remove();
    pop = null;
  }

  function openPop(btn) {
    closePop();
    const payload = payloadOf(btn);
    if (!payload) return;

    const el = document.createElement('div');
    el.className = 'xps-pop';
    el.setAttribute('role', 'dialog');
    el.setAttribute('aria-label', '저장 코멘트');
    el.innerHTML =
      '<textarea class="xps-pop-text" rows="3" placeholder="왜 저장하나요? (비워 두면 코멘트 없이 저장)"></textarea>' +
      '<div class="xps-pop-row">' +
      '<span class="xps-pop-hint">Enter 저장 · Esc 취소</span>' +
      '<button type="button" class="xps-pop-cancel">취소</button>' +
      '<button type="button" class="xps-pop-save">저장</button>' +
      '</div>';
    const text = el.querySelector('.xps-pop-text');

    const submit = () => {
      const note = text.value.trim();
      closePop();
      save(btn, payload, note);
    };

    text.addEventListener('keydown', (e) => {
      // 한글 조합 중의 Enter는 글자 확정이므로 저장하지 않는다.
      if (e.isComposing || e.keyCode === 229) return;
      if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault();
        submit();
      } else if (e.key === 'Escape') {
        e.preventDefault();
        closePop();
      }
    });
    el.querySelector('.xps-pop-save').addEventListener('click', submit);
    el.querySelector('.xps-pop-cancel').addEventListener('click', closePop);

    // 입력창 안의 키 입력·클릭이 X의 단축키나 사진 뷰어 동작으로 넘어가지 않게 한다.
    const stop = (e) => e.stopPropagation();
    for (const type of [
      'keydown', 'keyup', 'keypress', 'click', 'dblclick', 'mousedown', 'mouseup',
      'pointerdown', 'pointerup', 'touchstart', 'touchend', 'wheel',
    ]) {
      el.addEventListener(type, stop);
    }

    // 사진 뷰어 안에서는 뷰어 안쪽에 붙여야 포커스를 빼앗기지 않는다.
    const host = btn.closest('[aria-modal="true"]') || document.body;
    host.appendChild(el);

    // 버튼 아래(공간이 없으면 위)에 띄운다.
    const r = btn.getBoundingClientRect();
    const left = Math.min(Math.max(8, r.right - POP_WIDTH), window.innerWidth - POP_WIDTH - 8);
    let top = r.bottom + 8;
    if (top + el.offsetHeight > window.innerHeight - 8) top = Math.max(8, r.top - el.offsetHeight - 8);
    el.style.left = `${left}px`;
    el.style.top = `${top}px`;

    pop = el;
    text.focus();
  }

  // 입력창 바깥을 누르면 닫는다.
  document.addEventListener(
    'pointerdown',
    (e) => {
      if (pop && e.target instanceof Node && !pop.contains(e.target)) closePop();
    },
    true,
  );

  function makeButton() {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = BTN_CLASS;
    btn.title = '저장 (Shift+클릭: 코멘트 없이 바로 저장)';
    btn.setAttribute('aria-label', '저장');
    btn.innerHTML = ICON_DOWNLOAD;

    // 버튼을 눌러도 사진 뷰어가 열리거나 동영상이 재생·정지되지 않도록 이벤트를 여기서 멈춘다.
    const stop = (e) => e.stopPropagation();
    for (const type of ['pointerdown', 'pointerup', 'mousedown', 'mouseup', 'touchstart', 'touchend']) {
      btn.addEventListener(type, stop);
    }
    btn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      // 클릭: 코멘트 입력창을 연다. Shift+클릭: 코멘트 없이 바로 저장한다.
      if (e.shiftKey) save(btn, payloadOf(btn), '');
      else openPop(btn);
    });
    return btn;
  }

  // 사진·동영상과 크기가 같은 가장 바깥 상위 요소. 버튼은 여기에 붙인다.
  // X는 사진 위에 투명한 링크를, 동영상 위에 재생 조작 층을 덮어 두기 때문에
  // 바로 옆에 붙이면 버튼이 그 밑에 깔린다.
  function findZone(el) {
    const r = el.getBoundingClientRect();
    let zone = el.parentElement;
    for (let up = zone.parentElement, depth = 0; up && depth < 20; up = up.parentElement, depth++) {
      const q = up.getBoundingClientRect();
      if (q.width === 0 && q.height === 0) continue; // 자리만 차지하지 않는 묶음 요소(display: contents)는 건너뛴다.
      if (Math.abs(q.width - r.width) > 4 || Math.abs(q.height - r.height) > 4) break;
      zone = up;
    }
    return zone;
  }

  // zone과 크기가 같은 안쪽·바깥쪽 영역에 이미 붙어 있는 버튼을 찾는다.
  function overlappingButton(zone) {
    const r = zone.getBoundingClientRect();
    const same = (other) => {
      const q = other.getBoundingClientRect();
      return Math.abs(q.width - r.width) <= 8 && Math.abs(q.height - r.height) <= 8;
    };
    const outer = zone.parentElement && zone.parentElement.closest('.xps-zone');
    if (outer && same(outer)) {
      const btn = outer.querySelector(`:scope > .${BTN_CLASS}`);
      if (btn) return btn;
    }
    for (const btn of zone.querySelectorAll(`.xps-zone > .${BTN_CLASS}`)) {
      if (same(btn.parentElement)) return btn;
    }
    return null;
  }

  const attached = new WeakMap(); // 사진·동영상 요소 -> 버튼

  function attach(el) {
    const known = attached.get(el);
    if (known && known.isConnected) return;
    if (!el.parentElement) return;
    if (el.clientWidth < MIN_SIZE || el.clientHeight < MIN_SIZE) return;
    // 동영상 썸네일은 주소를 아는 경우(또는 GIF)에만 버튼을 붙인다.
    if (el.tagName === 'IMG' && el.matches(THUMB_SELECTOR) && describe(el).kind !== 'video') return;

    const zone = findZone(el);
    // 동영상과 그 썸네일처럼 같은 자리에 겹친 요소는 버튼 하나를 같이 쓴다.
    let btn = zone.querySelector(`:scope > .${BTN_CLASS}`) || overlappingButton(zone);
    if (!btn) {
      zone.classList.add('xps-zone');
      // 버튼의 배치 기준이 되도록 한다.
      if (getComputedStyle(zone).position === 'static') zone.classList.add('xps-zone-static');
      btn = makeButton();
      zone.appendChild(btn);
    }
    // X가 요소를 새로 그리면 새 요소로 바꿔 기억한다. 같은 자리에 동영상과 썸네일이 함께 있으면 동영상을 우선한다.
    const current = btn._xpsEl;
    if (!(current && current.isConnected && current.tagName === 'VIDEO' && el.tagName !== 'VIDEO')) btn._xpsEl = el;
    attached.set(el, btn);
  }

  function scan() {
    scheduled = false;
    for (const el of document.querySelectorAll(MEDIA_SELECTOR)) attach(el);
  }

  let scheduled = false;
  function schedule() {
    if (scheduled) return;
    scheduled = true;
    setTimeout(scan, 100);
  }

  // 우클릭 메뉴에서 저장할 때 쓸 게시물 정보를 기억해 둔다.
  let lastMeta = null;
  let lastSrc = '';
  document.addEventListener(
    'contextmenu',
    (e) => {
      const target = e.target instanceof Element ? e.target : null;
      const img =
        target && (target.matches(IMG_SELECTOR) ? target : target.closest('.xps-zone')?.querySelector(IMG_SELECTOR));
      lastMeta = img ? findMeta(img) : null;
      lastSrc = img ? img.currentSrc || img.src : '';
    },
    true,
  );

  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (!msg || msg.type !== 'xps-last-meta') return;
    const same = XPS.toOrig(msg.src)?.id === XPS.toOrig(lastSrc)?.id;
    sendResponse({ meta: same ? lastMeta : null });
  });

  new MutationObserver(schedule).observe(document.documentElement, { childList: true, subtree: true });
  window.addEventListener('load', schedule);
  schedule();
})();

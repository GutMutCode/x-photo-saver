(() => {
  const IMG_SELECTOR = 'img[src*="pbs.twimg.com/media/"]';
  const BTN_CLASS = 'xps-btn';
  const MIN_SIZE = 80; // 이보다 작은 썸네일에는 버튼을 붙이지 않는다.
  const STATUS_RE = /^\/([^/]+)\/status\/(\d+)(?:\/photo\/(\d+))?/;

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

  // 버튼이 붙은 사진의 주소와 게시물 정보. X가 화면을 다시 그리면 사진 요소가 사라질 수 있으므로
  // 입력창을 열 때 미리 뽑아 둔다.
  function payloadOf(btn) {
    let img = btn._xpsImg;
    if (!img || !img.isConnected) img = btn.parentElement && btn.parentElement.querySelector(IMG_SELECTOR);
    return img ? { src: img.currentSrc || img.src, meta: findMeta(img) } : null;
  }

  async function save(btn, payload, note) {
    if (!payload) return;
    btn.dataset.state = 'busy';
    try {
      const res = await chrome.runtime.sendMessage({
        type: 'xps-download',
        src: payload.src,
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
      '<textarea class="xps-pop-text" rows="3" placeholder="왜 저장하나요? (비워 두면 사진만 저장)"></textarea>' +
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
    btn.title = '원본 화질로 저장 (Shift+클릭: 코멘트 없이 바로 저장)';
    btn.setAttribute('aria-label', '원본 화질로 저장');
    btn.innerHTML = ICON_DOWNLOAD;

    // 버튼을 눌러도 사진 뷰어가 열리거나 닫히지 않도록 이벤트를 여기서 멈춘다.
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

  // 사진과 크기가 같은 가장 바깥 상위 요소. 버튼은 여기에 붙인다.
  // X 화면에 따라 사진 위에 투명한 링크가 덮여 있어서, 사진 바로 옆에 붙이면 버튼이 링크 밑에 깔린다.
  function findZone(img) {
    const r = img.getBoundingClientRect();
    let zone = img.parentElement;
    for (let el = zone.parentElement, depth = 0; el && depth < 5; el = el.parentElement, depth++) {
      const q = el.getBoundingClientRect();
      if (Math.abs(q.width - r.width) > 2 || Math.abs(q.height - r.height) > 2) break;
      zone = el;
    }
    return zone;
  }

  const attached = new WeakMap(); // 사진 -> 버튼

  function attach(img) {
    const known = attached.get(img);
    if (known && known.isConnected) return;
    if (!img.parentElement) return;
    if (img.clientWidth < MIN_SIZE || img.clientHeight < MIN_SIZE) return;

    const zone = findZone(img);
    let btn = zone.querySelector(`:scope > .${BTN_CLASS}`);
    if (!btn) {
      zone.classList.add('xps-zone');
      // 버튼의 배치 기준이 되도록 한다.
      if (getComputedStyle(zone).position === 'static') zone.classList.add('xps-zone-static');
      btn = makeButton();
      zone.appendChild(btn);
    }
    btn._xpsImg = img; // X가 사진 요소를 새로 그리면 새 요소로 바꿔 기억한다.
    attached.set(img, btn);
  }

  function scan() {
    scheduled = false;
    for (const img of document.querySelectorAll(IMG_SELECTOR)) attach(img);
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

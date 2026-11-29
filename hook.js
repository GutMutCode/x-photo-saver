// 페이지 본문(MAIN world)에서 실행된다.
// X 동영상은 조각으로 나뉘어 재생되므로 화면에서는 파일 주소를 알 수 없다. 대신 X가 받아 오는
// 게시물 데이터 안에 화질별 MP4 주소가 들어 있어서, 그 응답을 읽어 content script로 넘긴다.
(() => {
  if (window.__xpsHookInstalled) return;
  window.__xpsHookInstalled = true;

  const API_RE = /\/i\/api\/(graphql|1\.1|2)\//;
  const MAX_ITEMS = 3000;
  const items = new Map(); // 썸네일 주소 -> { poster, url, page, gif }

  // 가장 화질이 높은 MP4
  function bestMp4(variants) {
    let best = null;
    for (const v of variants) {
      if (!v || v.content_type !== 'video/mp4' || typeof v.url !== 'string') continue;
      if (!best || (v.bitrate || 0) > (best.bitrate || 0)) best = v;
    }
    return best ? best.url : '';
  }

  function walk(node, found, depth) {
    if (!node || typeof node !== 'object' || depth > 80) return;
    if (node.video_info && Array.isArray(node.video_info.variants) && typeof node.media_url_https === 'string') {
      const url = bestMp4(node.video_info.variants);
      if (url) {
        found.push({
          poster: node.media_url_https,
          url,
          page: typeof node.expanded_url === 'string' ? node.expanded_url : '',
          gif: node.type === 'animated_gif',
        });
      }
    }
    if (Array.isArray(node)) {
      for (let i = 0; i < node.length; i++) walk(node[i], found, depth + 1);
    } else {
      for (const key in node) walk(node[key], found, depth + 1);
    }
  }

  function post(list) {
    if (list.length) window.postMessage({ source: 'xps-hook', items: list }, location.origin);
  }

  function handleText(text) {
    if (typeof text !== 'string' || text.indexOf('video_info') === -1) return;
    let data;
    try {
      data = JSON.parse(text);
    } catch {
      return;
    }
    const found = [];
    walk(data, found, 0);
    const fresh = [];
    for (const item of found) {
      if (items.has(item.poster)) continue;
      items.set(item.poster, item);
      fresh.push(item);
    }
    while (items.size > MAX_ITEMS) items.delete(items.keys().next().value);
    post(fresh);
  }

  // X는 게시물 데이터를 XMLHttpRequest로 받는다.
  const xhrOpen = XMLHttpRequest.prototype.open;
  XMLHttpRequest.prototype.open = function (method, url) {
    try {
      if (API_RE.test(String(url))) {
        this.addEventListener('load', function () {
          try {
            if (this.responseType === '' || this.responseType === 'text') handleText(this.responseText);
            else if (this.responseType === 'json' && this.response) handleText(JSON.stringify(this.response));
          } catch {}
        });
      }
    } catch {}
    return xhrOpen.apply(this, arguments);
  };

  // fetch로 받는 경우도 대비한다.
  const origFetch = window.fetch;
  if (typeof origFetch === 'function') {
    window.fetch = function (input) {
      const result = origFetch.apply(this, arguments);
      try {
        const url = typeof input === 'string' ? input : input && input.url;
        if (API_RE.test(String(url))) {
          result.then((res) => res.clone().text().then(handleText)).catch(() => {});
        }
      } catch {}
      return result;
    };
  }

  // content script는 이 스크립트보다 늦게 뜨므로, 준비됐다고 알려 오면 지금까지 모은 것을 다시 보낸다.
  window.addEventListener('message', (e) => {
    if (e.source !== window || !e.data || e.data.source !== 'xps-content' || e.data.type !== 'ready') return;
    post(Array.from(items.values()));
  });
})();

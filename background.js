importScripts('common.js');

const MENU_ID = 'xps-save-orig';
const RECORDS_KEY = 'xpsRecords';

chrome.runtime.onInstalled.addListener(() => {
  chrome.contextMenus.removeAll(() => {
    chrome.contextMenus.create({
      id: MENU_ID,
      title: '원본 화질로 저장',
      contexts: ['image'],
      targetUrlPatterns: ['https://pbs.twimg.com/media/*'],
    });
  });
});

const errorText = (err) => String(err && err.message ? err.message : err);

// 코멘트 기록은 확장 프로그램 저장소에 쌓아 두고, 저장할 때마다 기록 파일 전체를 다시 쓴다.
// (확장 프로그램은 다운로드 폴더의 파일에 이어 쓸 수 없기 때문)
let queue = Promise.resolve();
function addRecord(record) {
  const task = queue.then(async () => {
    const stored = await chrome.storage.local.get(RECORDS_KEY);
    const old = Array.isArray(stored[RECORDS_KEY]) ? stored[RECORDS_KEY] : [];
    // 같은 파일을 다시 저장하면 코멘트를 새것으로 바꾼다.
    const records = [record, ...old.filter((r) => r.file !== record.file)];
    await chrome.storage.local.set({ [RECORDS_KEY]: records });
    await chrome.downloads.download({
      url: 'data:text/markdown;charset=utf-8;base64,' + XPS.toBase64(XPS.buildNotesMarkdown(records)),
      filename: XPS.inFolder(XPS.NOTES_FILE),
      conflictAction: 'overwrite',
      saveAs: false,
    });
  });
  queue = task.catch(() => {});
  return task;
}

// 페이지에서 동영상 주소를 받지 못했을 때, X의 공개 임베드 데이터에서 찾아본다.
// 공개 게시물만 되고, 로그인해야 보이는 게시물은 찾지 못한다.
async function lookupVideo(tweetId, poster) {
  if (!/^\d+$/.test(String(tweetId))) return null;
  const token = ((Number(tweetId) / 1e15) * Math.PI).toString(36).replace(/(0+|\.)/g, '');
  const res = await fetch(`https://cdn.syndication.twimg.com/tweet-result?id=${tweetId}&token=${token}`);
  if (!res.ok) return null;
  const data = await res.json();
  const all = Array.isArray(data.mediaDetails) ? data.mediaDetails : [];
  const isVideo = (m) => m && m.video_info && Array.isArray(m.video_info.variants);
  const wanted = XPS.mediaKey(poster);
  let at = all.findIndex((m) => isVideo(m) && wanted && XPS.mediaKey(m.media_url_https) === wanted);
  if (at === -1) at = all.findIndex(isVideo);
  if (at === -1) return null;
  let best = null;
  for (const v of all[at].video_info.variants) {
    if (!v || v.content_type !== 'video/mp4' || !XPS.isVideoUrl(v.url)) continue;
    if (!best || (v.bitrate || 0) > (best.bitrate || 0)) best = v;
  }
  // index: 게시물 안에서 몇 번째 미디어인지 (파일 이름의 순번)
  return best ? { url: best.url, index: String(at + 1) } : null;
}

// 무엇을 어떤 이름으로 받을지 정한다.
async function resolveTarget(req) {
  if (req.kind === 'video') {
    let url = XPS.isVideoUrl(req.url) ? req.url : '';
    let meta = req.meta;
    if (!url && meta && meta.tweetId) {
      try {
        const found = await lookupVideo(meta.tweetId, req.poster);
        if (found) {
          url = found.url;
          if (!meta.index) meta = { ...meta, index: found.index };
        }
      } catch {
        url = '';
      }
    }
    if (!url) return { error: '동영상 주소를 찾지 못했습니다. 페이지를 새로고침한 뒤 다시 시도하세요.' };
    return { kind: 'video', url, file: XPS.fileName({ id: XPS.videoId(url), ext: 'mp4' }, meta) };
  }
  const orig = XPS.toOrig(req.src);
  if (!orig) return { error: 'X 사진 주소가 아닙니다.' };
  return { kind: 'photo', url: orig.url, file: XPS.fileName(orig, req.meta) };
}

async function download(req) {
  const target = await resolveTarget(req);
  if (target.error) return { ok: false, error: target.error };

  let id;
  try {
    id = await chrome.downloads.download({
      url: target.url,
      filename: XPS.inFolder(target.file),
      // 같은 파일은 같은 이름으로 덮어쓴다. 기록 파일의 링크가 어긋나지 않게 하기 위함.
      conflictAction: 'overwrite',
      saveAs: false,
    });
  } catch (err) {
    return { ok: false, error: errorText(err) };
  }

  const text = typeof req.note === 'string' ? req.note.trim() : '';
  if (text) {
    try {
      await addRecord({
        file: target.file,
        kind: target.kind,
        note: text,
        handle: (req.meta && req.meta.handle) || '',
        tweetId: (req.meta && req.meta.tweetId) || '',
        savedAt: Date.now(),
      });
    } catch (err) {
      return { ok: false, error: '파일은 저장했지만 코멘트를 기록하지 못했습니다: ' + errorText(err) };
    }
  }
  return { ok: true, id, file: target.file };
}

// 사진·동영상 위의 저장 버튼
chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (!msg || msg.type !== 'xps-download') return;
  download({
    kind: msg.kind === 'video' ? 'video' : 'photo',
    src: msg.src,
    url: msg.url,
    poster: msg.poster,
    meta: msg.meta,
    note: msg.note,
  }).then(sendResponse);
  return true; // 비동기 응답
});

// 우클릭 메뉴 (사진을 코멘트 없이 바로 저장)
chrome.contextMenus.onClicked.addListener(async (info, tab) => {
  if (info.menuItemId !== MENU_ID || !info.srcUrl) return;
  let meta = null;
  if (tab && tab.id !== undefined) {
    try {
      const res = await chrome.tabs.sendMessage(tab.id, { type: 'xps-last-meta', src: info.srcUrl });
      meta = res && res.meta ? res.meta : null;
    } catch {
      // X 밖의 페이지에서는 content script가 없으므로 미디어 ID로 저장한다.
    }
  }
  download({ kind: 'photo', src: info.srcUrl, meta, note: '' });
});

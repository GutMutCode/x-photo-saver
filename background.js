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
    // 같은 사진을 다시 저장하면 코멘트를 새것으로 바꾼다.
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

async function download(src, meta, note) {
  const orig = XPS.toOrig(src);
  if (!orig) return { ok: false, error: 'X 사진 주소가 아닙니다.' };
  const file = XPS.fileName(orig, meta);

  let id;
  try {
    id = await chrome.downloads.download({
      url: orig.url,
      filename: XPS.inFolder(file),
      // 같은 사진은 같은 이름으로 덮어쓴다. 기록 파일의 사진 링크가 어긋나지 않게 하기 위함.
      conflictAction: 'overwrite',
      saveAs: false,
    });
  } catch (err) {
    return { ok: false, error: errorText(err) };
  }

  const text = typeof note === 'string' ? note.trim() : '';
  if (text) {
    try {
      await addRecord({
        file,
        note: text,
        handle: (meta && meta.handle) || '',
        tweetId: (meta && meta.tweetId) || '',
        savedAt: Date.now(),
      });
    } catch (err) {
      return { ok: false, error: '사진은 저장했지만 코멘트를 기록하지 못했습니다: ' + errorText(err) };
    }
  }
  return { ok: true, id };
}

// 사진 위의 저장 버튼
chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (!msg || msg.type !== 'xps-download') return;
  download(msg.src, msg.meta, msg.note).then(sendResponse);
  return true; // 비동기 응답
});

// 우클릭 메뉴 (코멘트 없이 바로 저장)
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
  download(info.srcUrl, meta, '');
});

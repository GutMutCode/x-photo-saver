// content script와 service worker가 같이 쓰는 함수 모음.
(() => {
  // 저장 위치: 다운로드 폴더 아래의 하위 폴더 이름. 빈 문자열이면 다운로드 폴더에 바로 저장.
  const SUBFOLDER = 'X';
  // 코멘트를 모아 두는 기록 파일 이름 (사진과 같은 폴더에 만들어진다).
  const NOTES_FILE = '저장기록.md';

  // pbs.twimg.com/media 주소를 원본 화질 주소로 바꾼다.
  // 예) .../media/ABC?format=jpg&name=small  ->  .../media/ABC?format=jpg&name=orig
  //     .../media/ABC.jpg:large             ->  .../media/ABC?format=jpg&name=orig
  function toOrig(src) {
    let url;
    try {
      url = new URL(src);
    } catch {
      return null;
    }
    if (url.hostname !== 'pbs.twimg.com' || !url.pathname.startsWith('/media/')) return null;

    let id = url.pathname.slice('/media/'.length).replace(/:\w+$/, '');
    let format = url.searchParams.get('format');
    const dot = id.lastIndexOf('.');
    if (dot !== -1) {
      format = format || id.slice(dot + 1);
      id = id.slice(0, dot);
    }
    if (!format || format === 'webp' || format === 'avif') format = 'jpg';

    return {
      id,
      ext: format === 'jpeg' ? 'jpg' : format,
      url: `https://pbs.twimg.com/media/${id}?format=${format}&name=orig`,
    };
  }

  // 사진·썸네일 주소를 비교용 키로 바꾼다 (확장자와 크기 표시는 뗀다).
  // 예) https://pbs.twimg.com/media/ABC.jpg, .../media/ABC?format=jpg&name=small -> /media/ABC
  function mediaKey(src) {
    try {
      const url = new URL(src);
      if (url.hostname !== 'pbs.twimg.com') return '';
      return url.pathname.replace(/:\w+$/, '').replace(/\.\w+$/, '');
    } catch {
      return '';
    }
  }

  // X 동영상 파일 주소인지 확인한다.
  function isVideoUrl(src) {
    try {
      const url = new URL(src);
      return url.protocol === 'https:' && url.hostname === 'video.twimg.com' && /\.mp4$/.test(url.pathname);
    } catch {
      return false;
    }
  }

  // 동영상 주소에서 파일 이름용 ID를 뽑는다.
  function videoId(src) {
    const m = /\/(?:amplify_video|ext_tw_video|tweet_video)\/([^/.]+)/.exec(src) || /\/([^/]+)\.mp4/.exec(src);
    return m ? m[1] : 'video';
  }

  // 파일 이름: 계정_게시물ID_순번.확장자 (게시물 정보를 못 찾으면 미디어 ID)
  function fileName(orig, meta) {
    const clean = (s) => String(s).replace(/[^\w.-]/g, '_');
    let name;
    if (meta && meta.handle && meta.tweetId) {
      name = `${clean(meta.handle)}_${clean(meta.tweetId)}`;
      if (meta.index) name += `_${clean(meta.index)}`;
    } else {
      name = clean(orig.id);
    }
    return `${name}.${clean(orig.ext)}`;
  }

  // 다운로드 폴더 기준 경로
  function inFolder(file) {
    return SUBFOLDER ? `${SUBFOLDER}/${file}` : file;
  }

  function formatDate(ms) {
    const d = new Date(ms);
    const p = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
  }

  // 기록 파일 내용. records는 최신순 배열: { file, kind, note, handle, tweetId, savedAt }
  function buildNotesMarkdown(records) {
    const lines = ['# X 저장 기록', '', `${records.length}건 · 최신순`, ''];
    for (const r of records) {
      const who = r.handle ? ` · @${r.handle}` : '';
      lines.push(`## ${formatDate(r.savedAt)}${who}`, '');
      // 동영상은 링크로, 사진은 그림으로 넣는다.
      if (r.kind === 'video') lines.push(`[▶ ${r.file}](${encodeURI(r.file)})`, '');
      else lines.push(`![${r.file}](${encodeURI(r.file)})`, '');
      for (const line of String(r.note).split(/\r?\n/)) lines.push(`> ${line}`.trimEnd());
      lines.push('');
      if (r.handle && r.tweetId) {
        lines.push(`[원본 게시물](https://x.com/${r.handle}/status/${r.tweetId})`, '');
      }
    }
    return lines.join('\n');
  }

  // UTF-8 문자열을 base64로 (data: 주소로 텍스트 파일을 저장할 때 쓴다).
  function toBase64(text) {
    const bytes = new TextEncoder().encode(text);
    let bin = '';
    for (let i = 0; i < bytes.length; i += 0x8000) {
      bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
    }
    return btoa(bin);
  }

  self.XPS = { NOTES_FILE, toOrig, mediaKey, isVideoUrl, videoId, fileName, inFolder, buildNotesMarkdown, toBase64 };
})();

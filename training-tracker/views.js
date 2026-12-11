// HTMLをテンプレートエンジンなしで生成する(外部依存なし)
const { MONTHLY_GOAL, REWARD_MONTHS, MAX_MEMBER_MEDIA, MAX_LIBRARY_ITEMS, DEFAULT_LIBRARY_CATEGORY, MAX_LIBRARY_CATEGORIES, STREAK_BADGES, monthKey, todayStr } = require('./stats');
const CHART_JS = 'https://cdnjs.cloudflare.com/ajax/libs/Chart.js/4.4.4/chart.umd.min.js';

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

// セット数・回数の入力欄でEnterキーを押してもフォームを送信しない(追加・保存ボタンを押した時だけ送信する)。
// 日本語入力の変換確定のEnterはそのまま通す
const NO_ENTER_SUBMIT = `onkeydown="if(event.key===&#39;Enter&#39;&amp;&amp;!event.isComposing){event.preventDefault();}"`;

// YouTubeのURL(watch/短縮/shorts/埋め込み)から埋め込み用URLを作る。YouTube以外はnull
function youtubeEmbedUrl(url) {
  if (!url) return null;
  const m = url.match(/(?:youtube\.com\/watch\?v=|youtu\.be\/|youtube\.com\/embed\/|youtube\.com\/shorts\/)([\w-]{11})/);
  return m ? `https://www.youtube.com/embed/${m[1]}` : null;
}

// 動画1本ぶんのプレーヤー(YouTubeなら埋め込み、それ以外はリンク表示)
function videoPlayerHtml(video) {
  const embedUrl = youtubeEmbedUrl(video.url);
  if (embedUrl) {
    return `<div class="video-embed"><iframe loading="lazy" src="${escapeHtml(embedUrl)}" title="${escapeHtml(video.title)}" frameborder="0" allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture" allowfullscreen></iframe></div>`;
  }
  return `<p style="font-size:0.9rem;"><a href="${escapeHtml(video.url)}" target="_blank" rel="noopener">動画を開く &rarr;</a></p>`;
}

// 画像1枚ぶんの表示(base64をページに埋め込まず、専用URLから読み込む。ページを軽くし、
// ブラウザに画像だけキャッシュさせるため)。会員の動画・画像一覧は/media/、素材ライブラリは/library/から配信されるため、
// どちらのidかをsourceで区別する
function imageDisplayHtml(item, source = 'media') {
  return `<img class="media-image" src="/${source}/${item.id}/image" alt="${escapeHtml(item.title)}" loading="lazy">`;
}

// 自己完結型HTMLツール(呼吸法など)の表示。sandboxでスクリプトのみ許可し、ホスト側から隔離する
function htmlToolEmbedHtml(item) {
  return `<div class="html-embed"><iframe loading="lazy" sandbox="allow-scripts" srcdoc="${escapeHtml(item.htmlContent || '')}"></iframe></div>`;
}

// 種類に応じた表示切り替え(動画・画像・HTMLツール)。sourceは画像の配信元('media'=会員の一覧、'library'=素材ライブラリ)
function mediaEmbedHtml(item, source = 'media') {
  if (item.type === 'image') return imageDisplayHtml(item, source);
  if (item.type === 'html') return htmlToolEmbedHtml(item);
  return videoPlayerHtml(item);
}

// 会員ごとの動画・画像一覧(合わせて最大MAX_MEMBER_MEDIA件、deletable=trueで削除・メモ編集フォーム付き)
function mediaListHtml(media, { deletable = false, memberId } = {}) {
  if (!media || !media.length) {
    return '<p style="font-size:0.85rem;color:var(--muted);margin:0;">まだ動画・画像は登録されていません</p>';
  }
  const items = media
    .map(
      (v, i) => `
      <div class="video-item" id="media-${v.id}" style="scroll-margin-top:12px;">${i === media.length - 1 ? '<span id="media-last" style="display:block;scroll-margin-top:28px;"></span>' : ''}
        <div class="video-item-head">
          <h4><span class="media-num">${i + 1}</span>${escapeHtml(v.title)}</h4>
          ${
            deletable
              ? `<div class="video-item-actions">
                  <form method="POST" action="/admin/members/${memberId}/media/${v.id}/move" style="display:inline;">
                    <input type="hidden" name="direction" value="up">
                    <button class="btn" type="submit" title="上に移動" ${i === 0 ? 'disabled' : ''}>▲</button>
                  </form>
                  <form method="POST" action="/admin/members/${memberId}/media/${v.id}/move" style="display:inline;">
                    <input type="hidden" name="direction" value="down">
                    <button class="btn" type="submit" title="下に移動" ${i === media.length - 1 ? 'disabled' : ''}>▼</button>
                  </form>
                  <form method="POST" action="/admin/members/${memberId}/media/${v.id}/delete" onsubmit="return confirm('削除しますか?');" style="display:inline;">
                    <button class="btn danger" type="submit">削除</button>
                  </form>
                </div>`
              : ''
          }
        </div>
        ${v.note ? `<p class="media-note">${escapeHtml(v.note)}</p>` : ''}
        ${
          deletable
            ? `<details class="history-note-edit" style="margin-bottom:8px;">
                <summary>${v.note ? 'セット数・回数を編集' : 'セット数・回数を追加'}</summary>
                <form method="POST" action="/admin/members/${memberId}/media/${v.id}/note" class="inline-form">
                  <div class="form-row">
                    <input type="text" name="note" maxlength="200" ${NO_ENTER_SUBMIT} value="${escapeHtml(v.note || '')}" placeholder="例: 3セット×10回">
                  </div>
                  <button class="btn" type="submit">保存</button>
                </form>
              </details>`
            : ''
        }
        ${mediaEmbedHtml(v)}
      </div>`
    )
    .join('');
  return `<div class="video-list framed">${items}</div>`;
}

// ライブラリ選択欄用の小さいサムネイル(画像はミニ画像、動画・HTMLツールはアイコン)
function libraryThumbHtml(v) {
  if (v.type === 'image') {
    return `<img class="lib-pick-thumb" src="/library/${v.id}/image" alt="" loading="lazy">`;
  }
  const icon = v.type === 'html' ? '🧘' : '🎥';
  return `<div class="lib-pick-thumb lib-pick-icon">${icon}</div>`;
}

// カテゴリー一覧(管理画面で登録された順)の<option>一覧(selectedを選択状態にする)
function categoryOptionsHtml(selected, categories) {
  return categories
    .map((c) => `<option value="${escapeHtml(c)}" ${c === selected ? 'selected' : ''}>${escapeHtml(c)}</option>`)
    .join('');
}

// 素材をカテゴリー(渡されたcategoriesの順)ごとにグループ分けする。未設定・不正な値は「その他」扱い
function groupLibraryByCategory(library, categories) {
  const groups = new Map(categories.map((c) => [c, []]));
  if (!groups.has(DEFAULT_LIBRARY_CATEGORY)) groups.set(DEFAULT_LIBRARY_CATEGORY, []);
  library.forEach((v) => {
    const cat = groups.has(v.category) ? v.category : DEFAULT_LIBRARY_CATEGORY;
    groups.get(cat).push(v);
  });
  return Array.from(groups.entries()).filter(([, items]) => items.length);
}

// 素材ライブラリの一覧表示。mode='manage'は削除ボタン・カテゴリー変更付きでフルサイズ表示(ライブラリ管理画面用)、
// mode='pick'はサムネイル+タイトルのみのコンパクトな行表示(会員詳細画面の選択欄用)。どちらもカテゴリーごとに見出しを付けて表示する
function libraryListHtml(library, { mode = 'manage', memberId, categories = [] } = {}) {
  if (!library || !library.length) {
    return '<p style="font-size:0.85rem;color:var(--muted);margin:0;">まだライブラリに素材がありません</p>';
  }
  const groups = groupLibraryByCategory(library, categories);

  if (mode === 'pick') {
    return groups
      .map(
        ([cat, items]) => `
        <details class="lib-category-group">
          <summary class="lib-category-heading">${escapeHtml(cat)}(${items.length})</summary>
          <div class="lib-pick-list" style="margin-top:10px;">
            ${items
              .map(
                (v) => `
              <details class="lib-pick-item">
                <summary class="lib-pick-row">
                  ${libraryThumbHtml(v)}
                  <div class="lib-pick-title">${escapeHtml(v.title)}</div>
                  <span class="lib-pick-preview-hint">タップで確認</span>
                </summary>
                <div class="lib-pick-preview">${mediaEmbedHtml(v, 'library')}</div>
                <form method="POST" action="/admin/members/${memberId}/media/from-library/${v.id}" class="lib-pick-form">
                  <input type="text" name="note" maxlength="200" ${NO_ENTER_SUBMIT} placeholder="セット数・回数(任意)">
                  <button class="btn primary" type="submit">追加</button>
                </form>
              </details>`
              )
              .join('')}
          </div>
        </details>`
      )
      .join('');
  }

  return groups
    .map(
      ([cat, items]) => `
      <details class="lib-category-group">
        <summary class="lib-category-heading">${escapeHtml(cat)}(${items.length})</summary>
        <div class="video-list" style="margin-top:10px;">
          ${items
            .map(
              (v) => `
            <div class="video-item">
              <div class="video-item-head">
                <h4>${v.type === 'image' ? '📷' : v.type === 'html' ? '🧘' : '🎥'} ${escapeHtml(v.title)}</h4>
                <form method="POST" action="/admin/library/${v.id}/delete" onsubmit="return confirm('ライブラリから削除しますか?(会員に既に追加済みの分は残ります)');">
                  <button class="btn danger" type="submit">削除</button>
                </form>
              </div>
              <details class="history-note-edit" style="margin-bottom:8px;">
                <summary>カテゴリーを変更(現在: ${escapeHtml(cat)})</summary>
                <form method="POST" action="/admin/library/${v.id}/category" class="inline-form">
                  <div class="form-row">
                    <select name="category">${categoryOptionsHtml(cat, categories)}</select>
                  </div>
                  <button class="btn" type="submit">変更</button>
                </form>
              </details>
              ${
                v.type === 'html'
                  ? `<a href="data:text/html;charset=utf-8;base64,${Buffer.from(v.htmlContent || '', 'utf8').toString('base64')}" download="${escapeHtml(v.title)}.html" class="btn" style="display:inline-block;margin-bottom:8px;">⬇️ HTMLファイルをダウンロード(他サイトへの移行用)</a>`
                  : ''
              }
              ${mediaEmbedHtml(v, 'library')}
            </div>`
            )
            .join('')}
        </div>
      </details>`
    )
    .join('');
}

function layout({ title, body, script = '', topbar = '', extraScript = '' }) {
  return `<!DOCTYPE html>
<html lang="ja">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(title)}</title>
<link rel="stylesheet" href="/style.css?v=20261206">
<link rel="manifest" href="/manifest.json">
<link rel="icon" href="/icon-192.png">
<link rel="apple-touch-icon" href="/apple-touch-icon.png">
<meta name="theme-color" content="#2563eb">
<meta name="apple-mobile-web-app-capable" content="yes">
<meta name="apple-mobile-web-app-title" content="オンライン運動元気倶楽部">
${script ? `<script src="${CHART_JS}"></script>` : ''}
</head>
<body>
${topbar}
<div class="container">
${body}
</div>
${script ? `<script>${script}</script>` : ''}
<script>${BUTTON_LOADING_SCRIPT}</script>
<script>${SCROLL_RESTORE_SCRIPT}</script>
<script>${MESSAGE_SCROLL_SCRIPT}</script>
<script>${PUSH_CLIENT_SCRIPT}</script>
<script>${APP_RESUME_REFRESH_SCRIPT}</script>
<script>${MESSAGE_POLL_SCRIPT}</script>
${extraScript ? `<script>${extraScript}</script>` : ''}
</body>
</html>`;
}

// ボタンを押した直後、通信のラグで「押せているか分からない」状態を防ぐため、
// 送信ボタンを一時的に無効化してテキストを変える(全ページ共通)。
// メッセージ送信系のボタン(文言が「送信」)は「送信中」、トレーニング完了チェックのボタンは
// 記録する時は「記録中」・取り消す時(checkedクラスが付いている)は「処理中」、それ以外は「処理中」にする
const BUTTON_LOADING_SCRIPT = `
document.addEventListener('submit', function (e) {
  // confirm()で「キャンセル」された送信(削除確認など)はここでdefaultPreventedになるので何もしない。
  // バブリング(通常)フェーズで判定することで、confirm()ダイアログの表示より後に確定させている
  if (e.defaultPrevented) return;
  var form = e.target;
  if (!(form instanceof HTMLFormElement)) return;
  var btn = form.querySelector('button[type="submit"], button:not([type])');
  if (!btn || btn.disabled) return;
  btn.disabled = true;
  btn.dataset.originalText = btn.textContent;
  var label = btn.textContent.trim();
  btn.textContent = label === '送信'
    ? '送信中'
    : btn.classList.contains('checkin-btn') && !btn.classList.contains('checked')
    ? '記録中'
    : '処理中';
});

// フォームの送信ボタン以外(「詳細」などリンクの<a class="btn">、更新ボタン、
// トップバーの「戻る」リンクなど)も、クリック直後に見た目を変えて「押せている」ことが分かるようにする
document.addEventListener('click', function (e) {
  var link = e.target.closest('a.btn, .topbar .brand a');
  if (!link || link.target === '_blank' || link.dataset.loading === '1') return;
  link.dataset.loading = '1';
  var original = link.textContent;
  link.style.opacity = '0.6';
  link.textContent = '読み込み中';
  // ダウンロードリンクなどページ移動が起きないケースのために、少し経ったら元に戻す
  setTimeout(function () {
    link.style.opacity = '';
    link.textContent = original;
    link.dataset.loading = '';
  }, 4000);
}, true);
`;

// ボタンを押して画面が更新されても、押す前のスクロール位置をできるだけ保つ(ページが上に戻ってしまうのを防ぐ)
const SCROLL_RESTORE_SCRIPT = `
(function () {
  if ('scrollRestoration' in history) history.scrollRestoration = 'manual';
  var key = 'scrollY_' + location.pathname;
  // URLに#video/#messages/#historyなどが付いている場合は、ブラウザ標準のジャンプ機能に任せる。
  // そちらの方がセクションの高さが変わっても正しい位置に着地できるため、
  // ここでの座標(px)復元は行わない(行うと標準ジャンプと競合してズレる)
  if (!location.hash) {
    var savedY = sessionStorage.getItem(key);
    if (savedY !== null) {
      sessionStorage.removeItem(key);
      var y = parseInt(savedY, 10);
      var restore = function () { window.scrollTo(0, y); };
      restore();
      requestAnimationFrame(restore);
      setTimeout(restore, 0);
      setTimeout(restore, 150);
      window.addEventListener('load', restore);
    }
  } else {
    sessionStorage.removeItem(key);
  }
  document.addEventListener('submit', function (e) {
    if (e.defaultPrevented) return;
    sessionStorage.setItem(key, window.scrollY);
  });
})();
`;

// メッセージ欄(.msg-thread)は開いた時点で最新のメッセージが見えるよう、常に一番下にスクロールしておく。
// 過去のメッセージは、その枠内を上にスクロールすれば見られる(ページ全体のスクロールとは別)
const MESSAGE_SCROLL_SCRIPT = `
(function () {
  function scrollThreadsToBottom() {
    document.querySelectorAll('.msg-thread').forEach(function (el) {
      el.scrollTop = el.scrollHeight;
    });
  }
  scrollThreadsToBottom();
  requestAnimationFrame(scrollThreadsToBottom);
  window.addEventListener('load', scrollThreadsToBottom);
})();
`;

// ホーム画面のアイコンからアプリを開いた時、スマホ側が「前回見た時のままの画面」を
// メモリから復元してしまい(bfcache)、サーバーへ問い合わせ直さないことがある。
// その場合に古い内容のまま表示され続けるのを防ぐため、復元されたことを検知したら読み込み直す
const APP_RESUME_REFRESH_SCRIPT = `
window.addEventListener('pageshow', function (event) {
  if (event.persisted) location.reload();
});
`;

// プッシュ通知(service workerからのpostMessage)は端末やタイミングによって届かないことがあるため、
// メッセージ画面を開いている間は数秒おきに件数を確認し、増えていたら自動で再読み込みする。
// これにより、通知が来ない・届かない場合でも取りこぼさず最新のやり取りが表示される
const MESSAGE_POLL_SCRIPT = `
(function () {
  var thread = document.querySelector('.msg-thread[data-poll-url]');
  if (!thread) return;
  var pollUrl = thread.getAttribute('data-poll-url');
  var knownCount = parseInt(thread.getAttribute('data-count'), 10) || 0;
  function checkForNewMessages() {
    if (document.visibilityState !== 'visible') return;
    var active = document.activeElement;
    var isTyping = active && (active.tagName === 'INPUT' || active.tagName === 'TEXTAREA');
    if (isTyping) return;
    fetch(pollUrl, { cache: 'no-store' })
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (data) {
        if (data && data.count !== knownCount) location.reload();
      })
      .catch(function () {});
  }
  setInterval(checkForNewMessages, 8000);
  document.addEventListener('visibilitychange', function () {
    if (document.visibilityState === 'visible') checkForNewMessages();
  });
})();
`;

// 会員ページ・管理画面の会員ページ用: メッセージ欄が実際に画面に映ったら既読にして、上の「新着メッセージ」の帯を消す。
// 見ないで閉じた時は未読のままなので、次に開いた時も帯が出る。
// (通知が届いた時、裏で開いたままの画面が自動で読み込み直されるため、「ページを開いた=読んだ」にすると
//  本人が見る前に既読になって帯が出なくなる。それを防ぐため、画面に映ったかどうかで判断する)
function messageReadScript(lastId, readUrl) {
  return `
(function () {
  var thread = document.querySelector('#messages .msg-thread');
  var banner = document.getElementById('unread-banner');
  if (!thread || !banner) return;
  var timer = null, done = false;
  function inView() {
    var r = thread.getBoundingClientRect();
    var shown = Math.min(r.bottom, window.innerHeight) - Math.max(r.top, 0);
    return document.visibilityState === 'visible' && r.height > 0 && shown >= Math.min(r.height, window.innerHeight) * 0.5;
  }
  function markRead() {
    timer = null;
    if (done || !inView()) return;
    done = true;
    fetch('${readUrl}', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: 'lastId=${Number(lastId)}',
    }).then(function (r) {
      if (r.status !== 204) throw new Error('failed');
      // 帯が消えた分だけ画面がずれないように、スクロール位置を合わせる
      var before = thread.getBoundingClientRect().top;
      banner.remove();
      window.scrollBy(0, thread.getBoundingClientRect().top - before);
      if (navigator.clearAppBadge) navigator.clearAppBadge().catch(function () {});
    }).catch(function () { done = false; });
  }
  // 通りすぎただけでは既読にせず、1秒ほど映っていたら既読にする
  function check() {
    if (done) return;
    if (!inView()) { clearTimeout(timer); timer = null; return; }
    if (!timer) timer = setTimeout(markRead, 1000);
  }
  window.addEventListener('scroll', check, { passive: true });
  window.addEventListener('resize', check);
  window.addEventListener('load', check);
  document.addEventListener('visibilitychange', check);
  check();
})();
`;
}

// 管理者ダッシュボード用: 開いたままでも15秒おきに新着メッセージを確認し、上の帯と名前の横の📩だけを書き換える。
// ページ全体は読み込み直さないので、入力中の内容は消えない
const ADMIN_UNREAD_POLL_SCRIPT = `
(function () {
  var box = document.getElementById('unread-notice');
  if (!box) return;
  function check() {
    if (document.visibilityState !== 'visible') return;
    fetch('/admin/unread', { cache: 'no-store' })
      .then(function (r) { return r.ok && !r.redirected ? r.json() : null; })
      .then(function (data) {
        if (!data) return;
        var key = data.ids.join(',');
        if (key === box.getAttribute('data-ids')) return;
        box.setAttribute('data-ids', key);
        box.innerHTML = data.html;
        document.querySelectorAll('[data-unread-mark]').forEach(function (el) {
          el.hidden = data.ids.indexOf(Number(el.getAttribute('data-unread-mark'))) === -1;
        });
        if (navigator.setAppBadge) {
          (data.ids.length ? navigator.setAppBadge(data.ids.length) : navigator.clearAppBadge()).catch(function () {});
        }
      })
      .catch(function () {});
  }
  setInterval(check, 15000);
  document.addEventListener('visibilitychange', check);
})();
`;

// プッシュ通知(ホーム画面に追加した端末に、メッセージ受信を知らせる)。
// サービスワーカーの登録と、「🔔 通知を受け取る」ボタンから購読するための処理
const PUSH_CLIENT_SCRIPT = `
(function () {
  // iPhoneのSafariで(ホーム画面に追加せずに)開いている場合などは通知の仕組みが使えない。
  // その時もボタンを押して何も起きないのではなく、どうすれば通知を受け取れるかを案内する
  if (!('serviceWorker' in navigator) || !('PushManager' in window)) {
    window.enablePushNotifications = function () {
      var isIOS = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
      alert(isIOS
        ? 'iPhoneで通知を受け取るには、次の手順が必要です。\\n\\n1. Safariの共有ボタン(□に↑)から「ホーム画面に追加」を押す\\n2. ホーム画面にできたアイコンからアプリを開く\\n3. ログインして、もう一度「🔔 通知を受け取る」を押す\\n\\n※ iOS 16.4以上が必要です'
        : 'このブラウザは通知に対応していません。Chromeで開いてから、もう一度押してください。');
    };
    return;
  }
  navigator.serviceWorker.register('/sw.js').catch(function () {});

  // 通知が届いたら、開いている画面も一緒に最新の内容へ更新する。
  // ただし入力中(メッセージ入力欄などにフォーカスがある)は、書きかけの内容が消えないよう更新を見送る
  navigator.serviceWorker.addEventListener('message', function (event) {
    if (!event.data || event.data.type !== 'push-refresh') return;
    var active = document.activeElement;
    var isTyping = active && (active.tagName === 'INPUT' || active.tagName === 'TEXTAREA');
    if (isTyping) return;
    location.reload();
  });

  function urlBase64ToUint8Array(base64String) {
    var padding = '='.repeat((4 - (base64String.length % 4)) % 4);
    var base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
    var rawData = window.atob(base64);
    var outputArray = new Uint8Array(rawData.length);
    for (var i = 0; i < rawData.length; ++i) outputArray[i] = rawData.charCodeAt(i);
    return outputArray;
  }

  window.enablePushNotifications = function (btn) {
    if (btn) { btn.disabled = true; btn.textContent = '設定中'; }
    // iPhoneは「ボタンを押した直後」でないと通知の許可画面が出ないため、最初に許可を聞く
    Notification.requestPermission()
      .then(function (perm) {
        if (perm !== 'granted') {
          alert('通知が許可されませんでした。端末(またはブラウザ)の設定から、このアプリの通知を許可してください。');
          throw new Error('denied');
        }
        return fetch('/push/vapid-public-key').then(function (r) { return r.json(); });
      })
      .then(function (info) {
        if (!info.enabled) {
          alert('現在、通知機能は準備中です。');
          throw new Error('push disabled');
        }
        return navigator.serviceWorker.ready.then(function (reg) {
          return reg.pushManager.getSubscription().then(function (existing) {
            if (existing) return existing;
            return reg.pushManager.subscribe({
              userVisibleOnly: true,
              applicationServerKey: urlBase64ToUint8Array(info.key),
            });
          });
        });
      })
      .then(function (sub) {
        return fetch('/push/subscribe', {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body: 'subscription=' + encodeURIComponent(JSON.stringify(sub)),
        });
      })
      .then(function () {
        if (btn) { btn.disabled = false; btn.textContent = '✅ 通知をオンにしました'; }
        try { localStorage.setItem('pushEnabled', '1'); } catch (err) {}
      })
      .catch(function () {
        if (btn) { btn.disabled = false; btn.textContent = '🔔 通知を受け取る'; }
      });
  };

  document.addEventListener('DOMContentLoaded', function () {
    var btn = document.getElementById('push-enable-btn');
    if (!btn) return;
    if (!('Notification' in window)) { btn.style.display = 'none'; return; }
    var alreadyOn = false;
    try { alreadyOn = Notification.permission === 'granted' && localStorage.getItem('pushEnabled') === '1'; } catch (err) {}
    if (alreadyOn) btn.textContent = '✅ 通知をオンにしました';
  });
})();
`;

// 専用トレーニングの並び替え(▲▼)専用: ページ全体を再読み込みせず、その場で順番を入れ替える。
// これにより、並び替えのたびにスクロール位置が上に戻ってしまう問題を根本的に避けられる。
// 押した瞬間に画面上の順番を入れ替え、サーバーへの保存は裏で行う(待ち時間をなくす)。
// 連打された場合も保存の順番が崩れないよう、保存リクエストは1件ずつ順番に送る。失敗した時だけ画面を読み込み直す
const MEDIA_REORDER_SCRIPT = `
(function () {
  var saveQueue = Promise.resolve();
  function renumber(list) {
    var items = list.querySelectorAll('.video-item');
    items.forEach(function (el, i) {
      var num = el.querySelector('.video-item-head .media-num');
      if (num) num.textContent = i + 1;
      var upBtn = el.querySelector('button[title="上に移動"]');
      var downBtn = el.querySelector('button[title="下に移動"]');
      if (upBtn) upBtn.disabled = i === 0;
      if (downBtn) downBtn.disabled = i === items.length - 1;
    });
  }
  document.addEventListener('submit', function (e) {
    var form = e.target;
    if (!(form instanceof HTMLFormElement)) return;
    var action = form.getAttribute('action') || '';
    if (!/\\/media\\/\\d+\\/move$/.test(action)) return;
    var item = form.closest('.video-item');
    var dirInput = form.querySelector('input[name="direction"]');
    var direction = dirInput ? dirInput.value : 'down';
    if (!item) return;
    var list = item.parentElement;
    var sibling = direction === 'up' ? item.previousElementSibling : item.nextElementSibling;
    if (!sibling) return;
    e.preventDefault();
    // ページを再読み込みしないため、共通のローディング表示(「処理中」)をすぐ元の▲▼に戻す
    var btn = form.querySelector('button');
    if (btn && btn.dataset.originalText) btn.textContent = btn.dataset.originalText;
    // 先に画面上の順番を入れ替える(ボタンの有効/無効もここで付け直す)
    var beforeTop = item.getBoundingClientRect().top;
    if (direction === 'up') {
      list.insertBefore(item, sibling);
    } else {
      list.insertBefore(sibling, item);
    }
    renumber(list);
    // 動かしたトレーニングが画面上の同じ位置に来るように、画面も一緒にずらす(続けて▲▼を押せる)
    window.scrollBy(0, item.getBoundingClientRect().top - beforeTop);
    // どれを動かしたか分かるように、少しの間だけ枠を光らせる
    item.style.transition = 'box-shadow 0.2s';
    item.style.boxShadow = '0 0 0 3px #f97316';
    clearTimeout(item._flashTimer);
    item._flashTimer = setTimeout(function () { item.style.boxShadow = ''; }, 700);
    // サーバーへの保存は裏で順番に行う
    saveQueue = saveQueue.then(function () {
      return fetch(action, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'X-Requested-With': 'fetch' },
        body: 'direction=' + direction,
        credentials: 'same-origin',
      }).then(function (res) {
        if (!res.ok) throw new Error('failed');
      });
    }).catch(function () {
      location.reload();
    });
  });
})();
`;

// data-multi-confirm="3" を付けたボタンを、指定回数連続で押さないと実際には送信されないようにする
// (誤操作で1回押しただけでは何も起きない。押すたびに文言が変わって残り回数が分かる)
// 最後の1回では、押した上でさらに確認ダイアログも出す(二重の誤操作防止)
const MULTI_CONFIRM_SCRIPT = `
(function () {
  document.addEventListener('click', function (e) {
    var btn = e.target.closest('button[data-multi-confirm]');
    if (!btn) return;
    var required = parseInt(btn.getAttribute('data-multi-confirm'), 10) || 1;
    var clicks = parseInt(btn.dataset.clicks || '0', 10) + 1;
    if (clicks < required) {
      e.preventDefault();
      btn.dataset.clicks = clicks;
      if (!btn.dataset.originalText) btn.dataset.originalText = btn.textContent;
      btn.textContent = 'あと' + (required - clicks) + '回押すと削除します';
      return;
    }
    var confirmMessage = btn.getAttribute('data-multi-confirm-message') || '本当に削除しますか?この操作は元に戻せません。';
    if (!confirm(confirmMessage)) {
      e.preventDefault();
    }
  });
})();
`;

// 会員TOPページ専用: 下に引っ張って更新するジェスチャー(プルアンドフレッシュ)
// 「引っ張り中」かどうかはtouchstartの時点(スクロール位置が一番上)だけで判定する。
// 途中のtouchmoveのたびにwindow.scrollYを再チェックしていると、インジケーターの高さが
// 変わることによる端末側の微妙なスクロール位置のブレで「引っ張り中」判定が途切れてしまい、
// 「離して更新」の表示は出るのに指を離しても更新が始まらない、という不具合につながっていた
const PULL_TO_REFRESH_SCRIPT = `
(function () {
  var threshold = 70;
  var pulling = false;
  var startY = 0;
  var currentPull = 0;
  var indicator = document.createElement('div');
  indicator.className = 'ptr-indicator';
  indicator.textContent = '↓ 引っ張って更新';
  document.body.insertBefore(indicator, document.body.firstChild);
  function resetIndicator() {
    currentPull = 0;
    indicator.style.height = '0px';
    indicator.style.opacity = '0';
    indicator.textContent = '↓ 引っ張って更新';
  }
  document.addEventListener('touchstart', function (e) {
    if (window.scrollY === 0) {
      startY = e.touches[0].clientY;
      pulling = true;
      currentPull = 0;
    } else {
      // ページの途中からのタッチでは引っ張り更新を始めない。
      // 前回のジェスチャーがtouchend/touchcancelを取りこぼして「引っ張り中」のまま
      // 残ってしまうケースがあるため、ここで必ずリセットしておく
      pulling = false;
      resetIndicator();
    }
  }, { passive: true });
  document.addEventListener('touchmove', function (e) {
    if (!pulling) return;
    var diff = e.touches[0].clientY - startY;
    if (diff <= 0) {
      // 指を戻した場合は見た目だけ縮めておく(引っ張り自体はtouchendまで継続扱いにする)
      resetIndicator();
      return;
    }
    currentPull = Math.min(diff, 100);
    indicator.style.height = currentPull + 'px';
    indicator.style.opacity = Math.min(currentPull / threshold, 1);
    indicator.textContent = currentPull > threshold ? '↑ 離して更新' : '↓ 引っ張って更新';
  }, { passive: true });
  function finishPull() {
    if (!pulling) return;
    pulling = false;
    if (currentPull > threshold) {
      indicator.textContent = '更新中';
      indicator.style.height = '40px';
      indicator.style.opacity = '1';
      location.reload();
    } else {
      resetIndicator();
    }
  }
  document.addEventListener('touchend', finishPull, { passive: true });
  document.addEventListener('touchcancel', finishPull, { passive: true });
})();
`;

// 通知を有効にするボタン(共通)。押すと端末の通知許可ダイアログが出る
const PUSH_ENABLE_BUTTON = `<button type="button" id="push-enable-btn" class="btn" onclick="window.enablePushNotifications && enablePushNotifications(this)">🔔 通知を受け取る</button>`;

// 管理画面の共通トップバー(更新ボタン付き)。backHrefを指定すると「← ラベル」のリンクになる
const ADMIN_REFRESH_BTN = `<button type="button" class="btn" onclick="this.disabled=true;this.textContent='更新中';location.reload();" title="最新の情報に更新します">🔄 更新</button>`;
function adminTopbar(label, backHref = '') {
  return `<div class="topbar">
    <span class="brand">${backHref ? `<a href="${backHref}">&larr; ${escapeHtml(label)}</a>` : escapeHtml(label)}</span>
    <div class="topbar-actions">
      <a href="/guide">📖 使い方ガイド</a>
      <a href="/board">💬 みんなの掲示板</a>
      ${PUSH_ENABLE_BUTTON}
      ${ADMIN_REFRESH_BTN}
      <form method="POST" action="/logout" onsubmit="return confirm(&#39;ログアウトしますか？&#39;);"><button type="submit">ログアウト</button></form>
    </div>
  </div>`;
}

// ページ末尾に右寄せで置く「みんなの掲示板」へのリンク(会員側ページで使用)
const BOARD_LINK_FOOTER = `<div class="board-link-footer"><a href="/board">💬 みんなの掲示板</a></div>`;

function topbar(label, showLogout = true, showSiteTitle = false, settingsMenu = '') {
  return `<div class="topbar">
    <span class="brand" style="display:flex;align-items:center;gap:8px;">
      ${
        settingsMenu
          ? `<details class="topbar-settings">
              <summary title="設定">⚙️</summary>
              <div class="topbar-settings-menu">${settingsMenu}</div>
            </details>`
          : ''
      }
      <span>
        ${showSiteTitle ? `<span style="display:block;font-size:0.72rem;font-weight:400;opacity:0.85;line-height:1.4;">オンライン運動元気倶楽部</span>` : ''}
        <span style="display:block;">${label}</span>
      </span>
    </span>
    <div class="topbar-actions">
      <a href="/guide">📖 使い方ガイド</a>
      ${showLogout ? `<form method="POST" action="/logout" onsubmit="return confirm(&#39;ログアウトしますか？&#39;);"><button type="submit">ログアウト</button></form>` : ''}
    </div>
  </div>`;
}

// アプリのアイコンに未読件数の赤丸(バッジ)を出す/消す。Badging APIに対応した端末でのみ動く
// (Android・パソコンのChromeなどは対応、iPhoneのホーム画面アプリは対応が不安定)
function appBadgeScript(count) {
  return `
(function () {
  if (!navigator.setAppBadge) return;
  ${count > 0 ? `navigator.setAppBadge(${Number(count)}).catch(function () {});` : `navigator.clearAppBadge && navigator.clearAppBadge().catch(function () {});`}
})();
`;
}

// ガイド内の1項目(見出し+説明文)
function guideItem(title, body) {
  return `<div class="guide-item"><h4>${title}</h4><p>${body}</p></div>`;
}

// サイトの使い方ガイド。会員には会員向けの案内のみ、管理者には管理者向けの案内も追加で表示する
function guidePage(userRole) {
  const memberItems = [
    guideItem('✅ 毎日のチェック', 'トップページの「トレーニング完了をチェック」ボタンを押すと、その日の実施が記録されます。間違えて押した時は、もう一度押すと取り消せます。'),
    guideItem('🎥 専用トレーニング', '担当のアドバイザーが登録してくれた動画・画像・呼吸法ツールを確認しながら取り組めます。セット数や回数の目安が書かれている場合はその下に表示されます。'),
    guideItem('📅 カレンダー・実施記録', '過去に実施した日をカレンダーで振り返れます。実施した日の記録は日付をタップすると、その日のメモを自由に書き込めます。'),
    guideItem('🏅 バッジ(ランク)', '累計の実施日数に応じて、ビギナーからレジェンドまでバッジが増えていきます。新しいバッジを獲得するとお祝いメッセージが表示されます。'),
    guideItem('メニュー更新🎁', '月の目標回数を3ヶ月連続で達成すると、メニュー更新の特典が受けられます。進み具合はトップページで確認できます。'),
    guideItem('📩 メッセージ', 'アドバイザーに直接メッセージを送れます。やり取りは常に一番新しいものが見える状態で開きます。過去のものは枠内を上にスクロールすると読めます。'),
    guideItem('🏆 ランキング', '今月の実施回数の順位(上位3名)を確認できます。'),
    guideItem('⚙️ 設定', '「設定」を開くと、会員ページに表示する名前(表示名)やログインパスワードを自分で変更できます。'),
    guideItem('🔔 通知を受け取る', 'このページの下の方にある「🔔 通知を受け取る」を押すと、アドバイザーからメッセージが届いた時にスマホへ通知が来るようになります。iPhoneの場合は、先に「ホーム画面に追加」した上で、そのアイコンから開いた状態でボタンを押してください。'),
    guideItem('💬 みんなの掲示板', '会員同士が自由に投稿・交流できる場所です。返信ができるのはアドバイザー(管理者)のみです。'),
  ].join('');

  const adminItems = userRole === 'admin'
    ? [
        guideItem('👤 会員の追加', 'ダッシュボード下部の「会員を追加」から、名前・ユーザー名・初期パスワードを入力して登録します。ユーザー名とパスワードは会員本人に伝えてください。'),
        guideItem('🔐 管理者アカウント', 'ダッシュボード一番下の「管理者アカウント」から、スタッフ用の管理者アカウントを追加・削除できます。メッセージ通知の既読はアカウントごとに別々なので、管理者は1人1つずつ使ってください。自分のパスワードもここから変更できます。'),
        guideItem('📋 会員詳細ページ', '会員一覧の「詳細」から個別ページに移動できます。進捗の確認、専用トレーニングの登録、メッセージのやり取りはすべてここから行います。'),
        guideItem('🎥 専用トレーニングの登録', '会員詳細ページから動画(YouTubeリンクなど)・画像・呼吸法などのHTMLツールを追加できます。▲▼ボタンで表示順を入れ替えたり、「セット数・回数を編集」からメモ(例: 3セット×10回)を追加・修正できます。'),
        guideItem('🎥📷 素材ライブラリ', 'よく使う動画・画像をあらかじめ登録しておける置き場です。会員ごとに毎回アップロードし直さなくても、ライブラリから選んで配布できます。'),
        guideItem('🚫 ランキングから除外', 'スタッフのテスト用アカウントなど、ランキングに表示したくない会員は、会員詳細ページのチェックボックスで除外できます。'),
        guideItem('メニュー更新🎁を渡す', '目標を連続達成した会員には一覧に「メニュー更新🎁を渡す」ボタンが表示されます。実際にメニューを更新したらボタンを押して記録してください。'),
        guideItem('🎉 ランクアップお祝いメッセージ', 'ダッシュボードの「ランクアップ時のお祝いメッセージ」から、バッジ獲得時に表示する一言メッセージをバッジごとに設定できます。'),
        guideItem('📩 メッセージ対応', '会員から届いたメッセージに返信できます。新着があるとダッシュボード上部に通知が表示されます。'),
        guideItem('🔄 更新ボタン', '画面右上の「🔄 更新」を押すと、最新の状態に読み込み直せます。'),
        guideItem('🔔 通知を受け取る', '画面右上の「🔔 通知を受け取る」を押すと、会員からメッセージが届いた時にスマホへ通知が来るようになります。iPhoneの場合は、先に「ホーム画面に追加」した上で、そのアイコンから開いた状態でボタンを押してください(使い方は下の「ホーム画面に追加する方法」を参照)。'),
      ].join('')
    : '';

  return layout({
    title: '使い方ガイド | オンライン運動元気倶楽部',
    topbar: `<div class="topbar"><span class="brand"><a href="${userRole === 'admin' ? '/admin' : '/member'}">&larr; 戻る</a></span>${
      userRole === 'admin' ? '<div class="topbar-actions"><a href="/board">💬 みんなの掲示板</a></div>' : ''
    }</div>`,
    body: `
    <div class="card">
      <h2>📖 使い方ガイド</h2>
      <p style="font-size:0.9rem;color:var(--muted);margin:0;">オンライン運動元気倶楽部の基本的な使い方をまとめています。</p>
    </div>

    <div class="card">
      <h3>🙋 会員のみなさんへ</h3>
      ${memberItems}
    </div>

    ${userRole === 'admin' ? `<div class="card"><h3>🛠 管理者のみなさんへ</h3>${adminItems}</div>` : ''}

    <div class="card">
      <h3>📱 ホーム画面に追加する方法</h3>
      <p style="font-size:0.9rem;color:var(--muted);margin:0 0 12px;">ホーム画面に追加しておくと、アプリのようにアイコンをタップするだけで開けるようになります。</p>
      <div class="guide-item">
        <h4>🍎 iPhone(Safari)の場合</h4>
        <ol style="margin:8px 0 0;padding-left:20px;font-size:0.88rem;color:var(--text);line-height:1.8;">
          <li>Safariでこのサイトを開く</li>
          <li>「共有」ボタン(四角から上に矢印が出ているマーク)をタップ。画面下にある場合と、上のURL欄の右横にある場合があります</li>
          <li>出てきたメニューを下にスクロールして「ホーム画面に追加」をタップ</li>
          <li>右上の「追加」をタップすれば完了です</li>
        </ol>
      </div>
      <div class="guide-item">
        <h4>🤖 Androidの場合</h4>
        <ol style="margin:8px 0 0;padding-left:20px;font-size:0.88rem;color:var(--text);line-height:1.8;">
          <li>Chromeでこのサイトを開く</li>
          <li>右上にある「⋮」(縦に3つ並んだ点)のメニューをタップ</li>
          <li>「ホーム画面に追加」または「アプリをインストール」をタップ</li>
          <li>表示された「追加」または「インストール」をタップすれば完了です</li>
        </ol>
      </div>
    </div>

    <div class="card">
      <h3>🔔 通知を受け取る</h3>
      <p style="font-size:0.9rem;color:var(--muted);margin:0 0 12px;">${
        userRole === 'admin'
          ? '会員からメッセージが届いた時に、スマホへ通知が来るようになります。'
          : 'アドバイザーからメッセージが届いた時に、スマホへ通知が来るようになります。'
      }iPhoneの場合は、上の「ホーム画面に追加する方法」を先に済ませてから、そのアイコンで開いた状態で下のボタンを押してください。</p>
      ${PUSH_ENABLE_BUTTON}
    </div>`,
  });
}

function loginPage(error) {
  return layout({
    title: 'ログイン | オンライン運動元気倶楽部',
    topbar: '',
    body: `
    <div class="login-wrap">
      <div class="card login-card">
        <h1>オンライン運動元気倶楽部</h1>
        ${error ? `<div class="error">${escapeHtml(error)}</div>` : ''}
        <form method="POST" action="/login">
          <div class="form-row">
            <label>ユーザー名</label>
            <input type="text" name="username" required autofocus>
          </div>
          <div class="form-row">
            <label>パスワード</label>
            <input type="password" name="password" required>
          </div>
          <button class="btn primary" style="width:100%;padding:12px;" type="submit">ログイン</button>
        </form>
        <p style="text-align:center;margin-top:16px;font-size:0.9rem;"><a href="/about" style="color:var(--primary);font-weight:600;">はじめての方へ(サービス紹介・お申し込み)</a></p>
      </div>
    </div>`,
  }).replace('<body>', '<body style="display:flex;min-height:100vh;">').replace('<div class="container">', '<div class="container" style="width:100%;display:flex;align-items:center;justify-content:center;">');
}

const WEEKDAY_JA = ['日', '月', '火', '水', '木', '金', '土'];
// カレンダーのヘッダー表示専用(月曜始まり)。formatDateJa等はgetUTCDay()の並び(日曜始まり)のままでよいので別配列にする
const WEEKDAY_HEADER_MON_START = ['月', '火', '水', '木', '金', '土', '日'];

// 月間カレンダー表示(曜日ヘッダー付き、月曜始まり)。gridはstats.monthCalendar()の出力(nullは空白セル)
function gridHtml(grid) {
  const head = WEEKDAY_HEADER_MON_START.map(
    (w, i) => `<div class="day-head ${i === 5 ? 'sat' : ''} ${i === 6 ? 'sun' : ''}">${w}</div>`
  ).join('');
  const cells = grid
    .map((c) => {
      if (!c) return '<div class="day empty"></div>';
      const weekendCls = c.dow === 0 ? 'sun' : c.dow === 6 ? 'sat' : '';
      return `<div class="day ${c.checked ? 'checked' : ''} ${weekendCls}" title="${c.date}"${c.checked ? ` data-date="${c.date}"` : ''}><span class="daynum">${c.day}</span></div>`;
    })
    .join('');
  return `<div class="grid-head">${head}</div><div class="grid">${cells}</div>`;
}

// "2026-08-02" -> "8月2日(日)"
function formatDateJa(dateStr) {
  const d = new Date(dateStr + 'T00:00:00Z');
  const month = d.getUTCMonth() + 1;
  const day = d.getUTCDate();
  const weekday = WEEKDAY_JA[d.getUTCDay()];
  return `${month}月${day}日(${weekday})`;
}

// "2026-08" -> "2026年8月"
function formatMonthJa(mKey) {
  const [y, m] = mKey.split('-').map(Number);
  return `${y}年${m}月`;
}

// カレンダーの前月/翌月ナビゲーション(翌月が無い=今月なら翌月ボタンは無効表示)
function calendarNavHtml(basePath, prevMonthKey, nextMonthKey) {
  const prev = `<a class="btn" href="${basePath}?month=${prevMonthKey}#calendar">&laquo; 前月</a>`;
  const next = nextMonthKey
    ? `<a class="btn" href="${basePath}?month=${nextMonthKey}#calendar">翌月 &raquo;</a>`
    : `<button class="btn" type="button" disabled>翌月 &raquo;</button>`;
  return `<div class="calendar-nav">${prev}${next}</div>`;
}

// カレンダーの下に出すメモ欄と「◯月のメモ」一覧(2026-11-12に「実施日(メモ機能)」カードから統合)
// 実施した日(青いマス)を押すと、その日のメモ欄に切り替わる。editable=trueは本人(マイページ)用で書き込みフォーム付き、
// falseは管理画面用で読むだけ。メモは今までどおり実施日ごとに保存されているものをそのまま使う
function calendarMemoHtml({ grid, checkinRecords, monthKeyForGrid, today, editable = false }) {
  const notes = {};
  (checkinRecords || []).forEach((c) => {
    if (c.note && monthKey(c.date) === monthKeyForGrid) notes[c.date] = c.note;
  });
  const checkedDates = grid.filter((c) => c && c.checked).map((c) => c.date);
  const monthLabel = `${Number(monthKeyForGrid.slice(5))}月`;
  if (!checkedDates.length) {
    return `<p class="memo-none">${monthLabel}はまだ実施した日がありません。</p>`;
  }
  const defaultDate = checkedDates.includes(today) ? today : checkedDates[checkedDates.length - 1];
  const note = notes[defaultDate] || '';
  const panelBody = editable
    ? `<form method="POST" action="/member/checkins/${defaultDate}/note" data-memo-form>
          <textarea name="note" rows="3" maxlength="300" placeholder="例: 今日は体が軽かった、肩まわりが少し張っている、呼吸が深くできて気持ちよかった など">${escapeHtml(note)}</textarea>
          <button class="btn" type="submit">保存</button><span class="memo-saved" data-memo-saved>保存しました</span>
        </form>`
    : `<div class="memo-text ${note ? '' : 'empty'}" data-memo-text>${note ? escapeHtml(note) : 'メモはありません'}</div>`;
  const listItems = Object.keys(notes)
    .sort((a, b) => b.localeCompare(a))
    .map((d) => `<li><b>${formatDateJa(d)}</b>${escapeHtml(notes[d])}</li>`)
    .join('');
  // 管理画面(editable=false)は下の「◯月のメモ」一覧で全部読めるので、日付ごとのメモ欄は出さない
  const panelHtml = editable
    ? `<div class="memo-panel" data-memo-panel data-default="${defaultDate}" data-notes="${escapeHtml(JSON.stringify(notes))}">
      <div class="memo-date"><span data-memo-date>${formatDateJa(defaultDate)}</span><small>実施済み ✓</small></div>
      ${panelBody}
    </div>`
    : '';
  return `
    ${panelHtml}
    <div class="memo-list">
      <h4>${monthLabel}のメモ</h4>
      ${listItems ? `<ul>${listItems}</ul>` : `<p class="memo-none">${monthLabel}のメモはまだありません。</p>`}
    </div>
    <script>
    (function () {
      var panel = document.querySelector('[data-memo-panel]');
      if (!panel) return;
      var notes = JSON.parse(panel.getAttribute('data-notes') || '{}');
      var W = ['日', '月', '火', '水', '木', '金', '土'];
      function label(d) { var t = new Date(d + 'T00:00:00Z'); return (t.getUTCMonth() + 1) + '月' + t.getUTCDate() + '日(' + W[t.getUTCDay()] + ')'; }
      function select(date) {
        var cell = document.querySelector('#calendar .grid .day.checked[data-date="' + date + '"]');
        if (!cell) return false;
        document.querySelectorAll('#calendar .grid .day.selected').forEach(function (c) { c.classList.remove('selected'); });
        cell.classList.add('selected');
        panel.querySelector('[data-memo-date]').textContent = label(date);
        var form = panel.querySelector('[data-memo-form]');
        if (form) { form.action = '/member/checkins/' + date + '/note'; form.querySelector('textarea').value = notes[date] || ''; }
        var text = panel.querySelector('[data-memo-text]');
        if (text) { text.textContent = notes[date] || 'メモはありません'; text.classList.toggle('empty', !notes[date]); }
        var saved = panel.querySelector('[data-memo-saved]');
        if (saved) saved.style.display = 'none';
        return true;
      }
      var grid = document.querySelector('#calendar .grid');
      if (grid) grid.addEventListener('click', function (e) {
        var c = e.target.closest('.day.checked');
        if (c) select(c.getAttribute('data-date'));
      });
      var m = location.search.match(/[?&]day=(\d{4}-\d{2}-\d{2})/);
      if (m && select(m[1])) {
        var saved = panel.querySelector('[data-memo-saved]');
        if (saved) saved.style.display = 'inline';
      } else {
        select(panel.getAttribute('data-default'));
      }
    })();
    </script>`;
}

// カレンダーの上に出す使い方の案内(実施した日があるときだけ)
function calendarHintHtml(grid, editable) {
  if (!grid.some((c) => c && c.checked)) return '';
  return `<div class="cal-hint"><span aria-hidden="true">👆</span><span><b>青い日(実施した日)</b>を押すと、その日のメモを${editable ? '書けます✏️' : '見られます'}</span></div>`;
}

// 実施した日を新しい順に一覧表示する(「何月何日にできたか」がひと目で分かるように)
// checkinRecords: [{date, note}, ...]。editable=trueだと各行にメモの追加・編集フォームを出す(本人のみ)
// 実施した日の一覧を月ごとにグループ化し、それぞれ折りたたみ表示にする(直近の月だけ開いた状態)
function historyListHtml(checkinRecords, { editable = false } = {}) {
  if (!checkinRecords.length) {
    return '<p style="font-size:0.85rem;color:var(--muted);margin:0;">まだ記録がありません</p>';
  }
  const sortedDesc = [...checkinRecords].sort((a, b) => b.date.localeCompare(a.date));
  const groups = [];
  const groupByMonth = new Map();
  sortedDesc.forEach((c) => {
    const mKey = monthKey(c.date);
    let group = groupByMonth.get(mKey);
    if (!group) {
      group = { month: mKey, records: [] };
      groupByMonth.set(mKey, group);
      groups.push(group);
    }
    group.records.push(c);
  });

  const dayItemHtml = (c) => {
    const note = c.note || '';
    if (editable) {
      return `
      <li>
        <details class="history-item">
          <summary class="history-date">
            <span>${formatDateJa(c.date)}</span>
            ${note ? `<span class="history-note-preview">${escapeHtml(note)}</span>` : ''}
          </summary>
          <form method="POST" action="/member/checkins/${c.date}/note" class="inline-form" style="margin-top:8px;">
            <div class="form-row">
              <textarea name="note" rows="2" maxlength="300" placeholder="例: 今日は体が軽かった、肩まわりが少し張っている、呼吸が深くできて気持ちよかった など">${escapeHtml(note)}</textarea>
            </div>
            <button class="btn" type="submit">保存</button>
          </form>
        </details>
      </li>`;
    }
    return `
    <li>
      <div class="history-row">
        <span>${formatDateJa(c.date)}</span>
        ${note ? `<div class="history-note">${escapeHtml(note)}</div>` : ''}
      </div>
    </li>`;
  };

  return groups
    .map(
      (g, i) => `
    <details class="lib-category-group" ${i === 0 ? 'open' : ''}>
      <summary class="lib-category-heading">${formatMonthJa(g.month)} <span style="font-weight:400;opacity:0.85;">(${g.records.length}回)</span></summary>
      <ul class="history-list">${g.records.map(dayItemHtml).join('')}</ul>
    </details>`
    )
    .join('');
}

// 獲得ランクのログ("いつ達成したか"の一覧、新しい順)
function badgeLogHtml(badgeLog) {
  if (!badgeLog.length) {
    return '<p style="font-size:0.85rem;color:var(--muted);margin:0;">まだ獲得したランクはありません</p>';
  }
  const sorted = [...badgeLog].sort((a, b) => b.unlockedDate.localeCompare(a.unlockedDate));
  const items = sorted
    .map(
      (b) =>
        `<li>${b.icon} <strong>${escapeHtml(b.label)}</strong> にランクアップ! <span style="color:var(--muted);">(${formatDateJa(b.unlockedDate)})</span></li>`
    )
    .join('');
  return `<ul class="history-list">${items}</ul>`;
}

// 管理者⇔会員のメッセージスレッド
// viewerRole: このページを見ている人の役割('admin'|'member')。自分が送信したメッセージにだけ削除ボタンを出す
// deleteBasePath: 削除フォームの送信先のベースパス(末尾に "/{メッセージID}/delete" を付けて使う)
// pollUrl を渡すと、その件数を定期的に確認して新着があれば自動で再読み込みする
// (プッシュ通知のpostMessageが届かない端末でも確実に更新するためのフォールバック)
function messageThreadHtml(messages, { viewerRole, deleteBasePath, pollUrl } = {}) {
  const pollAttrs = pollUrl ? ` data-poll-url="${escapeHtml(pollUrl)}" data-count="${messages.length}"` : '';
  if (!messages.length) {
    return `<div class="msg-thread"${pollAttrs}></div><p style="font-size:0.85rem;color:var(--muted);margin:0 0 12px;">まだメッセージはありません</p>`;
  }
  const items = messages
    .map(
      (m) => `
      <div class="msg-bubble ${m.senderRole === 'admin' ? 'from-admin' : 'from-member'}">
        <div class="msg-meta">
          <span>${escapeHtml(viewerRole === 'member' && m.senderRole === 'admin' ? 'アドバイザー' : m.senderName)} ・ ${escapeHtml(m.createdAt)}</span>
          ${
            viewerRole && deleteBasePath && m.senderRole === viewerRole
              ? `<form method="POST" action="${deleteBasePath}/${m.id}/delete" style="display:inline;" onsubmit="return confirm('このメッセージを削除しますか？');">
                  <button class="btn danger" type="submit" style="padding:0 6px;font-size:0.68rem;margin-left:6px;">削除</button>
                </form>`
              : ''
          }
        </div>
        <div class="msg-body">${escapeHtml(m.body)}</div>
      </div>`
    )
    .join('');
  return `<div class="msg-thread"${pollAttrs}>${items}</div>`;
}

function badgeRowHtml(badges) {
  return `<div class="badge-row">${badges
    .map(
      (b) => `
      <div class="badge-item ${b.achieved ? 'unlocked' : ''}" title="${escapeHtml(b.label)}(${b.days}日)">
        <span class="icon">${b.icon}</span>
        <span class="label">${escapeHtml(b.label)}<br>${b.days}日</span>
      </div>`
    )
    .join('')}</div>`;
}

// linkToAdmin: 管理画面から呼ぶ時にtrueにすると、名前を押して会員の詳細ページに飛べるようにする
function leaderboardHtml(ranked, currentUserId, limit = 3, linkToAdmin = false) {
  const top = ranked.slice(0, limit);
  const meInTop = top.some((r) => r.id === currentUserId);
  const me = ranked.find((r) => r.id === currentUserId);
  const nameHtml = (r, extra = '') =>
    linkToAdmin
      ? `<a href="/admin/member/${r.id}" style="color:inherit;text-decoration:none;">${escapeHtml(r.name)}${extra}</a>`
      : `${escapeHtml(r.name)}${extra}`;
  const rows = top
    .map(
      (r) => `
      <li class="rank-${r.rank} ${r.id === currentUserId ? 'me' : ''}">
        <span class="rank">${r.rank}</span>
        <span class="name">${nameHtml(r, r.id === currentUserId ? ' (あなた)' : '')}</span>
        <span class="count">${r.count}回</span>
      </li>`
    )
    .join('');
  const meRow =
    !meInTop && me
      ? `<li class="me" style="border-top:2px dashed var(--border);margin-top:4px;">
          <span class="rank">${me.rank}</span>
          <span class="name">${nameHtml(me, ' (あなた)')}</span>
          <span class="count">${me.count}回</span>
        </li>`
      : '';
  return `<ul class="leaderboard">${rows}${meRow}</ul>`;
}

// 紙吹雪を降らせる、外部ライブラリ不要のお祝い演出
// gold=trueだと特典獲得用の豪華な配色・多めの量になる
function confettiScript(gold = false) {
  const colors = gold
    ? ['#ffd700', '#ffb703', '#f4a261', '#e9c46a', '#fff3b0']
    : ['#3b82f6', '#1d4ed8', '#ffb703', '#f4a261', '#e76f51', '#8ecae6'];
  const count = gold ? 80 : 40;
  return `
    (function() {
      const colors = ${JSON.stringify(colors)};
      for (let i = 0; i < ${count}; i++) {
        const piece = document.createElement('div');
        piece.className = 'confetti-piece';
        piece.style.left = Math.random() * 100 + 'vw';
        piece.style.background = colors[Math.floor(Math.random() * colors.length)];
        piece.style.animationDuration = (2 + Math.random() * 1.5) + 's';
        piece.style.animationDelay = (Math.random() * ${gold ? '0.8' : '0.4'}) + 's';
        document.body.appendChild(piece);
        setTimeout(() => piece.remove(), 4000);
      }
    })();
  `;
}

function monthlyProgressHtml({ monthCount, monthGoal, monthlyStreak, rewardMonths }) {
  const achieved = monthCount >= monthGoal;
  const monthsToNextReward = achieved ? rewardMonths - (monthlyStreak % rewardMonths || rewardMonths) : null;
  // 目標回数ぶんの丸を並べ、実施した回数だけ✓を入れる(紹介ページのイラストと同じ見た目)
  const stamps = Array.from({ length: monthGoal }, (_, i) =>
    i < monthCount ? '<span class="on">✓</span>' : '<span></span>').join('');
  return `
    <div class="goal-stamps" style="grid-template-columns:repeat(${monthGoal},1fr);">${stamps}</div>
    <div class="goal-meta"><span>${monthCount} / ${monthGoal}回</span><b>${achieved ? '達成! 🎉' : `あと${monthGoal - monthCount}回!`}</b></div>
    ${
      achieved
        ? `<p class="goal-note">${
            monthsToNextReward === 0
              ? '今月で目標達成! 3ヶ月継続のメニュー更新🎁ラインに到達しました 🎉'
              : `今月の目標は達成済みです。あと${monthsToNextReward}ヶ月継続でメニュー更新🎁がもらえます。`
          }</p>`
        : ''
    }`;
}

// 月間目標をrewardMonths連続で達成すると「メニュー更新」の対象になる、という進捗をスタンプカード風に見せる
// (達成した月にはハンコ(✓)が押され、間の線もつながって進み具合がひと目で分かる)
// showMessage: 会員向けの語りかけ文言(「あと◯ヶ月で...」等)を表示するか。
// 管理画面ではスタンプ(進捗)だけ見せたいのでfalseにする
function menuUpdateCardHtml({ monthlyStreak, rewardMonths, showMessage = true }) {
  const cyclePos = monthlyStreak % rewardMonths;
  const completed = cyclePos === 0 && monthlyStreak > 0 ? rewardMonths : cyclePos;
  const remaining = rewardMonths - completed;

  const circleParts = [];
  const labelParts = [];
  for (let i = 0; i < rewardMonths; i++) {
    const filled = i < completed;
    circleParts.push(`<div class="stampA ${filled ? 'filled' : ''}">${filled ? '✓' : i + 1}</div>`);
    labelParts.push(`<div class="stampA-label ${filled ? 'done' : ''}">${i + 1}ヶ月目</div>`);
    if (i < rewardMonths - 1) {
      const lineFilled = i + 1 < completed;
      circleParts.push(`<div class="stampA-line ${lineFilled ? 'filled' : ''}"></div>`);
      labelParts.push('<div class="stampA-spacer"></div>');
    }
  }

  const achieved = completed >= rewardMonths;
  const message = achieved
    ? `🎉 ${rewardMonths}ヶ月連続で目標を達成しました!メニュー更新のチャンスです。アドバイザーにご相談ください。`
    : `あと${remaining}ヶ月連続で目標を達成すると、メニュー更新のチャンスです!`;

  return `
    <div class="stampA-row">${circleParts.join('')}</div>
    <div class="stampA-labels">${labelParts.join('')}</div>${
      showMessage
        ? `
    <p class="stamp-msg ${achieved ? 'celebrate' : ''}">${message}</p>
    <p style="font-size:0.8rem;color:var(--muted);margin:8px 0 0;">月${MONTHLY_GOAL}回の実施を${rewardMonths}ヶ月連続で達成すると、メニュー更新1回の対象になります。以降も継続すれば${rewardMonths}ヶ月ごとに繰り返し対象になります。</p>`
        : ''
    }`;
}

function memberPage({
  userName,
  today,
  checkedToday,
  streak,
  totalDays,
  weekCount,
  grid,
  monthKeyForGrid,
  prevMonthKey,
  nextMonthKey,
  calendarBasePath,
  weekly,
  monthCount,
  monthGoal,
  monthlyStreak,
  rewardMonths,
  badges,
  nextBadge,
  ranked,
  userId,
  celebrate,
  milestoneBadge,
  rewardCelebrate,
  checkinDates,
  checkinRecords,
  badgeLog,
  messages,
  media,
  hasUnreadMessages,
  hasPushSubscription = false,
  rankUpMessages = {},
}) {
  const script = `
    ${celebrate ? confettiScript(rewardCelebrate) : ''}`;

  // ランクアップ時のメッセージ: 基本の文言は固定、バッジごとに管理画面で入力した一言があれば下に追加表示する
  const rankUpMessageTemplate = milestoneBadge ? rankUpMessages[milestoneBadge.days] || '' : '';
  const milestoneMessageHtml = milestoneBadge
    ? `${milestoneBadge.icon} バッジ「${escapeHtml(milestoneBadge.label)}」を獲得しました!<div class="sub">累計${milestoneBadge.days}日達成です、この調子!${
        rankUpMessageTemplate ? `<br>${escapeHtml(rankUpMessageTemplate)}` : ''
      }</div>`
    : '';

  const celebrateBanner = celebrate
    ? `<div class="celebrate-banner ${rewardCelebrate ? 'reward' : ''}">
        ${
          rewardCelebrate
            ? `メニュー更新🎁ゲット!<div class="sub">月${MONTHLY_GOAL}回を${REWARD_MONTHS}ヶ月連続で達成しました。管理者に伝えてメニュー更新🎁を受け取ってください!</div>`
            : milestoneBadge
            ? milestoneMessageHtml
            : `🎉 今日もチェック完了!<div class="sub">連続${streak}日目、いい調子です</div>`
        }
      </div>`
    : '';

  const unreadBanner = hasUnreadMessages
    ? `<a href="#messages" class="notice-banner" id="unread-banner">📩 アドバイザーから新着メッセージがあります</a>`
    : '';

  // まだ通知(プッシュ通知)をONにしていない会員には、目立つ場所で案内する
  // (使い方ガイドの奥にボタンがあるだけだと気づかれにくいため)
  const pushPromptBanner = !hasPushSubscription
    ? `<div class="card" style="background:#eaf2fd;border-color:var(--primary-light);">
        <h3 style="margin:0 0 6px;">🔔 通知をONにしませんか？</h3>
        <p style="font-size:0.85rem;color:var(--muted);margin:0 0 12px;">アドバイザーからメッセージが届いた時に、スマホへすぐお知らせが届くようになります。iPhoneの場合は、先に「ホーム画面に追加」してから下のボタンを押してください。</p>
        ${PUSH_ENABLE_BUTTON}
      </div>`
    : '';

  return layout({
    title: 'マイページ | オンライン運動元気倶楽部',
    topbar: topbar(`${escapeHtml(userName)} さん`, false, true),
    script,
    // 未読がある間はアイコンの赤丸も残し、メッセージ欄を見た時に消す
    extraScript:
      PULL_TO_REFRESH_SCRIPT +
      appBadgeScript(hasUnreadMessages ? 1 : 0) +
      (hasUnreadMessages && messages.length ? messageReadScript(messages[messages.length - 1].id, '/member/messages/read') : ''),
    body: `
    ${unreadBanner}
    ${celebrateBanner}
    ${pushPromptBanner}

    <div class="card" id="video">
      <h3>${escapeHtml(userName)}さんの専用トレーニング</h3>
      ${mediaListHtml(media)}
    </div>

    <div class="card">
      <h3>バッジコレクション</h3>
      ${badgeRowHtml(badges)}
      <p style="font-size:0.85rem;color:var(--muted);margin:10px 0 0;">
        ${nextBadge ? `次のバッジ「${nextBadge.icon} ${escapeHtml(nextBadge.label)}」まであと累計${nextBadge.days - totalDays}日` : 'すべてのバッジを獲得しました!すごい継続力です 👑'}
      </p>
      <details class="lib-category-group" style="margin-top:14px;">
        <summary class="lib-category-heading">🎖 ランクアップ履歴</summary>
        ${badgeLogHtml(badgeLog)}
      </details>
    </div>

    <div class="card">
      <h2>今日のトレーニング <span style="white-space:nowrap;">${formatDateJa(today)}</span></h2>
      <form method="POST" action="/member/checkin">
        <button class="checkin-btn ${checkedToday ? 'checked' : ''}" type="submit">
          ${checkedToday ? '✓ 完了しました(取り消す)' : 'トレーニング完了をチェック'}
        </button>
      </form>
    </div>

    <div class="card">
      <h3>今月の目標🏋️(月${monthGoal}回)</h3>
      ${monthlyProgressHtml({ monthCount, monthGoal, monthlyStreak, rewardMonths })}
    </div>

    <div class="card">
      <h3>メニュー更新🎁</h3>
      ${menuUpdateCardHtml({ monthlyStreak, rewardMonths })}
    </div>

    <div class="card memo-edit" id="calendar">
      <h3>${formatMonthJa(monthKeyForGrid)}の実施日カレンダー・メモ</h3>
      <div class="stat-row">
        <div class="stat-box"><div class="num">${grid.filter((c) => c && c.checked).length}回</div><div class="label">${Number(monthKeyForGrid.slice(5))}月の実施回数</div></div>
        <div class="stat-box"><div class="num">${weekCount}/7</div><div class="label">今週の実施回数</div></div>
      </div>
      ${calendarNavHtml(calendarBasePath, prevMonthKey, nextMonthKey)}
      ${gridHtml(grid)}
      ${calendarHintHtml(grid, true)}
      ${calendarMemoHtml({ grid, checkinRecords, monthKeyForGrid, today, editable: true })}
    </div>

    <div class="card" id="messages">
      <h3>📩 アドバイザーとのメッセージ</h3>
      ${messageThreadHtml(messages, { viewerRole: 'member', deleteBasePath: '/member/messages', pollUrl: '/member/messages/count' })}
      <form method="POST" action="/member/messages" class="inline-form">
        <div class="form-row">
          <label>アドバイザーにメッセージを送る</label>
          <textarea name="body" maxlength="500" rows="2" required></textarea>
        </div>
        <button class="btn primary" type="submit">送信</button>
      </form>
    </div>

    <div class="card">
      <h3>🏆 今月のランキング(上位3名掲載)</h3>
      ${leaderboardHtml(ranked, userId)}
    </div>

    <div class="card">
      <div style="display:flex;align-items:center;justify-content:space-between;gap:12px;">
        <details class="settings-collapse">
          <summary class="btn">設定</summary>
          <div class="settings-collapse-menu">
            <form method="POST" action="/member/display-name" class="inline-form" style="margin:0;">
              <div class="form-row">
                <label>表示名</label>
                <input type="text" name="displayName" maxlength="20" value="${escapeHtml(userName)}" required>
              </div>
              <button class="btn" type="submit">表示名を保存</button>
            </form>
            <a class="btn" href="/member/password">パスワード変更</a>
            <form method="POST" action="/logout" onsubmit="return confirm(&#39;ログアウトしますか？&#39;);"><button class="btn" type="submit">ログアウト</button></form>
          </div>
        </details>
        <a href="/board" style="font-size:1rem;color:var(--primary);text-decoration:none;white-space:nowrap;">💬 みんなの掲示板</a>
      </div>
    </div>`,
  });
}

function memberPasswordPage({ userName, error, message }) {
  return layout({
    title: 'パスワード変更 | オンライン運動元気倶楽部',
    topbar: `<div class="topbar"><span class="brand"><a href="/member">&larr; 戻る</a></span><div class="topbar-actions"><a href="/guide">📖 使い方ガイド</a><form method="POST" action="/logout" onsubmit="return confirm(&#39;ログアウトしますか？&#39;);"><button type="submit">ログアウト</button></form></div></div>`,
    body: `
    ${error ? `<div class="error">${escapeHtml(error)}</div>` : ''}
    <div class="card">
      <h2>🔑 パスワード変更</h2>
      ${message ? `<p style="font-size:0.85rem;color:var(--primary);margin:0 0 12px;">${escapeHtml(message)}</p>` : ''}
      <form method="POST" action="/member/password" class="inline-form">
        <div class="form-row">
          <label>新しいパスワード(4文字以上)</label>
          <input type="password" name="newPassword" minlength="4" required>
        </div>
        <button class="btn primary" type="submit">変更する</button>
      </form>
    </div>
    ${BOARD_LINK_FOOTER}`,
  });
}

// メニュー更新🎁の対象者がいるとき、管理画面のトップに出すお知らせ(アドバイザーがメニュー更新に気づけるように)
function rewardNoticeHtml(pendingMembers) {
  if (!pendingMembers.length) return '';
  const names = pendingMembers
    .map((m) => `<a href="/admin/member/${m.id}#reward">${escapeHtml(m.name)}さん</a>`)
    .join('、');
  return `<div class="reward-notice"><b>🎁 メニュー更新の対象者がいます：${names}</b><span>メニューを更新したら「メニュー更新🎁を渡す」を押してください。</span></div>`;
}

// 管理者ダッシュボードの一番上に出す「新着メッセージ」の帯
function adminUnreadBannerHtml(unreadMembers) {
  if (!unreadMembers.length) return '';
  return `<a href="/admin/member/${unreadMembers[0].id}#messages" class="notice-banner">📩 新着メッセージ: ${unreadMembers
    .map((m) => escapeHtml(m.name))
    .join('、')}さん</a>`;
}

function adminPage({ members, ranked, error, message, unreadMembers = [], rankUpMessages = {}, backups = [], pushEnabledMemberIds = new Set(), admins = [], currentUserId = null }) {
  // 会員一覧の名前の横にも、新着メッセージがある会員には📩マークを出す(上のバナーだけだと見落としやすいため)
  const unreadMemberIds = new Set(unreadMembers.map((m) => m.id));
  const membersWithoutPush = members.filter((m) => !pushEnabledMemberIds.has(m.id));
  const rows = members
    .map(
      (m) => `
    <tr>
      <td style="white-space:nowrap;">${m.badgeIcon ? `<span title="${escapeHtml(m.badgeLabel)}">${m.badgeIcon}</span> ` : ''}<a href="/admin/member/${m.id}">${escapeHtml(m.name)}</a><a href="/admin/member/${m.id}#messages" data-unread-mark="${m.id}" title="新着メッセージがあります" style="text-decoration:none;"${unreadMemberIds.has(m.id) ? '' : ' hidden'}> 📩</a></td>
      <td><span class="badge ${m.weekCount >= 3 ? 'good' : 'warn'}">${m.weekCount}/7</span></td>
      <td><span class="badge ${m.monthCount >= m.monthGoal ? 'good' : 'warn'}">${m.monthCount}/${m.monthGoal}</span></td>
      <td>${m.monthlyStreak}ヶ月</td>
      <td>${m.streak}日</td>
      <td>${m.total}回</td>
      <td style="white-space:nowrap;">${m.lastDate || '未実施'}</td>
      <td style="white-space:nowrap;">${m.menuUpdated || '<span style="color:var(--muted);">なし</span>'}</td>
      <td style="text-align:center;">
        ${
          m.rewardsPending > 0
            ? `<form method="POST" action="/admin/members/${m.id}/reward" onsubmit="return confirm('${escapeHtml(m.name)}さんにメニュー更新🎁を渡しましたか?');">
                <button class="btn primary" type="submit" title="メニュー更新🎁を渡す(残り${m.rewardsPending}回)" style="white-space:nowrap;padding:4px 8px;">🎁渡す${m.rewardsPending > 1 ? '×' + m.rewardsPending : ''}</button>
               </form>`
            : `<span title="渡し済みの回数">${m.rewardsGiven}回</span>`
        }
      </td>
      <td style="white-space:nowrap;">
        ${
          pushEnabledMemberIds.has(m.id)
            ? '<span class="badge good">🔔 ON</span>'
            : '<span class="badge warn">🔕 未設定</span>'
        }
      </td>
      <td><a class="btn" href="/admin/member/${m.id}" style="white-space:nowrap;">詳細</a></td>
    </tr>`
    )
    .join('');

  return layout({
    title: '管理者ダッシュボード | オンライン運動元気倶楽部',
    topbar: adminTopbar('管理者ダッシュボード'),
    extraScript: appBadgeScript(unreadMembers.length) + ADMIN_UNREAD_POLL_SCRIPT,
    body: `
    <div id="unread-notice" data-ids="${unreadMembers.map((m) => m.id).join(',')}">${adminUnreadBannerHtml(unreadMembers)}</div>
    ${rewardNoticeHtml(members.filter((m) => m.rewardsPending > 0))}
    ${error ? `<div class="error">${escapeHtml(error)}</div>` : ''}
    ${message ? `<div class="message">${escapeHtml(message)}</div>` : ''}

    <div class="card">
      <h3>会員を追加</h3>
      <form method="POST" action="/admin/members" class="inline-form">
        <div class="form-row"><label>名前</label><input type="text" name="name" required></div>
        <div class="form-row"><label>ユーザー名</label><input type="text" name="username" required></div>
        <div class="form-row"><label>初期パスワード</label><input type="text" name="password" required minlength="4"></div>
        <button class="btn primary" type="submit">追加</button>
      </form>
    </div>

    <div class="card">
      <h3>🏆 今月のランキング</h3>
      ${ranked.length ? leaderboardHtml(ranked, null, ranked.length, true) : '<p style="font-size:0.85rem;color:var(--muted);margin:0;">まだデータがありません</p>'}
    </div>

    ${
      membersWithoutPush.length
        ? `<div class="card">
            <h3>🔕 通知が未設定の会員</h3>
            <p style="font-size:0.85rem;color:var(--muted);margin:0 0 10px;">下の会員はまだ通知(プッシュ通知)をONにしていません。通知はご本人のスマホでしか設定できないため、会った時や連絡のついでに「使い方ガイドの🔔ボタン」を押すよう案内してあげてください。</p>
            <p style="margin:0;">${membersWithoutPush
              .map((m) => `<a href="/admin/member/${m.id}" style="display:inline-block;margin:0 10px 6px 0;">${escapeHtml(m.name)}さん</a>`)
              .join('')}</p>
          </div>`
        : ''
    }

    <div class="card">
      <h2>会員の進捗</h2>
      <div class="table-wrap">
        <table>
          <thead><tr><th style="white-space:nowrap;">名前</th><th>今週</th><th>今月</th><th>目標達成月数</th><th>連続日数</th><th>累計</th><th>最終実施日</th><th>メニュー更新日</th><th style="text-align:center;">メニュー<br>更新🎁</th><th>通知</th><th></th></tr></thead>
          <tbody style="white-space:nowrap;">
            ${rows || `<tr><td colspan="11">まだ会員が登録されていません</td></tr>`}
          </tbody>
        </table>
      </div>
      <p style="font-size:0.8rem;color:var(--muted);margin-top:8px;">メニュー更新🎁のルール: 月${MONTHLY_GOAL}回の実施を${REWARD_MONTHS}ヶ月連続で達成するとメニュー更新🎁1回。以降も継続すれば${REWARD_MONTHS}ヶ月ごとに繰り返し獲得できます。</p>
    </div>

    <div class="card">
      <a class="btn" href="/admin/library">🎥📷 素材ライブラリを管理</a>
    </div>

    <div class="card">
      <h3>🎉 ランクアップ時のお祝いメッセージ</h3>
      <p style="font-size:0.85rem;color:var(--muted);margin:0 0 12px;">
        会員がバッジ(ランク)を新しく獲得した時のお祝い画面に、バッジごとに一言メッセージを追加できます。ここに入力した言葉がそのまま追加で表示されます(空欄ならそのバッジには追加なし)。
      </p>
      <form method="POST" action="/admin/settings/rank-up-message" class="inline-form">
        ${STREAK_BADGES.map(
          (b) => `
        <div class="form-row">
          <label>${b.icon} ${escapeHtml(b.label)}(${b.days}日)</label>
          <input type="text" name="rankUpMessage_${b.days}" maxlength="100" value="${escapeHtml(rankUpMessages[b.days] || '')}" placeholder="例: よく頑張りました!この調子で続けましょう">
        </div>`
        ).join('')}
        <button class="btn primary" type="submit">保存</button>
      </form>
    </div>

    ${adminAccountsCardHtml(admins, currentUserId)}`,
  });
}

// 管理者アカウントの一覧・追加・削除と、自分のパスワード変更(管理者ダッシュボードの一番下)
// 通知の既読はアカウントごとに管理しているので、管理者は1人1アカウントずつ使ってもらう
function adminAccountsCardHtml(admins, currentUserId) {
  const rows = admins
    .map((a) => {
      const isMe = a.id === currentUserId;
      const action = isMe
        ? '<span class="badge good">ログイン中のあなた</span>'
        : admins.length > 1
        ? `<form method="POST" action="/admin/admins/${a.id}/delete" onsubmit="return confirm(&#39;管理者「${escapeHtml(a.name)}」を削除しますか？この人は管理画面にログインできなくなります。&#39;);" style="margin:0;"><button class="btn danger" type="submit">削除</button></form>`
        : '';
      return `<tr><td>${escapeHtml(a.name)}</td><td>${escapeHtml(a.username)}</td><td>${action}</td></tr>`;
    })
    .join('');
  return `
    <div class="card" id="admins">
      <h3>👤 管理者アカウント</h3>
      <p style="font-size:0.85rem;color:var(--muted);margin:0 0 12px;">
        管理画面にログインできるアカウントです。メッセージ通知の既読はアカウントごとに別々なので、管理者は1人1つずつアカウントを使ってください。
      </p>
      <div class="table-wrap">
        <table>
          <thead><tr><th>名前</th><th>ユーザー名</th><th></th></tr></thead>
          <tbody>${rows}</tbody>
        </table>
      </div>
      <details style="margin-top:14px;">
        <summary style="cursor:pointer;color:var(--primary);font-weight:600;">＋ 管理者を追加</summary>
        <form method="POST" action="/admin/admins" class="inline-form" style="margin-top:10px;">
          <div class="form-row"><label>名前</label><input type="text" name="name" required maxlength="40" placeholder="例: 山田 花子"></div>
          <div class="form-row"><label>ユーザー名(ログイン用)</label><input type="text" name="username" required maxlength="40" autocomplete="off"></div>
          <div class="form-row"><label>初期パスワード(4文字以上)</label><input type="text" name="password" required minlength="4" autocomplete="off"></div>
          <button class="btn primary" type="submit">管理者を追加</button>
        </form>
        <p style="font-size:0.8rem;color:var(--muted);margin:8px 0 0;">追加した人には、ユーザー名と初期パスワードを伝えてください。ログイン後、下の「自分のパスワードを変更」から変えてもらえます。</p>
      </details>
      <details style="margin-top:12px;">
        <summary style="cursor:pointer;color:var(--primary);font-weight:600;">🔑 自分のパスワードを変更</summary>
        <form method="POST" action="/admin/password" class="inline-form" style="margin-top:10px;">
          <div class="form-row"><label>現在のパスワード</label><input type="password" name="currentPassword" required autocomplete="current-password"></div>
          <div class="form-row"><label>新しいパスワード(4文字以上)</label><input type="password" name="newPassword" required minlength="4" autocomplete="new-password"></div>
          <button class="btn primary" type="submit">変更する</button>
        </form>
      </details>
    </div>`;
}

function adminMemberPage({ member, noteSaved = false, streak, weekCount, total, grid, monthKeyForGrid, prevMonthKey, nextMonthKey, calendarBasePath, weekly, monthCount, monthlyStreak, monthlySeries, rewardsEarned, rewardsGiven, rewardsPending, badges, checkinDates, checkinRecords, badgeLog, messages, media, library, categories, videoError, hadUnreadMessages }) {
  const script = `
    const monthlySeries = ${JSON.stringify(monthlySeries)};
    new Chart(document.getElementById('monthlyChart'), {
      type: 'bar',
      data: {
        labels: monthlySeries.map(m => m.month),
        datasets: [{
          label: '月の実施回数',
          data: monthlySeries.map(m => m.count),
          backgroundColor: monthlySeries.map(m => m.achieved ? '#1d4ed8' : '#bfdbfe'),
        }]
      },
      options: { scales: { y: { beginAtZero: true, ticks: { stepSize: 2 } } }, plugins: { legend: { display: false } } }
    });`;

  return layout({
    title: `${escapeHtml(member.name)} の詳細 | オンライン運動元気倶楽部`,
    topbar: adminTopbar('管理者ダッシュボード', '/admin'),
    script,
    extraScript:
      MEDIA_REORDER_SCRIPT +
      MULTI_CONFIRM_SCRIPT +
      (hadUnreadMessages && messages.length ? messageReadScript(messages[messages.length - 1].id, `/admin/members/${member.id}/messages/read`) : ''),
    body: `
    ${hadUnreadMessages ? `<a href="#messages" class="notice-banner" id="unread-banner">📩 ${escapeHtml(member.name)}さんから新着メッセージがあります</a>` : ''}
    ${
      rewardsPending > 0
        ? `<a href="#reward" class="reward-notice"><b>🎁 この会員はメニュー更新の対象です</b><span>新しいメニューを作って会員ページに届けたら、「メニュー更新🎁を渡す」ボタンを押してください。</span></a>`
        : ''
    }
    <div class="card" id="calendar">
      <h2>${escapeHtml(member.name)} さんの進捗</h2>
      <div class="stat-row">
        <div class="stat-box"><div class="num">${grid.filter((c) => c && c.checked).length}回</div><div class="label">${Number(monthKeyForGrid.slice(5))}月の実施回数</div></div>
        <div class="stat-box"><div class="num">${weekCount}/7</div><div class="label">今週</div></div>
        <div class="stat-box"><div class="num">${total}</div><div class="label">累計実施回数</div></div>
      </div>
      <h3>${formatMonthJa(monthKeyForGrid)}の実施日カレンダー・メモ</h3>
      <div class="calendar-compact">
        ${calendarNavHtml(calendarBasePath, prevMonthKey, nextMonthKey)}
        ${gridHtml(grid)}
        ${calendarMemoHtml({ grid, checkinRecords, monthKeyForGrid, today: todayStr() })}
      </div>
      <form method="POST" action="/admin/members/${member.id}/exclude-ranking" style="margin-top:14px;" onchange="this.requestSubmit()">
        <label style="display:flex;align-items:center;gap:6px;font-size:0.85rem;color:var(--muted);cursor:pointer;">
          <input type="checkbox" name="excluded" value="1" ${member.excludeFromRanking ? 'checked' : ''}>
          ランキングに表示しない(スタッフのテスト用アカウントなど)
        </label>
      </form>
    </div>

    <div class="card">
      <h3>月間目標(月${MONTHLY_GOAL}回 × ${REWARD_MONTHS}ヶ月継続でメニュー更新🎁)</h3>
      <div class="stat-row">
        <div class="stat-box"><div class="num">${monthCount}/${MONTHLY_GOAL}</div><div class="label">今月</div></div>
        <div class="stat-box"><div class="num">${monthlyStreak}ヶ月</div><div class="label">目標達成 連続月数</div></div>
        <div class="stat-box"><div class="num">${rewardsGiven}/${rewardsEarned}</div><div class="label">メニュー更新🎁 渡し済み/獲得済み</div></div>
      </div>
      ${menuUpdateCardHtml({ monthlyStreak, rewardMonths: REWARD_MONTHS, showMessage: false })}
      <canvas id="monthlyChart" height="110"></canvas>
      ${
        rewardsPending > 0
          ? `<form method="POST" action="/admin/members/${member.id}/reward" id="reward" onsubmit="return confirm('${escapeHtml(member.name)}さんにメニュー更新🎁を渡しましたか?');" style="margin-top:12px;">
              <button class="btn primary" type="submit">メニュー更新🎁を渡す(残${rewardsPending})</button>
             </form>`
          : `<p style="font-size:0.85rem;color:var(--muted);margin-top:12px;">現在、未受け渡しのメニュー更新🎁はありません。</p>`
      }
    </div>

    <div class="card">
      <h3>バッジコレクション</h3>
      ${badgeRowHtml(badges)}
      <details class="lib-category-group" style="margin-top:14px;">
        <summary class="lib-category-heading">🎖 ランクアップ履歴</summary>
        ${badgeLogHtml(badgeLog)}
      </details>
    </div>

    <div class="card" id="video">
      <h3>🎥📷 この会員専用の動画・画像(${(media || []).length}/${MAX_MEMBER_MEDIA})</h3>
      ${videoError ? `<div class="error">${escapeHtml(videoError)}</div>` : ''}
      ${mediaListHtml(media, { deletable: true, memberId: member.id })}
      ${
        (media || []).length < MAX_MEMBER_MEDIA
          ? `<details style="margin-top:12px;">
              <summary style="cursor:pointer;color:var(--primary);font-size:0.9rem;">📚 ライブラリから選んで追加</summary>
              <div style="margin-top:10px;">${libraryListHtml(library, { mode: 'pick', memberId: member.id, categories })}</div>
            </details>
            <form method="POST" action="/admin/members/${member.id}/media/video" class="inline-form" style="margin-top:16px;">
              <div class="form-row">
                <label>動画タイトル</label>
                <input type="text" name="title" maxlength="60" required placeholder="例: スクワットフォーム講座">
              </div>
              <div class="form-row">
                <label>動画URL(YouTubeのURLを推奨)</label>
                <input type="text" name="url" required placeholder="https://www.youtube.com/watch?v=...">
              </div>
              <div class="form-row">
                <label>セット数・回数(任意)</label>
                <input type="text" name="note" maxlength="200" ${NO_ENTER_SUBMIT} placeholder="例: 3セット×10回">
              </div>
              <button class="btn primary" type="submit">動画を追加</button>
            </form>
            <form method="POST" action="/admin/members/${member.id}/media/image" enctype="multipart/form-data" class="inline-form" style="margin-top:12px;">
              <div class="form-row">
                <label>画像タイトル</label>
                <input type="text" name="title" maxlength="60" required placeholder="例: 8月のフォームチェック">
              </div>
              <div class="form-row">
                <label>画像ファイル(jpg/png/webp/gif、5MBまで)</label>
                <input type="file" name="image" accept="image/*" required>
              </div>
              <div class="form-row">
                <label>セット数・回数(任意)</label>
                <input type="text" name="note" maxlength="200" ${NO_ENTER_SUBMIT} placeholder="例: 3セット×10回">
              </div>
              <button class="btn primary" type="submit">画像を追加</button>
            </form>
            <form method="POST" action="/admin/members/${member.id}/media/html" enctype="multipart/form-data" class="inline-form" style="margin-top:12px;">
              <div class="form-row">
                <label>HTMLツール タイトル</label>
                <input type="text" name="title" maxlength="60" required placeholder="例: 呼吸法トレーニング">
              </div>
              <div class="form-row">
                <label>HTMLファイル(.html、500KBまで)</label>
                <input type="file" name="htmlFile" accept=".html,.htm" required>
              </div>
              <div class="form-row">
                <label>セット数・回数(任意)</label>
                <input type="text" name="note" maxlength="200" ${NO_ENTER_SUBMIT} placeholder="例: 1日3回">
              </div>
              <button class="btn primary" type="submit">HTMLツールを追加</button>
            </form>`
          : `<p style="font-size:0.85rem;color:var(--muted);margin-top:12px;">上限の${MAX_MEMBER_MEDIA}件に達しています。追加するには先に削除してください。</p>`
      }
    </div>

    <div class="card" id="messages">
      <h3>📩 ${escapeHtml(member.name)} さんとのメッセージ</h3>
      ${messageThreadHtml(messages, { viewerRole: 'admin', deleteBasePath: `/admin/members/${member.id}/messages`, pollUrl: `/admin/members/${member.id}/messages/count` })}
      <form method="POST" action="/admin/members/${member.id}/messages" class="inline-form">
        <div class="form-row">
          <label>メッセージを送る</label>
          <textarea name="body" maxlength="500" rows="2" required></textarea>
        </div>
        <button class="btn primary" type="submit">送信</button>
      </form>
    </div>

    <div class="card admin-note-card" id="admin-note">
      <h3>📝 管理者メモ</h3>
      <p class="admin-note-help">管理者だけが見られるメモです。会員さんの画面には表示されません。</p>
      <form method="POST" action="/admin/members/${member.id}/admin-note">
        <textarea name="note" rows="5" maxlength="2000" readonly data-admin-note placeholder="まだメモはありません。「編集」を押して書き込めます">${escapeHtml(member.adminNote || '')}</textarea>
        <div class="admin-note-actions">
          <button class="btn" type="button" data-admin-note-edit>✏️ 編集</button>
          <button class="btn primary" type="submit" data-admin-note-save disabled>保存</button>
          ${noteSaved ? '<span class="memo-saved" style="display:inline;" data-admin-note-saved>保存しました</span>' : ''}
        </div>
      </form>
      <script>
      (function () {
        // ふだんは読むだけ。「編集」を押すと書き込めるようになり、「保存」で確定する(うっかり書き換えないように)
        var ta = document.querySelector('[data-admin-note]');
        var edit = document.querySelector('[data-admin-note-edit]');
        var save = document.querySelector('[data-admin-note-save]');
        if (!ta || !edit || !save) return;
        edit.addEventListener('click', function () {
          ta.readOnly = false;
          ta.classList.add('editing');
          ta.placeholder = '例: 腰に不安あり。スクワットは浅めから。次回は前鋸筋の回数を増やす予定 など';
          save.disabled = false;
          edit.disabled = true;
          var saved = document.querySelector('[data-admin-note-saved]');
          if (saved) saved.style.display = 'none';
          ta.focus();
          ta.setSelectionRange(ta.value.length, ta.value.length);
        });
      })();
      </script>
    </div>

    <div class="card">
      <h3>パスワードを再設定</h3>
      <form method="POST" action="/admin/members/${member.id}/reset-password" class="inline-form">
        <div class="form-row">
          <label>新しいパスワード(4文字以上)</label>
          <input type="password" name="newPassword" minlength="4" required>
        </div>
        <button class="btn" type="submit">再設定</button>
      </form>
    </div>

    <div class="card" style="border-color:var(--danger);">
      <h3 style="color:var(--danger);">⚠️ 会員を削除</h3>
      <p style="font-size:0.85rem;color:var(--muted);margin:0 0 12px;">
        削除すると、この会員の記録・メッセージ・専用トレーニングもすべて消え、元に戻せません。会員一覧の画面からは押せないよう、この詳細ページの中だけに移しています。ボタンを3回連続で押すと、最後に確認画面が出て削除されます(誤操作防止)。
      </p>
      <form method="POST" action="/admin/members/${member.id}/delete">
        <button class="btn danger" type="submit" data-multi-confirm="3" data-multi-confirm-message="${escapeHtml(member.name)}さんを削除しますか?この操作は元に戻せません。">${escapeHtml(member.name)}さんを削除する</button>
      </form>
    </div>`,
  });
}

// 素材ライブラリ管理画面(会員に配る前の動画・画像をここにまとめて登録しておく)
// カテゴリーの追加・名前変更・削除を行う管理カード(「その他」は既定カテゴリーとして変更・削除不可)
function categoryManageCardHtml(categories) {
  const rows = categories
    .map(
      (c) => `
      <div class="lib-category-manage-row">
        <span class="lib-category-manage-name">${escapeHtml(c)}</span>
        ${
          c === DEFAULT_LIBRARY_CATEGORY
            ? '<span class="lib-category-manage-fixed">既定・変更不可</span>'
            : `<details class="history-note-edit">
                <summary>名前を変更</summary>
                <form method="POST" action="/admin/library/categories/rename" class="inline-form">
                  <input type="hidden" name="oldName" value="${escapeHtml(c)}">
                  <div class="form-row"><input type="text" name="newName" maxlength="20" value="${escapeHtml(c)}" required></div>
                  <button class="btn" type="submit">変更</button>
                </form>
              </details>
              <form method="POST" action="/admin/library/categories/delete" onsubmit="return confirm('「${escapeHtml(c)}」を削除しますか?このカテゴリーの素材は「その他」に移動します。');">
                <input type="hidden" name="name" value="${escapeHtml(c)}">
                <button class="btn danger" type="submit">削除</button>
              </form>`
        }
      </div>`
    )
    .join('');
  const addForm =
    categories.length < MAX_LIBRARY_CATEGORIES
      ? `<form method="POST" action="/admin/library/categories/add" class="inline-form" style="margin-top:12px;">
          <div class="form-row">
            <label>新しいカテゴリー名</label>
            <input type="text" name="name" maxlength="20" required placeholder="例: 有酸素">
          </div>
          <button class="btn primary" type="submit">追加</button>
        </form>`
      : `<p style="font-size:0.85rem;color:var(--muted);margin-top:12px;">カテゴリーは最大${MAX_LIBRARY_CATEGORIES}件までです。</p>`;
  return `<div class="lib-category-manage-list">${rows}</div>${addForm}`;
}

function adminLibraryPage({ library, categories = [], error }) {
  return layout({
    title: '素材ライブラリ | オンライン運動元気倶楽部',
    topbar: adminTopbar('管理者ダッシュボード', '/admin'),
    body: `
    ${error ? `<div class="error">${escapeHtml(error)}</div>` : ''}

    <div class="card">
      <h3>カテゴリーの管理</h3>
      ${categoryManageCardHtml(categories)}
    </div>

    <div class="card">
      <h2>📚 素材ライブラリ(${(library || []).length}/${MAX_LIBRARY_ITEMS})</h2>
      <p style="font-size:0.85rem;color:var(--muted);margin:0 0 12px;">ここに登録した動画・画像は、各会員の詳細ページから選んで追加できます。</p>
      ${libraryListHtml(library, { mode: 'manage', categories })}
      ${
        (library || []).length < MAX_LIBRARY_ITEMS
          ? `<form method="POST" action="/admin/library/video" class="inline-form" style="margin-top:16px;">
              <div class="form-row">
                <label>動画タイトル</label>
                <input type="text" name="title" maxlength="60" required placeholder="例: スクワットフォーム講座">
              </div>
              <div class="form-row">
                <label>動画URL(YouTubeのURLを推奨)</label>
                <input type="text" name="url" required placeholder="https://www.youtube.com/watch?v=...">
              </div>
              <div class="form-row">
                <label>カテゴリー</label>
                <select name="category">${categoryOptionsHtml(DEFAULT_LIBRARY_CATEGORY, categories)}</select>
              </div>
              <button class="btn primary" type="submit">動画を追加</button>
            </form>
            <form method="POST" action="/admin/library/image" enctype="multipart/form-data" class="inline-form" style="margin-top:12px;">
              <div class="form-row">
                <label>画像タイトル</label>
                <input type="text" name="title" maxlength="60" required placeholder="例: 8月のフォームチェック">
              </div>
              <div class="form-row">
                <label>画像ファイル(jpg/png/webp/gif、5MBまで)</label>
                <input type="file" name="image" accept="image/*" required>
              </div>
              <div class="form-row">
                <label>カテゴリー</label>
                <select name="category">${categoryOptionsHtml(DEFAULT_LIBRARY_CATEGORY, categories)}</select>
              </div>
              <button class="btn primary" type="submit">画像を追加</button>
            </form>
            <form method="POST" action="/admin/library/html" enctype="multipart/form-data" class="inline-form" style="margin-top:12px;">
              <div class="form-row">
                <label>HTMLツール タイトル</label>
                <input type="text" name="title" maxlength="60" required placeholder="例: 呼吸法トレーニング">
              </div>
              <div class="form-row">
                <label>HTMLファイル(.html、500KBまで)</label>
                <input type="file" name="htmlFile" accept=".html,.htm" required>
              </div>
              <div class="form-row">
                <label>カテゴリー</label>
                <select name="category">${categoryOptionsHtml(DEFAULT_LIBRARY_CATEGORY, categories)}</select>
              </div>
              <button class="btn primary" type="submit">HTMLツールを追加</button>
            </form>`
          : `<p style="font-size:0.85rem;color:var(--muted);margin-top:12px;">上限の${MAX_LIBRARY_ITEMS}件に達しています。追加するには先に削除してください。</p>`
      }
    </div>`,
  });
}

// 会員なら誰でも投稿できる、返信はスタッフ(管理者)のみの掲示板
function boardPage({ posts, userRole, userName, userId, error }) {
  const postsHtml = posts.length
    ? posts
        .map(
          (p) => `
      <div class="card board-post">
        <div class="board-post-meta">
          <span><strong>${escapeHtml(p.authorName)}</strong> <span>${escapeHtml(p.createdAt)}</span></span>
          ${
            p.authorId === userId
              ? `<form method="POST" action="/board/${p.id}/delete" onsubmit="return confirm('この投稿を削除しますか？');">
                  <button class="btn danger" type="submit" style="padding:2px 8px;font-size:0.75rem;">削除</button>
                </form>`
              : ''
          }
        </div>
        <div class="board-post-body">${escapeHtml(p.body)}</div>
        ${(p.replies || [])
          .map(
            (r) => `
          <div class="board-reply">
            <div class="board-reply-meta">🛠 ${escapeHtml(r.adminName)}(スタッフ) <span>${escapeHtml(r.createdAt)}</span></div>
            <div class="board-reply-body">${escapeHtml(r.body)}</div>
          </div>`
          )
          .join('')}
        ${
          userRole === 'admin'
            ? `<form method="POST" action="/board/${p.id}/reply" class="inline-form board-reply-form">
                <div class="form-row"><input type="text" name="body" placeholder="スタッフとして返信する" maxlength="500" required></div>
                <button class="btn" type="submit">返信</button>
              </form>`
            : ''
        }
      </div>`
        )
        .join('')
    : '<div class="card"><p style="font-size:0.85rem;color:var(--muted);margin:0;">まだ投稿がありません</p></div>';

  return layout({
    title: 'みんなの掲示板 | オンライン運動元気倶楽部',
    topbar: `<div class="topbar"><span class="brand"><a href="${userRole === 'admin' ? '/admin' : '/member'}">&larr; 戻る</a></span></div>`,
    body: `
    ${error ? `<div class="error">${escapeHtml(error)}</div>` : ''}
    <div class="card">
      <h2>💬 みんなの掲示板</h2>
      <p style="font-size:0.85rem;color:var(--muted);margin:0 0 12px;">会員なら誰でも自由に投稿できます。投稿への返信はスタッフのみ行えます。</p>
      <form method="POST" action="/board/post" class="inline-form">
        <div class="form-row">
          <label>投稿する(${escapeHtml(userName)}として)</label>
          <input type="text" name="body" maxlength="500" required autofocus>
        </div>
        <button class="btn primary" type="submit">投稿</button>
      </form>
    </div>
    ${postsHtml}`,
  });
}

// ---------- 入会を検討している人向けの紹介ページ(/about、ログイン不要) ----------
// HARMONY PLACE ONLINE の紹介ページと同じ構成(お悩み→特徴→続けられる仕組み→サポート→料金→Q&A)で、色はこのアプリの青に合わせている
const CONTACT_EMAIL = 'undogenkiclub@gmail.com'; // お問い合わせ・お申し込み(既存の店舗会員はメールで申し込む)
const ENTRY_MAILTO = `mailto:${CONTACT_EMAIL}?subject=${encodeURIComponent('オンライン運動元気倶楽部 申し込み')}&body=${encodeURIComponent('オンライン運動元気倶楽部に申し込みます。\nお名前：\n')}`;

const LP_ICONS = {
  form: '<rect x="5" y="3" width="14" height="18" rx="2"/><path d="M9 8h6M9 12h6M9 16h3"/>',
  body: '<rect x="6" y="4" width="12" height="17" rx="2"/><path d="M9 4h6v3H9z"/><path d="M9 13l2 2 4-4"/>',
  phone: '<rect x="7" y="3" width="10" height="18" rx="2"/><path d="M11 18h2"/>',
  check: '<path d="M5 12.5l4.5 4.5L19 7.5"/>',
  target: '<circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="4"/><circle cx="12" cy="12" r=".8"/>',
  star: '<path d="M12 3.5l2.6 5.4 5.9.8-4.3 4.1 1 5.8L12 16.8 6.8 19.6l1-5.8L3.5 9.7l5.9-.8z"/>',
  cal: '<rect x="4" y="5" width="16" height="15" rx="2"/><path d="M4 10h16M8 3v4M16 3v4"/><path d="M8 14h.01M12 14h.01M16 14h.01M8 17h.01M12 17h.01"/>',
  chat: '<path d="M4 5h16v11H9l-5 4z"/><path d="M8 9.5h8M8 12.5h5"/>',
  bell: '<path d="M6 16V11a6 6 0 0 1 12 0v5l1.5 2h-15z"/><path d="M10 20.5a2 2 0 0 0 4 0"/>',
  play: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M10 9.5v5l4.5-2.5z"/>',
  trophy: '<path d="M8 4h8v5a4 4 0 0 1-8 0z"/><path d="M8 6H5a3 3 0 0 0 3 4M16 6h3a3 3 0 0 1-3 4"/><path d="M12 13v4M9 20h6"/>',
};
function lpIcon(name, cls = 'ico') {
  return `<span class="${cls}"><svg viewBox="0 0 24 24" aria-hidden="true">${LP_ICONS[name]}</svg></span>`;
}

// 紹介ページの機能カードの上に出す、アプリ画面をまねたイラスト(画像ファイルを使わずHTMLで描く)
const LP_MOCKS = {
  checkin: `<div class="mk mk-check">
      <div class="mk-btn">✅ トレーニング完了をチェック</div>
      <div class="mk-tap" aria-hidden="true"></div>
      <div class="mk-toast">記録しました！ 今月7回目</div>
    </div>`,
  goal: `<div class="mk"><div class="mk-card">
      <div class="mk-h">今月の目標🏋️(月10回)</div>
      <div class="mk-stamps">${Array.from({ length: 10 }, (_, i) => `<span class="${i < 7 ? 'on' : ''}">${i < 7 ? '✓' : ''}</span>`).join('')}</div>
      <div class="mk-meta"><span>7 / 10回</span><b>あと3回!</b></div>
    </div></div>`,
  badge: `<div class="mk"><div class="mk-card">
      <div class="mk-h">バッジコレクション</div>
      <div class="mk-badges">${[['🔰', 'ビギナー'], ['🥉', 'ブロンズ'], ['🥈', 'シルバー'], ['🥇', 'ゴールド'], ['💎', 'プラチナ'], ['💠', 'ダイヤ'], ['👑', 'レジェンド']]
        .map(([ic, l], i) => `<div class="${i < 4 ? 'got' : ''}${i === 3 ? ' now' : ''}"><span>${ic}</span><small>${l}</small></div>`).join('')}</div>
    </div></div>`,
  cal: `<div class="mk mk-two">
      <div class="mk-card mk-cal">
        <div class="mk-h">11月</div>
        <div class="mk-grid">${['月', '火', '水', '木', '金', '土', '日'].map((d) => `<i class="w">${d}</i>`).join('')}${Array.from({ length: 21 }, (_, i) => `<i class="${[1, 3, 6, 8, 10, 13, 15].includes(i) ? 'done' : ''}">${i + 1}</i>`).join('')}</div>
      </div>
      <div class="mk-memo"><small>11月9日のメモ</small>肩まわりが軽くなった。呼吸が深くできて気持ちよかった</div>
    </div>`,
  chat: `<div class="mk"><div class="mk-chat">
      <div class="me">最近、肩が少し張っています</div>
      <div class="adv"><small>アドバイザー</small>呼吸法を1日3回に増やしてみましょう！</div>
    </div></div>`,
  notify: `<div class="mk mk-lock">
      <div class="mk-time">10:24</div>
      <div class="mk-push"><img src="/icon-192.png" alt=""><div><b>オンライン運動元気倶楽部</b><span>📩 アドバイザーから返信が届きました</span></div></div>
    </div>`,
  home: `<div class="mk mk-home">
      <div class="mk-apps">${['#f87171', '#fbbf24', '#34d399', '#60a5fa', '#a78bfa', '#f472b6', '#94a3b8'].map((c) => `<span style="background:${c}"></span>`).join('')}<span class="mine"><img src="/icon-192.png" alt=""></span></div>
      <div class="mk-label">ホーム画面に追加すると、<b>アプリのようにワンタップ</b></div>
    </div>`,
  video: `<div class="mk"><div class="mk-card mk-video">
      <div class="mk-row"><span class="n">3</span>股関節スクワット<span class="r">10回×3</span></div>
      <div class="pthumb big t3"><svg class="pfig" viewBox="0 0 50 60" aria-hidden="true"><circle cx="25" cy="10" r="6"/><path d="M18.5 18h13l-1.5 19h-10z"/><path style="fill:none" d="M19 19L12 28L19 28M31 19L38 28L31 28M21 36L9 43L15 57M29 36L41 43L35 57"/><path class="pdetail" d="M19 28L25 26L31 28M25 26V19"/></svg><span class="pplay"></span><span class="pdur">1:45</span></div>
    </div></div>`,
  board: `<div class="mk"><div class="mk-card">
      <div class="mk-h">💬 みんなの掲示板</div>
      ${[['花子', '今日も呼吸法できました！肩が軽いです', 5], ['たろう', 'スクワット、今月10回達成しました', 8]].map(([n, t, g]) => `<div class="mk-post"><b>${n} さん</b><span>${t}</span><small>👏 ${g}</small></div>`).join('')}
    </div></div>`,
};
const LP_MOCK_CSS = `
.feat-img { flex-direction: column; align-items: stretch; gap: 0; padding: 0; overflow: hidden; }
.feat-img .feat-body { display: flex; gap: 16px; align-items: flex-start; padding: 18px 22px 22px; }
.mk { min-height: 180px; background: linear-gradient(135deg, #eff6ff, #dbeafe); border-bottom: 1px solid var(--line); display: flex; align-items: center; justify-content: center; padding: 20px 14px; position: relative; overflow: hidden; }
.mk-card { background: #fff; border: 1px solid var(--line); border-radius: 14px; padding: 12px 14px; width: 100%; max-width: 330px; box-shadow: 0 8px 20px rgba(30,64,175,0.10); }
.mk-h { font-size: 0.78rem; font-weight: 800; color: var(--dark); margin-bottom: 8px; }
.mk-btn { background: var(--main); color: #fff; font-weight: 800; font-size: 0.95rem; border-radius: 14px; padding: 14px 22px; box-shadow: 0 10px 22px rgba(37,99,235,0.3); }
.mk-tap { position: absolute; width: 30px; height: 30px; border-radius: 50%; background: rgba(255,255,255,0.55); border: 3px solid #fff; left: calc(50% + 118px); top: calc(50% + 6px); box-shadow: 0 0 0 6px rgba(255,255,255,0.35); }
.mk-toast { position: absolute; bottom: 12px; background: #1e293b; color: #fff; font-size: 0.76rem; font-weight: 700; border-radius: 999px; padding: 5px 14px; }
.mk-stamps { display: grid; grid-template-columns: repeat(10, 1fr); gap: 5px; }
.mk-stamps span { aspect-ratio: 1; border-radius: 50%; border: 2px dashed #93c5fd; display: flex; align-items: center; justify-content: center; font-size: 0.6rem; color: #fff; font-weight: 800; }
.mk-stamps span.on { background: var(--main); border: 0; }
.mk-meta { display: flex; justify-content: space-between; font-size: 0.74rem; color: var(--muted); margin-top: 8px; }
.mk-meta b { color: var(--main); }
.mk-badges { display: grid; grid-template-columns: repeat(7, 1fr); gap: 4px; text-align: center; }
.mk-badges div { opacity: 0.35; filter: grayscale(1); }
.mk-badges div.got { opacity: 1; filter: none; }
.mk-badges div.now span { background: #fef3c7; border-radius: 50%; box-shadow: 0 0 0 2px var(--gold); }
.mk-badges span { display: inline-flex; width: 32px; height: 32px; align-items: center; justify-content: center; font-size: 1.15rem; }
.mk-badges small { display: block; font-size: 0.5rem; color: var(--muted); font-weight: 700; white-space: nowrap; }
.mk-two { gap: 10px; }
.mk-cal { max-width: 190px; padding: 10px; }
.mk-grid { display: grid; grid-template-columns: repeat(7, 1fr); gap: 3px; }
.mk-grid i { font-style: normal; font-size: 0.56rem; text-align: center; line-height: 18px; border-radius: 50%; color: var(--ink); }
.mk-grid i.w { color: var(--muted); font-weight: 700; }
.mk-grid i.done { background: var(--main); color: #fff; font-weight: 800; }
.mk-memo { background: #fff; border: 2px solid var(--main); border-radius: 12px; padding: 8px 10px; font-size: 0.7rem; line-height: 1.5; max-width: 150px; box-shadow: 0 8px 20px rgba(30,64,175,0.10); }
.mk-memo small { display: block; color: var(--main); font-weight: 800; font-size: 0.62rem; margin-bottom: 2px; }
.mk-chat { width: 100%; max-width: 320px; display: grid; gap: 8px; }
.mk-chat div { font-size: 0.78rem; border-radius: 14px; padding: 8px 12px; max-width: 80%; line-height: 1.5; }
.mk-chat .me { justify-self: end; background: var(--main); color: #fff; border-bottom-right-radius: 4px; }
.mk-chat .adv { justify-self: start; background: #fff; border: 1px solid var(--line); border-bottom-left-radius: 4px; }
.mk-chat .adv small { display: block; font-size: 0.6rem; color: var(--main); font-weight: 800; }
.mk-lock { background: linear-gradient(160deg, #1e3a8a, #3b82f6); flex-direction: column; gap: 8px; }
.mk-time { color: #fff; font-size: 2rem; font-weight: 300; line-height: 1; }
.mk-push { display: flex; gap: 10px; align-items: center; background: rgba(255,255,255,0.9); border-radius: 14px; padding: 9px 12px; width: 100%; max-width: 320px; }
.mk-push img { width: 30px; height: 30px; border-radius: 7px; }
.mk-push b { display: block; font-size: 0.68rem; }
.mk-push span { font-size: 0.74rem; }
.mk-home { flex-direction: column; gap: 10px; background: linear-gradient(160deg, #c7d2fe, #93c5fd); }
.mk-apps { display: grid; grid-template-columns: repeat(4, 34px); gap: 10px; }
.mk-apps span { width: 34px; height: 34px; border-radius: 9px; opacity: 0.55; }
.mk-apps span.mine { opacity: 1; box-shadow: 0 0 0 3px #fff, 0 6px 14px rgba(0,0,0,0.25); overflow: hidden; }
.mk-apps img { width: 100%; height: 100%; display: block; }
.mk-label { font-size: 0.74rem; background: #fff; border-radius: 999px; padding: 4px 12px; }
.mk-label b { color: var(--main); }
.mk-video { padding: 10px 12px 12px; }
.mk-row { display: flex; align-items: center; gap: 8px; font-size: 0.78rem; font-weight: 800; margin-bottom: 7px; }
.mk-row .n { width: 20px; height: 20px; border-radius: 50%; background: var(--main); color: #fff; font-size: 0.66rem; display: inline-flex; align-items: center; justify-content: center; }
.mk-row .r { margin-left: auto; background: var(--soft); color: var(--dark); border-radius: 999px; padding: 1px 9px; font-size: 0.68rem; }
.mk-thumb { position: relative; aspect-ratio: 16 / 7; border-radius: 9px; background: linear-gradient(135deg, #93c5fd, #2563eb 60%, #1e3a8a); }
.mk-thumb .play { position: absolute; left: 50%; top: 50%; width: 36px; height: 36px; margin: -18px 0 0 -18px; border-radius: 50%; background: #fff; box-shadow: 0 3px 10px rgba(0,0,0,0.3); }
.mk-thumb .play::after { content: ""; position: absolute; left: 14px; top: 10px; border-left: 12px solid var(--main); border-top: 8px solid transparent; border-bottom: 8px solid transparent; }
.mk-thumb .dur { position: absolute; right: 6px; bottom: 5px; background: rgba(0,0,0,0.6); color: #fff; font-size: 0.6rem; border-radius: 4px; padding: 0 5px; }
.mk-post { font-size: 0.76rem; padding: 6px 0; border-top: 1px dashed var(--line); }
.mk-post:first-of-type { border-top: 0; }
.mk-post b { display: block; font-size: 0.68rem; color: var(--dark); }
.mk-post small { display: block; text-align: right; font-size: 0.66rem; color: var(--muted); }
.mk-rank { display: flex; align-items: center; gap: 8px; font-size: 0.8rem; font-weight: 700; padding: 5px 0; border-top: 1px dashed var(--line); }
.mk-rank:first-of-type { border-top: 0; }
.mk-rank span { font-size: 1.1rem; }
.mk-rank b { margin-left: auto; color: var(--main); }
`;

function landingPage({ loggedIn = false, origin = '' } = {}) {
  const description = '店舗会員さま向けのオンライン運動サービス。あなた専用のメニューで、オンラインで運動を続けられます。月額3,300円(税込)。';
  const ogImage = origin ? `${origin}/icon-512.png` : '/icon-512.png';
  const entryBtn = (label = 'お申し込みはこちら', cls = 'btn primary big') =>
    `<a class="${cls}" href="${ENTRY_MAILTO}">${label}</a>`;

  const worries = [
    'お店に通えなくなって、<span class="nw">運動する機会が減った</span>',
    'ひとりで何をすればいいのか、<span class="nw">わからない</span>',
    'トレーニングが自己流になり<span class="nw">合ってるのかわからない</span>',
    '続けてきた運動習慣を、<span class="nw">途切れさせたくない</span>',
  ];
  const steps = [
    ['form', 'お申し込み', `${CONTACT_EMAIL} に、メールでお申し込みください。`, 'メールで申し込み'],
    ['body', 'メニューを作成', 'アドバイザーが、あなた専用のメニューを作ります。', 'アドバイザーが作成'],
    ['phone', 'マイページに届く', 'ログイン情報をお知らせします。マイページで動画や画像を見ながら取り組めます。', 'スマホでスタート'],
  ];
  const keepGoing = [
    ['check', 'checkin', 'ボタンひとつで記録', 'トレーニングが終わったら「完了」ボタンを押すだけ。回数は自動で集計されます。'],
    ['target', 'goal', '月10回の目標', '今月の達成状況がひと目でわかり、スタンプが貯まっていきます。'],
    ['star', 'badge', 'ランク制度', '続けた日数に応じて、ビギナーからレジェンドまで全7段階のバッジが貯まります。'],
    ['cal', 'cal', '実施日(メモ機能)', '実施した日がカレンダーでわかります。日付をタップすると、その日のメモを残せます。'],
  ];
  const support = [
    ['chat', 'chat', 'アドバイザーに相談', '体調の変化や疑問点は、メッセージでいつでも専属アドバイザーに相談できます。'],
    ['bell', 'notify', '返信を通知でお知らせ', 'アドバイザーから返信が届くと、スマホに通知が届きます。'],
    ['phone', 'home', 'インストール不要', 'スマホのブラウザで使えます。ホーム画面に追加すれば、アプリのようにワンタップで開けます。'],
    ['play', 'video', '動画・画像で確認', 'メニューは動画や画像つき。セット数・回数も確認しながら取り組めます。'],
    ['chat', 'board', 'みんなの掲示板', 'ほかの会員と励まし合いながら続けられます。今月のランキング(希望した方の上位3名)もあります。'],
  ];
  const howto = [
    ['専用トレーニングをチェック', 'あなた専用の動画・画像・呼吸法ツールなどを、いつでも見返せます。'],
    ['トレーニング完了をチェック', 'トップページの「トレーニング完了をチェック」ボタンを押すだけで、その日の記録が完了します。'],
    ['カレンダーで履歴を確認・メモ', '実施した日がカレンダーでひと目で分かります。日付をタップすると、セット数・回数などのメモを残せます。'],
    ['バッジコレクションに挑戦', '続けた日数に応じて、7段階のバッジが貯まっていきます。'],
    ['今月の目標&メニュー更新🎁', '月10回の目標を達成してスタンプを貯めましょう。3ヶ月連続達成でメニュー更新🎁がもらえます。'],
    ['アドバイザーとのメッセージ', '体調の変化や疑問点など、いつでも専属アドバイザーに相談・報告できます。'],
    ['みんなの掲示板・ランキング', 'みんなの掲示板で、ほかの会員と励まし合いながら続けられます。今月のランキングには、希望した方の上位3名が表示されます。'],
  ];
  const faqs = [
    ['オンラインでも、アドバイザーに相談できますか?', 'はい。体調の変化や疑問点は、アプリのメッセージでいつでもアドバイザーに相談できます。'],
    ['運動が苦手でも大丈夫ですか?', '大丈夫です。あなたに合わせたメニューを用意します。動画や画像のお手本を見ながら、自分のペースで取り組めます。'],
    ['アプリのインストールは必要ですか?', '不要です。スマホやパソコンのブラウザから使えます。ホーム画面に追加すると、アプリのようにワンタップで開けます。'],
    ['続けられるか不安です。', '月10回の目標とスタンプ、バッジなど、楽しく続けられる工夫があります。困ったときはアドバイザーにメッセージで相談できます。'],
    ['料金はいくらですか?', '月額3,300円(税込)です。'],
  ];

  return `<!DOCTYPE html>
<html lang="ja">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title>オンライン運動元気倶楽部｜あなたのペースで続けられる運動習慣</title>
<meta name="description" content="${escapeHtml(description)}">
<meta property="og:type" content="website">
<meta property="og:title" content="オンライン運動元気倶楽部｜あなたのペースで、続けられる運動習慣を。">
<meta property="og:description" content="${escapeHtml(description)}">
<meta property="og:image" content="${escapeHtml(ogImage)}">
<link rel="icon" href="/icon-192.png">
<link rel="apple-touch-icon" href="/apple-touch-icon.png">
<meta name="theme-color" content="#1e40af">
<style>
:root {
  --dark: #1e40af; --main: #2563eb; --cream: #f5f8ff; --soft: #dbeafe;
  --line: #e2e8f0; --ink: #1e293b; --muted: #64748b; --gold: #fbbf24;
}
* { box-sizing: border-box; margin: 0; padding: 0; }
html { scroll-behavior: smooth; }
body {
  font-family: -apple-system, BlinkMacSystemFont, "Hiragino Sans", "Hiragino Kaku Gothic ProN", "Noto Sans JP", "Segoe UI", sans-serif;
  background: var(--cream); color: var(--ink); line-height: 1.7;
  -webkit-font-smoothing: antialiased; font-feature-settings: "palt";
  word-break: auto-phrase; /* 対応ブラウザでは、日本語を文節の切れ目で折り返す */
}
a { color: inherit; }
.wrap { max-width: 1040px; margin: 0 auto; padding: 0 20px; }
.nw { white-space: nowrap; }
.ico { display: inline-flex; align-items: center; justify-content: center; width: 52px; height: 52px; border-radius: 50%; background: var(--main); color: #fff; flex: none; }
.ico svg, .fico svg { width: 28px; height: 28px; fill: none; stroke: currentColor; stroke-width: 2.2; stroke-linecap: round; stroke-linejoin: round; }

/* ヘッダー */
.head { position: sticky; top: 0; z-index: 10; background: rgba(245,248,255,0.93); backdrop-filter: blur(8px); -webkit-backdrop-filter: blur(8px); border-bottom: 1px solid var(--line); }
.head::before { content: ""; display: block; height: 5px; background: var(--dark); border-bottom: 3px solid var(--main); }
.head .wrap { display: flex; align-items: center; justify-content: space-between; height: 60px; gap: 12px; }
.brand { display: flex; align-items: center; gap: 10px; font-weight: 800; color: var(--dark); text-decoration: none; white-space: nowrap; }
.brand img { width: 36px; height: 36px; border-radius: 8px; }
.head nav { display: flex; gap: 8px; align-items: center; }
.btn { display: inline-flex; align-items: center; justify-content: center; text-decoration: none; font-weight: 700; border-radius: 999px; padding: 10px 20px; font-size: 0.92rem; border: 2px solid var(--main); color: var(--main); background: #fff; white-space: nowrap; }
.btn.primary { background: var(--main); color: #fff; }
.btn.big { padding: 15px 34px; font-size: 1.05rem; }
.head .btn { padding: 7px 14px; font-size: 0.82rem; }

/* トップ */
.hero { padding: 56px 0 64px; }
.hero .wrap { display: grid; grid-template-columns: 1.15fr 0.85fr; gap: 40px; align-items: center; }
.eyebrow { color: var(--main); font-weight: 700; letter-spacing: 0.08em; font-size: 0.9rem; }
.hero h1 { font-size: clamp(1.9rem, 5vw, 2.8rem); line-height: 1.4; margin-top: 10px; }
.hero h1 em, h2 em, .subcopy em { font-style: normal; color: var(--main); }
.subcopy { font-size: clamp(1.05rem, 2.6vw, 1.25rem); font-weight: 700; margin-top: 12px; }
.pace { display: inline-block; margin-top: 12px; background: var(--soft); color: var(--dark); font-weight: 700; font-size: 0.9rem; border-radius: 999px; padding: 4px 14px; }
.lead { color: var(--muted); margin-top: 12px; font-size: 1.02rem; }
.price-chip { display: inline-flex; align-items: baseline; gap: 10px; margin-top: 22px; background: var(--dark); color: #fff; border-radius: 16px; padding: 12px 22px; }
.price-chip .t { font-weight: 700; font-size: 0.9rem; }
.price-chip .p { font-weight: 800; font-size: 1.9rem; line-height: 1; white-space: nowrap; }
.price-chip .p small { font-size: 0.95rem; margin-left: 2px; }
.cta-row { display: flex; gap: 12px; flex-wrap: wrap; margin-top: 24px; }

/* スマホ画面のイメージ図 */
.phone { width: 100%; max-width: 300px; margin: 0 auto; background: #fff; border: 10px solid #0f172a; border-radius: 38px; overflow: hidden; box-shadow: 0 24px 50px rgba(30,64,175,0.2); }
.phone .bar { background: var(--main); color: #fff; padding: 16px 16px 12px; }
.phone .bar small { display: block; font-size: 0.62rem; letter-spacing: 0.06em; opacity: 0.85; }
.phone .bar b { font-size: 0.95rem; }
.phone .body { padding: 12px; background: var(--cream); display: grid; gap: 10px; }
.mcard { background: #fff; border: 1px solid var(--line); border-radius: 12px; padding: 10px 12px; }
.mcard h4 { font-size: 0.74rem; margin-bottom: 6px; color: var(--dark); }
.mrow { display: flex; align-items: center; gap: 8px; font-size: 0.72rem; font-weight: 700; padding: 5px 0; border-top: 1px dashed var(--line); }
.mrow:first-of-type { border-top: 0; }
.mrow .num { width: 18px; height: 18px; border-radius: 50%; background: var(--main); color: #fff; font-size: 0.6rem; display: inline-flex; align-items: center; justify-content: center; flex: none; }
.mrow .reps { margin-left: auto; background: var(--soft); color: var(--dark); border-radius: 999px; padding: 1px 8px; font-size: 0.64rem; white-space: nowrap; }
.pvid { padding: 2px 0 6px; border-top: 1px dashed var(--line); }
.pvid .mrow { border-top: 0; }
.pthumb { position: relative; display: block; border-radius: 7px; overflow: hidden; flex: none; }
.pthumb.big { aspect-ratio: 16 / 9; margin-top: 2px; }
.mrow .pthumb { width: 52px; height: 30px; }
.pthumb::before { content: ""; position: absolute; left: 0; right: 0; bottom: 0; height: 26%; background: rgba(255,255,255,0.35); }
.pfig { position: absolute; left: 16%; bottom: 14%; height: 66%; width: auto; fill: rgba(255,255,255,0.9); stroke: rgba(255,255,255,0.9); stroke-width: 4.5; stroke-linecap: round; stroke-linejoin: round; }
.pdetail { stroke: #0369a1 !important; stroke-width: 2.6 !important; fill: none !important; }
.pbreath { stroke-width: 2.5 !important; opacity: 0.85; }
.pthumb.t1 { background: linear-gradient(135deg, #93c5fd, #2563eb 65%, #1e3a8a); }
.pthumb.t2 { background: linear-gradient(135deg, #a5b4fc, #4f46e5); }
.pthumb.t3 { background: linear-gradient(135deg, #7dd3fc, #0284c7); }
.pplay { position: absolute; left: 50%; top: 42%; width: 30px; height: 30px; margin: -15px 0 0 -15px; border-radius: 50%; background: #fff; box-shadow: 0 3px 10px rgba(0,0,0,0.3); z-index: 1; }
.pplay::after { content: ""; position: absolute; left: 12px; top: 8px; border-left: 10px solid var(--main); border-top: 7px solid transparent; border-bottom: 7px solid transparent; }
.mrow .pplay { top: 50%; width: 16px; height: 16px; margin: -8px 0 0 -8px; }
.mrow .pplay::after { left: 6px; top: 4px; border-left-width: 6px; border-top-width: 4px; border-bottom-width: 4px; }
.pdur { position: absolute; right: 5px; bottom: 4px; background: rgba(0,0,0,0.6); color: #fff; font-size: 0.56rem; border-radius: 4px; padding: 0 5px; z-index: 1; }
.mcheck { background: var(--main); color: #fff; text-align: center; border-radius: 10px; padding: 9px; font-size: 0.76rem; font-weight: 700; }
.stamps { display: grid; grid-template-columns: repeat(10, 1fr); gap: 4px; }
.stamps span { aspect-ratio: 1; border-radius: 50%; border: 1.5px dashed #93c5fd; display: flex; align-items: center; justify-content: center; font-size: 0.5rem; font-weight: 800; color: #fff; }
.stamps span.on { background: var(--main); border: 0; }
.mmeta { display: flex; justify-content: space-between; font-size: 0.66rem; color: var(--muted); margin-top: 6px; }
.mock-note { text-align: center; font-size: 0.72rem; color: var(--muted); margin-top: 10px; }

/* セクション共通 */
section.block { padding: 64px 0; }
section.alt { background: #fff; border-top: 1px solid var(--line); border-bottom: 1px solid var(--line); }
.kicker { color: var(--main); font-weight: 700; letter-spacing: 0.08em; font-size: 0.88rem; text-align: center; }
h2 { font-size: clamp(1.45rem, 3.6vw, 2rem); line-height: 1.45; text-align: center; margin-top: 6px; }
.sub { text-align: center; color: var(--muted); margin-top: 10px; }

/* お悩み */
.worries { display: grid; grid-template-columns: repeat(2, 1fr); gap: 14px; margin-top: 32px; }
.worry { background: var(--cream); border: 1px solid var(--line); border-radius: 16px; padding: 18px 20px; display: flex; gap: 14px; align-items: center; font-weight: 600; }
.worry .q { width: 38px; height: 38px; border-radius: 50%; background: var(--soft); color: var(--dark); font-weight: 800; display: flex; align-items: center; justify-content: center; flex: none; }
.answer { margin-top: 24px; background: var(--dark); color: #fff; border-radius: 16px; padding: 20px; text-align: center; font-weight: 700; font-size: 1.05rem; }

/* 特徴(3ステップ) */
.flow { display: grid; grid-template-columns: 1fr 28px 1fr 28px 1fr; align-items: stretch; margin-top: 38px; }
.fstep { background: #fff; border: 1px solid var(--line); border-radius: 22px; padding: 26px 24px 22px; display: flex; flex-direction: column; box-shadow: 0 10px 28px rgba(30,64,175,0.06); }
.fhead { display: flex; align-items: center; justify-content: space-between; }
.fno { font-family: Futura, "Avenir Next", sans-serif; font-weight: 700; letter-spacing: 0.12em; color: var(--main); font-size: 0.9rem; }
.fico { width: 58px; height: 58px; border-radius: 18px; background: var(--soft); color: var(--dark); display: flex; align-items: center; justify-content: center; }
.fstep h3 { font-size: 1.2rem; margin-top: 16px; }
.fstep p { color: var(--muted); font-size: 0.92rem; margin-top: 8px; flex: 1; }
.ftag { align-self: flex-start; margin-top: 16px; background: var(--cream); border: 1px solid var(--line); color: var(--dark); font-weight: 700; font-size: 0.8rem; border-radius: 999px; padding: 4px 12px; }
.farrow { display: flex; align-items: center; justify-content: center; }
.farrow::before { content: ""; width: 12px; height: 12px; border-top: 3px solid var(--main); border-right: 3px solid var(--main); transform: rotate(45deg); border-radius: 2px; }

/* 機能カード */
.grid { display: grid; grid-template-columns: repeat(2, 1fr); gap: 16px; margin-top: 32px; }
.feat { background: #fff; border: 1px solid var(--line); border-radius: 18px; padding: 22px; display: flex; gap: 16px; align-items: flex-start; }
section.alt .feat { background: var(--cream); }
.feat h3 { font-size: 1.05rem; }
.feat p { color: var(--muted); font-size: 0.92rem; margin-top: 4px; }

${LP_MOCK_CSS}
/* メニュー更新特典 */
.reward { margin-top: 26px; display: grid; grid-template-columns: 1.1fr 0.9fr; gap: 28px; align-items: center; background: linear-gradient(135deg, #eff6ff, #dbeafe); border: 2px solid var(--main); border-radius: 24px; padding: 30px 32px; }
.reward-badge { display: inline-block; background: var(--dark); color: #fff; font-weight: 800; font-size: 0.82rem; border-radius: 999px; padding: 4px 14px; }
.reward h3 { font-size: clamp(1.35rem, 3.2vw, 1.8rem); line-height: 1.45; margin-top: 12px; }
.reward h3 em { font-style: normal; color: var(--main); }
.reward-steps { list-style: none; margin-top: 16px; display: grid; gap: 8px; }
.reward-steps li { display: flex; gap: 10px; align-items: center; background: #fff; border-radius: 12px; padding: 9px 12px; font-size: 0.92rem; }
.reward-steps li > span { width: 26px; height: 26px; flex: none; border-radius: 50%; background: var(--main); color: #fff; font-weight: 800; font-size: 0.85rem; display: flex; align-items: center; justify-content: center; }
.reward-steps b { color: var(--dark); }
.reward-card { background: #fff; border-radius: 18px; padding: 20px; box-shadow: 0 16px 36px rgba(30,64,175,0.16); text-align: center; }
.reward-card h4 { font-size: 0.95rem; color: var(--dark); }
.reward-card .months { display: flex; justify-content: center; gap: 14px; margin: 16px 0 10px; }
.reward-card .months div { width: 64px; height: 64px; border-radius: 50%; background: var(--main); color: #fff; display: flex; flex-direction: column; align-items: center; justify-content: center; font-weight: 800; font-size: 0.72rem; line-height: 1.2; }
.reward-card .months div b { font-size: 1.3rem; }
.reward-card .gift { display: inline-block; background: var(--gold); color: #3b2a00; font-weight: 800; border-radius: 999px; padding: 6px 16px; font-size: 0.9rem; }
.reward-card small { display: block; color: var(--muted); font-size: 0.75rem; margin-top: 10px; }

/* 使い方 */
.howto { max-width: 760px; margin: 30px auto 0; display: grid; gap: 10px; }
.howto li { list-style: none; display: flex; gap: 14px; align-items: flex-start; background: #fff; border: 1px solid var(--line); border-radius: 16px; padding: 14px 18px; }
.howto .n { flex: none; width: 34px; height: 34px; border-radius: 50%; background: var(--main); color: #fff; font-weight: 800; display: flex; align-items: center; justify-content: center; }
.howto h3 { font-size: 1rem; }
.howto p { color: var(--muted); font-size: 0.9rem; }

/* 料金 */
.price-card { max-width: 560px; margin: 32px auto 0; background: #fff; border: 2px solid var(--main); border-radius: 22px; overflow: hidden; }
.price-card .top { background: var(--dark); color: #fff; text-align: center; padding: 26px 20px; }
.price-card .top .t { font-weight: 700; letter-spacing: 0.06em; }
.price-card .top .p { font-size: 3.2rem; font-weight: 800; line-height: 1.1; margin-top: 4px; }
.price-card .top .p small { font-size: 1.1rem; margin: 0 4px; }
.price-card ul { list-style: none; padding: 22px 26px 6px; }
.price-card li { padding: 8px 0 8px 28px; position: relative; font-size: 0.95rem; border-bottom: 1px dashed var(--line); }
.price-card li:last-child { border-bottom: 0; }
.price-card li::before { content: "✓"; position: absolute; left: 4px; color: var(--main); font-weight: 800; }
.price-card .foot { padding: 6px 26px 26px; text-align: center; }
.price-card .note { font-size: 0.8rem; color: var(--muted); margin-top: 10px; }

/* Q&A */
.faq { max-width: 760px; margin: 30px auto 0; display: grid; gap: 12px; }
.faq details { background: #fff; border: 1px solid var(--line); border-radius: 14px; padding: 4px 20px; }
.faq summary { cursor: pointer; font-weight: 700; padding: 14px 0; list-style: none; display: flex; justify-content: space-between; gap: 12px; }
.faq summary::-webkit-details-marker { display: none; }
.faq summary::after { content: "＋"; color: var(--main); font-weight: 800; }
.faq details[open] summary::after { content: "－"; }
.faq details p { color: var(--muted); font-size: 0.93rem; padding: 0 0 16px; }

/* 最後 */
.final { text-align: center; padding: 64px 0 72px; }
.final .cta-row { justify-content: center; }
footer { border-top: 1px solid var(--line); padding: 28px 0 36px; text-align: center; font-size: 0.8rem; color: var(--muted); }
footer img { width: 48px; height: 48px; border-radius: 10px; display: block; margin: 0 auto 10px; }
footer a { font-weight: 700; color: var(--main); }

@media (max-width: 760px) {
  .hero { padding: 36px 0 48px; }
  .hero .wrap { grid-template-columns: 1fr; gap: 36px; }
  .worries, .grid { grid-template-columns: 1fr; }
  .flow { grid-template-columns: 1fr; }
  .farrow { height: 26px; }
  .farrow::before { transform: rotate(135deg); }
  .reward { grid-template-columns: 1fr; padding: 24px 18px; gap: 18px; }
  section.block { padding: 48px 0; }
  .cta-row .btn { flex: 1; }
  .brand span { font-size: 0.9rem; }
  .hero .wrap > div, .reward > div { min-width: 0; } /* 中身の幅で列が画面からはみ出さないように */
  .price-chip { display: flex; flex-direction: column; align-items: flex-start; gap: 4px; }
}
@media (max-width: 560px) {
  .brand span { display: none; } /* スマホでは、ヘッダーはロゴと「会員ログイン」「申し込む」ボタンにする */
}
@media (max-width: 400px) {
  .head .btn { padding: 7px 11px; }
  .price-chip .p { font-size: 1.6rem; }
  .btn.big { padding: 14px 20px; }
}
</style>
</head>
<body>

<header class="head">
  <div class="wrap">
    <a class="brand" href="/about"><img src="/icon-192.png" alt=""><span>オンライン運動元気倶楽部</span></a>
    <nav>
      <a class="btn login" href="/">${loggedIn ? 'マイページへ' : '会員ログイン'}</a>
      ${entryBtn('申し込む', 'btn primary')}
    </nav>
  </div>
</header>

<section class="hero">
  <div class="wrap">
    <div>
      <div class="eyebrow">店舗会員さま向け オンライン運動サービス</div>
      <h1><em>あなたのペース</em>で、<br>続けられる運動習慣を。</h1>
      <p class="subcopy">オンラインで、<span class="nw"><em>いつものアドバイザー</em>と</span><span class="nw">運動を続けられます。</span></p>
      <div class="price-chip"><span class="t">シンプルな月額制</span><span class="p">月額3,300<small>円(税込)</small></span></div>
    </div>
    <div>
      <div class="phone" aria-hidden="true">
        <div class="bar"><small>オンライン運動元気倶楽部</small><b>花子 さん</b></div>
        <div class="body">
          <div class="mcard">
            <h4>花子さんの専用トレーニング</h4>
            <div class="pvid">
              <div class="mrow"><span class="num">1</span>呼吸法<span class="reps">1日3回</span></div>
              <div class="pthumb big t1"><svg class="pfig" viewBox="0 0 50 60" aria-hidden="true"><circle cx="22" cy="9" r="6"/><path style="fill:none" d="M22 16v21M22 20l-7 9l7 3M22 20l7 9l-7 3M22 37l-4 19M22 37l4 19"/><path class="pbreath" style="fill:none" d="M32 6q3 2.5 7 0M32 12q3 2.5 7 0"/></svg><span class="pplay"></span><span class="pdur">3:32</span></div>
            </div>
            <div class="mrow"><span class="pthumb t2"><span class="pplay"></span></span><span class="num">2</span>前鋸筋トレーニング<span class="reps">10回×2</span></div>
            <div class="mrow"><span class="pthumb t3"><span class="pplay"></span></span><span class="num">3</span>股関節スクワット<span class="reps">10回×3</span></div>
          </div>
          <div class="mcheck">✅ トレーニング完了をチェック</div>
          <div class="mcard">
            <h4>今月の目標🏋️(月10回)</h4>
            <div class="stamps">${Array.from({ length: 10 }, (_, i) => `<span class="${i < 6 ? 'on' : ''}">${i < 6 ? '✓' : ''}</span>`).join('')}</div>
            <div class="mmeta"><span>6 / 10回</span><span>あと4回!</span></div>
          </div>
        </div>
      </div>
      <p class="mock-note">※ 画面はイメージです</p>
    </div>
  </div>
</section>

<section class="block alt">
  <div class="wrap">
    <div class="kicker">こんなお悩み、ありませんか?</div>
    <h2>ひとりのトレーニング、<br><em>不安</em>になっていませんか?</h2>
    <div class="worries">
      ${worries.map((w) => `<div class="worry"><span class="q">✓</span><span>${w}</span></div>`).join('')}
    </div>
    <div class="answer">オンライン運動元気倶楽部なら、<br><span class="nw">あなた専用のメニューで、</span><br><span class="nw">これからも</span><span class="nw">安心して運動を続けられます</span></div>
  </div>
</section>

<section class="block" id="how">
  <div class="wrap">
    <div class="kicker">特徴</div>
    <h2>あなた専用のメニューを、<br><em>アドバイザー</em>が作ります</h2>
    <div class="flow">
      ${steps
        .map(([ic, t, d, tag], i) => `<div class="fstep">
          <div class="fhead"><span class="fno">STEP 0${i + 1}</span>${lpIcon(ic, 'fico')}</div>
          <h3>${t}</h3><p>${d}</p><span class="ftag">${tag}</span>
        </div>`)
        .join('<div class="farrow" aria-hidden="true"></div>')}
    </div>
  </div>
</section>

<section class="block alt">
  <div class="wrap">
    <div class="kicker">続けられる仕組み</div>
    <h2>「続かない」を、<em>仕組み</em>で解決</h2>
    <div class="grid">
      ${keepGoing.map(([ic, mk, t, d]) => `<div class="feat feat-img">${LP_MOCKS[mk]}<div class="feat-body">${lpIcon(ic)}<div><h3>${t}</h3><p>${d}</p></div></div></div>`).join('')}
    </div>
    <div class="reward">
      <div>
        <div class="reward-badge">🎁 続けた人への特典</div>
        <h3>続けるほど、<br><em>メニューも進化</em>する</h3>
        <ol class="reward-steps">
          <li><span>1</span><div>あなた専用のメニューで、<span class="nw"><b>月10回</b>を目標にトレーニング</span></div></li>
          <li><span>2</span><div>月10回を<span class="nw"><b>3ヶ月連続</b>で達成</span></div></li>
          <li><span>3</span><div><b>メニュー更新🎁</b>で、<span class="nw">新しいメニューに</span></div></li>
        </ol>
      </div>
      <div class="reward-card" aria-hidden="true">
        <h4>メニュー更新🎁</h4>
        <div class="months"><div><b>1</b>ヶ月目</div><div><b>2</b>ヶ月目</div><div><b>3</b>ヶ月目</div></div>
        <span class="gift">メニュー更新！</span>
        <small>以降も3ヶ月ごとにくり返し対象になります</small>
      </div>
    </div>
  </div>
</section>

<section class="block">
  <div class="wrap">
    <div class="kicker">サポートと使いやすさ</div>
    <h2>ひとりでも、<br><em>迷わず</em>取り組める</h2>
    <div class="grid">
      ${support.map(([ic, mk, t, d]) => `<div class="feat feat-img">${LP_MOCKS[mk]}<div class="feat-body">${lpIcon(ic)}<div><h3>${t}</h3><p>${d}</p></div></div></div>`).join('')}
    </div>
  </div>
</section>

<section class="block alt" id="howto">
  <div class="wrap">
    <div class="kicker">使い方</div>
    <h2>ログインしたら、<em>7つ</em>を覚えるだけ</h2>
    <ol class="howto">
      ${howto.map(([t, d], i) => `<li><span class="n">${i + 1}</span><div><h3>${t}</h3><p>${d}</p></div></li>`).join('')}
    </ol>
  </div>
</section>

<section class="block" id="price">
  <div class="wrap">
    <div class="kicker">料金</div>
    <h2>シンプルな<em>月額制</em></h2>
    <div class="price-card">
      <div class="top"><div class="t">オンライン運動元気倶楽部</div><div class="p"><small>月額</small>3,300<small>円</small></div><div class="t" style="font-weight:400;font-size:0.85rem;">(税込)</div></div>
      <ul>
        <li>あなた専用のメニュー</li>
        <li>3ヶ月連続達成でメニュー更新🎁</li>
        <li>アドバイザーへのメッセージ相談</li>
        <li>スマホのブラウザで使える(インストール不要)</li>
      </ul>
      <div class="foot">
        ${entryBtn('メールで申し込む', 'btn primary big')}
        <p class="note">※ メールアプリが開きます。開かない場合は <a href="mailto:${CONTACT_EMAIL}">${CONTACT_EMAIL}</a> までメールをお送りください</p>
      </div>
    </div>
  </div>
</section>

<section class="block alt">
  <div class="wrap">
    <div class="kicker">よくあるご質問</div>
    <h2>Q&amp;A</h2>
    <div class="faq">
      ${faqs.map(([q, a]) => `<details><summary>${escapeHtml(q)}</summary><p>${escapeHtml(a)}</p></details>`).join('')}
    </div>
  </div>
</section>

<section class="final">
  <div class="wrap">
    <h2>これからも、<br>オンラインで運動習慣を<br>続けてみませんか?</h2>
    <p class="sub">そのほかのご質問は、お気軽にメールでお問い合わせください。</p>
    <div class="cta-row" style="margin-top:26px;">
      ${entryBtn()}
      <a class="btn big" href="/">${loggedIn ? 'マイページへ' : '会員ログイン'}</a>
    </div>
  </div>
</section>

<footer>
  <img src="/icon-192.png" alt="">
  <p style="margin:0 0 8px;">お問い合わせ：<a href="mailto:${CONTACT_EMAIL}">${CONTACT_EMAIL}</a></p>
  © オンライン運動元気倶楽部
</footer>

</body>
</html>`;
}

module.exports = { escapeHtml, loginPage, memberPage, memberPasswordPage, adminPage, adminUnreadBannerHtml, adminMemberPage, adminLibraryPage, boardPage, guidePage, landingPage };

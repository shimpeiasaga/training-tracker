// 外部フレームワークなしで動くサーバー(データ保存はdb.jsが自動でファイル/MongoDBを切り替える)
const http = require('http');
const fs = require('fs');
const path = require('path');
const { URL } = require('url');

const db = require('./db');
const stats = require('./stats');
const crypto = require('./crypto-utils');
const sess = require('./session');
const parseBody = require('./body');
const parseMultipart = require('./multipart');
const views = require('./views');

const PORT = process.env.PORT || 3000;
const PUBLIC_DIR = path.join(__dirname, 'public');

const MIME = { '.css': 'text/css', '.js': 'application/javascript', '.json': 'application/json', '.png': 'image/png' };
const STATIC_PATHS = new Set(['/style.css', '/manifest.json', '/icon-192.png', '/icon-512.png', '/apple-touch-icon.png', '/sw.js']);

// プッシュ通知(ホーム画面に追加した端末への通知)。web-pushが未インストール/未設定でも
// サーバー全体が落ちないように、読み込み・設定は失敗してもよいものとして扱う
let webpush = null;
try {
  webpush = require('web-push');
} catch (err) {
  console.warn('web-pushモジュールが見つからないため、プッシュ通知は無効になります');
}
// このアプリ専用に発行した鍵(Renderの環境変数を増やさずに済むよう、直接コードに書いている)
const VAPID_PUBLIC_KEY = 'BCoY8NRiYz9aDDaieVrcBq1viOncq7aJvMqs7ec7xH64e8vqVDEB-d9tUrTK7obRvooGB2I6j0YpyXx7NxnsPWg';
const VAPID_PRIVATE_KEY = 'LSUfKN5rkJkSnmLeQDjTrGaIpdUAKFrMyJktN-pyfnI';
const PUSH_ENABLED = !!(webpush && VAPID_PUBLIC_KEY && VAPID_PRIVATE_KEY);
if (PUSH_ENABLED) {
  webpush.setVapidDetails('mailto:admin@example.com', VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY);
} else {
  console.warn('VAPID鍵が未設定のため、プッシュ通知は無効になります');
}

// 複数の購読(同じ人が複数の端末をホーム画面に追加している場合など)にまとめて送る。
// 端末側の登録が失効している場合(410/404)は購読情報を自動で削除しておく
async function sendPushToSubscriptions(subscriptions, payload) {
  if (!PUSH_ENABLED || !subscriptions || !subscriptions.length) return;
  const body = JSON.stringify(payload);
  await Promise.all(
    subscriptions.map(async (sub) => {
      try {
        await webpush.sendNotification({ endpoint: sub.endpoint, keys: sub.keys }, body);
      } catch (err) {
        if (err && (err.statusCode === 404 || err.statusCode === 410)) {
          try {
            await db.removePushSubscriptionByEndpoint(sub.endpoint);
          } catch (cleanupErr) {
            console.error('失効したプッシュ購読の削除に失敗しました:', cleanupErr);
          }
        } else {
          console.error('プッシュ通知の送信に失敗しました:', err);
        }
      }
    })
  );
}

// 自動バックアップを1日1回だけ確認するためのプロセス内キャッシュ(毎リクエストDBに問い合わせないようにする)
let lastBackupCheckDate = null;

const DEFAULT_ADMIN_USERNAME = 'undogenkiclub';

// 起動時の管理者アカウントの確認
// (Renderなどshellが使えないホスティング環境でも、npm run seedを手動実行しなくて済むように)
async function ensureDefaultAdmin() {
  // 1人目の管理者のユーザー名を「admin」から「undogenkiclub」に変更する(2026-10。パスワードはそのまま)
  const legacy = await db.getUserByUsername('admin');
  if (legacy && legacy.role === 'admin' && !(await db.getUserByUsername(DEFAULT_ADMIN_USERNAME))) {
    await db.updateUsername(legacy.id, DEFAULT_ADMIN_USERNAME);
    console.log(`管理者のユーザー名を admin から ${DEFAULT_ADMIN_USERNAME} に変更しました`);
  }
  // 管理者が1人もいない時(初回起動)だけ初期の管理者アカウントを作る。
  // (特定のユーザー名の有無で判断すると、ユーザー名を変えた後に初期パスワードのアカウントが復活してしまうため)
  const admins = await db.getAllAdmins();
  if (!admins.length) {
    await db.createUser({
      name: '管理者',
      username: DEFAULT_ADMIN_USERNAME,
      passwordHash: crypto.hashPassword('admin123'),
      role: 'admin',
    });
    console.log(`初回起動: 管理者アカウントを自動作成しました (username: ${DEFAULT_ADMIN_USERNAME} / password: admin123)`);
    console.log('※ ログイン後、必ずパスワードを変更してください');
  }
}

function sendHtml(res, status, html, extraHeaders = {}) {
  res.writeHead(status, { 'Content-Type': 'text/html; charset=utf-8', ...extraHeaders });
  res.end(html);
}

function redirect(res, location, extraHeaders = {}) {
  res.writeHead(302, { Location: location, ...extraHeaders });
  res.end();
}

async function getCurrentSession(req) {
  const cookies = sess.parseCookies(req);
  const session = await db.getSession(cookies.sid);
  return { sid: cookies.sid, session };
}

// カレンダーで表示する月を決める(?month=YYYY-MM、未来の月は指定されても今月に丸める)
function resolveViewMonth(url) {
  const current = stats.monthKey(stats.todayStr());
  const requested = url.searchParams.get('month');
  if (requested && /^\d{4}-\d{2}$/.test(requested) && requested <= current) {
    return requested;
  }
  return current;
}

// 会員全員と、それぞれのチェックイン履歴をまとめて取得する(1回のDB往復で済ませ、進捗表・ランキングなどで使い回す)
async function getMembersWithCheckins() {
  const allMembers = await db.getAllMembers();
  return Promise.all(
    allMembers.map(async (m) => ({
      ...m,
      checkins: (await db.getCheckinsForUser(m.id)).map((c) => c.date),
    }))
  );
}

// 今月のチェック回数で会員をランキングする(同点は同順位)。すでに取得済みのmembersWithCheckinsがあれば使い回す
// useDisplayName=trueの時は会員が自分で設定した表示名を使う(会員画面向け)。管理画面では常に本名を使う
// excludeZero=trueの時は今月0回の会員をランキングから除外する(会員画面向け。管理画面では全員表示する)
function rankFromMembers(membersWithCheckins, useDisplayName = false, excludeZero = false) {
  const list = membersWithCheckins
    .filter((m) => !m.excludeFromRanking)
    .map((m) => ({
      id: m.id,
      name: useDisplayName && m.displayName ? m.displayName : m.name,
      count: stats.currentMonthCount(m.checkins),
    }))
    .filter((m) => !excludeZero || m.count > 0);
  return stats.rankMembers(list);
}

async function computeMonthlyRanking(useDisplayName = false, excludeZero = false) {
  return rankFromMembers(await getMembersWithCheckins(), useDisplayName, excludeZero);
}

function serveStatic(req, res, pathname) {
  const filePath = path.join(PUBLIC_DIR, pathname);
  if (!filePath.startsWith(PUBLIC_DIR)) {
    res.writeHead(403);
    return res.end('Forbidden');
  }
  fs.readFile(filePath, (err, data) => {
    if (err) {
      res.writeHead(404);
      return res.end('Not found');
    }
    const ext = path.extname(filePath);
    // CSS・アイコンなどは内容が変わらない限りブラウザにキャッシュさせ、毎回の再ダウンロードを避ける。
    // ただしsw.js(サービスワーカー)はキャッシュさせると更新内容がなかなか反映されないため、常に最新を取りに行かせる
    res.writeHead(200, {
      'Content-Type': MIME[ext] || 'application/octet-stream',
      'Cache-Control': pathname === '/sw.js' ? 'no-cache' : 'public, max-age=3600',
    });
    res.end(data);
  });
}

const server = http.createServer(async (req, res) => {
  // ルート処理中に想定外のエラーが起きても、サーバー全体を落とさずそのリクエストだけエラーにする
  // (以前、DB側の関数呼び出しミスが原因でサーバープロセスごと落ちてしまったことがあったための対策)
  try {
    return await handleRequest(req, res);
  } catch (err) {
    console.error('リクエスト処理中にエラーが発生しました:', err);
    if (!res.headersSent) {
      res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('エラーが発生しました。しばらくしてからもう一度お試しください。');
    } else {
      res.end();
    }
  }
});

async function handleRequest(req, res) {
  const url = new URL(req.url, `http://${req.headers.host}`);
  const pathname = url.pathname;
  const method = req.method;

  // 静的ファイル
  if (method === 'GET' && STATIC_PATHS.has(pathname)) {
    return serveStatic(req, res, pathname);
  }

  const { sid, session } = await getCurrentSession(req);
  const user = session ? session.user : null;

  // --- 入会を検討している人向けの紹介ページ(ログイン不要) ---
  if (method === 'GET' && pathname === '/about') {
    // OGP画像(LINEなどでURLを送った時のプレビュー)は絶対URLが必要なので、アクセスされたホスト名から組み立てる
    const host = req.headers.host || '';
    const proto = req.headers['x-forwarded-proto'] || (host.startsWith('localhost') ? 'http' : 'https');
    return sendHtml(res, 200, views.landingPage({ loggedIn: !!user, origin: host ? `${proto}://${host}` : '' }));
  }

  // --- ログイン画面 ---
  if (method === 'GET' && pathname === '/login') {
    if (user) return redirect(res, '/');
    return sendHtml(res, 200, views.loginPage(url.searchParams.get('error')));
  }

  if (method === 'POST' && pathname === '/login') {
    const body = await parseBody(req);
    const u = await db.getUserByUsername((body.username || '').trim());
    if (!u || !crypto.verifyPassword(body.password || '', u.passwordHash)) {
      return sendHtml(res, 200, views.loginPage('ユーザー名またはパスワードが違います'));
    }
    const newSid = sess.generateSessionId();
    await db.createSession(newSid, { id: u.id, name: u.name, username: u.username, role: u.role });
    return redirect(res, '/', { 'Set-Cookie': sess.cookieHeader(newSid, 60 * 60 * 24 * 365 * 10) }); // 10年(実質無期限)
  }

  if (method === 'POST' && pathname === '/logout') {
    if (sid) await db.destroySession(sid);
    return redirect(res, '/login', { 'Set-Cookie': sess.clearCookieHeader() });
  }

  // ここから先はログイン必須
  if (!user) {
    return redirect(res, '/login');
  }

  // --- プッシュ通知の購読登録・解除・公開鍵取得(会員・管理者共通) ---
  if (pathname === '/push/vapid-public-key' && method === 'GET') {
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
    return res.end(JSON.stringify({ enabled: PUSH_ENABLED, key: PUSH_ENABLED ? VAPID_PUBLIC_KEY : '' }));
  }

  if (pathname === '/push/subscribe' && method === 'POST') {
    try {
      const body = await parseBody(req);
      const subscription = JSON.parse(body.subscription || '{}');
      if (subscription && subscription.endpoint && subscription.keys) {
        await db.addPushSubscription(user.id, user.role, subscription);
      }
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      return res.end(JSON.stringify({ ok: true }));
    } catch (err) {
      res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
      return res.end(JSON.stringify({ ok: false }));
    }
  }

  if (pathname === '/push/unsubscribe' && method === 'POST') {
    try {
      const body = await parseBody(req);
      if (body.endpoint) await db.removePushSubscriptionByEndpoint(body.endpoint);
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      return res.end(JSON.stringify({ ok: true }));
    } catch (err) {
      res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
      return res.end(JSON.stringify({ ok: false }));
    }
  }

  // 1日1回、まだ今日分のバックアップが無ければ自動で取っておく(手動ダウンロードを忘れても大丈夫にするため)。
  // 毎リクエストDBに問い合わせると全体が遅くなるので、プロセス内で「今日は確認済み」を覚えておき、
  // かつレスポンスを待たせないようバックグラウンドで実行する
  const today = stats.todayStr();
  if (lastBackupCheckDate !== today) {
    lastBackupCheckDate = today;
    db.ensureDailyBackup().catch(() => {
      // 自動バックアップに失敗しても通常の利用は止めない(次のアクセスで再度試みる)
      lastBackupCheckDate = null;
    });
  }

  if (method === 'GET' && pathname === '/') {
    return redirect(res, user.role === 'admin' ? '/admin' : '/member');
  }

  // 画像はページのHTMLに埋め込まず、専用URLから配信する(ページ本体を軽くして表示を速くし、
  // ブラウザに画像だけキャッシュさせて再読み込み時に毎回ダウンロードし直さないようにするため)
  let mediaImageMatch = pathname.match(/^\/media\/(\d+)\/image$/);
  if (mediaImageMatch && method === 'GET') {
    const item = await db.getMediaImageById(mediaImageMatch[1]);
    if (!item || !item.imageData) {
      res.writeHead(404);
      return res.end('Not found');
    }
    if (user.role !== 'admin' && Number(item.memberId) !== Number(user.id)) {
      res.writeHead(403);
      return res.end('Forbidden');
    }
    res.writeHead(200, {
      'Content-Type': item.mimeType || 'application/octet-stream',
      'Cache-Control': 'private, max-age=604800, immutable',
    });
    return res.end(Buffer.from(item.imageData, 'base64'));
  }

  let libraryImageMatch = pathname.match(/^\/library\/(\d+)\/image$/);
  if (libraryImageMatch && method === 'GET') {
    if (user.role !== 'admin') {
      res.writeHead(403);
      return res.end('Forbidden');
    }
    const item = await db.getLibraryImageById(libraryImageMatch[1]);
    if (!item || !item.imageData) {
      res.writeHead(404);
      return res.end('Not found');
    }
    res.writeHead(200, {
      'Content-Type': item.mimeType || 'application/octet-stream',
      'Cache-Control': 'private, max-age=604800, immutable',
    });
    return res.end(Buffer.from(item.imageData, 'base64'));
  }

  // --- 会員ページ ---
  if (pathname === '/member' && method === 'GET') {
    // 互いに関係ない読み込みはまとめて並行実行する(1つずつ順番に待つと遅くなるため)
    const [memberUser, settings, checkinRecords, hasUnreadMessages, memberMessages, ranked, media, pushSubs] = await Promise.all([
      db.getUserById(user.id),
      db.getSettings(),
      db.getCheckinsForUser(user.id),
      db.hasUnreadMessages(user.id, 'member'),
      db.getMessagesForMember(user.id),
      computeMonthlyRanking(true, true),
      db.getMediaForMember(user.id),
      db.getPushSubscriptionsForUser(user.id),
    ]);
    const hasPushSubscription = pushSubs.length > 0;
    const checkins = checkinRecords.map((c) => c.date);
    const today = stats.todayStr();
    const streak = stats.currentStreak(checkins);
    const totalDays = checkins.length; // バッジは連続日数ではなく累計実施日数で判定する
    const celebrate = url.searchParams.get('celebrate') === '1';
    const rewardCelebrate = celebrate && url.searchParams.get('reward') === '1';
    const viewMonth = resolveViewMonth(url);
    const currentMonth = stats.monthKey(today);
    // ここでは既読にしない。会員がメッセージ欄を実際に見た時に /member/messages/read で既読にする(見ずに閉じても次回また帯を出すため)
    return sendHtml(
      res,
      200,
      views.memberPage({
        hasUnreadMessages,
        hasPushSubscription,
        userName: (memberUser && memberUser.displayName) || user.name,
        rankUpMessages: settings.rankUpMessages,
        today,
        checkedToday: checkins.includes(today),
        streak,
        totalDays,
        weekCount: stats.thisWeekCount(checkins),
        grid: stats.monthCalendar(checkins, viewMonth),
        monthKeyForGrid: viewMonth,
        prevMonthKey: stats.addMonths(viewMonth, -1),
        nextMonthKey: viewMonth < currentMonth ? stats.addMonths(viewMonth, 1) : null,
        calendarBasePath: '/member',
        weekly: stats.weeklySeries(checkins, 8),
        monthCount: stats.currentMonthCount(checkins),
        monthGoal: stats.MONTHLY_GOAL,
        monthlyStreak: stats.currentMonthlyStreak(checkins),
        rewardMonths: stats.REWARD_MONTHS,
        badges: stats.streakBadges(totalDays),
        nextBadge: stats.nextStreakBadge(totalDays),
        ranked,
        userId: user.id,
        celebrate,
        milestoneBadge: celebrate ? stats.justUnlockedBadge(totalDays) : null,
        rewardCelebrate,
        checkinDates: checkins,
        checkinRecords,
        badgeLog: stats.badgeUnlockLog(checkins),
        messages: memberMessages,
        media,
      })
    );
  }

  // プッシュ通知(service workerからのpostMessage)が届かない端末でも確実にメッセージを
  // 最新化できるよう、画面側が定期的にこの件数を確認して増えていたら再読み込みする(ポーリング)
  if (pathname === '/member/messages/count' && method === 'GET') {
    const msgs = await db.getMessagesForMember(user.id);
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
    return res.end(JSON.stringify({ count: msgs.length, lastId: msgs.length ? msgs[msgs.length - 1].id : 0 }));
  }

  // 会員がメッセージ欄を見た(画面に表示された)時に呼ばれる。その画面に出ていた最後のメッセージまでを既読にする
  if (pathname === '/member/messages/read' && method === 'POST') {
    const body = await parseBody(req);
    const lastId = Number(body.lastId);
    if (Number.isInteger(lastId) && lastId > 0) await db.markMessagesRead(user.id, 'member', undefined, lastId);
    res.writeHead(204);
    return res.end();
  }

  if (pathname === '/member/messages' && method === 'POST') {
    const body = await parseBody(req);
    const text = (body.body || '').trim();
    if (text) {
      await db.addMessage({
        memberId: user.id,
        senderRole: 'member',
        senderName: user.name,
        body: text,
        createdAt: stats.nowStr(),
      });
      // 会員からのメッセージは、管理者(全員)に通知する
      // badgeCount: アイコンの赤丸に表示する数(未読のある会員の人数。管理画面の表示件数と揃える)。
      // 既読は管理者ごとに別々なので、赤丸の数も管理者ごとに数えて送る
      db.getPushSubscriptionsForRole('admin')
        .then((subs) => {
          const subsByAdmin = new Map();
          subs.forEach((s) => {
            if (!subsByAdmin.has(s.userId)) subsByAdmin.set(s.userId, []);
            subsByAdmin.get(s.userId).push(s);
          });
          return Promise.all(
            Array.from(subsByAdmin.entries()).map(async ([adminId, adminSubs]) => {
              const unreadMembers = await db.getMembersWithUnreadMessages(adminId);
              return sendPushToSubscriptions(adminSubs, {
                title: `📩 ${user.name}さんからメッセージ`,
                body: text,
                url: `/admin/member/${user.id}#messages`,
                badgeCount: unreadMembers.length,
              });
            })
          );
        })
        .catch((err) => console.error('プッシュ通知の準備に失敗しました:', err));
    }
    return redirect(res, '/member#messages');
  }

  let memberMsgDeleteMatch = pathname.match(/^\/member\/messages\/(\d+)\/delete$/);
  if (memberMsgDeleteMatch && method === 'POST') {
    try {
      await db.deleteMessage(memberMsgDeleteMatch[1], 'member', user.id);
    } catch (err) {
      res.writeHead(403);
      return res.end('権限がありません');
    }
    return redirect(res, '/member#messages');
  }

  // --- 使い方ガイド(会員・管理者共通、内容は役割に応じて出し分け) ---
  if (pathname === '/guide' && method === 'GET') {
    return sendHtml(res, 200, views.guidePage(user.role));
  }

  // --- 会員向け掲示板(誰でも投稿できる、返信できるのは管理者のみ) ---
  if (pathname === '/board' && method === 'GET') {
    return sendHtml(
      res,
      200,
      views.boardPage({
        posts: await db.getBoardPosts(),
        userRole: user.role,
        userName: user.name,
        userId: user.id,
        error: url.searchParams.get('error'),
      })
    );
  }

  if (pathname === '/board/post' && method === 'POST') {
    const body = await parseBody(req);
    const text = (body.body || '').trim();
    if (text) {
      await db.addBoardPost({ authorId: user.id, authorName: user.name, body: text, createdAt: stats.nowStr() });
    }
    return redirect(res, '/board');
  }

  let boardMatch = pathname.match(/^\/board\/(\d+)\/reply$/);
  if (boardMatch && method === 'POST') {
    if (user.role !== 'admin') {
      res.writeHead(403);
      return res.end('権限がありません');
    }
    const body = await parseBody(req);
    const text = (body.body || '').trim();
    if (text) {
      await db.addBoardReply({ postId: boardMatch[1], adminName: user.name, body: text, createdAt: stats.nowStr() });
    }
    return redirect(res, '/board');
  }

  let boardDeleteMatch = pathname.match(/^\/board\/(\d+)\/delete$/);
  if (boardDeleteMatch && method === 'POST') {
    try {
      await db.deleteBoardPost(boardDeleteMatch[1], user.id);
    } catch (err) {
      res.writeHead(403);
      return res.end('権限がありません');
    }
    return redirect(res, '/board');
  }

  if (pathname === '/member/checkin' && method === 'POST') {
    const today = stats.todayStr();
    const alreadyChecked = await db.hasCheckinForDate(user.id, today);
    if (alreadyChecked) {
      await db.removeCheckin(user.id, today);
      return redirect(res, '/member');
    }

    const beforeCheckins = (await db.getCheckinsForUser(user.id)).map((c) => c.date);
    const monthCountBefore = stats.currentMonthCount(beforeCheckins);

    await db.addCheckin(user.id, today);

    const afterCheckins = (await db.getCheckinsForUser(user.id)).map((c) => c.date);
    const monthCountAfter = stats.currentMonthCount(afterCheckins);
    const monthlyStreakAfter = stats.currentMonthlyStreak(afterCheckins);
    // ちょうど今月の目標(10回)に到達し、かつそれが3ヶ月ごとの特典ラインに乗った瞬間かどうか
    const justHitMonthlyGoal = monthCountBefore < stats.MONTHLY_GOAL && monthCountAfter >= stats.MONTHLY_GOAL;
    const justEarnedReward = justHitMonthlyGoal && monthlyStreakAfter > 0 && monthlyStreakAfter % stats.REWARD_MONTHS === 0;

    // メニュー更新の対象になった瞬間は、管理者(全員)のスマホにも通知する
    if (justEarnedReward) {
      db.getPushSubscriptionsForRole('admin')
        .then((subs) =>
          sendPushToSubscriptions(subs, {
            title: `🎁 ${user.name}さんがメニュー更新の対象になりました`,
            body: `月${stats.MONTHLY_GOAL}回を${stats.REWARD_MONTHS}ヶ月連続で達成しました。新しいメニューを作って、「メニュー更新🎁を渡す」を押してください。`,
            url: `/admin/member/${user.id}#reward`,
          })
        )
        .catch((err) => console.error('プッシュ通知の準備に失敗しました:', err));
    }

    return redirect(res, `/member?celebrate=1${justEarnedReward ? '&reward=1' : ''}`);
  }

  let checkinNoteMatch = pathname.match(/^\/member\/checkins\/(\d{4}-\d{2}-\d{2})\/note$/);
  if (checkinNoteMatch && method === 'POST') {
    const body = await parseBody(req);
    const note = (body.note || '').trim().slice(0, 300);
    try {
      await db.updateCheckinNote(user.id, checkinNoteMatch[1], note);
    } catch (err) {
      // チェックインが存在しない日付を指定された場合などは何もせず戻る
    }
    // 保存したら、その日の月のカレンダーを開き、その日のメモ欄を選んだ状態に戻す
    return redirect(res, `/member?month=${checkinNoteMatch[1].slice(0, 7)}&day=${checkinNoteMatch[1]}#calendar`);
  }

  if (pathname === '/member/password' && method === 'GET') {
    return sendHtml(
      res,
      200,
      views.memberPasswordPage({
        userName: user.name,
        error: url.searchParams.get('error'),
        message: url.searchParams.get('message'),
      })
    );
  }

  if (pathname === '/member/password' && method === 'POST') {
    const body = await parseBody(req);
    if (body.newPassword && body.newPassword.length >= 4) {
      await db.updateUserPassword(user.id, crypto.hashPassword(body.newPassword));
      return redirect(res, '/member/password?message=' + encodeURIComponent('パスワードを変更しました'));
    }
    return redirect(res, '/member/password?error=' + encodeURIComponent('パスワードは4文字以上にしてください'));
  }

  // 会員が自分で表示名を変更する(会員画面にのみ反映、管理画面の氏名表示は変わらない)
  if (pathname === '/member/display-name' && method === 'POST') {
    const body = await parseBody(req);
    const displayName = (body.displayName || '').trim();
    if (displayName) {
      await db.updateUserDisplayName(user.id, displayName);
    }
    return redirect(res, '/member');
  }

  // --- 管理者ページ ---
  if (pathname.startsWith('/admin')) {
    if (user.role !== 'admin') {
      res.writeHead(403);
      return res.end('権限がありません');
    }

    // ダッシュボードを開いたままでも新着メッセージの帯を出すための、定期確認用
    if (pathname === '/admin/unread' && method === 'GET') {
      const unreadMembers = await db.getMembersWithUnreadMessages(user.id);
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
      return res.end(JSON.stringify({ ids: unreadMembers.map((m) => m.id), html: views.adminUnreadBannerHtml(unreadMembers) }));
    }

    if (pathname === '/admin' && method === 'GET') {
      // 会員+チェックイン履歴は1回だけ取得して、進捗表とランキングの両方で使い回す(重複取得しない)
      const [membersWithCheckins, unreadMembers, settings, backups, memberPushSubs, admins, latestMediaDates] = await Promise.all([
        getMembersWithCheckins(),
        db.getMembersWithUnreadMessages(user.id),
        db.getSettings(),
        db.listBackups(),
        db.getPushSubscriptionsForRole('member'),
        db.getAllAdmins(),
        db.getLatestMediaDates(),
      ]);
      // 通知をONにしている(=プッシュ購読が1件以上ある)会員のID一覧。声かけの目安として管理画面に表示する
      const pushEnabledMemberIds = new Set(memberPushSubs.map((s) => Number(s.userId)));
      const members = membersWithCheckins.map((m) => {
        const checkins = m.checkins;
        const streak = stats.currentStreak(checkins);
        const monthlyStreak = stats.currentMonthlyStreak(checkins);
        const earned = stats.rewardsEarned(monthlyStreak);
        const given = m.rewardsGiven || 0;
        const unlockedBadges = stats.streakBadges(checkins.length).filter((b) => b.achieved);
        const topBadge = unlockedBadges.length ? unlockedBadges[unlockedBadges.length - 1] : null;
        return {
          id: m.id,
          name: m.name,
          username: m.username,
          streak,
          weekCount: stats.thisWeekCount(checkins),
          total: checkins.length,
          lastDate: checkins.length ? checkins[checkins.length - 1] : null,
          menuUpdated: latestMediaDates[m.id] ? latestMediaDates[m.id].slice(0, 10) : null,
          monthCount: stats.currentMonthCount(checkins),
          monthGoal: stats.MONTHLY_GOAL,
          monthlyStreak,
          rewardsEarned: earned,
          rewardsGiven: given,
          rewardsPending: Math.max(0, earned - given),
          badgeIcon: topBadge ? topBadge.icon : null,
          badgeLabel: topBadge ? topBadge.label : null,
        };
      });
      return sendHtml(
        res,
        200,
        views.adminPage({
          members,
          unreadMembers,
          ranked: rankFromMembers(membersWithCheckins),
          error: url.searchParams.get('error'),
          message: url.searchParams.get('message'),
          rankUpMessages: settings.rankUpMessages,
          backups,
          pushEnabledMemberIds,
          admins,
          currentUserId: user.id,
        })
      );
    }

    if (pathname === '/admin/members' && method === 'POST') {
      const body = await parseBody(req);
      const { name, username, password } = body;
      if (!name || !username || !password) {
        return redirect(res, '/admin?error=' + encodeURIComponent('すべての項目を入力してください'));
      }
      if (await db.getUserByUsername(username.trim())) {
        return redirect(res, '/admin?error=' + encodeURIComponent('そのユーザー名は既に使われています'));
      }
      await db.createUser({
        name: name.trim(),
        username: username.trim(),
        passwordHash: crypto.hashPassword(password),
        role: 'member',
      });
      return redirect(res, '/admin?message=' + encodeURIComponent(name.trim() + ' さんを追加しました'));
    }

    let match = pathname.match(/^\/admin\/members\/(\d+)\/delete$/);
    if (match && method === 'POST') {
      await db.destroySessionsForUser(match[1]);
      await db.deleteUser(match[1]);
      return redirect(res, '/admin?message=' + encodeURIComponent('削除しました'));
    }

    // --- 管理者アカウント(既読はアカウントごとに管理するので、管理者は1人1アカウントずつ使う) ---
    if (pathname === '/admin/admins' && method === 'POST') {
      const body = await parseBody(req);
      const name = (body.name || '').trim();
      const username = (body.username || '').trim();
      const password = body.password || '';
      if (!name || !username || !password) {
        return redirect(res, '/admin?error=' + encodeURIComponent('すべての項目を入力してください') + '#admins');
      }
      if (password.length < 4) {
        return redirect(res, '/admin?error=' + encodeURIComponent('パスワードは4文字以上にしてください') + '#admins');
      }
      if (await db.getUserByUsername(username)) {
        return redirect(res, '/admin?error=' + encodeURIComponent('そのユーザー名は既に使われています') + '#admins');
      }
      await db.createUser({ name, username, passwordHash: crypto.hashPassword(password), role: 'admin' });
      return redirect(res, '/admin?message=' + encodeURIComponent(`管理者「${name}」を追加しました`) + '#admins');
    }

    match = pathname.match(/^\/admin\/admins\/(\d+)\/delete$/);
    if (match && method === 'POST') {
      const target = await db.getUserById(match[1]);
      if (!target || target.role !== 'admin') {
        return redirect(res, '/admin?error=' + encodeURIComponent('管理者アカウントが見つかりません') + '#admins');
      }
      if (target.id === user.id) {
        return redirect(res, '/admin?error=' + encodeURIComponent('自分自身のアカウントは削除できません') + '#admins');
      }
      if ((await db.getAllAdmins()).length <= 1) {
        return redirect(res, '/admin?error=' + encodeURIComponent('管理者が1人もいなくなるため削除できません') + '#admins');
      }
      // 削除した人がログインしたままにならないよう、先にログインを終了させる
      await db.destroySessionsForUser(target.id);
      await db.deleteUser(target.id);
      return redirect(res, '/admin?message=' + encodeURIComponent(`管理者「${target.name}」を削除しました`) + '#admins');
    }

    // 管理者が自分のパスワードを変更する(現在のパスワードの確認つき)
    if (pathname === '/admin/password' && method === 'POST') {
      const body = await parseBody(req);
      const me = await db.getUserById(user.id);
      if (!me || !crypto.verifyPassword(body.currentPassword || '', me.passwordHash)) {
        return redirect(res, '/admin?error=' + encodeURIComponent('現在のパスワードが違います') + '#admins');
      }
      if (!body.newPassword || body.newPassword.length < 4) {
        return redirect(res, '/admin?error=' + encodeURIComponent('新しいパスワードは4文字以上にしてください') + '#admins');
      }
      await db.updateUserPassword(user.id, crypto.hashPassword(body.newPassword));
      return redirect(res, '/admin?message=' + encodeURIComponent('パスワードを変更しました') + '#admins');
    }

    match = pathname.match(/^\/admin\/members\/(\d+)\/reset-password$/);
    if (match && method === 'POST') {
      const body = await parseBody(req);
      if (body.newPassword && body.newPassword.length >= 4) {
        await db.updateUserPassword(match[1], crypto.hashPassword(body.newPassword));
        return redirect(res, '/admin?message=' + encodeURIComponent('パスワードを再設定しました'));
      }
      return redirect(res, '/admin?error=' + encodeURIComponent('パスワードは4文字以上にしてください'));
    }

    // 管理者メモ(会員ごと、管理者だけが読み書きできる)を保存する
    match = pathname.match(/^\/admin\/members\/(\d+)\/admin-note$/);
    if (match && method === 'POST') {
      const body = await parseBody(req);
      await db.setMemberAdminNote(match[1], (body.note || '').slice(0, 2000));
      return redirect(res, `/admin/member/${match[1]}?noteSaved=1#admin-note`);
    }

    // ランキングに表示するかどうかを切り替える(スタッフのテスト用アカウントなどを外すため)
    match = pathname.match(/^\/admin\/members\/(\d+)\/exclude-ranking$/);
    if (match && method === 'POST') {
      const body = await parseBody(req);
      await db.setMemberRankingExcluded(match[1], body.excluded === '1');
      return redirect(res, `/admin/member/${match[1]}`);
    }

    match = pathname.match(/^\/admin\/members\/(\d+)\/reward$/);
    if (match && method === 'POST') {
      await db.incrementRewardsGiven(match[1]);
      return redirect(res, '/admin?message=' + encodeURIComponent('メニュー更新🎁を渡した記録を追加しました'));
    }

    match = pathname.match(/^\/admin\/members\/(\d+)\/messages\/count$/);
    if (match && method === 'GET') {
      const msgs = await db.getMessagesForMember(match[1]);
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      return res.end(JSON.stringify({ count: msgs.length, lastId: msgs.length ? msgs[msgs.length - 1].id : 0 }));
    }

    // 管理者がその会員のメッセージ欄を見た時に呼ばれる。画面に出ていた最後のメッセージまでを既読にする
    match = pathname.match(/^\/admin\/members\/(\d+)\/messages\/read$/);
    if (match && method === 'POST') {
      const body = await parseBody(req);
      const lastId = Number(body.lastId);
      if (Number.isInteger(lastId) && lastId > 0) await db.markMessagesRead(match[1], 'admin', user.id, lastId);
      res.writeHead(204);
      return res.end();
    }

    match = pathname.match(/^\/admin\/members\/(\d+)\/messages$/);
    if (match && method === 'POST') {
      const body = await parseBody(req);
      const text = (body.body || '').trim();
      if (text) {
        await db.addMessage({
          memberId: match[1],
          senderRole: 'admin',
          senderName: user.name,
          body: text,
          createdAt: stats.nowStr(),
        });
        // 管理者からの返信は、その会員に通知する
        // badgeCount: 会員側は「未読あり/なし」のみの概念なので1で立てる(会員ページを開くと0に戻る)
        const memberIdForPush = match[1];
        db.getPushSubscriptionsForUser(memberIdForPush)
          .then((subs) =>
            sendPushToSubscriptions(subs, {
              title: '📩 アドバイザーからメッセージ',
              body: text,
              badgeCount: 1,
              url: '/member#messages',
            })
          )
          .catch((err) => console.error('プッシュ通知の準備に失敗しました:', err));
      }
      return redirect(res, `/admin/member/${match[1]}#messages`);
    }

    match = pathname.match(/^\/admin\/members\/(\d+)\/messages\/(\d+)\/delete$/);
    if (match && method === 'POST') {
      try {
        await db.deleteMessage(match[2], 'admin', user.id);
      } catch (err) {
        res.writeHead(403);
        return res.end('権限がありません');
      }
      return redirect(res, `/admin/member/${match[1]}#messages`);
    }

    match = pathname.match(/^\/admin\/members\/(\d+)\/media\/video$/);
    if (match && method === 'POST') {
      const body = await parseBody(req);
      const title = (body.title || '').trim();
      const videoUrl = (body.url || '').trim();
      const note = (body.note || '').trim();
      if (title && videoUrl) {
        try {
          await db.addMemberMedia(match[1], { type: 'video', title, url: videoUrl, note, createdAt: stats.nowStr() });
        } catch (err) {
          return redirect(res, `/admin/member/${match[1]}?error=${encodeURIComponent(err.message)}#video`);
        }
      }
      return redirect(res, `/admin/member/${match[1]}#media-last`);
    }

    match = pathname.match(/^\/admin\/members\/(\d+)\/media\/image$/);
    if (match && method === 'POST') {
      const MAX_IMAGE_BYTES = 5 * 1024 * 1024; // 5MB
      const ALLOWED_TYPES = { 'image/jpeg': true, 'image/png': true, 'image/webp': true, 'image/gif': true };
      const EXT_TYPE = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', gif: 'image/gif' };
      try {
        const { fields, files } = await parseMultipart(req);
        const title = (fields.title || '').trim();
        const note = (fields.note || '').trim();
        const file = files.image;
        if (!title || !file || !file.content || !file.content.length) {
          return redirect(res, `/admin/member/${match[1]}?error=${encodeURIComponent('タイトルと画像ファイルを指定してください')}#video`);
        }
        if (file.content.length > MAX_IMAGE_BYTES) {
          return redirect(res, `/admin/member/${match[1]}?error=${encodeURIComponent('画像は5MBまでです')}#video`);
        }
        const ext = (file.filename.split('.').pop() || '').toLowerCase();
        const mimeType = ALLOWED_TYPES[file.contentType] ? file.contentType : EXT_TYPE[ext];
        if (!mimeType) {
          return redirect(res, `/admin/member/${match[1]}?error=${encodeURIComponent('対応していない画像形式です(jpg/png/webp/gifのみ)')}#video`);
        }
        await db.addMemberMedia(match[1], {
          type: 'image',
          title,
          imageData: file.content.toString('base64'),
          mimeType,
          note,
          createdAt: stats.nowStr(),
        });
      } catch (err) {
        return redirect(res, `/admin/member/${match[1]}?error=${encodeURIComponent(err.message || '画像の登録に失敗しました')}#video`);
      }
      return redirect(res, `/admin/member/${match[1]}#media-last`);
    }

    match = pathname.match(/^\/admin\/members\/(\d+)\/media\/html$/);
    if (match && method === 'POST') {
      const MAX_HTML_BYTES = 500 * 1024; // 500KB(呼吸法ツールなどの自己完結HTML想定)
      try {
        const { fields, files } = await parseMultipart(req);
        const title = (fields.title || '').trim();
        const file = files.htmlFile;
        if (!title || !file || !file.content || !file.content.length) {
          return redirect(res, `/admin/member/${match[1]}?error=${encodeURIComponent('タイトルとHTMLファイルを指定してください')}#video`);
        }
        if (file.content.length > MAX_HTML_BYTES) {
          return redirect(res, `/admin/member/${match[1]}?error=${encodeURIComponent('HTMLファイルは500KBまでです')}#video`);
        }
        const ext = (file.filename.split('.').pop() || '').toLowerCase();
        if (ext !== 'html' && ext !== 'htm') {
          return redirect(res, `/admin/member/${match[1]}?error=${encodeURIComponent('.htmlファイルのみアップロードできます')}#video`);
        }
        await db.addMemberMedia(match[1], {
          type: 'html',
          title,
          htmlContent: file.content.toString('utf8'),
          note: (fields.note || '').trim(),
          createdAt: stats.nowStr(),
        });
      } catch (err) {
        return redirect(res, `/admin/member/${match[1]}?error=${encodeURIComponent(err.message || 'HTMLツールの登録に失敗しました')}#video`);
      }
      return redirect(res, `/admin/member/${match[1]}#media-last`);
    }

    match = pathname.match(/^\/admin\/members\/(\d+)\/media\/(\d+)\/delete$/);
    if (match && method === 'POST') {
      await db.removeMemberMedia(match[1], match[2]);
      return redirect(res, `/admin/member/${match[1]}#video`);
    }

    match = pathname.match(/^\/admin\/members\/(\d+)\/media\/(\d+)\/note$/);
    if (match && method === 'POST') {
      const body = await parseBody(req);
      const note = (body.note || '').trim();
      try {
        await db.updateMemberMediaNote(match[1], match[2], note);
      } catch (err) {
        // 対象が見つからない場合などは何もせず戻る
      }
      return redirect(res, `/admin/member/${match[1]}#media-${match[2]}`);
    }

    // 会員が選ぶ専用トレーニング一覧の表示順を1つ上/下に入れ替える
    match = pathname.match(/^\/admin\/members\/(\d+)\/media\/(\d+)\/move$/);
    if (match && method === 'POST') {
      const body = await parseBody(req);
      const direction = body.direction === 'up' ? 'up' : 'down';
      // ▲▼ボタンの並び替えスクリプト(fetch)からの呼び出しは、ページ全体を返さず結果だけ返して速くする
      const fromScript = req.headers['x-requested-with'] === 'fetch';
      try {
        await db.moveMemberMedia(match[1], match[2], direction);
      } catch (err) {
        // 対象が見つからない場合などは何もせず戻る(スクリプトからの場合はエラーを返して画面を読み込み直させる)
        if (fromScript) {
          res.writeHead(500);
          return res.end();
        }
      }
      if (fromScript) {
        res.writeHead(204);
        return res.end();
      }
      return redirect(res, `/admin/member/${match[1]}`);
    }

    // ランクアップ時のお祝いメッセージの文言をバッジごとに設定する
    if (pathname === '/admin/settings/rank-up-message' && method === 'POST') {
      const body = await parseBody(req);
      const rankUpMessages = {};
      stats.STREAK_BADGES.forEach((b) => {
        const val = (body[`rankUpMessage_${b.days}`] || '').trim();
        if (val) rankUpMessages[b.days] = val;
      });
      await db.updateSettings({ rankUpMessages });
      return redirect(res, '/admin?message=' + encodeURIComponent('お祝いメッセージを保存しました'));
    }

    // --- 素材ライブラリ(会員に配る前の動画・画像をまとめて置いておく場所) ---
    if (pathname === '/admin/library' && method === 'GET') {
      return sendHtml(
        res,
        200,
        views.adminLibraryPage({
          library: await db.getLibrary(),
          categories: await db.getLibraryCategories(),
          error: url.searchParams.get('error'),
        })
      );
    }

    if (pathname === '/admin/library/categories/add' && method === 'POST') {
      const body = await parseBody(req);
      try {
        await db.addLibraryCategory(body.name);
      } catch (err) {
        return redirect(res, `/admin/library?error=${encodeURIComponent(err.message)}`);
      }
      return redirect(res, '/admin/library');
    }

    if (pathname === '/admin/library/categories/rename' && method === 'POST') {
      const body = await parseBody(req);
      try {
        await db.renameLibraryCategory(body.oldName, body.newName);
      } catch (err) {
        return redirect(res, `/admin/library?error=${encodeURIComponent(err.message)}`);
      }
      return redirect(res, '/admin/library');
    }

    if (pathname === '/admin/library/categories/delete' && method === 'POST') {
      const body = await parseBody(req);
      try {
        await db.deleteLibraryCategory(body.name);
      } catch (err) {
        return redirect(res, `/admin/library?error=${encodeURIComponent(err.message)}`);
      }
      return redirect(res, '/admin/library');
    }

    if (pathname === '/admin/library/video' && method === 'POST') {
      const body = await parseBody(req);
      const title = (body.title || '').trim();
      const videoUrl = (body.url || '').trim();
      const category = (body.category || '').trim();
      if (title && videoUrl) {
        try {
          await db.addLibraryItem({ type: 'video', title, url: videoUrl, category, createdAt: stats.nowStr() });
        } catch (err) {
          return redirect(res, `/admin/library?error=${encodeURIComponent(err.message)}`);
        }
      }
      return redirect(res, '/admin/library');
    }

    if (pathname === '/admin/library/image' && method === 'POST') {
      const MAX_IMAGE_BYTES = 5 * 1024 * 1024; // 5MB
      const ALLOWED_TYPES = { 'image/jpeg': true, 'image/png': true, 'image/webp': true, 'image/gif': true };
      const EXT_TYPE = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', gif: 'image/gif' };
      try {
        const { fields, files } = await parseMultipart(req);
        const title = (fields.title || '').trim();
        const file = files.image;
        if (!title || !file || !file.content || !file.content.length) {
          return redirect(res, `/admin/library?error=${encodeURIComponent('タイトルと画像ファイルを指定してください')}`);
        }
        if (file.content.length > MAX_IMAGE_BYTES) {
          return redirect(res, `/admin/library?error=${encodeURIComponent('画像は5MBまでです')}`);
        }
        const ext = (file.filename.split('.').pop() || '').toLowerCase();
        const mimeType = ALLOWED_TYPES[file.contentType] ? file.contentType : EXT_TYPE[ext];
        if (!mimeType) {
          return redirect(res, `/admin/library?error=${encodeURIComponent('対応していない画像形式です(jpg/png/webp/gifのみ)')}`);
        }
        await db.addLibraryItem({
          type: 'image',
          title,
          imageData: file.content.toString('base64'),
          mimeType,
          category: (fields.category || '').trim(),
          createdAt: stats.nowStr(),
        });
      } catch (err) {
        return redirect(res, `/admin/library?error=${encodeURIComponent(err.message || '画像の登録に失敗しました')}`);
      }
      return redirect(res, '/admin/library');
    }

    if (pathname === '/admin/library/html' && method === 'POST') {
      const MAX_HTML_BYTES = 500 * 1024; // 500KB(呼吸法ツールなどの自己完結HTML想定)
      try {
        const { fields, files } = await parseMultipart(req);
        const title = (fields.title || '').trim();
        const file = files.htmlFile;
        if (!title || !file || !file.content || !file.content.length) {
          return redirect(res, `/admin/library?error=${encodeURIComponent('タイトルとHTMLファイルを指定してください')}`);
        }
        if (file.content.length > MAX_HTML_BYTES) {
          return redirect(res, `/admin/library?error=${encodeURIComponent('HTMLファイルは500KBまでです')}`);
        }
        const ext = (file.filename.split('.').pop() || '').toLowerCase();
        if (ext !== 'html' && ext !== 'htm') {
          return redirect(res, `/admin/library?error=${encodeURIComponent('.htmlファイルのみアップロードできます')}`);
        }
        await db.addLibraryItem({
          type: 'html',
          title,
          htmlContent: file.content.toString('utf8'),
          category: (fields.category || '').trim(),
          createdAt: stats.nowStr(),
        });
      } catch (err) {
        return redirect(res, `/admin/library?error=${encodeURIComponent(err.message || 'HTMLツールの登録に失敗しました')}`);
      }
      return redirect(res, '/admin/library');
    }

    match = pathname.match(/^\/admin\/library\/(\d+)\/delete$/);
    if (match && method === 'POST') {
      await db.removeLibraryItem(match[1]);
      return redirect(res, '/admin/library');
    }

    match = pathname.match(/^\/admin\/library\/(\d+)\/category$/);
    if (match && method === 'POST') {
      const body = await parseBody(req);
      try {
        await db.updateLibraryItemCategory(match[1], (body.category || '').trim());
      } catch (err) {
        return redirect(res, `/admin/library?error=${encodeURIComponent(err.message || 'カテゴリーの変更に失敗しました')}`);
      }
      return redirect(res, '/admin/library');
    }

    match = pathname.match(/^\/admin\/members\/(\d+)\/media\/from-library\/(\d+)$/);
    if (match && method === 'POST') {
      const body = await parseBody(req);
      const note = (body.note || '').trim();
      try {
        await db.assignLibraryItemToMember(match[1], match[2], note, stats.nowStr());
      } catch (err) {
        return redirect(res, `/admin/member/${match[1]}?error=${encodeURIComponent(err.message)}#video`);
      }
      return redirect(res, `/admin/member/${match[1]}#media-last`);
    }

    if (pathname === '/admin/backup' && method === 'GET') {
      const raw = await db.exportRaw();
      const filename = `training-tracker-backup-${stats.todayStr()}.json`;
      res.writeHead(200, {
        'Content-Type': 'application/json; charset=utf-8',
        'Content-Disposition': `attachment; filename="${filename}"`,
      });
      return res.end(raw);
    }

    // 自動で取っておいた過去のバックアップをダウンロードする
    match = pathname.match(/^\/admin\/backups\/(\d+)$/);
    if (match && method === 'GET') {
      const raw = await db.getBackupRaw(match[1]);
      if (!raw) {
        res.writeHead(404);
        return res.end('バックアップが見つかりません');
      }
      const backups = await db.listBackups();
      const found = backups.find((b) => String(b.id) === match[1]);
      const filename = `training-tracker-backup-${(found && found.date) || stats.todayStr()}.json`;
      res.writeHead(200, {
        'Content-Type': 'application/json; charset=utf-8',
        'Content-Disposition': `attachment; filename="${filename}"`,
      });
      return res.end(raw);
    }

    match = pathname.match(/^\/admin\/member\/(\d+)$/);
    if (match && method === 'GET') {
      const member = await db.getUserById(match[1]);
      if (!member || member.role !== 'member') {
        res.writeHead(404);
        return res.end('会員が見つかりません');
      }
      // 互いに関係ない読み込みはまとめて並行実行する(1つずつ順番に待つと遅くなるため)
      const [checkinRecords, hadUnreadMessages, adminViewMessages, media, library, categories] = await Promise.all([
        db.getCheckinsForUser(member.id),
        db.hasUnreadMessages(member.id, 'admin', user.id),
        db.getMessagesForMember(member.id),
        db.getMediaForMember(member.id),
        db.getLibrary(),
        db.getLibraryCategories(),
      ]);
      const checkins = checkinRecords.map((c) => c.date);
      const memberStreak = stats.currentStreak(checkins);
      const monthlyStreak = stats.currentMonthlyStreak(checkins);
      const earned = stats.rewardsEarned(monthlyStreak);
      const given = member.rewardsGiven || 0;
      const viewMonth = resolveViewMonth(url);
      const currentMonth = stats.monthKey(stats.todayStr());
      // ここでは既読にしない。メッセージ欄が実際に画面に映った時に /admin/members/:id/messages/read で既読にする
      return sendHtml(
        res,
        200,
        views.adminMemberPage({
          member,
          noteSaved: url.searchParams.get('noteSaved') === '1',
          hadUnreadMessages,
          streak: memberStreak,
          weekCount: stats.thisWeekCount(checkins),
          total: checkins.length,
          grid: stats.monthCalendar(checkins, viewMonth),
          monthKeyForGrid: viewMonth,
          prevMonthKey: stats.addMonths(viewMonth, -1),
          nextMonthKey: viewMonth < currentMonth ? stats.addMonths(viewMonth, 1) : null,
          calendarBasePath: `/admin/member/${member.id}`,
          weekly: stats.weeklySeries(checkins, 12),
          monthCount: stats.currentMonthCount(checkins),
          monthlyStreak,
          monthlySeries: stats.monthlySeries(checkins, 6),
          rewardsEarned: earned,
          rewardsGiven: given,
          rewardsPending: Math.max(0, earned - given),
          badges: stats.streakBadges(checkins.length),
          checkinDates: checkins,
          checkinRecords,
          badgeLog: stats.badgeUnlockLog(checkins),
          messages: adminViewMessages,
          media,
          library,
          categories,
          videoError: url.searchParams.get('error'),
        })
      );
    }
  }

  res.writeHead(404);
  res.end('Not found');
}

(async () => {
  try {
    if (typeof db.ensureIndexes === 'function') {
      await db.ensureIndexes();
    }
    await ensureDefaultAdmin();
    server.listen(PORT, () => {
      console.log(`training-tracker running at http://localhost:${PORT} (backend: ${db.backend})`);
    });
  } catch (err) {
    console.error('起動に失敗しました:', err.message);
    process.exit(1);
  }
})();

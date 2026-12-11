// 超シンプルなJSONファイルDB(会員20人程度の小規模利用を想定)
// 自分のPCで動かす場合はこちらが使われる(MONGODB_URIが無い時のデフォルト)
const fs = require('fs');
const path = require('path');
const { MAX_MEMBER_MEDIA, MAX_LIBRARY_ITEMS, DEFAULT_LIBRARY_CATEGORIES_SEED, DEFAULT_LIBRARY_CATEGORY, MAX_LIBRARY_CATEGORIES, todayStr, nowStr } = require('./stats');

const MAX_AUTO_BACKUPS = 14; // 自動バックアップは直近14件だけ残す

const DATA_DIR = path.join(__dirname, 'data');
const DATA_FILE = path.join(DATA_DIR, 'data.json');

function ensureDataFile() {
  if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
  if (!fs.existsSync(DATA_FILE)) {
    fs.writeFileSync(
      DATA_FILE,
      JSON.stringify(
        {
          users: [],
          checkins: [],
          messages: [],
          posts: [],
          sessions: [],
          media: [],
          library: [],
          pushSubscriptions: [],
          settings: { rankUpMessages: {} },
          backups: [],
          nextUserId: 1,
          nextCheckinId: 1,
          nextMessageId: 1,
          nextPostId: 1,
          nextReplyId: 1,
          nextMediaId: 1,
          nextLibraryId: 1,
        },
        null,
        2
      )
    );
  }
}

function load() {
  ensureDataFile();
  const data = JSON.parse(fs.readFileSync(DATA_FILE, 'utf8'));
  // 古いバックアップ/データファイルにも新しい項目が無くても動くようにする
  if (!Array.isArray(data.messages)) data.messages = [];
  if (!Array.isArray(data.posts)) data.posts = [];
  if (!Array.isArray(data.sessions)) data.sessions = [];
  if (!Array.isArray(data.media)) data.media = [];
  if (!Array.isArray(data.library)) data.library = [];
  if (!Array.isArray(data.pushSubscriptions)) data.pushSubscriptions = [];
  if (!data.settings || typeof data.settings !== 'object') data.settings = {};
  if (!data.settings.rankUpMessages || typeof data.settings.rankUpMessages !== 'object') data.settings.rankUpMessages = {};
  if (!Array.isArray(data.backups)) data.backups = [];
  if (typeof data.nextMessageId !== 'number') data.nextMessageId = 1;
  if (typeof data.nextPostId !== 'number') data.nextPostId = 1;
  if (typeof data.nextReplyId !== 'number') data.nextReplyId = 1;
  if (typeof data.nextMediaId !== 'number') {
    data.nextMediaId = data.media.reduce((max, m) => Math.max(max, m.id + 1), 1);
  }
  if (typeof data.nextLibraryId !== 'number') {
    data.nextLibraryId = data.library.reduce((max, m) => Math.max(max, m.id + 1), 1);
  }
  // 旧形式(会員ごとにvideos配列を埋め込んでいた)から、独立したmedia一覧への移行(初回のみ)
  let migrated = false;
  data.users.forEach((u) => {
    if (Array.isArray(u.videos) && u.videos.length) {
      u.videos.forEach((v) => {
        data.media.push({
          id: data.nextMediaId++,
          memberId: u.id,
          type: 'video',
          title: v.title,
          url: v.url,
          createdAt: v.createdAt,
        });
      });
      migrated = true;
    }
    if (Array.isArray(u.videos)) delete u.videos;
  });
  if (migrated) save(data);
  return data;
}

function save(data) {
  fs.writeFileSync(DATA_FILE, JSON.stringify(data, null, 2));
}

// --- ログインセッション(サーバー再起動をまたいでもログイン状態を保つためファイルに保存する) ---
const SESSION_TTL_MS = 1000 * 60 * 60 * 24 * 365 * 10; // 10年(実質無期限)

function createSession(id, user) {
  const data = load();
  const now = Date.now();
  // ついでに期限切れの古いセッションを掃除しておく
  data.sessions = (data.sessions || []).filter((s) => s.expires >= now);
  data.sessions.push({ id, user, expires: now + SESSION_TTL_MS });
  save(data);
}

function getSession(id) {
  if (!id) return null;
  const s = (load().sessions || []).find((x) => x.id === id);
  if (!s) return null;
  if (s.expires < Date.now()) return null;
  return { user: s.user, expires: s.expires };
}

function destroySession(id) {
  const data = load();
  data.sessions = (data.sessions || []).filter((s) => s.id !== id);
  save(data);
}

// その人のログインを全て終了させる(アカウントを削除した時に、削除済みの人がログインしたまま操作できないようにする)
function destroySessionsForUser(userId) {
  const data = load();
  data.sessions = (data.sessions || []).filter((s) => !(s.user && s.user.id === Number(userId)));
  save(data);
}

// --- users ---
function getUserByUsername(username) {
  return load().users.find(u => u.username === username);
}

function getUserById(id) {
  return load().users.find(u => u.id === Number(id));
}

function getAllMembers() {
  return load().users.filter(u => u.role === 'member');
}

// 管理者アカウントの一覧(管理画面の「管理者アカウント」欄で使う。登録順)
function getAllAdmins() {
  return load().users.filter((u) => u.role === 'admin').sort((a, b) => a.id - b.id);
}

function updateUsername(id, username) {
  const data = load();
  const user = data.users.find((u) => u.id === Number(id));
  if (user) {
    user.username = username;
    save(data);
  }
  return user;
}

function createUser({ name, username, passwordHash, role }) {
  const data = load();
  const user = { id: data.nextUserId++, name, username, passwordHash, role, rewardsGiven: 0 };
  data.users.push(user);
  save(data);
  return user;
}

// 特典を1回渡した記録を追加する
function incrementRewardsGiven(id) {
  const data = load();
  const user = data.users.find((u) => u.id === Number(id));
  if (user) {
    user.rewardsGiven = (user.rewardsGiven || 0) + 1;
    save(data);
  }
  return user;
}

function updateUserPassword(id, passwordHash) {
  const data = load();
  const user = data.users.find(u => u.id === Number(id));
  if (user) {
    user.passwordHash = passwordHash;
    save(data);
  }
  return user;
}

// 会員が自分で設定できる表示名(会員画面にだけ反映、管理画面の氏名表示には影響しない)
function updateUserDisplayName(id, displayName) {
  const data = load();
  const user = data.users.find((u) => u.id === Number(id));
  if (user) {
    user.displayName = displayName;
    save(data);
  }
  return user;
}

// 管理者だけが読み書きできる会員ごとのメモ(会員の画面には出さない)
function setMemberAdminNote(id, note) {
  const data = load();
  const user = data.users.find((u) => u.id === Number(id));
  if (user) {
    user.adminNote = String(note || '');
    save(data);
  }
  return user;
}

// ランキングから除外するかどうか(スタッフのテスト用アカウントなどを対象外にするため)
function setMemberRankingExcluded(id, excluded) {
  const data = load();
  const user = data.users.find((u) => u.id === Number(id));
  if (user) {
    user.excludeFromRanking = !!excluded;
    save(data);
  }
  return user;
}

// --- アプリ全体の設定(現時点ではランクアップ時のお祝いメッセージのみ) ---
function getSettings() {
  return { ...load().settings };
}

function updateSettings(patch) {
  const data = load();
  data.settings = { ...data.settings, ...patch };
  save(data);
  return { ...data.settings };
}

// 会員ごとの動画・画像(合わせて最大MAX_MEMBER_MEDIA件、独立した一覧として保存する)
// sortOrderが無い古いデータはidをそのまま並び順として使う(見た目の順番は変わらない)
function getMediaForMember(memberId) {
  return load()
    .media.filter((m) => m.memberId === Number(memberId))
    .map((m) => ({ ...m, sortOrder: m.sortOrder != null ? m.sortOrder : m.id }))
    .sort((a, b) => a.sortOrder - b.sortOrder);
}

// 会員ごとに、最後にトレーニング(動画・画像)を追加した日時 { memberId: 'YYYY-MM-DD HH:MM' }(管理画面の「メニュー更新日」)
function getLatestMediaDates() {
  const out = {};
  load().media.forEach((m) => {
    if (m.createdAt && (!out[m.memberId] || m.createdAt > out[m.memberId])) out[m.memberId] = m.createdAt;
  });
  return out;
}

// 画像そのもの(base64)を1件だけ取り出す(ページHTMLに埋め込まず、専用URLで配信するため)
function getMediaImageById(mediaId) {
  const item = load().media.find((m) => m.id === Number(mediaId));
  if (!item) return null;
  return { memberId: item.memberId, mimeType: item.mimeType, imageData: item.imageData };
}

function addMemberMedia(memberId, { type, title, url, imageData, mimeType, htmlContent, note, createdAt }) {
  const data = load();
  const user = data.users.find((u) => u.id === Number(memberId));
  if (!user) throw new Error('会員が見つかりません');
  const existing = data.media.filter((m) => m.memberId === Number(memberId));
  if (existing.length >= MAX_MEMBER_MEDIA) {
    throw new Error(`動画・画像は合わせて最大${MAX_MEMBER_MEDIA}件までです`);
  }
  const id = data.nextMediaId++;
  const item = { id, memberId: Number(memberId), type, title, url, imageData, mimeType, htmlContent, note, createdAt, sortOrder: id };
  data.media.push(item);
  save(data);
  return item;
}

function removeMemberMedia(memberId, mediaId) {
  const data = load();
  data.media = data.media.filter((m) => !(m.id === Number(mediaId) && m.memberId === Number(memberId)));
  save(data);
}

// 会員の動画・画像一覧の表示順を1つ上/下に入れ替える(direction: 'up' | 'down')
function moveMemberMedia(memberId, mediaId, direction) {
  const data = load();
  const items = data.media
    .filter((m) => m.memberId === Number(memberId))
    .map((m) => {
      if (m.sortOrder == null) m.sortOrder = m.id;
      return m;
    })
    .sort((a, b) => a.sortOrder - b.sortOrder);
  const idx = items.findIndex((m) => m.id === Number(mediaId));
  if (idx === -1) throw new Error('動画・画像が見つかりません');
  const swapIdx = direction === 'up' ? idx - 1 : idx + 1;
  if (swapIdx < 0 || swapIdx >= items.length) {
    save(data); // sortOrderの補完(初回のみ)を保存しておく
    return;
  }
  const tmp = items[idx].sortOrder;
  items[idx].sortOrder = items[swapIdx].sortOrder;
  items[swapIdx].sortOrder = tmp;
  save(data);
}

// 動画・画像のセット数・回数メモを後から編集する(管理者のみ)
function updateMemberMediaNote(memberId, mediaId, note) {
  const data = load();
  const item = data.media.find((m) => m.id === Number(mediaId) && m.memberId === Number(memberId));
  if (!item) throw new Error('動画・画像が見つかりません');
  item.note = note;
  save(data);
  return item;
}

// --- 素材ライブラリ(会員に配る前の動画・画像を管理者がまとめて置いておく場所) ---
// 画像そのもの(base64)を1件だけ取り出す(ページHTMLに埋め込まず、専用URLで配信するため)
function getLibraryImageById(libraryId) {
  const item = load().library.find((m) => m.id === Number(libraryId));
  if (!item) return null;
  return { mimeType: item.mimeType, imageData: item.imageData };
}

function getLibrary() {
  return load()
    .library.slice()
    .sort((a, b) => b.id - a.id);
}

// カテゴリー一覧を保証する(初回はシード値で初期化、「その他」は必ず含める)
function ensureCategories(data) {
  if (!Array.isArray(data.categories) || !data.categories.length) {
    data.categories = DEFAULT_LIBRARY_CATEGORIES_SEED.slice();
  }
  if (!data.categories.includes(DEFAULT_LIBRARY_CATEGORY)) {
    data.categories.push(DEFAULT_LIBRARY_CATEGORY);
  }
  return data.categories;
}

function getLibraryCategories() {
  const data = load();
  const categories = ensureCategories(data);
  save(data);
  return categories.slice();
}

// カテゴリーを追加する(「その他」の手前に挿入し、「その他」が常に最後になるようにする)
function addLibraryCategory(name) {
  const data = load();
  const categories = ensureCategories(data);
  const trimmed = (name || '').trim();
  if (!trimmed) throw new Error('カテゴリー名を入力してください');
  if (trimmed.length > 20) throw new Error('カテゴリー名は20文字までです');
  if (categories.includes(trimmed)) throw new Error('同じ名前のカテゴリーがすでにあります');
  if (categories.length >= MAX_LIBRARY_CATEGORIES) throw new Error(`カテゴリーは最大${MAX_LIBRARY_CATEGORIES}件までです`);
  const otherIdx = categories.indexOf(DEFAULT_LIBRARY_CATEGORY);
  if (otherIdx === -1) categories.push(trimmed);
  else categories.splice(otherIdx, 0, trimmed);
  save(data);
  return categories.slice();
}

// カテゴリー名を変更する(該当する素材のカテゴリーも一緒に更新する)。「その他」は変更不可
function renameLibraryCategory(oldName, newName) {
  const data = load();
  const categories = ensureCategories(data);
  if (oldName === DEFAULT_LIBRARY_CATEGORY) throw new Error('「その他」の名前は変更できません');
  const idx = categories.indexOf(oldName);
  if (idx === -1) throw new Error('カテゴリーが見つかりません');
  const trimmed = (newName || '').trim();
  if (!trimmed) throw new Error('カテゴリー名を入力してください');
  if (trimmed.length > 20) throw new Error('カテゴリー名は20文字までです');
  if (trimmed !== oldName && categories.includes(trimmed)) throw new Error('同じ名前のカテゴリーがすでにあります');
  categories[idx] = trimmed;
  data.library.forEach((item) => {
    if (item.category === oldName) item.category = trimmed;
  });
  save(data);
  return categories.slice();
}

// カテゴリーを削除する(このカテゴリーを使っていた素材は「その他」に移す)。「その他」は削除不可
function deleteLibraryCategory(name) {
  const data = load();
  const categories = ensureCategories(data);
  if (name === DEFAULT_LIBRARY_CATEGORY) throw new Error('「その他」は削除できません');
  const idx = categories.indexOf(name);
  if (idx === -1) throw new Error('カテゴリーが見つかりません');
  categories.splice(idx, 1);
  data.library.forEach((item) => {
    if (item.category === name) item.category = DEFAULT_LIBRARY_CATEGORY;
  });
  save(data);
  return categories.slice();
}

function addLibraryItem({ type, title, url, imageData, mimeType, htmlContent, category, createdAt }) {
  const data = load();
  if (data.library.length >= MAX_LIBRARY_ITEMS) {
    throw new Error(`素材ライブラリは最大${MAX_LIBRARY_ITEMS}件までです`);
  }
  const categories = ensureCategories(data);
  const cat = categories.includes(category) ? category : DEFAULT_LIBRARY_CATEGORY;
  const item = { id: data.nextLibraryId++, type, title, url, imageData, mimeType, htmlContent, category: cat, createdAt };
  data.library.push(item);
  save(data);
  return item;
}

function removeLibraryItem(libraryId) {
  const data = load();
  data.library = data.library.filter((m) => m.id !== Number(libraryId));
  save(data);
}

// ライブラリ素材のカテゴリーを変更する
function updateLibraryItemCategory(libraryId, category) {
  const data = load();
  const categories = ensureCategories(data);
  const item = data.library.find((m) => m.id === Number(libraryId));
  if (!item) throw new Error('素材が見つかりません');
  item.category = categories.includes(category) ? category : DEFAULT_LIBRARY_CATEGORY;
  save(data);
  return item;
}

// ライブラリの素材を、指定した会員の動画・画像一覧にコピーする(ライブラリ側は残る)
function assignLibraryItemToMember(memberId, libraryId, note, createdAt) {
  const data = load();
  const user = data.users.find((u) => u.id === Number(memberId));
  if (!user) throw new Error('会員が見つかりません');
  const libItem = data.library.find((m) => m.id === Number(libraryId));
  if (!libItem) throw new Error('素材が見つかりません');
  const existing = data.media.filter((m) => m.memberId === Number(memberId));
  if (existing.length >= MAX_MEMBER_MEDIA) {
    throw new Error(`動画・画像は合わせて最大${MAX_MEMBER_MEDIA}件までです`);
  }
  const item = {
    id: data.nextMediaId++,
    memberId: Number(memberId),
    type: libItem.type,
    title: libItem.title,
    url: libItem.url,
    imageData: libItem.imageData,
    mimeType: libItem.mimeType,
    htmlContent: libItem.htmlContent,
    note: note || '',
    createdAt,
  };
  data.media.push(item);
  save(data);
  return item;
}

function deleteUser(id) {
  const data = load();
  data.users = data.users.filter(u => u.id !== Number(id));
  data.checkins = data.checkins.filter(c => c.userId !== Number(id));
  save(data);
}

// --- checkins ---
function getCheckinsForUser(userId) {
  return load().checkins.filter(c => c.userId === Number(userId)).sort((a, b) => a.date.localeCompare(b.date));
}

function hasCheckinForDate(userId, date) {
  return load().checkins.some(c => c.userId === Number(userId) && c.date === date);
}

function addCheckin(userId, date) {
  const data = load();
  const exists = data.checkins.some(c => c.userId === Number(userId) && c.date === date);
  if (!exists) {
    data.checkins.push({ id: data.nextCheckinId++, userId: Number(userId), date });
    save(data);
  }
}

function removeCheckin(userId, date) {
  const data = load();
  data.checkins = data.checkins.filter(c => !(c.userId === Number(userId) && c.date === date));
  save(data);
}

// トレーニング内容のメモ(セット数・回数など)を後から追加・編集する。本人のチェックインのみ対象
function updateCheckinNote(userId, date, note) {
  const data = load();
  const c = data.checkins.find((c) => c.userId === Number(userId) && c.date === date);
  if (!c) throw new Error('チェックインが見つかりません');
  c.note = note;
  save(data);
  return c;
}

function getAllCheckins() {
  return load().checkins;
}

// --- 管理者⇔会員の個別メッセージ ---
function getMessagesForMember(memberId) {
  return load()
    .messages.filter((m) => m.memberId === Number(memberId))
    .sort((a, b) => a.id - b.id);
}

// 未読かどうか。会員発信のメッセージは管理者ごとに既読を管理する(readByに既読にした管理者のIDを入れる)ので、
// 管理者が複数いても、1人が開いただけで他の管理者の通知が消えることはない。
// (readはこの仕組みより前に既読になったメッセージの印。read:trueのものは全管理者にとって既読扱い)
function isUnreadFor(m, readerRole, readerId) {
  if (m.read !== false) return false;
  if (readerRole === 'admin') {
    return m.senderRole === 'member' && !(m.readBy || []).includes(Number(readerId));
  }
  return m.senderRole === 'admin';
}

// readerRole(とreaderId)から見て「相手」が送った未読メッセージがあるか(会員ページ・管理者の会員詳細ページの通知に使う)
function hasUnreadMessages(memberId, readerRole, readerId) {
  return load().messages.some((m) => m.memberId === Number(memberId) && isUnreadFor(m, readerRole, readerId));
}

// readerRole(とreaderId)から見て「相手」が送った未読メッセージを既読にする(会員がメッセージ欄を見た時・管理者が会員詳細ページを開いた時に呼ぶ)。
// upToIdを渡すと、そのIDまでのメッセージだけを既読にする(画面を開いた後に届いた、まだ見ていないものを既読にしないため)
function markMessagesRead(memberId, readerRole, readerId, upToId = Infinity) {
  const data = load();
  let changed = false;
  data.messages.forEach((m) => {
    if (m.memberId === Number(memberId) && m.id <= upToId && isUnreadFor(m, readerRole, readerId)) {
      if (readerRole === 'admin') m.readBy = [...(m.readBy || []), Number(readerId)];
      else m.read = true;
      changed = true;
    }
  });
  if (changed) save(data);
}

// 管理者ダッシュボード用: その管理者(adminId)にとって未読の会員発信メッセージがある会員の一覧
function getMembersWithUnreadMessages(adminId) {
  const data = load();
  const memberIds = new Set(
    data.messages.filter((m) => isUnreadFor(m, 'admin', adminId)).map((m) => m.memberId)
  );
  return data.users.filter((u) => memberIds.has(u.id)).map((u) => ({ id: u.id, name: u.name }));
}

function addMessage({ memberId, senderRole, senderName, body, createdAt }) {
  const data = load();
  const message = { id: data.nextMessageId++, memberId: Number(memberId), senderRole, senderName, body, createdAt, read: false };
  data.messages.push(message);
  save(data);
  return message;
}

// 送った本人だけが自分のメッセージを削除できる
function deleteMessage(messageId, requesterRole, requesterId) {
  const data = load();
  const msg = data.messages.find((m) => m.id === Number(messageId));
  if (!msg) throw new Error('メッセージが見つかりません');
  if (msg.senderRole !== requesterRole) {
    throw new Error('このメッセージを削除する権限がありません');
  }
  if (requesterRole === 'member' && msg.memberId !== Number(requesterId)) {
    throw new Error('このメッセージを削除する権限がありません');
  }
  data.messages = data.messages.filter((m) => m.id !== Number(messageId));
  save(data);
}

// --- プッシュ通知の購読情報(ホーム画面に追加したスマホなどに通知を送るため) ---
// 同じ端末から再登録された場合はendpointで上書きする(重複登録・重複通知を防ぐ)
async function addPushSubscription(userId, role, subscription) {
  const data = load();
  if (!Array.isArray(data.pushSubscriptions)) data.pushSubscriptions = [];
  data.pushSubscriptions = data.pushSubscriptions.filter((s) => s.endpoint !== subscription.endpoint);
  data.pushSubscriptions.push({
    userId: Number(userId),
    role,
    endpoint: subscription.endpoint,
    keys: subscription.keys,
    createdAt: nowStr(),
  });
  save(data);
}

async function removePushSubscriptionByEndpoint(endpoint) {
  const data = load();
  if (!Array.isArray(data.pushSubscriptions)) return;
  data.pushSubscriptions = data.pushSubscriptions.filter((s) => s.endpoint !== endpoint);
  save(data);
}

async function getPushSubscriptionsForUser(userId) {
  const data = load();
  return (data.pushSubscriptions || []).filter((s) => s.userId === Number(userId));
}

async function getPushSubscriptionsForRole(role) {
  const data = load();
  return (data.pushSubscriptions || []).filter((s) => s.role === role);
}

// --- 会員向け掲示板(会員が投稿、返信できるのは管理者のみ) ---
function getBoardPosts() {
  return load()
    .posts.slice()
    .sort((a, b) => b.id - a.id);
}

function addBoardPost({ authorId, authorName, body, createdAt }) {
  const data = load();
  const post = { id: data.nextPostId++, authorId: Number(authorId), authorName, body, createdAt, replies: [] };
  data.posts.push(post);
  save(data);
  return post;
}

function addBoardReply({ postId, adminName, body, createdAt }) {
  const data = load();
  const post = data.posts.find((p) => p.id === Number(postId));
  if (!post) throw new Error('投稿が見つかりません');
  if (!Array.isArray(post.replies)) post.replies = [];
  const reply = { id: data.nextReplyId++, adminName, body, createdAt };
  post.replies.push(reply);
  save(data);
  return reply;
}

// 投稿者本人だけが自分の投稿を削除できる
function deleteBoardPost(postId, authorId) {
  const data = load();
  const post = data.posts.find((p) => p.id === Number(postId));
  if (!post) throw new Error('投稿が見つかりません');
  if (post.authorId !== Number(authorId)) {
    throw new Error('この投稿を削除する権限がありません');
  }
  data.posts = data.posts.filter((p) => p.id !== Number(postId));
  save(data);
}

// --- バックアップ / 復元 ---
function exportRaw() {
  return JSON.stringify(load(), null, 2);
}

// 自動バックアップの一覧(中身のデータは含めない、日付が新しい順)
function listBackups() {
  return load()
    .backups.map((b) => ({ id: b.id, date: b.date, createdAt: b.createdAt }))
    .sort((a, b) => b.date.localeCompare(a.date));
}

// 自動バックアップの中身(JSON文字列)を1件取得する
function getBackupRaw(id) {
  const b = load().backups.find((x) => x.id === Number(id));
  return b ? b.data : null;
}

// 1日1回、まだ今日のバックアップが無ければ自動で作成する(会員・管理者どちらかがアクセスした時に呼ばれる)
// 古いものは自動で削除し、件数が増えすぎないようにする
async function ensureDailyBackup() {
  const data = load();
  const today = todayStr();
  const already = data.backups.some((b) => b.date === today);
  if (already) return;
  const { backups, ...rest } = data; // バックアップ自体の中に一覧を含めて肥大化しないようにする
  const nextId = data.backups.reduce((max, b) => Math.max(max, b.id + 1), 1);
  data.backups.push({ id: nextId, date: today, createdAt: nowStr(), data: JSON.stringify(rest) });
  data.backups.sort((a, b) => b.date.localeCompare(a.date));
  if (data.backups.length > MAX_AUTO_BACKUPS) {
    data.backups = data.backups.slice(0, MAX_AUTO_BACKUPS);
  }
  save(data);
}

function importRaw(jsonStr) {
  const parsed = JSON.parse(jsonStr);
  if (!Array.isArray(parsed.users) || !Array.isArray(parsed.checkins)) {
    throw new Error('バックアップファイルの形式が正しくありません');
  }
  if (typeof parsed.nextUserId !== 'number') {
    parsed.nextUserId = parsed.users.reduce((max, u) => Math.max(max, u.id + 1), 1);
  }
  if (typeof parsed.nextCheckinId !== 'number') {
    parsed.nextCheckinId = parsed.checkins.reduce((max, c) => Math.max(max, c.id + 1), 1);
  }
  if (!Array.isArray(parsed.messages)) parsed.messages = [];
  if (!Array.isArray(parsed.posts)) parsed.posts = [];
  if (typeof parsed.nextMessageId !== 'number') {
    parsed.nextMessageId = parsed.messages.reduce((max, m) => Math.max(max, m.id + 1), 1);
  }
  if (typeof parsed.nextPostId !== 'number') {
    parsed.nextPostId = parsed.posts.reduce((max, p) => Math.max(max, p.id + 1), 1);
  }
  if (typeof parsed.nextReplyId !== 'number') {
    const allReplyIds = parsed.posts.flatMap((p) => (p.replies || []).map((r) => r.id));
    parsed.nextReplyId = allReplyIds.length ? Math.max(...allReplyIds) + 1 : 1;
  }
  if (!Array.isArray(parsed.media)) parsed.media = [];
  if (typeof parsed.nextMediaId !== 'number') {
    parsed.nextMediaId = parsed.media.reduce((max, m) => Math.max(max, m.id + 1), 1);
  }
  if (!Array.isArray(parsed.library)) parsed.library = [];
  if (typeof parsed.nextLibraryId !== 'number') {
    parsed.nextLibraryId = parsed.library.reduce((max, m) => Math.max(max, m.id + 1), 1);
  }
  if (!Array.isArray(parsed.backups)) parsed.backups = [];
  save(parsed);
}

module.exports = {
  setMemberAdminNote,
  backend: 'file',
  createSession,
  destroySessionsForUser,
  getSession,
  destroySession,
  getUserByUsername,
  getUserById,
  getAllMembers,
  getAllAdmins,
  updateUsername,
  createUser,
  updateUserPassword,
  updateUserDisplayName,
  setMemberRankingExcluded,
  deleteUser,
  getCheckinsForUser,
  hasCheckinForDate,
  addCheckin,
  removeCheckin,
  updateCheckinNote,
  getAllCheckins,
  incrementRewardsGiven,
  getMediaForMember,
  getLatestMediaDates,
  getMediaImageById,
  addMemberMedia,
  removeMemberMedia,
  moveMemberMedia,
  updateMemberMediaNote,
  getSettings,
  updateSettings,
  getLibrary,
  getLibraryImageById,
  getLibraryCategories,
  addLibraryCategory,
  renameLibraryCategory,
  deleteLibraryCategory,
  addLibraryItem,
  removeLibraryItem,
  updateLibraryItemCategory,
  assignLibraryItemToMember,
  getMessagesForMember,
  hasUnreadMessages,
  markMessagesRead,
  getMembersWithUnreadMessages,
  addMessage,
  deleteMessage,
  addPushSubscription,
  removePushSubscriptionByEndpoint,
  getPushSubscriptionsForUser,
  getPushSubscriptionsForRole,
  getBoardPosts,
  addBoardPost,
  addBoardReply,
  deleteBoardPost,
  exportRaw,
  importRaw,
  listBackups,
  getBackupRaw,
  ensureDailyBackup,
};

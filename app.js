// =====================================================
// app.js : 画面の動き・権限管理・監査ログ
// =====================================================
'use strict';

const KEY = 'shika_kenshin_demo_v1';         // localStorage のキー
const SESSION_KEY = 'shika_kenshin_session';  // sessionStorage のキー
const SESSION_LIMIT_MS = 15 * 60 * 1000;      // 15分操作がなければ自動ログアウト

let DB = null;
let current = null;          // ログイン中のユーザー
let map = null, mapLayer = null;
let stationCands = [];
let selectedStation = null;  // 従業員以外が駅で検索するとき用
let searchCenter = null;
let sessionTimer = null;

const ROLE = { employee: '従業員', hr: '健康管理部門', clinic: '歯科クリニック', admin: '運営（RedCharm）' };
const DISCLOSURE = {
  full: '全項目を会社に開示する',
  grade: '判定（A/B/C）だけ会社に開示する',
  none: '受診したかどうかだけ（結果は会社に見せない）'
};
const GRADE = { A: '異常なし', B: '要指導（セルフケア改善）', C: '要精密検査・要治療' };

const TABS = [
  { id: 'search', label: '🔍 さがす・予約',       roles: ['employee', 'hr'] },
  { id: 'mine',   label: '🦷 わたしの健診',       roles: ['employee'] },
  { id: 'hr',     label: '📊 会社ダッシュボード', roles: ['hr'] },
  { id: 'clinic', label: '🏥 クリニック業務',     roles: ['clinic'] },
  { id: 'learn',  label: '🎬 学ぶ',               roles: ['employee', 'hr'] },
  { id: 'audit',  label: '🔐 監査ログ',           roles: ['hr', 'admin'] }
];

// ---------- 小さな道具 ----------
const $ = s => document.querySelector(s);
// XSS対策：画面に出す文字は必ずエスケープ
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
function hashStr(s) { let h = 0; for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0; return Math.abs(h); }
function ymd(d) { return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; }
const WD = '日月火水木金土';
function fmtJ(ds) { const d = new Date(ds + 'T00:00:00'); return `${d.getMonth() + 1}/${d.getDate()}(${WD[d.getDay()]})`; }
const fmtDT = iso => new Date(iso).toLocaleString('ja-JP');
const gradeBadge = g => `<span class="grade grade-${esc(g)}">${esc(g)}</span>`;

// ---------- データ保存（localStorage） ----------
function loadDB() {
  try { DB = JSON.parse(localStorage.getItem(KEY)); } catch (e) { DB = null; }
  if (!DB || DB.version !== SEED.version) { DB = structuredClone(SEED); saveDB(); }
}
function saveDB() { localStorage.setItem(KEY, JSON.stringify(DB)); }
const userById = id => DB.users.find(u => u.id === id);
const clinicById = id => DB.clinics.find(c => c.id === id);
const companyById = id => DB.companies.find(c => c.id === id);

// ---------- 監査ログ（ハッシュチェーンで改ざん検知） ----------
async function sha256(text) {
  if (window.crypto && crypto.subtle) {
    const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
    return [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('');
  }
  return 'h' + hashStr(text).toString(16); // 予備（暗号化APIが使えない環境用）
}
const logPayload = e => [e.prevHash, e.at, e.actorId, e.role, e.companyId, e.action, e.detail].join('|');

let auditQueue = Promise.resolve();
// ※ detail には健診結果の中身を入れない（ID・件数・設定値だけ）
function audit(action, detail = {}, companyId) {
  const e = {
    id: uid(), at: new Date().toISOString(),
    actorId: current ? current.id : '-', actorName: current ? current.name : '-', role: current ? current.role : '-',
    companyId: companyId !== undefined ? companyId : (current && current.companyId) || null,
    action, detail: JSON.stringify(detail)
  };
  auditQueue = auditQueue.then(async () => {
    e.prevHash = DB.logs.length ? DB.logs[DB.logs.length - 1].hash : 'GENESIS';
    e.hash = await sha256(logPayload(e));
    DB.logs.push(e);
    saveDB();
  });
  return auditQueue;
}

async function verifyChain() {
  let prev = 'GENESIS';
  for (let i = 0; i < DB.logs.length; i++) {
    const e = DB.logs[i];
    if (e.prevHash !== prev || e.hash !== await sha256(logPayload(e))) return { ok: false, index: i, entry: e };
    prev = e.hash;
  }
  return { ok: true, count: DB.logs.length };
}

// ---------- 権限：誰がどこまで見られるか ----------
function viewLevel(viewer, rec) {
  if (!viewer || !rec) return null;
  if (viewer.role === 'employee') return rec.userId === viewer.id ? 'full' : null;
  if (viewer.role === 'clinic') return rec.clinicId === viewer.clinicId ? 'full' : null;
  if (viewer.role === 'hr') {
    if (rec.companyId !== viewer.companyId) return null;
    const owner = userById(rec.userId);
    return { full: 'full', grade: 'grade', none: 'attended' }[(owner && owner.disclosure) || 'none'];
  }
  return null; // 運営は個人の健診データを見られない（最小権限の原則）
}

// ---------- ログイン / セッション ----------
function renderLogin() {
  $('#loginList').innerHTML = DB.users.map(u => {
    const sub = u.companyId ? companyById(u.companyId).name : u.clinicId ? clinicById(u.clinicId).name : 'サービス運営';
    return `<button class="user-card" data-action="login" data-id="${u.id}">
      <span class="role role-${u.role}">${ROLE[u.role]}</span>
      <strong>${esc(u.name)}</strong><small>${esc(sub)}</small></button>`;
  }).join('');
}

async function login(id) {
  current = userById(id);
  if (!current) return;
  sessionStorage.setItem(SESSION_KEY, id);
  audit('LOGIN');
  startApp();
}

function logout(reason = 'LOGOUT') {
  if (current) audit(reason);
  current = null;
  sessionStorage.removeItem(SESSION_KEY);
  clearTimeout(sessionTimer);
  $('#app').hidden = true;
  $('#login').hidden = false;
  $('#whoami').innerHTML = '';
  closeModal();
  renderLogin();
}

function touch() {
  if (!current) return;
  clearTimeout(sessionTimer);
  sessionTimer = setTimeout(() => {
    logout('AUTO_LOGOUT');
    alert('15分間操作がなかったため、安全のためログアウトしました。');
  }, SESSION_LIMIT_MS);
}

function startApp() {
  $('#login').hidden = true;
  $('#app').hidden = false;
  $('#whoami').innerHTML = `<span class="role role-${current.role}">${ROLE[current.role]}</span> ${esc(current.name)} さん
    <button class="btn small ghost" data-action="logout">ログアウト</button>`;
  const tabs = TABS.filter(t => t.roles.includes(current.role));
  $('#tabs').innerHTML = tabs.map(t => `<button data-action="tab" data-id="${t.id}">${t.label}</button>`).join('');
  searchCenter = null; selectedStation = null; stationCands = [];
  showTab(tabs[0].id);
  touch();
}

const RENDER = { search: renderSearch, mine: renderMine, hr: renderHR, clinic: renderClinic, learn: renderLearn, audit: renderAudit };
function showTab(id) {
  document.querySelectorAll('.tab').forEach(s => { s.hidden = s.id !== 'tab-' + id; });
  document.querySelectorAll('#tabs button').forEach(b => b.classList.toggle('active', b.dataset.id === id));
  RENDER[id] && RENDER[id]();
}

// =====================================================
// 🔍 さがす・予約
// =====================================================
function msg(html) { $('#searchMsg').innerHTML = html; }

function renderSearch() {
  const st = current.role === 'employee' ? current.station : selectedStation;
  $('#stationCurrent').innerHTML = st
    ? `基準の駅：<strong>${esc(st.name)}駅</strong>（${esc(st.line)}）`
    : '駅がまだ設定されていません。駅名で検索して選んでください。';
  $('#stationCands').innerHTML = '';
  updateModeBoxes();
  initMap();
  if (!searchCenter) runSearch();
}

function updateModeBoxes() {
  const mode = document.querySelector('input[name=mode]:checked').value;
  $('#mode-station').hidden = mode !== 'station';
  $('#mode-address').hidden = mode !== 'address';
}

function initMap() {
  if (typeof L === 'undefined') { $('#map').innerHTML = '<p class="msg pad">地図を読み込めませんでした（通信状況を確認してください）</p>'; return; }
  if (map) { setTimeout(() => map.invalidateSize(), 60); return; }
  map = L.map('map').setView([35.6812, 139.7671], 12);
  // 国土地理院の地図タイル（APIキー不要）
  L.tileLayer('https://cyberjapandata.gsi.go.jp/xyz/pale/{z}/{x}/{y}.png', {
    maxZoom: 18,
    attribution: '<a href="https://maps.gsi.go.jp/development/ichiran.html" target="_blank">地理院タイル</a> | 歯科データ &copy; OpenStreetMap contributors'
  }).addTo(map);
  mapLayer = L.layerGroup().addTo(map);
}

async function resolveCenter() {
  const mode = document.querySelector('input[name=mode]:checked').value;
  if (mode === 'company') {
    const c = companyById(current.companyId);
    return { lat: c.lat, lng: c.lng, label: c.name + '（会社）', mode };
  }
  if (mode === 'station') {
    const st = current.role === 'employee' ? current.station : selectedStation;
    if (!st) { msg('先に「駅を検索」で最寄り駅を選んでください。'); return null; }
    return { lat: st.lat, lng: st.lng, label: st.name + '駅', mode };
  }
  const q = $('#addressInput').value.trim();
  if (!q) { msg('住所を入力してください。'); return null; }
  msg('住所を位置情報に変換しています…（国土地理院API）');
  const r = await geocodeAddress(q);
  if (!r) { msg('住所が見つかりませんでした。'); return null; }
  return { ...r, mode };
}

async function runSearch() {
  try {
    const center = await resolveCenter();
    if (!center) return;
    searchCenter = center;
    const rKm = Number($('#radius').value);
    const hits = DB.clinics
      .map(c => ({ ...c, dist: distanceKm(center, c) }))
      .filter(c => c.dist <= rKm)
      .sort((a, b) => a.dist - b.dist);
    renderResults(hits);
    drawMap(center, rKm, hits, []);
    msg(`<strong>${esc(center.label)}</strong> から半径${rKm}km：健診受け入れクリニック <strong>${hits.length}件</strong>`);
    // 位置そのものはログに残さない（プライバシー配慮）
    audit('SEARCH_CLINICS', { mode: center.mode, radiusKm: rKm, hits: hits.length });

    if ($('#showOsm').checked) {
      $('#osmResults').innerHTML = '<p class="msg">周辺の歯科医院を OpenStreetMap から取得中…</p>';
      try {
        const osm = await fetchDentistsOSM(center, rKm);
        drawMap(center, rKm, hits, osm);
        renderOsm(osm);
      } catch (err) {
        $('#osmResults').innerHTML = `<p class="msg error">OpenStreetMapの取得に失敗しました：${esc(err.message)}</p>`;
      }
    } else {
      $('#osmResults').innerHTML = '';
    }
  } catch (err) {
    msg(`<span class="error">通信エラー：${esc(err.message)}</span>`);
  }
}

function drawMap(center, rKm, hits, osm) {
  if (!map) return;
  mapLayer.clearLayers();
  L.circle([center.lat, center.lng], { radius: rKm * 1000, color: '#0e9f8e', weight: 1.5, fillOpacity: 0.06 }).addTo(mapLayer);
  osm.forEach(o => L.circleMarker([o.lat, o.lng], { radius: 4, color: '#8a8a8a', weight: 1, fillColor: '#c8c8c8', fillOpacity: 0.9 })
    .bindPopup(`${esc(o.name)}<br><small>未提携（OpenStreetMap）</small>`).addTo(mapLayer));
  hits.forEach(c => L.circleMarker([c.lat, c.lng], { radius: 9, color: '#fff', weight: 2, fillColor: '#d6336c', fillOpacity: 1 })
    .bindPopup(`<strong>${esc(c.name)}</strong><br>${c.dist.toFixed(1)}km・健診受入`).addTo(mapLayer));
  L.circleMarker([center.lat, center.lng], { radius: 8, color: '#fff', weight: 3, fillColor: '#1f2d3d', fillOpacity: 1 })
    .bindPopup(esc(center.label)).addTo(mapLayer);
  map.fitBounds(L.latLng(center.lat, center.lng).toBounds(rKm * 2000));
}

function renderResults(hits) {
  if (!hits.length) {
    $('#results').innerHTML = '<div class="card empty">この範囲には健診受け入れクリニックがありません。半径を広げてみてください。</div>';
    return;
  }
  $('#results').innerHTML = `<h3 class="section-title">健診を受け入れているクリニック</h3>` + hits.map(c => `
    <article class="card clinic">
      <div class="clinic-head">
        <div>
          <h4>${esc(c.name)}</h4>
          <p class="sub">${esc(c.area)}・<strong>${c.dist.toFixed(1)}km</strong>・診療日 ${c.days.map(d => WD[d]).join('')}</p>
          <p>${c.features.map(f => `<span class="chip">${esc(f)}</span>`).join('')}<span class="chip ok">企業健診 受入</span></p>
        </div>
        <button class="btn" data-action="showSlots" data-id="${c.id}">空き日程を見る</button>
      </div>
      <div class="slots" id="slots-${c.id}"></div>
    </article>`).join('');
}

function renderOsm(osm) {
  $('#osmResults').innerHTML = `
    <details class="card">
      <summary>周辺の未提携の歯科医院（OpenStreetMap）<strong>${osm.length}件</strong> ― 今後の提携候補</summary>
      <p class="sub">※公開地図データの登録内容です。健診の受け入れ・予約はできません。</p>
      <ul class="osm-list">${osm.slice(0, 60).map(o => `<li>${esc(o.name)} <small>${o.dist.toFixed(1)}km</small></li>`).join('')}</ul>
    </details>`;
}

// 予約枠をつくる（今日の翌日から14日分）
function slotsFor(c) {
  const out = [];
  const today = new Date();
  for (let i = 1; i <= 14; i++) {
    const d = new Date(today); d.setDate(today.getDate() + i);
    if (!c.days.includes(d.getDay())) continue;
    const ds = ymd(d);
    c.times.forEach(t => {
      const id = `${c.id}_${ds}_${t}`;
      const takenByOthers = hashStr(id) % 4 === 0; // デモ用：一部の枠は他社予約済み
      const taken = takenByOthers || DB.reservations.some(r => r.slotId === id && r.status !== 'cancelled');
      out.push({ id, date: ds, time: t, taken });
    });
  }
  return out;
}

function showSlots(clinicId) {
  const c = clinicById(clinicId);
  const box = $('#slots-' + clinicId);
  if (!box) return;
  const slots = slotsFor(c);
  const byDate = {};
  slots.forEach(s => { (byDate[s.date] = byDate[s.date] || []).push(s); });
  const canBook = current.role === 'employee';
  box.innerHTML = (canBook ? '' : '<p class="sub">※予約は従業員アカウントで行います。</p>') +
    Object.entries(byDate).map(([date, list]) => `
      <div class="slot-row"><span class="slot-date">${fmtJ(date)}</span>
      ${list.map(s => `<button class="slot" ${s.taken || !canBook ? 'disabled' : ''} data-action="book" data-slot="${s.id}" data-clinic="${c.id}">${s.time}${s.taken ? ' ×' : ''}</button>`).join('')}
      </div>`).join('');
}

function book(slotId, clinicId) {
  if (current.role !== 'employee') return;
  const active = DB.reservations.find(r => r.userId === current.id && r.status === 'reserved');
  if (active) {
    alert(`すでに予約があります（${fmtJ(active.date)} ${active.time} ${clinicById(active.clinicId).name}）。\n変更するときは「わたしの健診」からキャンセルしてください。`);
    return;
  }
  const c = clinicById(clinicId);
  const [, date, time] = slotId.split('_');
  if (slotsFor(c).find(s => s.id === slotId).taken) { alert('この枠はすでに埋まっています。'); return; }
  if (!confirm(`${c.name}\n${fmtJ(date)} ${time} で予約しますか？`)) return;
  const r = { id: uid(), userId: current.id, companyId: current.companyId, clinicId, slotId, date, time, status: 'reserved', createdAt: new Date().toISOString() };
  DB.reservations.push(r);
  saveDB();
  audit('CREATE_RESERVATION', { reservationId: r.id, clinicId });
  alert('予約しました！「わたしの健診」タブで確認できます。');
  showSlots(clinicId);
}

async function doStationSearch() {
  const q = $('#stationInput').value.trim();
  if (!q) return;
  $('#stationCands').innerHTML = '<p class="msg">検索中…（HeartRails Express API）</p>';
  try {
    stationCands = await searchStations(q);
    $('#stationCands').innerHTML = stationCands.length
      ? stationCands.map((s, i) => `<button class="chip-btn" data-action="pickStation" data-i="${i}">${esc(s.name)}駅 <small>${esc(s.prefecture)}／${esc(s.line)}</small></button>`).join('')
      : '<p class="msg">駅が見つかりませんでした。</p>';
  } catch (err) {
    $('#stationCands').innerHTML = `<p class="msg error">駅検索に失敗しました：${esc(err.message)}</p>`;
  }
}

function pickStation(i) {
  const s = stationCands[i];
  if (!s) return;
  const st = { name: s.name, line: s.line, prefecture: s.prefecture, lat: s.lat, lng: s.lng };
  if (current.role === 'employee') {
    current.station = st;
    saveDB();
    audit('UPDATE_STATION', {}); // 駅名そのものは記録しない
  } else {
    selectedStation = st;
  }
  document.querySelector('input[name=mode][value=station]').checked = true;
  renderSearch();
  runSearch();
}

// =====================================================
// 🦷 わたしの健診（従業員）
// =====================================================
function renderMine() {
  const u = current;
  const res = DB.reservations.filter(r => r.userId === u.id && r.status === 'reserved').sort((a, b) => a.slotId.localeCompare(b.slotId));
  const recs = DB.records.filter(r => r.userId === u.id).sort((a, b) => b.date.localeCompare(a.date));
  $('#tab-mine').innerHTML = `
    <div class="grid2">
      <div class="card">
        <h3>📅 予約中の健診</h3>
        ${res.length ? res.map(r => `
          <div class="row-item"><div><strong>${fmtJ(r.date)} ${esc(r.time)}</strong><br><span class="sub">${esc(clinicById(r.clinicId).name)}</span></div>
          <button class="btn small ghost" data-action="cancelRes" data-id="${r.id}">キャンセル</button></div>`).join('')
        : '<p class="sub">予約はありません。「さがす・予約」から予約できます。</p>'}
      </div>
      <form class="card" data-form="disclosure">
        <h3>🔒 会社への開示範囲</h3>
        <p class="sub">健診結果は個人情報です。会社（健康管理部門）にどこまで見せるかは、あなたが決められます。変更は記録されます。</p>
        ${Object.entries(DISCLOSURE).map(([k, v]) => `<label class="radio"><input type="radio" name="disclosure" value="${k}" ${u.disclosure === k ? 'checked' : ''}> ${v}</label>`).join('')}
        <button class="btn primary">保存する</button>
      </form>
    </div>
    <div class="card">
      <h3>🦷 健診結果</h3>
      ${recs.length ? recs.map(r => recordTable(r)).join('') : '<p class="sub">まだ結果はありません。</p>'}
    </div>
    <div class="card">
      <h3>📦 わたしのデータ</h3>
      <p class="sub">最寄り駅：${u.station ? esc(u.station.name) + '駅' : '未設定'}（「さがす・予約」タブで変更できます）</p>
      <button class="btn ghost" data-action="exportMine">自分のデータをダウンロード（JSON）</button>
    </div>`;
}

function recordTable(r, level = 'full') {
  const clinic = clinicById(r.clinicId);
  if (level === 'attended') return `<div class="record"><strong>${fmtJ(r.date)}</strong> 受診済み <span class="lock">🔒 結果は本人の設定により非開示</span></div>`;
  if (level === 'grade') return `<div class="record"><strong>${fmtJ(r.date)}</strong> 判定 ${gradeBadge(r.grade)} ${esc(GRADE[r.grade])} <span class="lock">🔒 詳細は非開示</span></div>`;
  return `<div class="record">
    <div class="record-head"><strong>${r.date.replace(/-/g, '/')}</strong>　${esc(clinic ? clinic.name : '')}　判定 ${gradeBadge(r.grade)} ${esc(GRADE[r.grade])}</div>
    <table class="kv">
      <tr><th>要治療のむし歯</th><td>${esc(r.decayed)} 本</td><th>歯周ポケット（最大）</th><td>${esc(r.pocketMax)} mm</td></tr>
      <tr><th>歯石</th><td>${esc(r.calculus)}</td><th>歯ぐきの状態</th><td>${esc(r.gum)}</td></tr>
      <tr><th>歯科医師コメント</th><td colspan="3">${esc(r.comment)}</td></tr>
    </table></div>`;
}

function cancelRes(id) {
  const r = DB.reservations.find(x => x.id === id && x.userId === current.id);
  if (!r || !confirm('この予約をキャンセルしますか？')) return;
  r.status = 'cancelled';
  saveDB();
  audit('CANCEL_RESERVATION', { reservationId: id });
  renderMine();
}

function exportMine() {
  const u = current;
  const data = {
    exportedAt: new Date().toISOString(),
    user: { id: u.id, name: u.name, disclosure: u.disclosure, station: u.station },
    reservations: DB.reservations.filter(r => r.userId === u.id),
    records: DB.records.filter(r => r.userId === u.id)
  };
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }));
  a.download = `my-dental-data-${ymd(new Date())}.json`;
  a.click();
  URL.revokeObjectURL(a.href);
  audit('EXPORT_OWN_DATA', { records: data.records.length });
}

// =====================================================
// 📊 会社ダッシュボード（健康管理部門）
// =====================================================
function learningActive(co) { return co && co.learning.active && co.learning.until && new Date(co.learning.until) > new Date(); }

function renderHR() {
  const co = companyById(current.companyId);
  const emps = DB.users.filter(u => u.role === 'employee' && u.companyId === co.id);
  const yearAgo = new Date(); yearAgo.setFullYear(yearAgo.getFullYear() - 1);
  const latest = id => DB.records.filter(r => r.userId === id).sort((a, b) => b.date.localeCompare(a.date))[0];
  const attended = emps.filter(e => { const r = latest(e.id); return r && new Date(r.date) >= yearAgo; }).length;
  const reserved = emps.filter(e => DB.reservations.some(r => r.userId === e.id && r.status === 'reserved')).length;
  // 判定の集計は「判定を開示している人」だけ
  const dist = { A: 0, B: 0, C: 0 };
  let counted = 0;
  emps.forEach(e => { const r = latest(e.id); if (r && e.disclosure !== 'none') { dist[r.grade]++; counted++; } });
  const pct = n => counted ? Math.round(n / counted * 100) : 0;

  $('#tab-hr').innerHTML = `
    <div class="stats">
      <div class="stat"><span>対象従業員</span><strong>${emps.length}<small>人</small></strong></div>
      <div class="stat"><span>直近1年の受診</span><strong>${attended}<small>/${emps.length}人</small></strong></div>
      <div class="stat"><span>予約中</span><strong>${reserved}<small>人</small></strong></div>
      <div class="stat wide"><span>最新の判定（開示者${counted}人の集計）</span>
        <div class="bar">${['A', 'B', 'C'].map(g => `<div class="seg seg-${g}" style="flex:${dist[g] || 0.0001}">${dist[g] ? g + ' ' + pct(dist[g]) + '%' : ''}</div>`).join('')}</div>
      </div>
    </div>
    <div class="card">
      <h3>👥 従業員ごとの状況</h3>
      <p class="sub">表示される範囲は、従業員本人が決めた開示設定に従います。閲覧はすべて監査ログに記録されます。</p>
      <table class="list">
        <thead><tr><th>氏名</th><th>開示設定</th><th>予約</th><th>最新受診</th><th>判定</th><th></th></tr></thead>
        <tbody>${emps.map(e => {
          const r = latest(e.id);
          const lv = r ? viewLevel(current, r) : null;
          const res = DB.reservations.find(x => x.userId === e.id && x.status === 'reserved');
          return `<tr>
            <td>${esc(e.name)}</td>
            <td><span class="chip">${{ full: '全項目', grade: '判定のみ', none: '非開示' }[e.disclosure]}</span></td>
            <td>${res ? fmtJ(res.date) : '―'}</td>
            <td>${r ? r.date.replace(/-/g, '/') : '未受診'}</td>
            <td>${r ? (lv === 'full' || lv === 'grade' ? gradeBadge(r.grade) : '🔒') : '―'}</td>
            <td>${r && lv === 'full' ? `<button class="btn small" data-action="hrDetail" data-id="${r.id}">詳細</button>` : ''}</td>
          </tr>`;
        }).join('')}</tbody>
      </table>
    </div>
    <div class="card">
      <h3>🎬 ラーニングオプション</h3>
      ${learningActive(co)
        ? `<p>契約中：<strong>${new Date(co.learning.until).toLocaleDateString('ja-JP')}</strong> まで、従業員は学習動画を無料で見られます。</p>
           <button class="btn ghost" data-action="learningOff">契約を終了する（デモ）</button>`
        : `<p class="sub">契約すると、所属する従業員が働く世代向けの口腔ケア動画を<strong>90日間無料</strong>で見られます。</p>
           <button class="btn primary" data-action="learningOn">90日プランを契約する（デモ・決済なし）</button>`}
    </div>`;
  audit('VIEW_HR_DASHBOARD', { employees: emps.length });
}

function hrDetail(recordId) {
  const r = DB.records.find(x => x.id === recordId);
  const lv = viewLevel(current, r);
  if (lv !== 'full') {
    audit('ACCESS_DENIED', { recordId });
    alert('この結果を見る権限がありません。');
    return;
  }
  openModal(`<h3>${esc(userById(r.userId).name)} さんの健診結果</h3>${recordTable(r, 'full')}<p class="sub">この閲覧は監査ログに記録されました。</p>`);
  audit('VIEW_RECORD', { recordId, ownerId: r.userId, level: lv });
}

function setLearning(on) {
  const co = companyById(current.companyId);
  if (on) {
    if (!confirm('ラーニングオプション（90日）を契約しますか？\n※デモのため実際の決済は発生しません')) return;
    const until = new Date(); until.setDate(until.getDate() + 90);
    co.learning = { active: true, until: until.toISOString() };
  } else {
    if (!confirm('ラーニングオプションを終了しますか？')) return;
    co.learning = { active: false, until: null };
  }
  saveDB();
  audit(on ? 'LEARNING_SUBSCRIBE' : 'LEARNING_CANCEL', { days: on ? 90 : 0 });
  renderHR();
}

// =====================================================
// 🏥 クリニック業務
// =====================================================
function renderClinic() {
  const k = clinicById(current.clinicId);
  const res = DB.reservations.filter(r => r.clinicId === k.id && r.status !== 'cancelled').sort((a, b) => a.slotId.localeCompare(b.slotId));
  const recs = DB.records.filter(r => r.clinicId === k.id).sort((a, b) => b.date.localeCompare(a.date));
  $('#tab-clinic').innerHTML = `
    <div class="card">
      <h3>📅 ${esc(k.name)} の健診予約</h3>
      ${res.length ? `<table class="list"><thead><tr><th>日時</th><th>受診者</th><th>会社</th><th>状態</th><th></th></tr></thead><tbody>
        ${res.map(r => `<tr><td>${fmtJ(r.date)} ${esc(r.time)}</td><td>${esc(userById(r.userId).name)}</td><td>${esc(companyById(r.companyId).name)}</td>
          <td>${r.status === 'done' ? '<span class="chip ok">結果入力済</span>' : '<span class="chip">予約</span>'}</td>
          <td>${r.status === 'reserved' ? `<button class="btn small primary" data-action="openResult" data-id="${r.id}">結果を入力</button>` : ''}</td></tr>`).join('')}
        </tbody></table>`
      : '<p class="sub">予約はまだありません。従業員アカウントで予約すると、ここに表示されます。</p>'}
    </div>
    <div class="card">
      <h3>📝 このクリニックで入力した結果</h3>
      ${recs.length ? recs.map(r => `<p>${r.date.replace(/-/g, '/')}　${esc(userById(r.userId).name)}　${gradeBadge(r.grade)}</p>`).join('') : '<p class="sub">まだありません。</p>'}
    </div>`;
}

function openResult(resId) {
  const r = DB.reservations.find(x => x.id === resId && x.clinicId === current.clinicId);
  if (!r) return;
  openModal(`
    <h3>健診結果の入力</h3>
    <p class="sub">${esc(userById(r.userId).name)} さん／${fmtJ(r.date)} ${esc(r.time)}</p>
    <form data-form="result" data-id="${r.id}" class="form">
      <label>総合判定
        <select name="grade" required>${Object.entries(GRADE).map(([k, v]) => `<option value="${k}">${k}：${v}</option>`).join('')}</select></label>
      <label>要治療のむし歯（本）<input type="number" name="decayed" min="0" max="32" value="0" required></label>
      <label>歯周ポケット 最大値（mm）<input type="number" name="pocketMax" min="1" max="15" value="3" required></label>
      <label>歯石<select name="calculus"><option>なし</option><option>少</option><option>多</option></select></label>
      <label>歯ぐきの状態<select name="gum"><option>良好</option><option>軽度の腫れ</option><option>出血あり</option></select></label>
      <label>コメント（300字まで）<textarea name="comment" maxlength="300" rows="3"></textarea></label>
      <button class="btn primary">登録する</button>
    </form>`);
}

function saveResult(form) {
  const r = DB.reservations.find(x => x.id === form.dataset.id && x.clinicId === current.clinicId);
  if (!r) return;
  const f = new FormData(form);
  const rec = {
    id: uid(), userId: r.userId, companyId: r.companyId, clinicId: r.clinicId, date: r.date,
    grade: f.get('grade'), decayed: Number(f.get('decayed')), pocketMax: Number(f.get('pocketMax')),
    calculus: f.get('calculus'), gum: f.get('gum'), comment: String(f.get('comment')).slice(0, 300),
    createdBy: current.id
  };
  DB.records.push(rec);
  r.status = 'done';
  saveDB();
  audit('CREATE_RECORD', { recordId: rec.id, ownerId: rec.userId }, r.companyId);
  closeModal();
  renderClinic();
}

// =====================================================
// 🎬 学ぶ（ラーニング）
// =====================================================
function renderLearn() {
  const co = companyById(current.companyId);
  const ok = learningActive(co);
  const watched = DB.progress[current.id] || [];
  $('#tab-learn').innerHTML = `
    <div class="card ${ok ? 'ok-box' : 'lock-box'}">
      ${ok ? `✅ ${esc(co.name)} はラーニングオプション契約中です（${new Date(co.learning.until).toLocaleDateString('ja-JP')} まで無料）`
           : `🔒 会社がラーニングオプションを契約すると、動画を無料で見られます。${current.role === 'hr' ? '「会社ダッシュボード」から契約できます。' : '健康管理部門にご相談ください。'}`}
      ${current.role === 'employee' ? `<p class="sub">視聴済み ${watched.length} / ${DB.videos.length} 本</p>` : ''}
    </div>
    <div class="videos">${DB.videos.map(v => `
      <div class="video ${ok ? '' : 'locked'}">
        <div class="thumb">${ok ? '▶' : '🔒'}</div>
        <h4>${esc(v.title)}</h4>
        <p class="sub">${v.minutes}分 ${watched.includes(v.id) ? '<span class="chip ok">視聴済み</span>' : ''}</p>
        <button class="btn small" ${ok ? '' : 'disabled'} data-action="playVideo" data-id="${v.id}">見る</button>
      </div>`).join('')}</div>`;
}

function playVideo(id) {
  const co = companyById(current.companyId);
  if (!learningActive(co)) return;
  const v = DB.videos.find(x => x.id === id);
  const player = /^https:\/\/www\.youtube(-nocookie)?\.com\/embed\//.test(v.url)
    ? `<iframe src="${esc(v.url)}" allowfullscreen></iframe>`
    : `<div class="player-placeholder">▶<br><small>ここに動画が入ります（data.js の url に埋め込みURLを設定）</small></div>`;
  openModal(`<h3>${esc(v.title)}</h3><div class="player">${player}</div>`);
  if (current.role === 'employee') {
    const list = DB.progress[current.id] = DB.progress[current.id] || [];
    if (!list.includes(id)) { list.push(id); saveDB(); }
  }
}

// =====================================================
// 🔐 監査ログ
// =====================================================
function renderAudit() {
  const logs = (current.role === 'admin' ? DB.logs : DB.logs.filter(l => l.companyId === current.companyId)).slice().reverse().slice(0, 200);
  $('#tab-audit').innerHTML = `
    <div class="card">
      <h3>🔐 監査ログ（だれが・いつ・何をしたか）</h3>
      <p class="sub">各ログは1つ前のログのハッシュ値（SHA-256）を含む「ハッシュチェーン」で保存しています。途中を書き換えると検知できます。
      ${current.role === 'admin' ? '運営は個人の健診結果は見られず、ログだけを確認できます。' : '自社に関係するログだけが表示されます。'}</p>
      <button class="btn" data-action="verifyLogs">改ざんチェックを実行</button>
      ${current.role === 'admin' ? '<button class="btn ghost" data-action="tamper">（デモ）ログを1件改ざんしてみる</button>' : ''}
      <p id="verifyMsg" class="msg"></p>
    </div>
    <div class="card scroll">
      <table class="list small">
        <thead><tr><th>日時</th><th>操作した人</th><th>操作</th><th>内容</th><th>hash</th></tr></thead>
        <tbody>${logs.map(l => `<tr><td>${fmtDT(l.at)}</td><td>${esc(l.actorName)}<br><small>${esc(ROLE[l.role] || l.role)}</small></td>
          <td><code>${esc(l.action)}</code></td><td><small>${esc(l.detail)}</small></td><td><small class="mono">${esc((l.hash || '').slice(0, 10))}…</small></td></tr>`).join('')}</tbody>
      </table>
    </div>`;
}

async function verifyLogs() {
  await auditQueue;
  const r = await verifyChain();
  $('#verifyMsg').innerHTML = r.ok
    ? `<span class="okText">✅ 改ざんは見つかりませんでした（${r.count}件を検証）</span>`
    : `<span class="error">⚠️ ${r.index + 1}件目のログ（${esc(r.entry.action)}）で不整合を検出しました</span>`;
}

function tamper() {
  if (current.role !== 'admin' || !DB.logs.length) return;
  const e = DB.logs[Math.floor(DB.logs.length / 2)];
  e.detail = JSON.stringify({ tampered: true });
  saveDB();
  verifyLogs();
}

// ---------- モーダル ----------
function openModal(html) { $('#modalContent').innerHTML = html; $('#modal').hidden = false; }
function closeModal() { $('#modal').hidden = true; $('#modalContent').innerHTML = ''; }

// ---------- イベント（イベント委任でまとめて受け取る） ----------
const ACTIONS = {
  login: d => login(d.id),
  logout: () => logout(),
  tab: d => showTab(d.id),
  showSlots: d => showSlots(d.id),
  book: d => book(d.slot, d.clinic),
  pickStation: d => pickStation(Number(d.i)),
  cancelRes: d => cancelRes(d.id),
  exportMine: () => exportMine(),
  hrDetail: d => hrDetail(d.id),
  learningOn: () => setLearning(true),
  learningOff: () => setLearning(false),
  openResult: d => openResult(d.id),
  playVideo: d => playVideo(d.id),
  verifyLogs: () => verifyLogs(),
  tamper: () => tamper(),
  closeModal: () => closeModal(),
  resetDemo: () => { if (confirm('デモデータを初期状態に戻しますか？')) { localStorage.removeItem(KEY); sessionStorage.removeItem(SESSION_KEY); location.reload(); } }
};

document.addEventListener('click', e => {
  const el = e.target.closest('[data-action]');
  if (!el || el.disabled) return;
  const fn = ACTIONS[el.dataset.action];
  if (fn) { e.preventDefault(); fn(el.dataset, el); }
});

document.addEventListener('submit', e => {
  const form = e.target.closest('[data-form]');
  if (!form) return;
  e.preventDefault();
  if (form.dataset.form === 'disclosure') {
    const to = new FormData(form).get('disclosure');
    const from = current.disclosure;
    if (to === from) { alert('変更はありません。'); return; }
    current.disclosure = to;
    saveDB();
    audit('CHANGE_DISCLOSURE', { from, to });
    alert('開示範囲を変更しました。');
    renderMine();
  }
  if (form.dataset.form === 'result') saveResult(form);
});

document.addEventListener('DOMContentLoaded', () => {
  loadDB();
  document.querySelectorAll('input[name=mode]').forEach(r => r.addEventListener('change', updateModeBoxes));
  $('#searchBtn').addEventListener('click', runSearch);
  $('#stationBtn').addEventListener('click', doStationSearch);
  $('#stationInput').addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); doStationSearch(); } });
  $('#addressInput').addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); runSearch(); } });
  $('#modal').addEventListener('click', e => { if (e.target.id === 'modal') closeModal(); });
  ['click', 'keydown'].forEach(ev => document.addEventListener(ev, touch));

  const saved = sessionStorage.getItem(SESSION_KEY);
  if (saved && userById(saved)) { current = userById(saved); startApp(); }
  else renderLogin();
});

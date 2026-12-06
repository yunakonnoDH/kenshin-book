// =====================================================
// data.js : 初期データ（すべて架空のサンプルです）
// 実在のクリニック・人物とは関係ありません
// =====================================================
const SEED = {
  version: 1,

  companies: [
    {
      id: 'c1',
      name: '株式会社サンプル商事（デモ）',
      address: '東京都千代田区丸の内1丁目（架空）',
      lat: 35.6812, lng: 139.7671,
      learning: { active: false, until: null } // ラーニングオプション契約状況
    }
  ],

  // role: employee=従業員 / hr=健康管理部門 / clinic=歯科クリニック / admin=運営
  // disclosure: 従業員が決める「会社への開示範囲」 full / grade / none
  users: [
    { id: 'u1', role: 'employee', name: '山田 花子', companyId: 'c1', disclosure: 'grade',
      station: { name: '渋谷', line: 'JR山手線', prefecture: '東京都', lat: 35.658034, lng: 139.701636 } },
    { id: 'u2', role: 'employee', name: '佐藤 健', companyId: 'c1', disclosure: 'none', station: null },
    { id: 'u6', role: 'employee', name: '高橋 誠', companyId: 'c1', disclosure: 'full',
      station: { name: '新宿', line: 'JR山手線', prefecture: '東京都', lat: 35.689738, lng: 139.700391 } },
    { id: 'u3', role: 'hr', name: '鈴木 由美', companyId: 'c1' },
    { id: 'u4', role: 'clinic', name: '受付 田中', clinicId: 'k1' },
    { id: 'u5', role: 'admin', name: '運営管理者' }
  ],

  // 健診受け入れ提携クリニック（架空）
  clinics: [
    { id: 'k1',  name: '丸の内さくら歯科（サンプル）',   area: '東京都千代田区', lat: 35.6795, lng: 139.7640, days: [1,2,3,4,5],   times: ['10:00','11:00','14:00','15:00','16:00'], features: ['平日夜OK','駅直結'] },
    { id: 'k2',  name: '日本橋ひかり歯科（サンプル）',   area: '東京都中央区',   lat: 35.6840, lng: 139.7745, days: [1,2,3,4,5,6], times: ['09:30','11:00','13:30','15:00'],         features: ['土曜OK'] },
    { id: 'k3',  name: '渋谷みどりデンタル（サンプル）', area: '東京都渋谷区',   lat: 35.6595, lng: 139.7005, days: [1,3,5,6],     times: ['10:00','12:00','15:00','17:00'],         features: ['土曜OK','女性歯科医師在籍'] },
    { id: 'k4',  name: '新宿スマイル歯科（サンプル）',   area: '東京都新宿区',   lat: 35.6910, lng: 139.7005, days: [1,2,3,4,5],   times: ['10:00','11:00','14:00','18:00'],         features: ['平日夜OK','英語対応'] },
    { id: 'k5',  name: '池袋あおば歯科（サンプル）',     area: '東京都豊島区',   lat: 35.7300, lng: 139.7110, days: [2,4,6],       times: ['10:00','14:00','16:00'],                 features: ['土曜OK'] },
    { id: 'k6',  name: '品川ベイ歯科（サンプル）',       area: '東京都港区',     lat: 35.6285, lng: 139.7395, days: [1,2,3,4,5],   times: ['09:00','10:30','13:00','16:30'],         features: ['駅直結'] },
    { id: 'k7',  name: '上野こもれび歯科（サンプル）',   area: '東京都台東区',   lat: 35.7120, lng: 139.7770, days: [1,2,4,5],     times: ['10:00','11:00','15:00'],                 features: ['女性歯科医師在籍'] },
    { id: 'k8',  name: '豊洲マリン歯科（サンプル）',     area: '東京都江東区',   lat: 35.6545, lng: 139.7960, days: [1,2,3,4,5,6], times: ['10:00','13:00','17:00','19:00'],         features: ['平日夜OK','土曜OK'] },
    { id: 'k9',  name: '中野ふれあい歯科（サンプル）',   area: '東京都中野区',   lat: 35.7065, lng: 139.6655, days: [1,3,5],       times: ['10:00','14:00','16:00'],                 features: [] },
    { id: 'k10', name: '吉祥寺の森歯科（サンプル）',     area: '東京都武蔵野市', lat: 35.7030, lng: 139.5800, days: [2,3,4,6],     times: ['10:00','11:30','15:00'],                 features: ['土曜OK'] },
    { id: 'k11', name: '横浜みなと歯科（サンプル）',     area: '神奈川県横浜市', lat: 35.4660, lng: 139.6220, days: [1,2,3,4,5],   times: ['10:00','14:00','16:00'],                 features: ['英語対応'] },
    { id: 'k12', name: '大宮けやき歯科（サンプル）',     area: '埼玉県さいたま市', lat: 35.9060, lng: 139.6240, days: [1,2,3,4,5,6], times: ['10:00','15:00'],                       features: ['土曜OK'] }
  ],

  reservations: [],

  // 健診結果（grade: A=異常なし / B=要指導 / C=要精密・要治療）
  records: [
    { id: 'r1', userId: 'u1', companyId: 'c1', clinicId: 'k3', date: '2025-11-20', grade: 'B', decayed: 1, pocketMax: 4, calculus: '少', gum: '軽度の腫れ', comment: '歯間清掃（フロス）を毎日の習慣に。', createdBy: 'seed' },
    { id: 'r2', userId: 'u2', companyId: 'c1', clinicId: 'k1', date: '2025-12-02', grade: 'C', decayed: 3, pocketMax: 6, calculus: '多', gum: '出血あり', comment: '歯周病の精密検査をおすすめします。', createdBy: 'seed' },
    { id: 'r3', userId: 'u6', companyId: 'c1', clinicId: 'k4', date: '2026-06-10', grade: 'A', decayed: 0, pocketMax: 3, calculus: 'なし', gum: '良好', comment: 'とても良い状態です。', createdBy: 'seed' }
  ],

  // 学習動画（url に YouTube 限定公開の埋め込みURLなどを入れると再生できる）
  videos: [
    { id: 'v1', title: '働く世代の歯周病入門', minutes: 6,  url: '' },
    { id: 'v2', title: '歯周病と全身の病気（糖尿病・心血管）', minutes: 8, url: '' },
    { id: 'v3', title: 'デスクワークと「食いしばり」', minutes: 5, url: '' },
    { id: 'v4', title: '間食・コーヒー習慣とむし歯', minutes: 4, url: '' },
    { id: 'v5', title: '1日3分の正しい歯みがき＆フロス', minutes: 7, url: '' },
    { id: 'v6', title: '口腔がんのセルフチェック', minutes: 5, url: '' }
  ],

  progress: {}, // { userId: [videoId, ...] }
  logs: []      // 監査ログ（ハッシュチェーン）
};

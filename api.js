// =====================================================
// api.js : 外部APIとの通信（すべてAPIキー不要）
//  1. HeartRails Express API … 駅名 → 緯度経度
//  2. 国土地理院 住所検索API   … 住所 → 緯度経度
//  3. OpenStreetMap Overpass API … 周辺の歯科医院
// =====================================================

// JSONP（HeartRailsはJSONPに対応しているので、この方法で呼び出す）
function jsonp(url, timeoutMs = 8000) {
  return new Promise((resolve, reject) => {
    const cb = 'jsonp_' + Date.now() + '_' + Math.floor(Math.random() * 10000);
    const script = document.createElement('script');
    const timer = setTimeout(() => { cleanup(); reject(new Error('タイムアウトしました')); }, timeoutMs);
    function cleanup() { clearTimeout(timer); delete window[cb]; script.remove(); }
    window[cb] = (data) => { cleanup(); resolve(data); };
    script.onerror = () => { cleanup(); reject(new Error('読み込みに失敗しました')); };
    script.src = url + (url.includes('?') ? '&' : '?') + 'jsonp=' + cb;
    document.head.appendChild(script);
  });
}

// 1. 駅名検索（HeartRails Express）
async function searchStations(name) {
  const q = name.trim().replace(/駅$/, '');
  const url = 'https://express.heartrails.com/api/json?method=getStations&name=' + encodeURIComponent(q);
  const data = await jsonp(url);
  const list = (data && data.response && data.response.station) || [];
  // 同じ駅が路線ごとに返ってくるので、駅名＋都道府県でまとめる
  const map = new Map();
  list.forEach(s => {
    const key = s.name + s.prefecture;
    if (!map.has(key)) {
      map.set(key, { name: s.name, prefecture: s.prefecture, lines: [s.line], lat: parseFloat(s.y), lng: parseFloat(s.x) });
    } else {
      map.get(key).lines.push(s.line);
    }
  });
  return [...map.values()].map(s => ({ ...s, line: s.lines.slice(0, 2).join('・') + (s.lines.length > 2 ? ' ほか' : '') }));
}

// 2. 住所 → 緯度経度（国土地理院）
async function geocodeAddress(q) {
  const res = await fetch('https://msearch.gsi.go.jp/address-search/AddressSearch?q=' + encodeURIComponent(q));
  if (!res.ok) throw new Error('住所検索APIエラー（HTTP ' + res.status + '）');
  const arr = await res.json();
  if (!arr.length) return null;
  const [lng, lat] = arr[0].geometry.coordinates;
  return { lat, lng, label: arr[0].properties.title };
}

// 3. 周辺の歯科医院（OpenStreetMap / Overpass API）
async function fetchDentistsOSM(center, radiusKm) {
  const r = Math.round(radiusKm * 1000);
  const query = `[out:json][timeout:25];nwr["amenity"="dentist"](around:${r},${center.lat},${center.lng});out center 150;`;
  const res = await fetch('https://overpass-api.de/api/interpreter', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8' },
    body: 'data=' + encodeURIComponent(query)
  });
  if (!res.ok) throw new Error('Overpass APIエラー（HTTP ' + res.status + '）');
  const data = await res.json();
  return data.elements
    .map(el => ({
      name: (el.tags && el.tags.name) || '名称不明の歯科',
      lat: el.lat != null ? el.lat : el.center && el.center.lat,
      lng: el.lon != null ? el.lon : el.center && el.center.lon
    }))
    .filter(x => x.lat != null)
    .map(x => ({ ...x, dist: distanceKm(center, x) }))
    .sort((a, b) => a.dist - b.dist);
}

// 2点間の距離（km）… ハバーサイン公式
function distanceKm(a, b) {
  const R = 6371;
  const toRad = d => d * Math.PI / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

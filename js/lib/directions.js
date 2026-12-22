// 길찾기를 어느 지도로, 어떤 주소로 열지 (순수 함수). 국내는 네이버 지도, 해외는 Google 지도.
// 국내에서 Google 지도는 도보·자동차 길찾기를 제대로 못 해서 네이버로 보낸다. 둘 다 무료 링크라 한도를 쓰지 않는다.
// 네이버 앱 주소: https://guide.ncloud-docs.com/docs/application-maps-url-scheme-vpc (nmap://route/car|walk?…&appname=)
// 네이버 PC 주소(map.naver.com/p/directions)는 공식 문서가 없다 — 네이버가 바꾸면 여기만 고친다.
import { hasCoords, distanceKm, WALK_LIMIT_KM } from './geo.js';
import { googleMapsDirectionsUrl } from './coords.js';

const APP_ID = 'io.github.y1kk3love.travellog'; // appname: 앱은 패키지 이름, 웹은 사이트 주소를 적게 돼 있다
const SITE_URL = 'https://y1kk3love.github.io/Travel-Log/';
const NAVER_PACKAGE = 'com.nhn.android.nmap';
const STORE = {
  app: `https://play.google.com/store/apps/details?id=${NAVER_PACKAGE}`,
  ios: 'https://apps.apple.com/kr/app/id311867728',
};

// 남한 안인가 (대략의 네모). 가까운 일본 땅(쓰시마·고토·규슈·주고쿠)은 뺀다
export function isInKorea(p) {
  if (!hasCoords(p)) return false;
  const { lat, lng } = p;
  if (lat < 33 || lat > 38.65 || lng < 124.5 || lng > 132) return false;
  if (lat < 34 && lng > 128) return false; // 고토 열도·규슈 (제주·거문도는 127.5 보다 서쪽)
  if (lat < 34.9 && lng > 129.1) return false; // 쓰시마·주고쿠 (거제는 129 보다 서쪽, 부산은 35 보다 북쪽)
  return true;
}

// 'app' 이 앱 · 'android' 안드로이드 웹 · 'ios' 아이폰·아이패드 · 'desktop'
export function platformOf({ native = false, ua = '', touchPoints = 0 } = {}) {
  if (native) return 'app';
  if (/Android/i.test(ua)) return 'android';
  if (/iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && touchPoints > 1)) return 'ios'; // 아이패드는 맥이라고 말한다
  return 'desktop';
}

// 위도·경도 → 웹 지도 좌표(EPSG:3857, 미터). 네이버 지도 웹 주소가 이 값을 쓴다
function toMercator({ lat, lng }) {
  const half = 20037508.342789244;
  return { x: (lng * half) / 180, y: (Math.log(Math.tan(((90 + lat) * Math.PI) / 360)) / Math.PI) * half };
}

const labelOf = (p) => encodeURIComponent(String(p.name ?? '').trim() || '목적지');

function naverAppQuery(from, to, appname) {
  const point = (prefix, p) => `${prefix}lat=${p.lat}&${prefix}lng=${p.lng}&${prefix}name=${labelOf(p)}`;
  return [from ? point('s', from) : null, point('d', to), `appname=${encodeURIComponent(appname)}`].filter(Boolean).join('&');
}

function naverWebUrl(from, to, mode) {
  const point = (p) => { const { x, y } = toMercator(p); return `${x.toFixed(4)},${y.toFixed(4)},${labelOf(p)},,`; };
  return `https://map.naver.com/p/directions/${from ? point(from) : '-'}/${point(to)}/-/${mode}`;
}

// from 을 비우면 지금 있는 곳에서 출발. 3km 까지는 도보, 넘거나 출발지를 모르면 국내는 자동차·해외는 대중교통.
// 반환: { provider, href, newTab, store }. store 는 네이버 앱이 없을 때 열 스토어 주소 (필요 없으면 null)
export function directionsTarget({ from = null, to, platform = 'desktop' }) {
  const start = hasCoords(from) ? from : null;
  const walk = !!start && distanceKm(start, to) <= WALK_LIMIT_KM;
  if (!isInKorea(to) || (start && !isInKorea(start))) {
    return { provider: 'google', href: googleMapsDirectionsUrl({ from: start, to, mode: walk ? 'walking' : 'transit' }), newTab: true, store: null };
  }
  const mode = walk ? 'walk' : 'car';
  if (platform === 'desktop') return { provider: 'naver', href: naverWebUrl(start, to, mode), newTab: true, store: null };
  const route = `route/${mode}?${naverAppQuery(start, to, platform === 'app' ? APP_ID : SITE_URL)}`;
  if (platform === 'android') {
    // 크롬은 이 주소로 앱을 열고, 앱이 없으면 플레이 스토어를 연다
    return { provider: 'naver', href: `intent://${route}#Intent;scheme=nmap;action=android.intent.action.VIEW;category=android.intent.category.BROWSABLE;package=${NAVER_PACKAGE};end`, newTab: false, store: null };
  }
  return { provider: 'naver', href: `nmap://${route}`, newTab: false, store: STORE[platform] };
}

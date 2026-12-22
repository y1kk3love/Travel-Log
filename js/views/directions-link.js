// "길찾기" 링크. 국내는 네이버 지도, 해외는 Google 지도로 연다 (어느 주소인지는 lib/directions.js).
import { el, toast } from '../ui.js';
import { isNative } from '../native.js';
import { directionsTarget, platformOf } from '../lib/directions.js';

const OPEN_WAIT_MS = 2000; // 네이버 지도 앱이 열리면 그 전에 이 화면이 뒤로 물러난다
const stores = new WeakMap(); // 링크 → 앱이 없을 때 열 스토어 주소

// 링크가 가리킬 곳을 정한다 (장소 검색 칸처럼 목적지가 바뀌면 다시 부른다). from 을 비우면 지금 있는 곳에서
export function pointDirections(link, { from = null, to }) {
  const platform = platformOf({ native: isNative(), ua: navigator.userAgent, touchPoints: navigator.maxTouchPoints });
  const { href, newTab, store } = directionsTarget({ from, to, platform });
  link.setAttribute('href', href);
  if (newTab) { link.target = '_blank'; link.rel = 'noopener'; } else { link.removeAttribute('target'); link.removeAttribute('rel'); }
  stores.set(link, store);
}

export function directionsLink({ from = null, to = null, ...attrs }, ...children) {
  const link = el('a', { ...attrs, onClick: () => { const store = stores.get(link); if (store) offerStore(store); } }, ...children);
  if (to) pointDirections(link, { from, to });
  return link;
}

// 앱으로 여는 주소(nmap://)는 네이버 지도가 없으면 아무 일도 안 일어난다. 잠시 뒤에도 이 화면이 그대로면 설치를 권한다
function offerStore(store) {
  const stop = () => { clearTimeout(timer); document.removeEventListener('visibilitychange', stop); };
  const timer = setTimeout(() => {
    stop();
    toast('네이버 지도가 열리지 않았나요?', { ms: 8000, action: { label: '설치하기', onClick: () => window.open(store, '_blank', 'noopener') } });
  }, OPEN_WAIT_MS);
  document.addEventListener('visibilitychange', stop);
}

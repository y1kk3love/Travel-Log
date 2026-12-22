// 창(장소 창·대화상자)과 키보드. iOS 사파리는 키보드가 올라와도 화면(레이아웃) 크기는 그대로 두고 "보이는 영역"
// (visualViewport)만 줄인 뒤, 입력칸이 보이게 페이지 전체를 밀어 올린다. 화면에 고정된 창은 그대로 따라 밀려
// 창 전체가 올라가 보였고, 그 상태에서 뒤 페이지가 스크롤돼 창이 상하좌우로 끌려 다녔다.
// - 보이는 영역의 높이·위치를 CSS 변수(--vv-h, --vv-top)로 알려 창을 그 안(키보드 위)에 둔다 (css: .sheet-overlay, dialog)
//   키보드가 없으면 변수를 지워 화면 전체를 쓴다 (확대·iOS 26 버그 구분은 lib/keyboard.js)
// - 창이 열린 동안 뒤 페이지 스크롤을 잠근다 (html.scroll-locked)

import { keyboardArea } from './lib/keyboard.js';

export function trackVisualViewport(win = globalThis.window) {
  const vv = win?.visualViewport;
  if (!vv) return () => {};
  const root = win.document.documentElement;
  const apply = () => {
    const area = keyboardArea(vv, root.clientHeight);
    if (!area) { root.style.removeProperty('--vv-h'); root.style.removeProperty('--vv-top'); return; }
    root.style.setProperty('--vv-h', `${area.height}px`);
    root.style.setProperty('--vv-top', `${area.top}px`);
  };
  vv.addEventListener('resize', apply);
  vv.addEventListener('scroll', apply);
  apply();
  return () => { vv.removeEventListener('resize', apply); vv.removeEventListener('scroll', apply); };
}

// 창이 여러 겹 열릴 수 있다 (장소 창 위의 확인 창). 마지막 창이 닫힐 때 푼다
let locks = 0;
export function lockScroll() {
  if (locks++ === 0) document.documentElement.classList.add('scroll-locked');
}
export function unlockScroll() {
  if (locks === 0) return;
  if (--locks === 0) document.documentElement.classList.remove('scroll-locked');
}

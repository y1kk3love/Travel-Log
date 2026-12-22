// 화면 키보드가 가린 뒤 남는 자리 (순수 함수). 값은 브라우저의 visualViewport 와 화면(레이아웃) 높이에서 받는다.
// 키보드가 없으면 null: 창은 화면 전체를 쓴다. "보이는 영역이 줄었다"를 다 키보드로 보면 안 되는 경우가 둘 있다.
// - 두 손가락으로 확대하면 보이는 영역이 준다 → 배율(scale)을 곱해 원래 크기로 잰다
// - iOS 26 사파리는 키보드를 내린 뒤에도 24px 이 남는다 (WebKit 버그 297779) → 40px 보다 적게 가리면 키보드가 아니다
//   (키보드 없이 뜨는 iOS 의 입력 도구 막대는 44px 이라 이보다 크다)
const MIN_KEYBOARD = 40;

export function keyboardArea({ height, offsetTop, scale = 1 }, layoutHeight) {
  const visible = Math.round(height * scale);
  if (layoutHeight - visible < MIN_KEYBOARD) return null;
  return { height: visible, top: Math.round(Math.min(offsetTop, layoutHeight - visible)) };
}

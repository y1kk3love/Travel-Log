// 일정 순서 바꾸기: 손잡이를 끌거나 위아래 화살표로. "가고 싶은 곳" 위에 놓으면 보관함으로 보낸다. 계산은 lib/gesture.js.
import { toast } from '../ui.js';
import { reorderPlaces, movePlacesToPool } from '../db.js';
import { isNote } from '../lib/timeline.js';
import { reorderUpdates } from '../lib/order.js';
import { edgeScroll, dropIndex } from '../lib/gesture.js';
import { haptic } from '../motion.js';

// 스크롤하는 곳: 넓은 화면은 패널 자체, 폰은 페이지
function scrollerOf(panel) {
  const y = getComputedStyle(panel).overflowY;
  return (y === 'auto' || y === 'scroll') && panel.scrollHeight > panel.clientHeight ? panel : (document.scrollingElement ?? document.documentElement);
}

export function enableDrag(planner, list, places) {
  const { tripId, state, panel, tabsEl, poolEl } = planner;
  // 옮긴 항목의 손잡이에 포커스를 되돌린다 (키보드로 여러 칸 연달아 옮길 수 있게)
  if (state.refocusId) {
    const again = list.querySelector(`.tl-item[data-id="${state.refocusId}"] .drag-handle`);
    state.refocusId = null;
    if (again) requestAnimationFrame(() => again.focus({ preventScroll: false }));
  }
  list.querySelectorAll('.drag-handle').forEach((handle) => {
    // 끌기 대신 위아래 화살표로도 순서를 바꾼다 (키보드·화면 낭독기)
    handle.addEventListener('keydown', async (e) => {
      if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return;
      e.preventDefault();
      const from = Number(handle.closest('.tl-item').dataset.index);
      const to = e.key === 'ArrowUp' ? from - 1 : from + 1;
      if (to < 0 || to >= places.length) return;
      state.refocusId = places[from].id;
      try { await reorderPlaces(tripId, reorderUpdates(places, from, to)); }
      catch (err) { console.error(err); toast('순서를 바꾸지 못했어요', { kind: 'error' }); }
    });
    // 끌기: 항목이 손가락을 따라오고, 놓일 자리는 파란 선으로. 화면 위·아래 가장자리에 가까이 가면 스스로 스크롤한다
    handle.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      const item = handle.closest('.tl-item');
      const rows = [...list.querySelectorAll('.tl-item')];
      const from = Number(item.dataset.index);
      const scroller = scrollerOf(panel);
      const listTop = () => list.getBoundingClientRect().top;
      // 줄들의 가운데(목록 위에서 잰 y). 끄는 동안 다른 줄은 움직이지 않으므로 처음 한 번만 잰다
      const top0 = listTop();
      const mids = rows.map((r) => { const b = r.getBoundingClientRect(); return b.top - top0 + b.height / 2; });
      const startY = e.clientY;
      const startScroll = scroller.scrollTop;
      let lastY = startY;
      let lastX = e.clientX;
      let to = from;
      let frame = 0;
      let overPool = false; // "가고 싶은 곳" 상자 위에 있으면 놓을 때 보관함으로 보낸다
      state.dragging = true;
      item.classList.add('dragging');
      item.style.transition = 'none';
      haptic('light');
      try { handle.setPointerCapture(e.pointerId); } catch { /* 합성 이벤트 등 포인터가 없으면 무시 */ }

      const update = () => {
        item.style.transform = `translateY(${lastY - startY + (scroller.scrollTop - startScroll)}px) scale(1.02)`;
        const box = poolEl.getBoundingClientRect();
        overPool = lastY >= box.top && lastY <= box.bottom && lastX >= box.left && lastX <= box.right;
        poolEl.classList.toggle('drop-target', overPool);
        const idx = overPool ? from : dropIndex(mids, lastY - listTop());
        to = idx > from ? idx - 1 : idx;
        rows.forEach((r, i) => {
          r.classList.toggle('drop-before', !overPool && i === idx && i !== from && i !== from + 1);
          r.classList.toggle('drop-after', !overPool && idx === rows.length && i === rows.length - 1 && from !== rows.length - 1);
        });
      };
      const tick = () => {
        // 보이는 영역: 위는 붙어 있는 Day 탭 아래부터, 아래는 패널(넓은 화면)·화면(폰) 끝까지.
        // 일정이 Day 탭 밑으로 가려져 있을 때만 위로 스크롤한다 (가려진 게 없는데 지도 쪽으로 올라가지 않게)
        const tabsBottom = tabsEl.getBoundingClientRect().bottom;
        const top = listTop() < tabsBottom ? tabsBottom : -Infinity;
        const bottom = scroller === panel ? panel.getBoundingClientRect().bottom : window.innerHeight;
        const speed = edgeScroll(lastY, top, bottom);
        if (speed) { scroller.scrollTop += speed; update(); }
        frame = requestAnimationFrame(tick);
      };
      const onMove = (ev) => { lastY = ev.clientY; lastX = ev.clientX; update(); };
      const onUp = async () => {
        cancelAnimationFrame(frame);
        handle.removeEventListener('pointermove', onMove);
        rows.forEach((r) => r.classList.remove('drop-before', 'drop-after', 'dragging'));
        item.style.transition = ''; item.style.transform = '';
        poolEl.classList.remove('drop-target');
        state.dragging = false;
        if (overPool) {
          haptic('medium');
          const p = places[from];
          try { await movePlacesToPool(tripId, [p.id]); toast(`'${p.name || (isNote(p) ? '메모' : '장소')}'을(를) 보관함으로 옮겼어요`); }
          catch (err) { console.error(err); toast('옮기지 못했어요', { kind: 'error' }); }
        } else if (to !== from) {
          haptic('medium');
          try { await reorderPlaces(tripId, reorderUpdates(places, from, to)); }
          catch (err) { console.error(err); toast('순서를 바꾸지 못했어요', { kind: 'error' }); }
        }
        if (state.pending) { state.pending = false; planner.redraw(); }
      };
      handle.addEventListener('pointermove', onMove);
      handle.addEventListener('pointerup', onUp, { once: true });
      handle.addEventListener('pointercancel', onUp, { once: true });
      frame = requestAnimationFrame(tick);
    });
  });
}

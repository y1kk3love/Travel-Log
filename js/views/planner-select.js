// 여러 개를 골라 한 번에 옮길 때 쓰는 조각: 고른 개수 줄과 체크 칸 (Day 일정 → 보관함, 보관함 → Day)
import { el } from '../ui.js';

// 체크 칸 하나. 다시 그려도 포커스가 그 칸에 남는다 (키보드로 연달아 고를 수 있게)
export function selectBox({ id, name, checked, className = '', onToggle }) {
  return el('input', {
    type: 'checkbox', class: `tl-select${className ? ` ${className}` : ''}`, checked, dataset: { select: id }, 'aria-label': `${name} 고르기`,
    onChange: () => {
      onToggle();
      document.querySelector(`.tl-select[data-select="${id}"]`)?.focus({ preventScroll: true });
    },
  });
}

// ids: 고를 수 있는 것, selected: 고른 것(Set). action: 오른쪽 끝에 둘 버튼·목록
export function selectBar({ label, unit, ids, selected, onChange, onCancel, action }) {
  const all = ids.length > 0 && ids.every((id) => selected.has(id));
  const toggleAll = () => {
    const next = new Set(selected);
    for (const id of ids) { if (all) next.delete(id); else next.add(id); }
    onChange(next);
  };
  return el('div', { class: 'select-bar', role: 'region', 'aria-label': label },
    el('span', { class: 'select-count', 'aria-live': 'polite', text: `${selected.size}${unit} 고름` }),
    el('div', { class: 'select-bar-actions' },
      el('button', { type: 'button', class: 'btn btn-sm', onClick: toggleAll }, all ? '모두 해제' : '모두 고르기'),
      el('button', { type: 'button', class: 'btn btn-sm', onClick: onCancel }, '취소'),
      action));
}

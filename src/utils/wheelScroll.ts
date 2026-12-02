/**
 * Trên máy tính (chuột): các hàng cuộn ngang ẩn thanh cuộn (.no-scrollbar)
 * cuộn được bằng con lăn chuột và kéo-thả.
 */
export function enableDesktopHorizontalScroll() {
  if (typeof window === 'undefined') return;
  const findRow = (el: EventTarget | null): HTMLElement | null => {
    let node = el as HTMLElement | null;
    while (node && node !== document.body) {
      if (node.classList?.contains('no-scrollbar') && node.scrollWidth > node.clientWidth + 1) return node;
      node = node.parentElement;
    }
    return null;
  };

  window.addEventListener(
    'wheel',
    e => {
      if (Math.abs(e.deltaY) <= Math.abs(e.deltaX)) return;
      const row = findRow(e.target);
      if (!row) return;
      const max = row.scrollWidth - row.clientWidth;
      const next = row.scrollLeft + e.deltaY;
      if ((e.deltaY < 0 && row.scrollLeft <= 0) || (e.deltaY > 0 && row.scrollLeft >= max)) return; // tới mép → cuộn trang
      row.scrollLeft = Math.max(0, Math.min(max, next));
      e.preventDefault();
    },
    { passive: false }
  );

  let drag: { row: HTMLElement; x: number; left: number; moved: boolean } | null = null;
  window.addEventListener('pointerdown', e => {
    if (e.pointerType !== 'mouse' || e.button !== 0) return;
    const row = findRow(e.target);
    if (row) drag = { row, x: e.clientX, left: row.scrollLeft, moved: false };
  });
  window.addEventListener('pointermove', e => {
    if (!drag) return;
    const dx = e.clientX - drag.x;
    if (Math.abs(dx) > 4) drag.moved = true;
    if (drag.moved) drag.row.scrollLeft = drag.left - dx;
  });
  window.addEventListener('pointerup', () => {
    if (drag?.moved) {
      // chặn cú click ngay sau khi kéo
      const stop = (ev: Event) => {
        ev.stopPropagation();
        ev.preventDefault();
      };
      window.addEventListener('click', stop, { capture: true, once: true });
      setTimeout(() => window.removeEventListener('click', stop, { capture: true }), 0);
    }
    drag = null;
  });
}

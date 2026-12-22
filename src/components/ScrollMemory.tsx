import { useEffect, useRef } from 'react';

/**
 * Nhớ vị trí cuộn của từng tab trong phiên: tải lại trang → cuộn về đúng chỗ đang xem.
 * Dữ liệu tải dần nên thử khôi phục nhiều lần trong ~4 giây cho tới khi trang đủ dài.
 */
let firstLoad = true;

export function ScrollMemory({ tab }: { tab: string }) {
  const restoring = useRef(true);
  useEffect(() => {
    const key = `stc.scroll.${tab}`;
    let target = 0;
    try {
      target = Number(sessionStorage.getItem(key)) || 0;
    } catch { /* bỏ qua */ }
    // Chỉ khôi phục khi vừa tải lại trang; chuyển tab bình thường giữ nguyên cách cũ
    restoring.current = firstLoad && target > 0;
    firstLoad = false;
    let tries = 0;
    const timer = window.setInterval(() => {
      tries++;
      if (!restoring.current || tries > 40) return window.clearInterval(timer);
      const max = document.documentElement.scrollHeight - window.innerHeight;
      if (max >= target - 2) {
        window.scrollTo(0, target);
        restoring.current = false;
        window.clearInterval(timer);
      }
    }, 100);
    let raf = 0;
    const onScroll = () => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => {
        try {
          sessionStorage.setItem(key, String(Math.round(window.scrollY)));
        } catch { /* bỏ qua */ }
      });
    };
    // Người dùng tự cuộn/chạm → thôi khôi phục
    const stop = () => (restoring.current = false);
    window.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('wheel', stop, { passive: true });
    window.addEventListener('touchstart', stop, { passive: true });
    return () => {
      window.clearInterval(timer);
      cancelAnimationFrame(raf);
      window.removeEventListener('scroll', onScroll);
      window.removeEventListener('wheel', stop);
      window.removeEventListener('touchstart', stop);
    };
  }, [tab]);
  return null;
}

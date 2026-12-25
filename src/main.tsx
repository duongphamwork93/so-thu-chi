import { createRoot } from 'react-dom/client';
import App from './App.tsx';
import { ErrorBoundary } from './components/ErrorBoundary.tsx';
import './index.css';
import { enableDesktopHorizontalScroll } from './utils/wheelScroll';

enableDesktopHorizontalScroll();

// Tính năng "Đẩy lên GitHub" cũ từng lưu mã GitHub (quyền sửa toàn bộ kho mã) ngay trên máy.
// Tính năng đã bỏ, nên xoá mã đó khỏi máy nếu còn sót.
try {
  localStorage.removeItem('sothuchi.github_pat');
} catch {
  // trình duyệt chặn bộ nhớ: bỏ qua
}

declare global {
  interface Window {
    __pwaInstallPrompt?: BeforeInstallPromptEvent | null;
  }
  interface BeforeInstallPromptEvent extends Event {
    prompt: () => Promise<void>;
    userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
  }
}

window.addEventListener('beforeinstallprompt', (e: Event) => {
  e.preventDefault();
  window.__pwaInstallPrompt = e as BeforeInstallPromptEvent;
  window.dispatchEvent(new Event('pwa-install-available'));
});

window.addEventListener('appinstalled', () => {
  window.__pwaInstallPrompt = null;
  window.dispatchEvent(new Event('pwa-install-available'));
});

createRoot(document.getElementById('root')!).render(
  <ErrorBoundary>
    <App />
  </ErrorBoundary>
);

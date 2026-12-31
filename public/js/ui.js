export function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function studentFullName(name, extraClass = '') {
  return `<span class="student-full-name ${extraClass}" title="${escapeHtml(name || '')}">${escapeHtml(name || '')}</span>`;
}

export const ROLE_LABELS = {
  teacher: 'المعلم / المحفّظ',
  student: 'الطالب',
  parent: 'ولي الأمر',
};

export const ATT_LABELS = {
  present: { label: 'حاضر', badge: 'badge-success' },
  late: { label: 'متأخر', badge: 'badge-warning' },
  excused: { label: 'بعذر', badge: 'badge-info' },
  absent: { label: 'غائب', badge: 'badge-danger' },
};

export const REC_TYPE_LABELS = {
  hifz: { label: 'حفظ جديد', badge: 'badge-emerald' },
  revision_near: { label: 'مراجعة قريبة', badge: 'badge-info' },
  revision_far: { label: 'مراجعة بعيدة', badge: 'badge-gold' },
  tilawah: { label: 'تلاوة', badge: 'badge-neutral' },
};

export const GRADE_LABELS = {
  excellent: { label: 'ممتاز', badge: 'badge-success' },
  very_good: { label: 'جيد جداً', badge: 'badge-emerald' },
  good: { label: 'جيد', badge: 'badge-warning' },
  needs_review: { label: 'يحتاج إعادة', badge: 'badge-danger' },
};

export const PLAN_TYPE_LABELS = {
  hifz: { label: 'حفظ', badge: 'badge-emerald' },
  revision: { label: 'مراجعة', badge: 'badge-gold' },
  tilawah: { label: 'تلاوة', badge: 'badge-info' },
};

export const PLAN_STATUS_LABELS = {
  active: { label: 'نشطة', badge: 'badge-success' },
  completed: { label: 'مكتملة', badge: 'badge-gold' },
  paused: { label: 'متوقفة', badge: 'badge-neutral' },
};

export function todayIso() {
  return new Date().toISOString().slice(0, 10);
}

export function formatDateAr(iso) {
  if (!iso) return '—';
  const clean = String(iso).slice(0, 10);
  const d = new Date(`${clean}T12:00:00`);
  if (Number.isNaN(d.getTime())) return clean;
  try {
    return d.toLocaleDateString('ar-SA', { day: 'numeric', month: 'long', year: 'numeric' });
  } catch {
    return clean;
  }
}

export function shortDateAr(iso) {
  if (!iso) return '';
  const clean = String(iso).slice(0, 10);
  const d = new Date(`${clean}T12:00:00`);
  if (Number.isNaN(d.getTime())) return clean;
  try {
    return d.toLocaleDateString('ar-SA', { day: 'numeric', month: 'short' });
  } catch {
    return clean;
  }
}

export function initials(name) {
  const parts = String(name || '؟').trim().split(/\s+/);
  return parts[0] ? parts[0].charAt(0) : '؟';
}

export function showToast(message, type = 'success') {
  const container = document.getElementById('toast-container');
  if (!container) return;
  const el = document.createElement('div');
  el.className = `toast ${type === 'error' ? 'error' : ''}`;
  el.textContent = message;
  container.appendChild(el);
  setTimeout(() => {
    el.style.opacity = '0';
    el.style.transform = 'translateY(8px)';
    el.style.transition = 'all 0.25s ease';
    setTimeout(() => el.remove(), 260);
  }, 3400);
}

export function closeModal() {
  const root = document.getElementById('modal-root');
  if (root) root.innerHTML = '';
}

export function openModal({ title, bodyHtml, size = '', onMount }) {
  const root = document.getElementById('modal-root');
  if (!root) return;
  root.innerHTML = `
    <div class="modal-overlay" id="active-modal-overlay">
      <div class="modal-box ${size === 'lg' ? 'modal-lg' : ''}" role="dialog" aria-modal="true">
        <div class="modal-header">
          <h3 class="modal-title">${escapeHtml(title)}</h3>
          <button type="button" class="icon-btn" id="modal-close-btn" aria-label="إغلاق">
            ${icons.x}
          </button>
        </div>
        <div class="modal-body">${bodyHtml}</div>
      </div>
    </div>
  `;
  const close = () => closeModal();
  document.getElementById('modal-close-btn')?.addEventListener('click', close);
  document.getElementById('active-modal-overlay')?.addEventListener('click', (e) => {
    if (e.target.id === 'active-modal-overlay') close();
  });
  if (typeof onMount === 'function') {
    onMount(root, close);
  }
}

export function renderCertificateMarkup(cert) {
  return `
    <div class="certificate-frame">
      <div class="certificate-inner">
        <div class="cert-bismillah">بِسْمِ اللَّهِ الرَّحْمَٰنِ الرَّحِيمِ</div>
        <div style="margin-bottom: 10px; color: var(--gold-600); font-weight: 600; font-size: 0.9rem;">
          منصة متابعة الحلقة النموذجية • ${escapeHtml(cert.circle_name || 'حلقة القرآن الكريم')}
        </div>
        <h2 class="cert-heading">${escapeHtml(cert.title || 'شهادة شكر وتقدير')}</h2>
        <div style="color: var(--ink-muted); font-size: 0.95rem;">يُمنح الطالب المتميز</div>
        <div class="cert-student-name student-full-name">${escapeHtml(cert.student_name || '')}</div>
        <p class="cert-body">
          ${escapeHtml(cert.reason || '')}
          ${cert.surah_or_juz ? `<br><strong style="color: var(--emerald-800);">المقدار: ${escapeHtml(cert.surah_or_juz)}</strong>` : ''}
        </p>
        <div style="color: var(--ink-secondary); font-family: var(--font-serif); font-size: 1.15rem; margin-bottom: 22px;">
          نسأل الله له الثبات والتوفيق وأن يجعله من أهل القرآن وخاصّته
        </div>
        <div class="cert-footer">
          <div class="cert-sig">
            <span style="color: var(--ink-muted); font-size: 0.8rem;">تاريخ الإصدار</span>
            <strong>${escapeHtml(formatDateAr(cert.issued_date))}</strong>
          </div>
          <div style="width: 58px; height: 58px; border-radius: 50%; border: 2px solid var(--gold-500); display: grid; place-items: center; color: var(--emerald-800); background: var(--gold-50);">
            ${icons.award}
          </div>
          <div class="cert-sig">
            <span style="color: var(--ink-muted); font-size: 0.8rem;">معلم الحلقة</span>
            <strong>${escapeHtml(cert.teacher_name || 'معلم الحلقة')}</strong>
          </div>
        </div>
      </div>
    </div>
  `;
}

export function previewCertificateModal(cert) {
  openModal({
    title: 'معاينة شهادة التقدير',
    size: 'lg',
    bodyHtml: `
      ${renderCertificateMarkup(cert)}
      <div class="modal-footer">
        <button type="button" class="btn btn-secondary" id="cert-close">إغلاق</button>
        <button type="button" class="btn btn-primary" id="cert-print-btn">${icons.printer} طباعة / حفظ PDF</button>
      </div>
    `,
    onMount: (root, close) => {
      root.querySelector('#cert-close')?.addEventListener('click', close);
      root.querySelector('#cert-print-btn')?.addEventListener('click', () => {
        const printRoot = document.getElementById('print-root');
        if (printRoot) {
          printRoot.innerHTML = renderCertificateMarkup(cert);
          window.print();
        }
      });
    },
  });
}

export const icons = {
  logo: `<svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3l1.9 4.1L18 9l-4.1 1.9L12 15l-1.9-4.1L6 9l4.1-1.9L12 3z"/><path d="M4 19.5c2.2-1.4 5.2-1.4 8 0 2.8-1.4 5.8-1.4 8 0"/><path d="M4 16v3.5M20 16v3.5M12 15v4.5"/></svg>`,
  home: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M3 10.5L12 3l9 7.5"/><path d="M5 9.5V20h14V9.5"/></svg>`,
  users: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/></svg>`,
  layers: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><polygon points="12 2 2 7 12 12 22 7 12 2"/><polyline points="2 17 12 22 22 17"/><polyline points="2 12 12 17 22 12"/></svg>`,
  checkSquare: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><polyline points="9 11 12 14 22 4"/><path d="M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11"/></svg>`,
  bookOpen: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M2 3h6a4 4 0 0 1 4 4v14a3 3 0 0 0-3-3H2z"/><path d="M22 3h-6a4 4 0 0 0-4 4v14a3 3 0 0 1 3-3h7z"/></svg>`,
  target: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><circle cx="12" cy="12" r="6"/><circle cx="12" cy="12" r="2"/></svg>`,
  clipboard: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2"/><rect x="8" y="2" width="8" height="4" rx="1" ry="1"/><path d="M9 14l2 2 4-4"/></svg>`,
  award: `<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="8" r="6"/><path d="M15.477 12.89L17 22l-5-3-5 3 1.523-9.11"/></svg>`,
  barChart: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><line x1="18" y1="20" x2="18" y2="10"/><line x1="12" y1="20" x2="12" y2="4"/><line x1="6" y1="20" x2="6" y2="14"/></svg>`,
  bell: `<svg viewBox="0 0 24 24" width="19" height="19" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9"/><path d="M13.73 21a2 2 0 0 1-3.46 0"/></svg>`,
  message: `<svg viewBox="0 0 24 24" width="19" height="19" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/></svg>`,
  phone: `<svg viewBox="0 0 24 24" width="19" height="19" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6A19.79 19.79 0 0 1 2.12 4.18 2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72c.12.9.33 1.78.62 2.63a2 2 0 0 1-.45 2.11L8 9.73a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45c.85.29 1.73.5 2.63.62A2 2 0 0 1 22 16.92z"/></svg>`,
  moon: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"/></svg>`,
  plus: `<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>`,
  x: `<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>`,
  menu: `<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><line x1="3" y1="6" x2="21" y2="6"/><line x1="3" y1="12" x2="21" y2="12"/><line x1="3" y1="18" x2="21" y2="18"/></svg>`,
  logout: `<svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><polyline points="16 17 21 12 16 7"/><line x1="21" y1="12" x2="9" y2="12"/></svg>`,
  trash: `<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14H6L5 6"/><path d="M10 11v6M14 11v6"/></svg>`,
  edit: `<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"/><path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"/></svg>`,
  printer: `<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><polyline points="6 9 6 2 18 2 18 9"/><path d="M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2"/><rect x="6" y="14" width="12" height="8"/></svg>`,
  send: `<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><line x1="22" y1="2" x2="11" y2="13"/><polygon points="22 2 15 22 11 13 2 9 22 2"/></svg>`,
  eye: `<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/></svg>`,
  check: `<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg>`,
};

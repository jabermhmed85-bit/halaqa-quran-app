import { api, getToken, setToken } from './api.js';
import { escapeHtml, initials, ROLE_LABELS, icons, showToast } from './ui.js';
import { renderAuthView } from './views/auth.js';
import { renderDashboardView } from './views/dashboard.js';
import { renderCirclesView } from './views/circles.js';
import { renderCentersView } from './views/centers.js';
import { renderDailyView } from './views/daily.js';
import { renderStudentsView } from './views/students.js';
import { renderAttendanceView } from './views/attendance.js';
import { renderRecitationView } from './views/recitation.js';
import { renderPlanningView, renderExecutedView } from './views/planning.js';
import { renderExamsView } from './views/exams.js';
import { renderReportsView } from './views/reports.js';
import { renderStatisticsView } from './views/statistics.js';
import { renderMonthlyView } from './views/monthly.js';
import { renderMessagesView } from './views/messages.js';
import { renderAccountView } from './views/account.js';

const appEl = document.getElementById('app');

let currentUser = null;
let activeRoute = 'dashboard';
let routeExtra = {};

const NAV_ITEMS = [
  { id: 'dashboard', label: 'الرئيسية', icon: 'home', section: 'اليوم' },
  { id: 'daily', label: 'المتابعة اليومية', icon: 'checkSquare', section: 'اليوم' },
  { id: 'attendance', label: 'الحضور', icon: 'checkSquare', section: 'اليوم' },
  { id: 'recitation', label: 'التسميع والمراجعة', icon: 'bookOpen', section: 'اليوم' },
  { id: 'students', label: 'الطلاب والأبناء', icon: 'users', section: 'الدروس والمتابعة' },
  { id: 'centers', label: 'المراكز والحلقات', icon: 'layers', section: 'الدروس والمتابعة' },
  { id: 'circles', label: 'الحلقات', icon: 'layers', section: 'الدروس والمتابعة' },
  { id: 'planning', label: 'التخطيط', icon: 'target', section: 'الدروس والمتابعة' },
  { id: 'executed', label: 'المنفذ', icon: 'checkSquare', section: 'الدروس والمتابعة', role: 'teacher' },
  { id: 'exams', label: 'الاختبارات', icon: 'clipboard', section: 'الدروس والمتابعة' },
  { id: 'statistics', label: 'الإحصائيات', icon: 'barChart', section: 'المتابعة والتواصل' },
  { id: 'reports', label: 'التقارير والشهادات', icon: 'barChart', section: 'المتابعة والتواصل' },
  { id: 'monthly', label: 'التقرير الشهري', icon: 'printer', section: 'المتابعة والتواصل', role: 'teacher' },
  { id: 'messages', label: 'واتساب والتواصل', icon: 'phone', section: 'المتابعة والتواصل' },
  { id: 'account', label: 'إعدادات الحساب', icon: 'users', section: 'المتابعة والتواصل' },
];

function getNavLabel(item) {
  if (item.id === 'students' && currentUser?.role === 'parent') return 'الأبناء';
  if (item.id === 'students' && currentUser?.role === 'student') return 'ملفي القرآني';
  return item.label;
}

function closeSidebarMobile() {
  document.querySelector('#sidebar')?.classList.remove('open');
  document.querySelector('#sidebar-backdrop')?.classList.remove('open');
}

function renderShell() {
  const sections = [...new Set(NAV_ITEMS.map((i) => i.section))];
  const activeItem = NAV_ITEMS.find((i) => i.id === activeRoute) || NAV_ITEMS[0];

  appEl.innerHTML = `
    <div class="app-shell">
      <div class="sidebar-backdrop" id="sidebar-backdrop"></div>
      <aside class="sidebar" id="sidebar">
        <div class="sidebar-brand">
          <div class="brand-logo">${icons.logo}</div>
          <div>
            <div class="brand-title">متابعة الحلقة النموذجية</div>
            <div class="brand-subtitle">حلقات القرآن الكريم</div>
          </div>
        </div>

        <nav class="sidebar-nav">
          ${sections
            .map(
              (sec) => `
            <div class="nav-section-label">${sec}</div>
            ${NAV_ITEMS.filter((i) => i.section === sec && (!i.role || i.role === currentUser.role))
              .map(
                (item) => `
              <button type="button" class="nav-item ${activeRoute === item.id ? 'active' : ''}" data-route="${item.id}">
                ${icons[item.icon]}
                <span>${getNavLabel(item)}</span>
              </button>
            `
              )
              .join('')}
          `
            )
            .join('')}
        </nav>

        <div class="sidebar-footer">
          <div class="user-pill">
            <div class="avatar">${escapeHtml(initials(currentUser.name))}</div>
            <div class="user-pill-info">
              <div class="user-pill-name">${escapeHtml(currentUser.name)}</div>
              <div class="user-pill-role">${escapeHtml(ROLE_LABELS[currentUser.role] || '')}</div>
            </div>
          </div>
          <button type="button" class="btn-logout" id="logout-btn">
            ${icons.logout} تسجيل الخروج
          </button>
        </div>
      </aside>

      <div class="main-wrapper">
        <header class="topbar">
          <div class="topbar-right">
            <button type="button" class="menu-toggle" id="menu-toggle-btn" aria-label="القائمة">
              ${icons.menu}
            </button>
            <h1 class="page-heading" id="topbar-heading">${escapeHtml(getNavLabel(activeItem))}</h1>
          </div>
          <div class="topbar-actions">
            <span class="role-chip">${escapeHtml(ROLE_LABELS[currentUser.role] || '')}</span>
            <div class="platform-search">
              <span class="platform-search-icon">${icons.search || icons.message}</span>
              <input type="search" id="platform-search-input" autocomplete="off" placeholder="ابحث في المنصة" aria-label="البحث في المنصة" />
              <div class="platform-search-results" id="platform-search-results" hidden></div>
            </div>
            <button type="button" class="icon-btn" id="topbar-msg-btn" title="واتساب وخدمة العملاء">
              ${icons.phone}
            </button>
            <button type="button" class="icon-btn" id="topbar-theme-btn" title="تغيير المظهر">
              ${icons.moon}
            </button>
          </div>
        </header>

        <main class="content-area" id="view-root"></main>
      </div>

      <nav class="bottom-nav">
        ${[
          { id: 'dashboard', label: 'الرئيسية', icon: 'home' },
          { id: 'daily', label: 'المتابعة', icon: 'checkSquare' },
          { id: 'centers', label: 'المراكز', icon: 'layers' },
          { id: 'planning', label: 'التخطيط', icon: 'target' },
          { id: 'statistics', label: 'الإحصائيات', icon: 'barChart' },
        ]
          .map(
            (b) => `
          <button type="button" class="bottom-nav-item ${activeRoute === b.id ? 'active' : ''}" data-route="${b.id}">
            ${icons[b.icon]}
            <span>${b.label}</span>
          </button>
        `
          )
          .join('')}
      </nav>
    </div>
  `;

  document.querySelectorAll('[data-route]').forEach((btn) => {
    btn.addEventListener('click', () => {
      closeSidebarMobile();
      navigate(btn.dataset.route);
    });
  });

  document.querySelector('#menu-toggle-btn')?.addEventListener('click', () => {
    document.querySelector('#sidebar')?.classList.toggle('open');
    document.querySelector('#sidebar-backdrop')?.classList.toggle('open');
  });
  document.querySelector('#sidebar-backdrop')?.addEventListener('click', closeSidebarMobile);

  document.querySelector('#topbar-msg-btn')?.addEventListener('click', () => {
    navigate('messages', { initialTab: 'service' });
  });
  document.querySelector('#topbar-theme-btn')?.addEventListener('click', () => {
    document.body.classList.toggle('dark-theme');
    localStorage.setItem('sajill_theme', document.body.classList.contains('dark-theme') ? 'dark' : 'light');
  });

  const platformSearchInput = document.querySelector('#platform-search-input');
  const platformSearchResults = document.querySelector('#platform-search-results');
  const renderPlatformSearch = (query) => {
    if (!platformSearchResults || !platformSearchInput) return;
    const term = query.trim().toLowerCase();
    if (!term) {
      platformSearchResults.hidden = true;
      platformSearchResults.innerHTML = '';
      return;
    }
    const matches = NAV_ITEMS.filter((item) =>
      (!item.role || item.role === currentUser.role) &&
      `${getNavLabel(item)} ${item.section}`.toLowerCase().includes(term)
    ).slice(0, 6);
    platformSearchResults.innerHTML = matches.length
      ? matches.map((item) => `
          <button type="button" class="platform-search-result" data-platform-route="${item.id}">
            <span>${item.icon === 'message' ? icons.message : item.icon === 'users' ? icons.users : icons[item.icon] || icons.home}</span>
            <div><strong>${escapeHtml(getNavLabel(item))}</strong><small>${escapeHtml(item.section)}</small></div>
          </button>
        `).join('')
      : '<div class="platform-search-empty">لا توجد صفحة مطابقة</div>';
    platformSearchResults.hidden = false;
  };
  platformSearchInput?.addEventListener('input', (event) => renderPlatformSearch(event.target.value));
  platformSearchInput?.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') {
      const first = platformSearchResults?.querySelector('[data-platform-route]');
      if (first) first.click();
    }
  });
  platformSearchResults?.addEventListener('click', (event) => {
    const result = event.target.closest('[data-platform-route]');
    if (!result) return;
    platformSearchInput.value = '';
    platformSearchResults.hidden = true;
    navigate(result.dataset.platformRoute);
  });
  document.addEventListener('pointerdown', (event) => {
    if (!event.target.closest('.platform-search')) {
      if (platformSearchResults) platformSearchResults.hidden = true;
    }
  });

  document.querySelector('#logout-btn')?.addEventListener('click', async () => {
    try {
      await api.post('/auth/logout');
    } catch {
      // ignore
    }
    setToken(null);
    currentUser = null;
    activeRoute = 'dashboard';
    showToast('تم تسجيل الخروج بنجاح');
    renderAuthView(appEl, onAuthenticated);
  });
}

async function navigate(route, extra = {}) {
  // Old internal links keep working after the planning reorganization.
  const aliases = { plans: 'planning', activities: 'planning' };
  activeRoute = aliases[route] || route;
  routeExtra = extra || {};

  // Update active nav states & heading
  document.querySelectorAll('[data-route]').forEach((el) => {
    el.classList.toggle('active', el.dataset.route === activeRoute);
  });
  const activeItem = NAV_ITEMS.find((i) => i.id === activeRoute) || NAV_ITEMS[0];
  const headingEl = document.querySelector('#topbar-heading');
  if (headingEl) headingEl.textContent = getNavLabel(activeItem);

  const viewRoot = document.querySelector('#view-root');
  if (!viewRoot) return;

  const ctx = {
    user: currentUser,
    navigate,
    initialTab: routeExtra.initialTab,
    center_id: routeExtra.center_id,
    circle_id: routeExtra.circle_id,
    student_id: routeExtra.student_id,
    date: routeExtra.date,
    onUserUpdated: (account) => {
      currentUser = { ...currentUser, ...account };
      const nameEl = document.querySelector('.user-pill-name');
      if (nameEl) nameEl.textContent = currentUser.name;
    },
  };

  try {
    switch (activeRoute) {
      case 'dashboard':
        await renderDashboardView(viewRoot, ctx);
        break;
      case 'centers':
        await renderCentersView(viewRoot, ctx);
        break;
      case 'daily':
        await renderDailyView(viewRoot, ctx);
        break;
      case 'circles':
        await renderCirclesView(viewRoot, ctx);
        break;
      case 'students':
        await renderStudentsView(viewRoot, ctx);
        break;
      case 'attendance':
        await renderAttendanceView(viewRoot, ctx);
        break;
      case 'recitation':
        await renderRecitationView(viewRoot, ctx);
        break;
      case 'planning':
        await renderPlanningView(viewRoot, ctx);
        break;
      case 'executed':
        await renderExecutedView(viewRoot, ctx);
        break;
      case 'exams':
        await renderExamsView(viewRoot, ctx);
        break;
      case 'statistics':
        await renderStatisticsView(viewRoot, ctx);
        break;
      case 'reports':
        await renderReportsView(viewRoot, ctx);
        break;
      case 'monthly':
        await renderMonthlyView(viewRoot);
        break;
      case 'messages':
        await renderMessagesView(viewRoot, ctx);
        break;
      case 'account':
        await renderAccountView(viewRoot, ctx);
        break;
      default:
        await renderDashboardView(viewRoot, ctx);
    }
    window.scrollTo({ top: 0, behavior: 'smooth' });
  } catch (err) {
    if (err.status === 401) {
      setToken(null);
      currentUser = null;
      renderAuthView(appEl, onAuthenticated);
      return;
    }
    viewRoot.innerHTML = `<div class="card empty-state"><h4>حدث خطأ</h4><p>${escapeHtml(err.message)}</p></div>`;
    showToast(err.message, 'error');
  }
}

function onAuthenticated(user) {
  currentUser = user;
  activeRoute = 'dashboard';
  renderShell();
  navigate('dashboard');
}

async function boot() {
  if (localStorage.getItem('sajill_theme') === 'dark') {
    document.body.classList.add('dark-theme');
  }
  const token = getToken();
  if (!token) {
    renderAuthView(appEl, onAuthenticated);
    return;
  }
  try {
    const me = await api.get('/auth/me');
    currentUser = me.user;
    renderShell();
    await navigate('dashboard');
  } catch {
    setToken(null);
    renderAuthView(appEl, onAuthenticated);
  }
}

boot();

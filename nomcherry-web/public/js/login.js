(function () {
  'use strict';

  const brandLogo = document.querySelector('.brand-mark img');
  if (brandLogo) {
    brandLogo.addEventListener('error', () => {
      brandLogo.style.display = 'none';
      brandLogo.parentElement.textContent = 'NC';
    });
  }

  const $ = id => document.getElementById(id);
  const f = $('f'), u = $('u'), p = $('p'), r = $('r'), err = $('err'), succ = $('succ'), b = $('b'), t = $('t');
  const loginWrap = $('login-wrap');
  const sessionBanner = $('session-banner');
  const bootstrapBanner = $('bootstrap-banner');
  const demoSection = $('demo-section');
  const helpDemoCreds = $('help-demo-creds');
  const activeUserName = $('active-user-name');
  const activeUserRole = $('active-user-role');
  const btnResume = $('btn-resume');
  const btnLogoutHere = $('btn-logout-here');
  const lupaBtn = $('lupa-btn');
  const helpModal = $('help-modal');
  const closeHelpBtn = $('close-help-btn');
  const themeBtn = $('login-theme-btn');

  let lastTrigger = null;

  function resolveInitialTheme() {
    const saved = localStorage.getItem('nomcherry_theme');
    if (saved === 'dark' || saved === 'light') return saved;
    return 'dark';
  }

  function applyLoginTheme(theme) {
    const next = theme === 'dark' ? 'dark' : 'light';
    document.documentElement.setAttribute('data-theme', next);
    localStorage.setItem('nomcherry_theme', next);
  }

  function applyLoginThemeWithReveal(theme, originEl) {
    const next = theme === 'dark' ? 'dark' : 'light';
    const current = document.documentElement.getAttribute('data-theme') === 'dark' ? 'dark' : 'light';
    if (next === current) return;

    const reduceMotion = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (reduceMotion || typeof document.startViewTransition !== 'function') {
      applyLoginTheme(next);
      return;
    }

    const rect = originEl ? originEl.getBoundingClientRect() : null;
    const x = rect && rect.width > 0 ? Math.round(rect.left + rect.width / 2) : Math.round(window.innerWidth / 2);
    const y = rect && rect.height > 0 ? Math.round(rect.top + rect.height / 2) : Math.round(window.innerHeight / 2);
    const endRadius = Math.ceil(Math.hypot(Math.max(x, window.innerWidth - x), Math.max(y, window.innerHeight - y)));

    const transition = document.startViewTransition(() => {
      applyLoginTheme(next);
    });
    transition.ready.then(() => {
      document.documentElement.animate(
        {
          clipPath: [`circle(0px at ${x}px ${y}px)`, `circle(${endRadius}px at ${x}px ${y}px)`]
        },
        {
          duration: 480,
          easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
          pseudoElement: '::view-transition-new(root)'
        }
      );
    }).catch(() => {});
  }

  applyLoginTheme(resolveInitialTheme());
  if (themeBtn) {
    themeBtn.addEventListener('click', (e) => {
      const current = document.documentElement.getAttribute('data-theme') === 'dark' ? 'dark' : 'light';
      applyLoginThemeWithReveal(current === 'dark' ? 'light' : 'dark', e.currentTarget);
    });
  }

  function tick() {
    const n = new Date(), h = n.getHours();
    $('g').textContent = 'Selamat ' + (h < 11 ? 'Pagi' : h < 15 ? 'Siang' : h < 18 ? 'Sore' : 'Malam');
    $('d').textContent = n.toLocaleDateString('id-ID', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
    $('c').textContent = n.toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' }).replace(':', '.');
  }
  tick();
  setInterval(tick, 30000);

  t.addEventListener('click', () => {
    const show = p.type === 'password';
    p.type = show ? 'text' : 'password';
    t.textContent = show ? 'Sembunyikan' : 'Lihat';
    t.setAttribute('aria-label', show ? 'Sembunyikan kata sandi' : 'Tampilkan kata sandi');
  });

  async function loadPublicConfigAndSession() {
    try {
      const res = await fetch('/api/auth/config');
      if (!res.ok) return;
      const payload = await res.json();
      if (!payload || !payload.data) return;
      if (payload.data.demo_mode) {
        demoSection.classList.add('show');
        helpDemoCreds.classList.add('show');
      }
      if (payload.data.bootstrap_required) {
        bootstrapBanner.classList.add('show');
      }
      const user = payload.data.session_user;
      if (payload.data.authenticated && user && user.nama_pengguna) {
        localStorage.setItem('nomcherry_session', JSON.stringify(user));
        activeUserName.textContent = user.nama_pengguna;
        activeUserRole.textContent = (user.peran || 'kasir').toUpperCase();
        sessionBanner.classList.add('show');
      } else {
        localStorage.removeItem('nomcherry_session');
      }
    } catch (e) {
      // Non-fatal: keep demo credentials hidden on failure
    }
  }

  const authNotice = sessionStorage.getItem('nomcherry_auth_notice');
  if (authNotice) {
    sessionStorage.removeItem('nomcherry_auth_notice');
    err.textContent = authNotice;
    err.classList.add('show');
  }

  loadPublicConfigAndSession();

  btnResume.addEventListener('click', () => {
    window.location.href = 'index.html';
  });

  btnLogoutHere.addEventListener('click', async () => {
    try {
      await fetch('/api/auth/logout', { method: 'POST' });
    } catch (e) {}
    localStorage.removeItem('nomcherry_session');
    sessionStorage.removeItem('nomcherry_active_branch');
    sessionBanner.classList.remove('show');
    succ.textContent = 'Sesi sebelumnya berhasil ditutup. Silakan masuk kembali.';
    succ.classList.add('show');
    setTimeout(() => succ.classList.remove('show'), 4000);
  });

  function fail(m) {
    err.textContent = m;
    err.classList.add('show');
    succ.classList.remove('show');
    b.disabled = false;
    b.innerHTML = '<span>Masuk ke Sistem</span>';
  }

  f.addEventListener('submit', async (e) => {
    e.preventDefault();
    const username = u.value.trim();
    const password = p.value;

    if (!username) {
      fail('Masukkan username akun terlebih dahulu.');
      u.focus();
      return;
    }
    if (!password || !password.trim()) {
      fail('Masukkan kata sandi akun terlebih dahulu.');
      p.focus();
      return;
    }

    b.disabled = true;
    b.innerHTML = '<span>Memverifikasi...</span>';
    err.classList.remove('show');

    try {
      const res = await fetch('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          username: username,
          kata_sandi: password,
          remember_me: r ? Boolean(r.checked) : true
        })
      });

      const data = await res.json();

      if (res.ok && data.success) {
        succ.textContent = 'Autentikasi berhasil. Mengalihkan ke aplikasi...';
        succ.classList.add('show');
        localStorage.setItem('nomcherry_session', JSON.stringify(data.data));
        sessionStorage.removeItem('nomcherry_active_branch');
        setTimeout(() => {
          window.location.href = 'index.html';
        }, 250);
      } else {
        fail(data.message || 'Username atau kata sandi tidak sesuai.');
      }
    } catch (ex) {
      fail('Gagal terhubung ke server. Periksa koneksi jaringan Anda lalu coba lagi.');
    }
  });

  document.querySelectorAll('.demo-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      u.value = btn.dataset.u || '';
      p.value = btn.dataset.p || '';
      f.requestSubmit();
    });
  });

  function openHelpModal() {
    lastTrigger = document.activeElement;
    helpModal.classList.add('show');
    if (loginWrap) {
      loginWrap.inert = true;
      loginWrap.setAttribute('aria-hidden', 'true');
    }
    closeHelpBtn.focus();
  }

  function closeHelpModal() {
    helpModal.classList.remove('show');
    if (loginWrap) {
      loginWrap.inert = false;
      loginWrap.removeAttribute('aria-hidden');
    }
    if (lastTrigger && typeof lastTrigger.focus === 'function') {
      lastTrigger.focus();
    }
  }

  lupaBtn.addEventListener('click', openHelpModal);
  closeHelpBtn.addEventListener('click', closeHelpModal);
  helpModal.addEventListener('click', (e) => {
    if (e.target === helpModal) closeHelpModal();
  });

  document.addEventListener('keydown', (e) => {
    if (!helpModal.classList.contains('show')) return;
    if (e.key === 'Escape') {
      e.preventDefault();
      closeHelpModal();
      return;
    }
    if (e.key === 'Tab') {
      const focusables = Array.from(helpModal.querySelectorAll('button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])'))
        .filter(el => !el.disabled && el.offsetParent !== null);
      if (focusables.length === 0) return;
      const first = focusables[0];
      const last = focusables[focusables.length - 1];
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    }
  });
})();

const loginSection = document.getElementById('loginSection');
const adminPanel = document.getElementById('adminPanel');
const loginForm = document.getElementById('loginForm');
const loginError = document.getElementById('loginError');
const logoutBtn = document.getElementById('logoutBtn');

const tabButtons = document.querySelectorAll('#adminPanel .tab-btn');
const panels = {
  agendaPanel: document.getElementById('agendaPanel'),
  servicesPanel: document.getElementById('servicesPanel'),
  themePanel: document.getElementById('themePanel'),
};

function showLoggedOut() {
  adminPanel.hidden = true;
  logoutBtn.hidden = true;
  loginSection.hidden = false;
}

function showLoggedIn() {
  loginSection.hidden = true;
  adminPanel.hidden = false;
  logoutBtn.hidden = false;
  loadAppointments();
  loadThemeForm();
}

tabButtons.forEach((btn) => {
  btn.addEventListener('click', () => {
    const targetId = btn.dataset.panel;
    tabButtons.forEach((b) => b.classList.toggle('active', b === btn));
    Object.entries(panels).forEach(([id, el]) => {
      if (el) el.hidden = id !== targetId;
    });
  });
});

loginForm?.addEventListener('submit', async (e) => {
  e.preventDefault();
  loginError.textContent = '';

  const username = document.getElementById('adminUser').value.trim();
  const password = document.getElementById('adminPassword').value;

  const res = await fetch('/api/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    credentials: 'include',
    body: JSON.stringify({ username, password }),
  });

  if (!res.ok) {
    loginError.textContent = 'Usuario o contraseña incorrectos.';
    return;
  }

  document.getElementById('adminPassword').value = '';
  showLoggedIn();
});

logoutBtn?.addEventListener('click', async () => {
  await fetch('/api/auth/logout', { method: 'POST', credentials: 'include' });
  showLoggedOut();
});

async function loadAppointments() {
  const dateInput = document.getElementById('adminDateFilter');
  if (dateInput && !dateInput.value) {
    dateInput.value = new Date().toISOString().slice(0, 10);
  }
  const date = dateInput?.value || '';
  const list = document.getElementById('appointmentsList');

  const res = await fetch(`/api/appointments?date=${encodeURIComponent(date)}`, {
    credentials: 'include',
  });
  if (res.status === 401) return showLoggedOut();

  const items = await res.json();
  if (!items.length) {
    list.innerHTML = '<p class="hint">No hay turnos cargados para esta fecha.</p>';
    return;
  }

  list.innerHTML = items
    .map(
      (t) => `
      <div class="appointment-item">
        <div>
          <strong>${escapeHtml(t.start_time)} — ${escapeHtml(t.client_name)}</strong>
          <div class="hint">${escapeHtml(t.service_name || '')}</div>
        </div>
        <a class="btn-secondary" target="_blank" rel="noopener" href="https://wa.me/${String(t.client_phone || '').replace(/\D/g, '')}">WhatsApp</a>
      </div>`
    )
    .join('');
}

document.getElementById('adminDateFilter')?.addEventListener('change', loadAppointments);

document.getElementById('addServiceForm')?.addEventListener('submit', async (e) => {
  e.preventDefault();
  const payload = {
    name: document.getElementById('newServiceName').value.trim(),
    duration_min: Number(document.getElementById('newServiceDuration').value),
    price: Number(document.getElementById('newServicePrice').value),
    description: document.getElementById('newServiceDescription')?.value.trim() || '',
  };

  const res = await fetch('/api/services', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    credentials: 'include',
    body: JSON.stringify(payload),
  });
  if (res.status === 401) return showLoggedOut();
  if (res.ok) e.target.reset();
});

async function loadThemeForm() {
  const res = await fetch('/api/theme');
  if (!res.ok) return;
  const theme = await res.json();
  if (theme.accent) document.getElementById('colorAccent').value = theme.accent;
  if (theme.bg) document.getElementById('colorBg').value = theme.bg;
}

document.getElementById('themeForm')?.addEventListener('submit', async (e) => {
  e.preventDefault();
  const payload = {
    accent: document.getElementById('colorAccent').value,
    bg: document.getElementById('colorBg').value,
  };

  const res = await fetch('/api/theme', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    credentials: 'include',
    body: JSON.stringify(payload),
  });
  if (res.status === 401) return showLoggedOut();
});

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

(async function checkSession() {
  const res = await fetch('/api/auth/me', { credentials: 'include' });
  if (res.ok) showLoggedIn();
  else showLoggedOut();
})();
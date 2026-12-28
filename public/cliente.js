const serviceSelect = document.getElementById('serviceSelect');
const descBox = document.getElementById('serviceDescriptionBox');
const descTitle = document.getElementById('serviceDescriptionTitle');
const descText = document.getElementById('serviceDescriptionText');

const summaryService = document.getElementById('summaryService');
const summaryDuration = document.getElementById('summaryDuration');
const summaryDateTime = document.getElementById('summaryDateTime');
const summaryPrice = document.getElementById('summaryPrice');
const summaryDeposit = document.getElementById('summaryDeposit');

let servicesMap = new Map();

function formatMoney(amount) {
  const num = Number(amount) || 0;
  return new Intl.NumberFormat('es-AR', {
    style: 'currency',
    currency: 'ARS',
    maximumFractionDigits: 0,
  }).format(num);
}

function applyTheme(theme = {}) {
  const root = document.documentElement;
  const hexRegex = /^#[0-9a-fA-F]{6}$/;
  if (hexRegex.test(theme.accent || '')) root.style.setProperty('--accent', theme.accent);
  if (hexRegex.test(theme.bg || '')) root.style.setProperty('--bg', theme.bg);
}

function renderServiceDetails(serviceId) {
  const svc = servicesMap.get(String(serviceId));
  if (!svc) {
    descBox.hidden = true;
    descTitle.textContent = '';
    descText.textContent = '';
    summaryService.textContent = '—';
    summaryDuration.textContent = '—';
    summaryPrice.textContent = '—';
    summaryDeposit.textContent = '—';
    return;
  }

  const price = Number(svc.price) || 0;
  const deposit = Math.round(price * 0.5);

  summaryService.textContent = svc.name;
  summaryDuration.textContent = `${svc.duration_min} min`;
  summaryPrice.textContent = formatMoney(price);
  summaryDeposit.textContent = formatMoney(deposit);

  if (svc.description && svc.description.trim()) {
    descBox.hidden = false;
    descTitle.textContent = `Qué incluye: ${svc.name}`;
    descText.textContent = svc.description.trim();
  } else {
    descBox.hidden = true;
  }
}

async function loadInitialData() {
  const [servicesRes, themeRes] = await Promise.all([
    fetch('/api/services'),
    fetch('/api/theme').catch(() => null),
  ]);

  if (themeRes && themeRes.ok) {
    const themeData = await themeRes.json();
    applyTheme(themeData);
  }

  if (!servicesRes.ok) {
    serviceSelect.innerHTML = '<option value="">Error al cargar servicios</option>';
    return;
  }

  const services = await servicesRes.json();
  servicesMap = new Map(services.map((s) => [String(s.id), s]));

  serviceSelect.innerHTML = '<option value="">Elegí un servicio...</option>';
  for (const s of services) {
    const opt = document.createElement('option');
    opt.value = s.id;
    opt.textContent = `${s.name} — ${formatMoney(s.price)}`;
    serviceSelect.appendChild(opt);
  }
}

serviceSelect?.addEventListener('change', (e) => {
  renderServiceDetails(e.target.value);
  // Si ya tenés tu función loadSlots(serviceId, date), llamala acá
});

document.getElementById('dateInput')?.addEventListener('change', (e) => {
  const dateVal = e.target.value || '—';
  const timeVal = document.getElementById('startTimeInput')?.value;
  summaryDateTime.textContent = timeVal ? `${dateVal} · ${timeVal}` : dateVal;
});

loadInitialData();
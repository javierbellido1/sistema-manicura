const API_URL = "http://localhost:3000/api";

// Pestañas (Reservar turno / Agenda del día)
const tabButtons = document.querySelectorAll(".tab-btn");
const viewSections = document.querySelectorAll(".view-section");

tabButtons.forEach((btn) => {
  btn.addEventListener("click", () => {
    tabButtons.forEach((b) => b.classList.remove("active"));
    viewSections.forEach((v) => v.classList.remove("active"));

    btn.classList.add("active");
    document.getElementById(btn.dataset.target).classList.add("active");

    if (btn.dataset.target === "adminView") {
      loadAdminAppointments();
    }
  });
});

// Referencias del formulario de reserva
const serviceSelect = document.getElementById("serviceSelect");
const dateInput = document.getElementById("dateInput");
const morningSlots = document.getElementById("morningSlots");
const afternoonSlots = document.getElementById("afternoonSlots");
const eveningSlots = document.getElementById("eveningSlots");
const slotsHint = document.getElementById("slotsHint");
const startTimeInput = document.getElementById("startTimeInput");
const bookingForm = document.getElementById("bookingForm");
const statusMessage = document.getElementById("statusMessage");

// Resumen lateral
const summaryService = document.getElementById("summaryService");
const summaryDuration = document.getElementById("summaryDuration");
const summaryDateTime = document.getElementById("summaryDateTime");
const summaryPrice = document.getElementById("summaryPrice");
const summaryDeposit = document.getElementById("summaryDeposit");

// Agenda y alta de servicios
const adminDateFilter = document.getElementById("adminDateFilter");
const appointmentsList = document.getElementById("appointmentsList");
const addServiceForm = document.getElementById("addServiceForm");

let servicesCache = [];

// Fecha mínima = hoy
const today = new Date().toISOString().split("T")[0];
dateInput.min = today;
adminDateFilter.value = today;

// 1. Cargar servicios desde la API
async function loadServices() {
  try {
    const res = await fetch(`${API_URL}/services`);
    servicesCache = await res.json();

    serviceSelect.innerHTML = `<option value="">Seleccioná un servicio</option>`;
    servicesCache.forEach((s) => {
      const opt = document.createElement("option");
      opt.value = s.id;
      opt.textContent = `${s.name} (${s.duration_minutes} min) — $${Number(s.price).toLocaleString("es-AR")}`;
      serviceSelect.appendChild(opt);
    });
  } catch (error) {
    serviceSelect.innerHTML = `<option value="">Error al conectar con el servidor</option>`;
  }
}

// 2. Actualizar tarjeta de resumen
function updateSummary() {
  const service = servicesCache.find((s) => s.id === Number(serviceSelect.value));
  const dateVal = dateInput.value;
  const timeVal = startTimeInput.value;

  if (service) {
    const total = Number(service.price);
    const deposit = total * 0.5;
    summaryService.textContent = service.name;
    summaryDuration.textContent = `${service.duration_minutes} min`;
    summaryPrice.textContent = `$${total.toLocaleString("es-AR")}`;
    summaryDeposit.textContent = `$${deposit.toLocaleString("es-AR")}`;
  } else {
    summaryService.textContent = "—";
    summaryDuration.textContent = "—";
    summaryPrice.textContent = "—";
    summaryDeposit.textContent = "—";
  }

  summaryDateTime.textContent = dateVal && timeVal ? `${dateVal} a las ${timeVal}` : dateVal || "—";
}

// 3. Cargar horarios disponibles separados por Mañana / Tarde / Noche
async function loadAvailability() {
  startTimeInput.value = "";
  morningSlots.innerHTML = "";
  afternoonSlots.innerHTML = "";
  eveningSlots.innerHTML = "";
  updateSummary();

  if (!serviceSelect.value || !dateInput.value) {
    slotsHint.textContent = "Seleccioná un servicio y una fecha para ver horarios disponibles.";
    return;
  }

  slotsHint.textContent = "Buscando horarios...";
  const res = await fetch(
    `${API_URL}/availability?date=${encodeURIComponent(dateInput.value)}&serviceId=${encodeURIComponent(serviceSelect.value)}`
  );
  const data = await res.json();

  if (!data.availableSlots || data.availableSlots.length === 0) {
    slotsHint.textContent = "No hay horarios libres para esta fecha.";
    return;
  }

  slotsHint.textContent = "";

  data.availableSlots.forEach((slot) => {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "time-slot";
    btn.textContent = slot;

    btn.addEventListener("click", () => {
      document.querySelectorAll(".time-slot").forEach((b) => b.classList.remove("selected"));
      btn.classList.add("selected");
      startTimeInput.value = slot;
      updateSummary();
    });

    const hour = Number(slot.split(":")[0]);
    if (hour < 13) {
      morningSlots.appendChild(btn);
    } else if (hour < 18) {
      afternoonSlots.appendChild(btn);
    } else {
      eveningSlots.appendChild(btn);
    }
  });
}

serviceSelect.addEventListener("change", loadAvailability);
dateInput.addEventListener("change", loadAvailability);

// 4. Enviar reserva y generar botón de pago
bookingForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  statusMessage.textContent = "";

  const payload = {
    serviceId: serviceSelect.value,
    appointmentDate: dateInput.value,
    startTime: startTimeInput.value,
    clientName: document.getElementById("clientName").value.trim(),
    clientPhone: document.getElementById("clientPhone").value.trim()
  };

  if (!payload.serviceId || !payload.appointmentDate || !payload.startTime || !payload.clientName || !payload.clientPhone) {
    statusMessage.textContent = "Completá todos los datos y elegí un horario.";
    return;
  }

  statusMessage.textContent = "Registrando turno...";

  const res = await fetch(`${API_URL}/appointments`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload)
  });

  const result = await res.json();
  if (!res.ok) {
    statusMessage.textContent = result.error || "Error al reservar.";
    return;
  }

  statusMessage.innerHTML = `
    Turno reservado para <strong>${result.appointment.client_name}</strong>.<br>
    <a href="${result.paymentUrl}" target="_blank" class="btn-primary" style="display:inline-block; margin-top:10px; text-align:center; text-decoration:none;">
      Pagar seña con Mercado Pago
    </a>
  `;

  bookingForm.reset();
  dateInput.min = today;
  await loadAvailability();
});

// 5. Cargar turnos del día en la pestaña "Agenda del día"
async function loadAdminAppointments() {
  const date = adminDateFilter.value;
  if (!date) return;

  const res = await fetch(`${API_URL}/appointments?date=${encodeURIComponent(date)}`);
  const list = await res.json();

  if (!list.length) {
    appointmentsList.innerHTML = `<p class="hint">No hay turnos registrados para este día.</p>`;
    return;
  }

  appointmentsList.innerHTML = list
    .map((item) => {
      const cleanPhone = item.client_phone.replace(/\D/g, "");
      const waMsg = encodeURIComponent(`Hola ${item.client_name}, te recordamos tu turno de ${item.service_name} el ${date} a las ${item.start_time}.`);
      return `
        <div class="appointment-item">
          <div>
            <strong>${item.start_time} — ${item.client_name}</strong>
            <div class="hint">${item.service_name} (${item.duration_minutes} min)</div>
          </div>
          <a href="https://wa.me/549${cleanPhone}?text=${waMsg}" target="_blank" class="btn-secondary" style="margin:0;">
            WhatsApp
          </a>
        </div>
      `;
    })
    .join("");
}

adminDateFilter.addEventListener("change", loadAdminAppointments);

// 6. Agregar nuevo servicio desde la web
addServiceForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  const name = document.getElementById("newServiceName").value.trim();
  const duration_minutes = document.getElementById("newServiceDuration").value;
  const price = document.getElementById("newServicePrice").value;

  const res = await fetch(`${API_URL}/services`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name, duration_minutes, price })
  });

  if (res.ok) {
    addServiceForm.reset();
    await loadServices();
    alert("Servicio guardado correctamente.");
  }
});

loadServices();
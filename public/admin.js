let adminKey = "";

const loginBox = document.getElementById("loginBox");
const panelContent = document.getElementById("panelContent");
const adminKeyInput = document.getElementById("adminKeyInput");
const loginBtn = document.getElementById("loginBtn");
const loginError = document.getElementById("loginError");
const appointmentsBody = document.getElementById("appointmentsBody");
const servicesBody = document.getElementById("servicesBody");
const serviceMsg = document.getElementById("serviceMsg");

async function apiFetch(url, options = {}) {
  const res = await fetch(url, {
    ...options,
    headers: {
      "Content-Type": "application/json",
      "x-admin-key": adminKey,
      ...(options.headers || {}),
    },
  });
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    throw new Error(data.error || "Error en la solicitud");
  }
  return res.json();
}

loginBtn.addEventListener("click", async () => {
  adminKey = adminKeyInput.value.trim();
  loginError.textContent = "";
  try {
    await apiFetch("/api/admin/services");
    loginBox.classList.add("hidden");
    panelContent.classList.remove("hidden");
    await loadAll();
  } catch (err) {
    loginError.textContent = "Clave incorrecta o error de conexión.";
  }
});

async function loadAll() {
  await Promise.all([loadAppointments(), loadServices()]);
}

async function loadAppointments() {
  const rows = await apiFetch("/api/admin/appointments");
  appointmentsBody.innerHTML = "";

  if (rows.length === 0) {
    appointmentsBody.innerHTML = `<tr><td colspan="7">No hay turnos cargados.</td></tr>`;
    return;
  }

  for (const row of rows) {
    const fecha = String(row.appointment_date).slice(0, 10);
    const tr = document.createElement("tr");
    tr.innerHTML = `
      <td>${fecha}</td>
      <td>${row.start_time}</td>
      <td>${row.client_name}</td>
      <td>${row.client_phone}</td>
      <td>${row.service_name} ($${Number(row.price).toLocaleString("es-AR")})</td>
      <td>
        <select data-appt-id="${row.id}" data-field="payment_status">
          <option value="pending" ${row.payment_status === "pending" ? "selected" : ""}>pending</option>
          <option value="paid" ${row.payment_status === "paid" ? "selected" : ""}>paid</option>
        </select>
      </td>
      <td>
        <select data-appt-id="${row.id}" data-field="status">
          <option value="confirmed" ${row.status === "confirmed" ? "selected" : ""}>confirmed</option>
          <option value="cancelled" ${row.status === "cancelled" ? "selected" : ""}>cancelled</option>
        </select>
      </td>
    `;
    appointmentsBody.appendChild(tr);
  }

  appointmentsBody.querySelectorAll("select").forEach((sel) => {
    sel.addEventListener("change", async () => {
      const id = sel.dataset.apptId;
      const field = sel.dataset.field;
      await apiFetch(`/api/admin/appointments/${id}`, {
        method: "PATCH",
        body: JSON.stringify({ [field]: sel.value }),
      });
    });
  });
}

async function loadServices() {
  const services = await apiFetch("/api/admin/services");
  servicesBody.innerHTML = "";

  for (const srv of services) {
    const tr = document.createElement("tr");
    tr.innerHTML = `
      <td><input type="text" value="${srv.name}" data-id="${srv.id}" class="srv-name" /></td>
      <td><input type="number" value="${srv.duration_minutes}" data-id="${srv.id}" class="srv-duration" min="15" style="width:80px;" /></td>
      <td><input type="number" value="${srv.price}" data-id="${srv.id}" class="srv-price" min="0" style="width:100px;" /></td>
      <td><button data-save-id="${srv.id}">Guardar</button></td>
    `;
    servicesBody.appendChild(tr);
  }

  servicesBody.querySelectorAll("button[data-save-id]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const id = btn.dataset.saveId;
      const name = servicesBody.querySelector(`.srv-name[data-id="${id}"]`).value;
      const duration_minutes = servicesBody.querySelector(`.srv-duration[data-id="${id}"]`).value;
      const price = servicesBody.querySelector(`.srv-price[data-id="${id}"]`).value;

      await apiFetch(`/api/admin/services/${id}`, {
        method: "PUT",
        body: JSON.stringify({ name, duration_minutes, price }),
      });
      serviceMsg.textContent = "Servicio actualizado.";
      setTimeout(() => (serviceMsg.textContent = ""), 2500);
    });
  });
}

document.getElementById("addServiceBtn").addEventListener("click", async () => {
  const name = document.getElementById("newServiceName").value;
  const duration_minutes = document.getElementById("newServiceDuration").value;
  const price = document.getElementById("newServicePrice").value;

  await apiFetch("/api/admin/services", {
    method: "POST",
    body: JSON.stringify({ name, duration_minutes, price }),
  });

  document.getElementById("newServiceName").value = "";
  document.getElementById("newServiceDuration").value = "";
  document.getElementById("newServicePrice").value = "";
  serviceMsg.textContent = "Servicio agregado.";
  setTimeout(() => (serviceMsg.textContent = ""), 2500);
  await loadServices();
});

document.getElementById("refreshAppointmentsBtn").addEventListener("click", loadAppointments);
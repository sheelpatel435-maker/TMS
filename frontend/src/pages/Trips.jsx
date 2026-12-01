import { useEffect, useState } from "react";
import { endpoints } from "../api";

/** Mirror backend statusTransitions.trip — only next steps in UI */
const NEXT_TRIP_STATUSES = {
  DRAFT: ["BILTY_LINKED", "READY_FOR_DISPATCH", "DISPATCHED", "CANCELLED"],
  CREATED: ["BILTY_LINKED", "READY_FOR_DISPATCH", "DISPATCHED", "CANCELLED"],
  BILTY_LINKED: ["READY_FOR_DISPATCH", "DISPATCHED", "CANCELLED"],
  READY_FOR_DISPATCH: ["DISPATCHED", "CANCELLED"],
  DISPATCHED: ["IN_TRANSIT", "CANCELLED"],
  IN_TRANSIT: ["DELIVERED", "CANCELLED"],
  DELIVERED: ["FINAL_REPORT_SUBMITTED", "COMPLETED", "CANCELLED"],
  FINAL_REPORT_SUBMITTED: ["VERIFIED", "CANCELLED"],
  VERIFIED: ["CLOSED", "COMPLETED"],
  COMPLETED: ["CLOSED"],
  CLOSED: [],
  CANCELLED: []
};

const empty = {
  vehicle_id: "",
  driver_id: "",
  helper_id: "",
  bilty_id: "",
  client_id: "",
  source: "",
  destination: "",
  start_date: "",
  end_date: ""
};

export default function Trips() {
  const [rows, setRows] = useState([]);
  const [vehicles, setVehicles] = useState([]);
  const [drivers, setDrivers] = useState([]);
  const [helpers, setHelpers] = useState([]);
  const [bilties, setBilties] = useState([]);
  const [clients, setClients] = useState([]);
  const [form, setForm] = useState(empty);
  const [msg, setMsg] = useState("");
  const [error, setError] = useState("");

  const load = async () => {
    const [trips, v, d, h, b, c] = await Promise.all([
      endpoints.trips(),
      endpoints.vehicles().catch(() => ({ vehicles: [] })),
      endpoints.drivers().catch(() => ({ drivers: [] })),
      endpoints.helpers().catch(() => ({ helpers: [] })),
      endpoints.bilties().catch(() => ({ bilties: [] })),
      endpoints.clients().catch(() => ({ clients: [] }))
    ]);
    setRows(trips.trips || []);
    setVehicles(v.vehicles || []);
    setDrivers(d.drivers || []);
    setHelpers(h.helpers || []);
    setBilties(b.bilties || []);
    setClients(c.clients || []);
  };

  useEffect(() => {
    load().catch((e) => setError(e.message));
  }, []);

  const monthFloor = (() => {
    const n = new Date();
    return `${n.getFullYear()}-${String(n.getMonth() + 1).padStart(2, "0")}-01`;
  })();

  const onCreate = async (e) => {
    e.preventDefault();
    setMsg("");
    setError("");
    if (form.start_date && form.start_date < monthFloor) {
      setError("Start date cannot be before the current month");
      return;
    }
    if (form.start_date && form.end_date && form.end_date < form.start_date) {
      setError("End date must be on or after start date");
      return;
    }
    try {
      const payload = {
        vehicle_id: Number(form.vehicle_id),
        driver_id: Number(form.driver_id),
        helper_id: form.helper_id ? Number(form.helper_id) : null,
        bilty_id: form.bilty_id ? Number(form.bilty_id) : null,
        client_id: form.client_id ? Number(form.client_id) : null,
        source: form.source,
        destination: form.destination
      };
      if (form.start_date) payload.start_date = form.start_date;
      if (form.end_date) payload.end_date = form.end_date;

      const res = await endpoints.createTrip(payload);
      setForm(empty);
      setMsg(`Trip created · status ${res?.status || "DRAFT"} (auto)`);
      await load();
    } catch (err) {
      setError(err.message);
    }
  };

  const setStatus = async (id, status) => {
    setError("");
    try {
      await endpoints.updateTripStatus(id, status);
      setMsg(`Trip → ${status}`);
      await load();
    } catch (err) {
      setError(err.message);
    }
  };

  return (
    <div>
      <div className="topbar">
        <div>
          <h1 style={{ margin: 0 }}>Trips</h1>
          <p className="muted">
            Create starts as DRAFT (or BILTY_LINKED if bilty linked). Advance
            status only via next allowed steps — not on create.
          </p>
        </div>
      </div>

      <form className="card stack" onSubmit={onCreate}>
        <h3>Create trip</h3>
        <p className="muted" style={{ marginTop: 0 }}>
          Status is set by the server. No status picker on create.
        </p>
        <div className="grid-2">
          <label className="field">
            <span>Vehicle</span>
            <select
              required
              value={form.vehicle_id}
              onChange={(e) => setForm({ ...form, vehicle_id: e.target.value })}
            >
              <option value="">Select</option>
              {vehicles.map((v) => (
                <option key={v.id} value={v.id}>
                  {v.registration_no || v.vehicle_number || `#${v.id}`}
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            <span>Driver</span>
            <select
              required
              value={form.driver_id}
              onChange={(e) => setForm({ ...form, driver_id: e.target.value })}
            >
              <option value="">Select</option>
              {drivers
                .filter(
                  (d) =>
                    Number(d.status) === 1 &&
                    !["INACTIVE", "ON_TRIP"].includes(
                      String(d.availability_status || "").toUpperCase()
                    )
                )
                .map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.name}
                  </option>
                ))}
            </select>
          </label>
          <label className="field">
            <span>Helper</span>
            <select
              value={form.helper_id}
              onChange={(e) => setForm({ ...form, helper_id: e.target.value })}
            >
              <option value="">Optional</option>
              {helpers
                .filter(
                  (h) =>
                    Number(h.status) === 1 &&
                    !["INACTIVE", "ON_TRIP"].includes(
                      String(h.availability_status || "").toUpperCase()
                    )
                )
                .map((h) => (
                  <option key={h.id} value={h.id}>
                    {h.name}
                  </option>
                ))}
            </select>
          </label>
          <label className="field">
            <span>Bilty</span>
            <select
              value={form.bilty_id}
              onChange={(e) => setForm({ ...form, bilty_id: e.target.value })}
            >
              <option value="">Optional</option>
              {bilties.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.bilty_number} ({b.status})
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            <span>Client</span>
            <select
              value={form.client_id}
              onChange={(e) => setForm({ ...form, client_id: e.target.value })}
            >
              <option value="">Optional</option>
              {clients.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            <span>Source</span>
            <input
              required
              value={form.source}
              onChange={(e) => setForm({ ...form, source: e.target.value })}
            />
          </label>
          <label className="field">
            <span>Destination</span>
            <input
              required
              value={form.destination}
              onChange={(e) => setForm({ ...form, destination: e.target.value })}
            />
          </label>
          <label className="field">
            <span>Start date</span>
            <input
              type="date"
              min={monthFloor}
              value={form.start_date}
              onChange={(e) => setForm({ ...form, start_date: e.target.value })}
            />
          </label>
          <label className="field">
            <span>End date</span>
            <input
              type="date"
              min={form.start_date || monthFloor}
              value={form.end_date}
              onChange={(e) => setForm({ ...form, end_date: e.target.value })}
            />
          </label>
        </div>
        <p className="muted" style={{ margin: 0 }}>
          Start date cannot be in a previous month. End date must be on/after
          start.
        </p>
        <button className="btn btn-primary">Create trip</button>
      </form>

      <div className="card">
        <table className="table">
          <thead>
            <tr>
              <th>ID</th>
              <th>Route</th>
              <th>Status</th>
              <th>Next step</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((t) => {
              const next = NEXT_TRIP_STATUSES[t.status] || [];
              return (
                <tr key={t.id}>
                  <td>{t.id}</td>
                  <td>
                    {t.source} → {t.destination}
                  </td>
                  <td>
                    <span className="badge">{t.status}</span>
                  </td>
                  <td>
                    {next.length ? (
                      <select
                        defaultValue=""
                        onChange={(e) => {
                          if (e.target.value) setStatus(t.id, e.target.value);
                          e.target.value = "";
                        }}
                      >
                        <option value="">Advance…</option>
                        {next.map((s) => (
                          <option key={s} value={s}>
                            {s}
                          </option>
                        ))}
                      </select>
                    ) : (
                      <span className="muted">—</span>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {msg ? <p className="ok">{msg}</p> : null}
      {error ? <p className="error">{error}</p> : null}
    </div>
  );
}

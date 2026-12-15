import { useEffect, useState } from "react";
import { NavLink, Outlet } from "react-router-dom";
import { useAuth } from "../auth";
import { endpoints } from "../api";
import { formatExpiryLabel } from "../utils/documentExpiry";

export default function MobileLayout() {
  const { user, logout, isFieldUser } = useAuth();
  const isDriver = user?.user_type === "DRIVER";
  const [expiring, setExpiring] = useState([]);
  const [showAlerts, setShowAlerts] = useState(false);

  useEffect(() => {
    let cancelled = false;
    endpoints
      .mobileExpiringDocuments(30)
      .then((res) => {
        if (!cancelled) setExpiring(res.documents || []);
      })
      .catch(() => {
        if (!cancelled) setExpiring([]);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const alertCount = expiring.length;
  const hasCritical = expiring.some(
    (d) => d.expired || d.urgency === "expired" || d.urgency === "critical"
  );

  return (
    <div className="mobile-shell">
      <header className="mobile-top">
        <div>
          <strong>TMS Field</strong>
          <div className="muted" style={{ fontSize: "0.85rem" }}>
            {user?.name || "Crew"} · <span className="badge">{user?.user_type}</span>
          </div>
        </div>
        <div className="mobile-top-actions">
          <button
            className={`btn btn-ghost mobile-bell${alertCount ? " has-alerts" : ""}${
              hasCritical ? " critical" : ""
            }`}
            type="button"
            aria-label={
              alertCount
                ? `${alertCount} document expiry alerts`
                : "No document expiry alerts"
            }
            onClick={() => setShowAlerts((v) => !v)}
          >
            Alerts
            {alertCount ? <span className="mobile-bell-count">{alertCount}</span> : null}
          </button>
          <button className="btn btn-ghost" type="button" onClick={logout}>
            Logout
          </button>
        </div>
      </header>

      {showAlerts ? (
        <div className="mobile-alert-panel card stack">
          <div className="mobile-alert-head">
            <h3 style={{ margin: 0 }}>Document expiry</h3>
            <button
              className="btn btn-ghost"
              type="button"
              onClick={() => setShowAlerts(false)}
            >
              Close
            </button>
          </div>
          {alertCount ? (
            <ul className="mobile-list">
              {expiring.map((d) => (
                <li key={`${d.source}-${d.id}`}>
                  <div className="mobile-alert-row">
                    <strong>{d.document_type}</strong>
                    <span
                      className={`badge ${
                        d.expired || d.urgency === "expired"
                          ? "badge-danger"
                          : d.urgency === "critical"
                            ? "badge-warn"
                            : "badge-info"
                      }`}
                    >
                      {d.source}
                    </span>
                  </div>
                  <span
                    className={
                      d.expired || d.urgency === "expired" ? "error" : "muted"
                    }
                  >
                    {formatExpiryLabel(d)}
                    {d.expiry_date
                      ? ` · ${String(d.expiry_date).slice(0, 10)}`
                      : ""}
                  </span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="muted" style={{ margin: 0 }}>
              No documents expiring in the next 30 days.
            </p>
          )}
        </div>
      ) : null}

      <main className="mobile-main">
        <Outlet context={{ expiringDocuments: expiring }} />
      </main>

      <nav className={`mobile-nav${isDriver ? " cols-4" : " cols-3"}`}>
        <NavLink to="/field" end>
          Home
        </NavLink>
        <NavLink to="/field/trips">Trips</NavLink>
        {isDriver ? <NavLink to="/field/expenses">Expenses</NavLink> : null}
        <NavLink to="/field/vehicle">Vehicle</NavLink>
      </nav>

      {!isFieldUser ? (
        <p className="error" style={{ padding: "0.5rem 1rem" }}>
          This area is for Driver/Helper only.
        </p>
      ) : null}
    </div>
  );
}

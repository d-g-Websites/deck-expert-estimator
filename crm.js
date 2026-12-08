// Team app sync (the Chicago Deck Expert dashboard: customers, schedule,
// projects, invoices). Sends a saved estimate there: the customer, the
// estimate with the same line items and wording the Housecall Pro push
// builds, and the photos taken while estimating. The app matches the customer
// by phone or email, files the estimate under their open project (on the
// estimate visit when one is booked) and answers with where to open it.
//
// Configure with CRM_API_URL + CRM_API_KEY (see .env.example). Without them
// the "Send to the app" buttons stay disabled and nothing else changes.
import fs from "fs/promises";
import path from "path";
import { buildLineItems } from "./hcp.js";

const TIMEOUT_MS = 30000;
const MAX_PHOTOS = 10; // what the app takes in one request
const PHOTO_TYPES = { ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".png": "image/png", ".webp": "image/webp" };

// e.g. https://chicagodeckexpert.com/admin/api/estimator
const base = () => (process.env.CRM_API_URL || "").trim().replace(/\/+$/, "");
const key = () => (process.env.CRM_API_KEY || "").trim();
// This estimator's own address, so the app can link back to the estimate.
const publicUrl = () => (process.env.PUBLIC_URL || "").trim().replace(/\/+$/, "");

export function crmEnabled() {
  return !!(base() && key());
}

async function crmRequest(pathname, { method = "GET", json, form } = {}) {
  if (!crmEnabled()) { const e = new Error("Team app not configured"); e.status = 503; throw e; }
  const headers = { Authorization: `Bearer ${key()}`, Accept: "application/json" };
  let body;
  if (json !== undefined) { headers["Content-Type"] = "application/json"; body = JSON.stringify(json); }
  else if (form) body = form;
  let res;
  try {
    res = await fetch(base() + pathname, { method, headers, body, signal: AbortSignal.timeout(TIMEOUT_MS) });
  } catch (err) {
    const e = new Error(err.name === "TimeoutError" ? "The team app did not answer in time" : `Could not reach the team app: ${err.message}`);
    e.status = 502; throw e;
  }
  const text = await res.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch (_) {}
  if (!res.ok) {
    const e = new Error((data && data.error) || `The team app answered ${res.status}`);
    e.status = res.status; e.body = data; throw e;
  }
  return data || {};
}

// Is the address right and the key accepted?
export async function crmTest() {
  try {
    const r = await crmRequest("/ping");
    return { ok: true, business: r.business || null };
  } catch (err) {
    return { ok: false, error: err.message, status: err.status || null };
  }
}

function cap(s) { return s ? s.charAt(0).toUpperCase() + s.slice(1) : ""; }

// What the app receives. The lines are the ones the Housecall Pro estimate got
// (same names, same descriptions); the discount line becomes the estimate's
// discount there, since the app keeps the discount on the estimate itself.
export function buildCrmEstimate(record, breakdown) {
  const items = [];
  let discountCents = 0;
  let discountLabel = "";
  for (const li of buildLineItems(record, breakdown)) {
    const unit = Math.round(Number(li.unit_price) || 0);
    const qty = Number(li.quantity) > 0 ? Number(li.quantity) : 1;
    if (li.kind === "discount" || unit < 0) {
      discountCents += Math.abs(unit) * qty;
      discountLabel = (li.name || "").replace(/^Discount\s*[—-]?\s*/, "").trim() || discountLabel;
      continue;
    }
    items.push({ name: li.name, details: li.description || "", quantity: qty, unit_cents: unit });
  }
  const own = publicUrl();
  return {
    ref: String(record.id),
    url: own ? `${own}/estimate/${record.id}` : "",
    title: (record.scope_title || "").toString().trim() || `${cap(record.structure_type) || "Deck"} estimate`,
    customer: {
      name: record.customer_name || "",
      phone: record.customer_phone || "",
      email: record.customer_email || "",
      address: record.customer_address || "",
    },
    items,
    discount_cents: discountCents,
    discount_label: discountLabel,
  };
}

// Send one estimate, then its photos. `photos` is [{ name, path }] (the
// originals, not the AI renders). The estimate counts as sent even when the
// photos fail: the result says what happened to them, and sending again adds
// only the ones that are missing. Returns { estimate, customer, project,
// created, photos: { added, skipped, error } }.
export async function sendEstimateToCrm(record, breakdown, photos = []) {
  const payload = buildCrmEstimate(record, breakdown);
  const sent = await crmRequest("/estimates", { method: "POST", json: payload });

  const result = { added: 0, skipped: 0, error: null };
  const usable = photos.filter(p => PHOTO_TYPES[path.extname(p.name).toLowerCase()]);
  for (let i = 0; i < usable.length; i += MAX_PHOTOS) {
    try {
      const form = new FormData();
      for (const p of usable.slice(i, i + MAX_PHOTOS)) {
        const buf = await fs.readFile(p.path);
        form.append("photos", new Blob([buf], { type: PHOTO_TYPES[path.extname(p.name).toLowerCase()] }), p.name);
      }
      const r = await crmRequest(`/estimates/${encodeURIComponent(payload.ref)}/photos`, { method: "POST", form });
      result.added += r.added || 0;
      result.skipped += r.skipped || 0;
    } catch (err) {
      console.warn("[crm] photo upload failed:", err.message);
      result.error = err.message;
      break;
    }
  }
  return { estimate: sent.estimate || {}, customer: sent.customer || {}, project: sent.project || null, created: !!sent.created, photos: result };
}

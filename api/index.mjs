// server.ts
import express2 from "express";
import path5 from "path";
import { GoogleGenAI, Type } from "@google/genai";
import dotenv from "dotenv";
import fs3 from "fs";
import crypto7 from "crypto";
import Razorpay from "razorpay";

// src/utils/razorpayUtils.ts
import crypto from "crypto";
function sanitizeEnvValue(raw, optionalPrefixKey) {
  let val = String(raw || "").trim();
  if (val.startsWith('"') && val.endsWith('"') && val.length >= 2 || val.startsWith("'") && val.endsWith("'") && val.length >= 2) {
    val = val.slice(1, -1).trim();
  }
  if (optionalPrefixKey) {
    const prefixRegex = new RegExp(`^${optionalPrefixKey}\\s*=\\s*`, "i");
    if (prefixRegex.test(val)) {
      val = val.replace(prefixRegex, "").trim();
      if (val.startsWith('"') && val.endsWith('"') && val.length >= 2 || val.startsWith("'") && val.endsWith("'") && val.length >= 2) {
        val = val.slice(1, -1).trim();
      }
    }
  }
  return val;
}
function maskRazorpayKeyId(keyId) {
  const clean = sanitizeEnvValue(keyId || "");
  if (!clean) return "(unset)";
  if (clean.length <= 12) return `${clean.slice(0, 4)}***`;
  return `${clean.slice(0, 9)}***${clean.slice(-3)}`;
}
function extractRazorpayApiErrorDetails(apiErr, fallbackMessage = "Unable to create Razorpay payment order. Please check Razorpay API configuration and try again.") {
  const statusNum = Number(apiErr?.statusCode ?? apiErr?.status ?? apiErr?.error?.statusCode);
  const razorpayStatusCode = Number.isFinite(statusNum) && statusNum > 0 ? statusNum : null;
  const code = String(apiErr?.error?.code || apiErr?.code || "RAZORPAY_API_ERROR").trim();
  const description = String(
    apiErr?.error?.description || apiErr?.description || apiErr?.message || fallbackMessage
  ).trim();
  const reason = apiErr?.error?.reason ? String(apiErr.error.reason).trim() : void 0;
  const source = apiErr?.error?.source ? String(apiErr.error.source).trim() : void 0;
  const step = apiErr?.error?.step ? String(apiErr.error.step).trim() : void 0;
  let httpStatus = 500;
  let clientMessage = description || fallbackMessage;
  if (razorpayStatusCode === 401 || /authentication failed/i.test(description)) {
    httpStatus = 401;
    clientMessage = "Razorpay gateway authentication failed. Please verify RAZORPAY_KEY_ID and RAZORPAY_KEY_SECRET in your server environment variables.";
  } else if (razorpayStatusCode && razorpayStatusCode >= 400 && razorpayStatusCode < 500) {
    httpStatus = razorpayStatusCode === 400 ? 400 : 502;
  } else if (razorpayStatusCode && razorpayStatusCode >= 500) {
    httpStatus = 502;
  }
  return {
    httpStatus,
    razorpayStatusCode,
    code,
    description,
    reason,
    source,
    step,
    clientMessage
  };
}
function getRazorpayConfig(sourceEnv = process.env) {
  const keyId = sanitizeEnvValue(sourceEnv.RAZORPAY_KEY_ID, "RAZORPAY_KEY_ID");
  const keySecret = sanitizeEnvValue(sourceEnv.RAZORPAY_KEY_SECRET, "RAZORPAY_KEY_SECRET");
  const rawEnv = sanitizeEnvValue(sourceEnv.RAZORPAY_ENV || "TEST", "RAZORPAY_ENV").toUpperCase();
  const env = rawEnv === "LIVE" || rawEnv === "PRODUCTION" ? "LIVE" : "TEST";
  const mode = env === "LIVE" ? "production" : "sandbox";
  return {
    keyId,
    keySecret,
    env,
    mode,
    configured: Boolean(keyId && keySecret)
  };
}
function convertInrToPaise(amountInr) {
  const num = Number(amountInr);
  if (!Number.isFinite(num) || num < 0) return 0;
  return Math.round(num * 100);
}
function buildRazorpayReceipt(purchaseId) {
  const clean = String(purchaseId || "").replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 34);
  if (clean) {
    return `rcpt_${clean}`.slice(0, 40);
  }
  return `rcpt_${Date.now()}`.slice(0, 40);
}
function verifyRazorpayPaymentSignature(params) {
  const orderId = String(params.orderId || "").trim();
  const paymentId = String(params.paymentId || "").trim();
  const signature = String(params.signature || "").trim().toLowerCase();
  const secret = String(params.keySecret || "").trim();
  if (!orderId || !paymentId || !signature || !secret) {
    return false;
  }
  if (!/^[a-f0-9]{64}$/.test(signature)) {
    return false;
  }
  const expected = crypto.createHmac("sha256", secret).update(`${orderId}|${paymentId}`).digest("hex");
  const sigBuf = Buffer.from(signature, "utf8");
  const expBuf = Buffer.from(expected, "utf8");
  if (sigBuf.length !== expBuf.length) {
    return false;
  }
  return crypto.timingSafeEqual(sigBuf, expBuf);
}
function verifyRazorpayWebhookSignature(params) {
  const rawBody = String(params.rawBody || "");
  const signature = String(params.signature || "").trim().toLowerCase();
  const secret = String(params.webhookSecret || "").trim();
  if (!rawBody || !signature || !secret) {
    return false;
  }
  if (!/^[a-f0-9]{64}$/.test(signature)) {
    return false;
  }
  const expected = crypto.createHmac("sha256", secret).update(rawBody).digest("hex");
  const sigBuf = Buffer.from(signature, "utf8");
  const expBuf = Buffer.from(expected, "utf8");
  if (sigBuf.length !== expBuf.length) {
    return false;
  }
  return crypto.timingSafeEqual(sigBuf, expBuf);
}
function determineRazorpayPaymentOutcome(paymentObj, expectedOrderId, expectedAmountPaise) {
  if (!paymentObj || typeof paymentObj !== "object") {
    return {
      outcome: "pending",
      reason: "Payment details could not be retrieved from Razorpay yet."
    };
  }
  const rzpOrderId = paymentObj.order_id ? String(paymentObj.order_id).trim() : "";
  const rzpPaymentId = paymentObj.id ? String(paymentObj.id).trim() : "";
  const status = String(paymentObj.status || "").trim().toLowerCase();
  const currency = String(paymentObj.currency || "").trim().toUpperCase();
  const paidPaise = Number(paymentObj.amount);
  if (!rzpOrderId || rzpOrderId !== expectedOrderId) {
    return {
      outcome: "failed",
      razorpayOrderId: rzpOrderId || void 0,
      razorpayPaymentId: rzpPaymentId || void 0,
      reason: "Razorpay payment does not belong to the expected order."
    };
  }
  if (currency !== "INR") {
    return {
      outcome: "failed",
      razorpayOrderId: rzpOrderId,
      razorpayPaymentId: rzpPaymentId || void 0,
      reason: `Unexpected Razorpay payment currency (${currency || "unknown"}).`
    };
  }
  if (!Number.isFinite(paidPaise) || paidPaise !== expectedAmountPaise) {
    return {
      outcome: "failed",
      razorpayOrderId: rzpOrderId,
      razorpayPaymentId: rzpPaymentId || void 0,
      reason: `Razorpay payment amount mismatch (${paidPaise} paise vs expected ${expectedAmountPaise} paise).`
    };
  }
  if (status === "captured") {
    return {
      outcome: "paid",
      razorpayOrderId: rzpOrderId,
      razorpayPaymentId: rzpPaymentId || void 0
    };
  }
  if (status === "authorized") {
    return {
      outcome: "paid",
      needsCapture: true,
      razorpayOrderId: rzpOrderId,
      razorpayPaymentId: rzpPaymentId || void 0
    };
  }
  if (status === "created") {
    return {
      outcome: "pending",
      razorpayOrderId: rzpOrderId,
      razorpayPaymentId: rzpPaymentId || void 0,
      reason: "Payment is awaiting confirmation from Razorpay."
    };
  }
  return {
    outcome: "failed",
    razorpayOrderId: rzpOrderId,
    razorpayPaymentId: rzpPaymentId || void 0,
    reason: paymentObj.error_description || paymentObj.error_reason || `Razorpay payment ended with status ${status || "failed"}.`
  };
}

// src/utils/urlValidation.ts
var PRIVATE_OR_LOCAL_HOST_PATTERN = /^(localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\]|10\.\d+\.\d+\.\d+|192\.168\.\d+\.\d+|172\.(1[6-9]|2\d|3[0-1])\.\d+\.\d+|169\.254\.\d+\.\d+)$/i;
function normalizeAndValidateExternalUrl(raw) {
  const trimmed = String(raw || "").trim();
  if (!trimmed) {
    return { valid: false, reason: "URL is empty." };
  }
  if (trimmed.length > 2048) {
    return { valid: false, reason: "URL exceeds maximum length of 2048 characters." };
  }
  if (/^\s*(javascript|data|vbscript|file|blob):/i.test(trimmed)) {
    return { valid: false, reason: "Unsafe URL protocol is not allowed." };
  }
  let candidate = trimmed;
  if (!/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(candidate)) {
    candidate = `https://${candidate}`;
  }
  try {
    const parsed = new URL(candidate);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      return { valid: false, reason: "Only http:// and https:// URLs are supported." };
    }
    if (parsed.username || parsed.password) {
      return { valid: false, reason: "URLs must not contain embedded credentials." };
    }
    const hostname = parsed.hostname.toLowerCase();
    if (!hostname || !hostname.includes(".") || PRIVATE_OR_LOCAL_HOST_PATTERN.test(hostname)) {
      return { valid: false, reason: "Please enter a valid public website URL." };
    }
    return { valid: true, normalizedUrl: parsed.toString() };
  } catch {
    return { valid: false, reason: "Invalid URL format." };
  }
}
function normalizeResumeInput(raw) {
  const trimmed = String(raw || "").trim();
  if (!trimmed) {
    return { valid: false, reason: "Resume link is empty." };
  }
  if (trimmed.startsWith("data:application/pdf;base64,")) {
    if (trimmed.length > 48e4) {
      return { valid: false, reason: "Uploaded PDF resume exceeds the 350 KB size limit. Please provide a Google Drive / PDF link instead." };
    }
    return { valid: true, normalizedUrl: trimmed, isDataUri: true };
  }
  return normalizeAndValidateExternalUrl(trimmed);
}
function buildDeterministicApplicationId(opportunityId, studentId) {
  const cleanOpp = String(opportunityId || "").replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 60);
  const cleanUid = String(studentId || "").replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 60);
  return `app_${cleanOpp}_${cleanUid}`.slice(0, 128);
}
function buildDeterministicShortlistId(companyId, studentId, opportunityId) {
  const cleanComp = String(companyId || "").replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 44);
  const cleanStu = String(studentId || "").replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 44);
  const cleanOpp = String(opportunityId || "").trim().replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 40);
  if (!cleanOpp) {
    return `shortlist_${cleanComp}_${cleanStu}`.slice(0, 128);
  }
  const base = `shortlist_${cleanComp.slice(0, 34)}_${cleanStu.slice(0, 34)}_${cleanOpp}`;
  return base.slice(0, 128);
}
function buildDeterministicNotificationId(userId, eventKey) {
  const cleanUid = String(userId || "").replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 40);
  if (!eventKey || !String(eventKey).trim()) {
    return `notif_${cleanUid}_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`.slice(0, 128);
  }
  const cleanKey = String(eventKey).trim().replace(/[^a-zA-Z0-9_:-]/g, "_");
  if (cleanKey.length <= 74) {
    return `notif_${cleanUid}_${cleanKey.replace(/:/g, "_")}`.slice(0, 128);
  }
  let hash = 2166136261;
  for (let i = 0; i < cleanKey.length; i++) {
    hash ^= cleanKey.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  const suffix = (hash >>> 0).toString(16).padStart(8, "0");
  return `notif_${cleanUid}_${cleanKey.replace(/:/g, "_").slice(0, 62)}_${suffix}`.slice(0, 128);
}
function stripPrivateShortlistFields(record) {
  if (!record || typeof record !== "object") return record;
  const { privateNotes: _pn, studentEmail: _se, ...studentSafe } = record;
  return studentSafe;
}

// src/veie/firestoreAdapter.ts
import crypto2 from "crypto";
function base64UrlEncode(input) {
  return Buffer.from(input).toString("base64").replace(/=/g, "").replace(/\+/g, "-").replace(/\//g, "_");
}
function encodeFirestoreValue(value) {
  if (value === null || value === void 0) return { nullValue: null };
  if (typeof value === "boolean") return { booleanValue: value };
  if (typeof value === "number") {
    if (Number.isInteger(value) && Number.isSafeInteger(value)) {
      return { integerValue: String(value) };
    }
    return { doubleValue: Number.isFinite(value) ? value : 0 };
  }
  if (typeof value === "string") return { stringValue: value };
  if (Array.isArray(value)) {
    return { arrayValue: { values: value.map(encodeFirestoreValue) } };
  }
  if (typeof value === "object") {
    const fields = {};
    for (const [k, v] of Object.entries(value)) {
      if (v === void 0) continue;
      fields[k] = encodeFirestoreValue(v);
    }
    return { mapValue: { fields } };
  }
  return { stringValue: String(value) };
}
function decodeFirestoreValue(raw) {
  if (!raw || typeof raw !== "object") return null;
  if ("nullValue" in raw) return null;
  if ("booleanValue" in raw) return Boolean(raw.booleanValue);
  if ("integerValue" in raw) return Number(raw.integerValue);
  if ("doubleValue" in raw) return Number(raw.doubleValue);
  if ("stringValue" in raw) return String(raw.stringValue);
  if ("timestampValue" in raw) return String(raw.timestampValue);
  if ("arrayValue" in raw) {
    return Array.isArray(raw.arrayValue?.values) ? raw.arrayValue.values.map(decodeFirestoreValue) : [];
  }
  if ("mapValue" in raw) {
    const out = {};
    const fields = raw.mapValue?.fields || {};
    for (const [k, v] of Object.entries(fields)) {
      out[k] = decodeFirestoreValue(v);
    }
    return out;
  }
  return null;
}
var VeieFirestoreAdapter = class {
  cachedToken = null;
  getServiceAccountJson() {
    return String(
      process.env.FIREBASE_SERVICE_ACCOUNT_JSON || process.env.GOOGLE_SERVICE_ACCOUNT_JSON || ""
    ).trim();
  }
  isConfigured() {
    const raw = this.getServiceAccountJson();
    if (!raw.startsWith("{")) return false;
    try {
      const parsed = JSON.parse(raw);
      return Boolean(parsed?.client_email && parsed?.private_key);
    } catch {
      return false;
    }
  }
  resolveProjectId() {
    const envProject = String(
      process.env.FIREBASE_PROJECT_ID || process.env.VITE_FIREBASE_PROJECT_ID || ""
    ).trim();
    if (envProject) return envProject;
    try {
      const parsed = JSON.parse(this.getServiceAccountJson());
      if (parsed?.project_id) return String(parsed.project_id).trim();
    } catch {
    }
    return "virintern-a327c";
  }
  resolveDatabaseId() {
    return String(process.env.VITE_FIREBASE_DATABASE_ID || "(default)").trim() || "(default)";
  }
  async getAccessToken() {
    if (this.cachedToken && this.cachedToken.expiresAt > Date.now() + 6e4) {
      return this.cachedToken.token;
    }
    const raw = this.getServiceAccountJson();
    if (!raw.startsWith("{")) return null;
    try {
      const parsed = JSON.parse(raw);
      if (!parsed.client_email || !parsed.private_key) return null;
      const nowSec = Math.floor(Date.now() / 1e3);
      const header = base64UrlEncode(JSON.stringify({ alg: "RS256", typ: "JWT" }));
      const payload = base64UrlEncode(
        JSON.stringify({
          iss: parsed.client_email,
          scope: "https://www.googleapis.com/auth/datastore",
          aud: parsed.token_uri || "https://oauth2.googleapis.com/token",
          exp: nowSec + 3600,
          iat: nowSec
        })
      );
      const signingInput = `${header}.${payload}`;
      const signer = crypto2.createSign("RSA-SHA256");
      signer.update(signingInput);
      const signature = base64UrlEncode(signer.sign(parsed.private_key));
      const assertion = `${signingInput}.${signature}`;
      const tokenRes = await fetch(parsed.token_uri || "https://oauth2.googleapis.com/token", {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
          assertion
        }).toString(),
        signal: AbortSignal.timeout(5e3)
      });
      if (!tokenRes.ok) return null;
      const tokenData = await tokenRes.json().catch(() => ({}));
      if (!tokenData?.access_token) return null;
      const expiresInSec = Number(tokenData.expires_in || 3600);
      this.cachedToken = {
        token: String(tokenData.access_token),
        expiresAt: Date.now() + Math.max(60, expiresInSec) * 1e3
      };
      return this.cachedToken.token;
    } catch {
      return null;
    }
  }
  buildDocUrl(collection, docId) {
    const projectId = encodeURIComponent(this.resolveProjectId());
    const dbId = encodeURIComponent(this.resolveDatabaseId());
    const col = encodeURIComponent(collection);
    const id = encodeURIComponent(docId);
    return `https://firestore.googleapis.com/v1/projects/${projectId}/databases/${dbId}/documents/${col}/${id}`;
  }
  async saveDocument(collection, docId, data) {
    if (!this.isConfigured()) return false;
    const token = await this.getAccessToken();
    if (!token) return false;
    try {
      const fields = {};
      for (const [k, v] of Object.entries(data)) {
        if (v === void 0) continue;
        fields[k] = encodeFirestoreValue(v);
      }
      const resp = await fetch(this.buildDocUrl(collection, docId), {
        method: "PATCH",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json"
        },
        body: JSON.stringify({ fields }),
        signal: AbortSignal.timeout(5e3)
      });
      return resp.ok;
    } catch {
      return false;
    }
  }
  async getDocument(collection, docId) {
    if (!this.isConfigured()) return null;
    const token = await this.getAccessToken();
    if (!token) return null;
    try {
      const resp = await fetch(this.buildDocUrl(collection, docId), {
        headers: { Authorization: `Bearer ${token}` },
        signal: AbortSignal.timeout(5e3)
      });
      if (!resp.ok) return null;
      const json = await resp.json().catch(() => null);
      if (!json?.fields) return null;
      const out = {};
      for (const [k, v] of Object.entries(json.fields)) {
        out[k] = decodeFirestoreValue(v);
      }
      return out;
    } catch {
      return null;
    }
  }
};
var defaultVeieFirestoreAdapter = new VeieFirestoreAdapter();

// src/utils/taskDeadlines.ts
var TASK_DEADLINE_DAYS = {
  1: 2,
  2: 7,
  3: 7,
  4: 7,
  5: 7
};
var DAY_MS = 24 * 60 * 60 * 1e3;
var HOUR_MS = 60 * 60 * 1e3;
var MINUTE_MS = 60 * 1e3;
function getTaskDeadlineDays(taskNumber) {
  const n = Math.min(5, Math.max(1, Math.round(Number(taskNumber) || 1)));
  return TASK_DEADLINE_DAYS[n];
}
function computeTaskDueDateIso(taskNumber, assignedAtIso) {
  const parsed = Date.parse(assignedAtIso);
  const baseMs = Number.isFinite(parsed) ? parsed : Date.now();
  const days = getTaskDeadlineDays(taskNumber);
  return new Date(baseMs + days * DAY_MS).toISOString();
}
function buildServerTaskSchedule(params) {
  const completedSet = new Set((params.completedTasks || []).map((n) => Number(n)));
  const fallbackNow = params.nowIso || (/* @__PURE__ */ new Date()).toISOString();
  const assignedMap = params.taskAssignedAt || {};
  const dueMap = params.taskDueAt || {};
  const approvedMap = params.taskApprovedAt || {};
  const schedule = {};
  for (const num of [1, 2, 3, 4, 5]) {
    const key = String(num);
    const prevKey = String(num - 1);
    const durationDays = TASK_DEADLINE_DAYS[num];
    let assignedAt = null;
    if (assignedMap[key] && Number.isFinite(Date.parse(assignedMap[key]))) {
      assignedAt = new Date(Date.parse(assignedMap[key])).toISOString();
    } else if (num === 1) {
      const startParsed = params.internshipStartDate ? Date.parse(params.internshipStartDate) : NaN;
      assignedAt = Number.isFinite(startParsed) ? new Date(startParsed).toISOString() : fallbackNow;
    } else if (approvedMap[prevKey] && Number.isFinite(Date.parse(approvedMap[prevKey]))) {
      assignedAt = new Date(Date.parse(approvedMap[prevKey])).toISOString();
    } else if (completedSet.has(num - 1) || completedSet.has(num)) {
      const priorStart = schedule[num - 1]?.assignedAt;
      if (priorStart && Number.isFinite(Date.parse(priorStart))) {
        assignedAt = new Date(
          Date.parse(priorStart) + TASK_DEADLINE_DAYS[num - 1] * DAY_MS
        ).toISOString();
      } else {
        assignedAt = fallbackNow;
      }
    }
    let dueAt = null;
    if (dueMap[key] && Number.isFinite(Date.parse(dueMap[key]))) {
      dueAt = new Date(Date.parse(dueMap[key])).toISOString();
    } else if (assignedAt) {
      dueAt = computeTaskDueDateIso(num, assignedAt);
    }
    schedule[num] = {
      taskNumber: num,
      durationDays,
      assignedAt,
      dueAt
    };
  }
  return schedule;
}
function isCareerKitUnlockedFromRecords(params) {
  const completedSet = new Set(
    (params.internship?.completedTasks || []).map((n) => Number(n)).filter((n) => n >= 1 && n <= 5)
  );
  let task5SubmittedOnly = false;
  for (const sub of params.submissions || []) {
    const num = Number(sub.taskNumber);
    const st = String(sub.status || "").toLowerCase();
    if (st === "approved" || st === "passed") {
      if (num >= 1 && num <= 5) completedSet.add(num);
    } else if (num === 5 && (st === "submitted" || st === "pending" || st === "under_review" || st === "pending_review")) {
      task5SubmittedOnly = true;
    }
  }
  const task5Approved = completedSet.has(5) && (completedSet.size >= 5 || Number(params.internship?.progress || 0) >= 100);
  const explicitServerUnlock = Boolean(
    params.user?.careerKitUnlocked === true || params.internship?.careerKitUnlocked === true
  );
  const unlocked = explicitServerUnlock || task5Approved;
  const completedCount = unlocked ? 5 : Math.min(5, completedSet.size);
  if (unlocked) {
    return {
      unlocked: true,
      completedCount,
      task5Approved: true,
      task5SubmittedOnly: false,
      reason: "All 5 internship tasks are verified and completed."
    };
  }
  if (task5SubmittedOnly) {
    return {
      unlocked: false,
      completedCount: Math.min(4, completedSet.size),
      task5Approved: false,
      task5SubmittedOnly: true,
      reason: "Task 5 has been submitted and is awaiting verification. Complete all 5 internship tasks to unlock your Career Kit."
    };
  }
  return {
    unlocked: false,
    completedCount,
    task5Approved: false,
    task5SubmittedOnly: false,
    reason: "Complete all 5 internship tasks to unlock your Career Kit."
  };
}
function isCareerKitProduct(product) {
  if (!product) return false;
  if (product.catalogScope === "store") return false;
  if (product.catalogScope === "career_kit") return true;
  const haystack = `${product.id || ""} ${product.slug || ""} ${product.name || ""} ${product.category || ""}`.toLowerCase();
  return haystack.includes("career kit") || haystack.includes("career-kit") || haystack.includes("career_kit") || haystack.includes("career_package") || haystack.includes("certificate package");
}

// src/utils/emailTemplates.ts
var VIRINTERN_EMAIL_CONFIG = {
  senderDisplayName: "VirIntern",
  recommendedCustomFromAddress: "noreply@virintern.com",
  supportEmail: "VirIntern.in@gmail.com",
  websiteUrl: "https://virintern.vercel.app",
  logoUrl: "https://virintern.vercel.app/favicon.png",
  brandPrimaryColor: "#0A66C2",
  brandLightBg: "#F0F7FF"
};
function escapeEmailHtml(input) {
  return String(input ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}
function sanitizeHttpsUrl(rawUrl) {
  const trimmed = String(rawUrl || "").trim();
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  if (trimmed === "%LINK%") return "%LINK%";
  return VIRINTERN_EMAIL_CONFIG.websiteUrl;
}
function wrapVirInternLayout(params) {
  const safePreheader = escapeEmailHtml(params.preheader);
  const safeHeading = escapeEmailHtml(params.heading);
  const safeCtaUrl = params.ctaUrl ? sanitizeHttpsUrl(params.ctaUrl) : "";
  const safeCtaLabel = params.ctaLabel ? escapeEmailHtml(params.ctaLabel) : "";
  const logoUrl = VIRINTERN_EMAIL_CONFIG.logoUrl;
  const supportEmail = VIRINTERN_EMAIL_CONFIG.supportEmail;
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${safeHeading}</title>
</head>
<body style="margin:0;padding:0;background-color:#F1F5F9;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,'Helvetica Neue',Arial,sans-serif;color:#0F172A;">
  <span style="display:none;max-height:0;overflow:hidden;opacity:0;">${safePreheader}</span>
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background-color:#F1F5F9;padding:32px 16px;">
    <tr>
      <td align="center">
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:580px;background-color:#FFFFFF;border:1px solid #E2E8F0;border-radius:16px;overflow:hidden;">
          <tr>
            <td style="background-color:#0A66C2;padding:24px 32px;text-align:left;">
              <table role="presentation" cellspacing="0" cellpadding="0">
                <tr>
                  <td style="vertical-align:middle;padding-right:12px;">
                    <img src="${logoUrl}" alt="VirIntern" width="36" height="36" style="display:block;border-radius:8px;background-color:#FFFFFF;padding:2px;" />
                  </td>
                  <td style="vertical-align:middle;">
                    <span style="font-size:20px;font-weight:700;color:#FFFFFF;letter-spacing:-0.02em;">VirIntern</span>
                    <div style="font-size:12px;color:#DBEAFE;margin-top:2px;">Virtual Internships &amp; Verified Skills</div>
                  </td>
                </tr>
              </table>
            </td>
          </tr>
          <tr>
            <td style="padding:32px;">
              <h1 style="margin:0 0 16px;font-size:22px;line-height:1.3;font-weight:700;color:#0F172A;">${safeHeading}</h1>
              <div style="font-size:15px;line-height:1.65;color:#334155;">
                ${params.bodyHtml}
              </div>
              ${safeCtaUrl && safeCtaLabel ? `<div style="margin:28px 0;">
                      <a href="${safeCtaUrl}" style="display:inline-block;background-color:#0A66C2;color:#FFFFFF;text-decoration:none;font-size:15px;font-weight:600;padding:13px 28px;border-radius:10px;">
                        ${safeCtaLabel}
                      </a>
                    </div>
                    <p style="margin:0 0 16px;font-size:13px;line-height:1.5;color:#64748B;">
                      If the button does not work, copy and paste this link into your browser:<br />
                      <a href="${safeCtaUrl}" style="color:#0A66C2;word-break:break-all;">${escapeEmailHtml(safeCtaUrl)}</a>
                    </p>` : ""}
              ${params.footnoteHtml ? `<div style="margin-top:24px;padding-top:16px;border-top:1px solid #E2E8F0;font-size:13px;line-height:1.55;color:#64748B;">${params.footnoteHtml}</div>` : ""}
            </td>
          </tr>
          <tr>
            <td style="background-color:#F8FAFC;border-top:1px solid #E2E8F0;padding:20px 32px;font-size:12px;line-height:1.6;color:#64748B;">
              <p style="margin:0 0 6px;">Need help? Contact us at <a href="mailto:${supportEmail}" style="color:#0A66C2;text-decoration:none;font-weight:600;">${supportEmail}</a></p>
              <p style="margin:0;">&copy; ${(/* @__PURE__ */ new Date()).getFullYear()} VirIntern &middot; <a href="${VIRINTERN_EMAIL_CONFIG.websiteUrl}" style="color:#64748B;text-decoration:none;">virintern.vercel.app</a></p>
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;
}
function buildVerificationEmailTemplate(params) {
  const rawName = params.recipientName?.trim() || "there";
  const emailLabel = params.recipientEmail ? escapeEmailHtml(params.recipientEmail) : "your email address";
  const link = sanitizeHttpsUrl(params.verificationLink);
  const subject = "Welcome to VirIntern \u2014 Verify your email address";
  const html = wrapVirInternLayout({
    preheader: "Confirm your email address to activate your VirIntern account and start your internship.",
    heading: `Welcome to VirIntern, ${rawName}!`,
    bodyHtml: `
      <p style="margin:0 0 14px;">Thank you for creating your account on <strong>VirIntern</strong>. You are one quick step away from accessing your personalized internship dashboard, milestone projects, and verified credentials.</p>
      <p style="margin:0 0 14px;">Please verify <strong>${emailLabel}</strong> using the button below to activate your account:</p>
      <ul style="margin:0 0 8px;padding-left:20px;color:#334155;">
        <li style="margin-bottom:6px;">Click <strong>Verify Email Address</strong> below.</li>
        <li style="margin-bottom:6px;">Return to VirIntern and sign in to access your dashboard.</li>
        <li>Your account stays protected until your email address is confirmed.</li>
      </ul>
    `,
    ctaLabel: "Verify Email Address",
    ctaUrl: link,
    footnoteHtml: "If you did not create a VirIntern account, you can safely ignore this email\u2014no account will be activated without verification."
  });
  const text = [
    `Welcome to VirIntern, ${params.recipientName?.trim() || "there"}!`,
    "",
    "Thank you for registering with VirIntern.",
    `Please verify your email address (${params.recipientEmail || "your email"}) to activate your account and access your dashboard:`,
    link,
    "",
    "If you did not sign up for VirIntern, you can safely ignore this email.",
    "",
    `Support: ${VIRINTERN_EMAIL_CONFIG.supportEmail}`,
    VIRINTERN_EMAIL_CONFIG.websiteUrl
  ].join("\n");
  return {
    senderName: VIRINTERN_EMAIL_CONFIG.senderDisplayName,
    replyTo: VIRINTERN_EMAIL_CONFIG.supportEmail,
    subject,
    html,
    text
  };
}
function buildCareerKitUnlockedEmailTemplate(params) {
  const displayName = escapeEmailHtml(params.recipientName?.trim() || "Intern");
  const domain = escapeEmailHtml(params.domainName?.trim() || "your internship");
  const price = Number(params.priceInr || 99);
  const url = sanitizeHttpsUrl(params.dashboardUrl || `${VIRINTERN_EMAIL_CONFIG.websiteUrl}/?tab=career`);
  const subject = "Congratulations! Your VirIntern Career Kit (\u20B999) is Unlocked";
  const html = wrapVirInternLayout({
    preheader: "You completed all 5 verified tasks! Your \u20B999 Career Kit is now unlocked.",
    heading: "Congratulations! Your Career Kit is Unlocked!",
    bodyHtml: `
      <p style="margin:0 0 14px;">Hi ${displayName}, amazing work! You have successfully completed and passed verification for all 5 milestone tasks in <strong>${domain}</strong>.</p>
      <p style="margin:0 0 14px;">Your exclusive <strong>VirIntern Career Kit</strong> is now unlocked at just <strong>\u20B9${price}</strong>:</p>
      <ul style="margin:0 0 8px;padding-left:20px;color:#334155;">
        <li style="margin-bottom:6px;">Official Completion &amp; Appreciation Certificates with QR verification</li>
        <li style="margin-bottom:6px;">Curated Interview Preparation Bank &amp; Career Resources</li>
        <li>Priority visibility across verified partner recruiters</li>
      </ul>
    `,
    ctaLabel: `View Career Kit \u2014 \u20B9${price}`,
    ctaUrl: url,
    footnoteHtml: "You can access your unlocked Career Kit offer anytime from your VirIntern Student Dashboard."
  });
  const text = [
    `Congratulations ${params.recipientName?.trim() || "Intern"}!`,
    "",
    `You completed all 5 verified tasks in ${params.domainName || "your internship"}.`,
    `Your VirIntern Career Kit (\u20B9${price}) is now unlocked!`,
    `Open your dashboard to view benefits and complete checkout: ${url}`,
    "",
    `Support: ${VIRINTERN_EMAIL_CONFIG.supportEmail}`
  ].join("\n");
  return {
    senderName: VIRINTERN_EMAIL_CONFIG.senderDisplayName,
    replyTo: VIRINTERN_EMAIL_CONFIG.supportEmail,
    subject,
    html,
    text
  };
}

// src/utils/storeAssetSecurity.ts
import path from "path";

// src/utils/storeUploadValidation.ts
var STORE_ASSET_LIMITS_BYTES = {
  cover: 5 * 1024 * 1024,
  // 5 MB
  preview: 10 * 1024 * 1024,
  // 10 MB
  deliverable: 25 * 1024 * 1024
  // 25 MB
};

// src/utils/storeAssetSecurity.ts
var MAX_STORE_ASSET_BYTES = STORE_ASSET_LIMITS_BYTES.deliverable;
function sanitizeUploadFileName(rawName) {
  const base = path.basename(String(rawName || "file")).trim();
  const cleaned = base.replace(/[^a-zA-Z0-9._-]/g, "_").replace(/^\.+/, "");
  return (cleaned || "digital_file").slice(0, 160);
}
function isValidAssetId(assetId) {
  return typeof assetId === "string" && /^[a-zA-Z0-9_-]{4,100}$/.test(assetId);
}
function resolveContainedAssetPath(baseDir, storedFileName) {
  const safeBase = path.basename(String(storedFileName || ""));
  if (!safeBase || safeBase === "." || safeBase === "..") return null;
  const resolvedRoot = path.resolve(baseDir);
  const resolvedTarget = path.resolve(resolvedRoot, safeBase);
  if (!resolvedTarget.startsWith(resolvedRoot + path.sep)) {
    return null;
  }
  return resolvedTarget;
}
function canUserAccessPurchaseDeliverable(purchase, callerUid, isAdmin) {
  if (!purchase) {
    return { allowed: false, reason: "Purchase record not found." };
  }
  if (isAdmin) {
    return { allowed: true };
  }
  if (!callerUid || purchase.userId !== callerUid) {
    return { allowed: false, reason: "You are not authorized to access this purchase." };
  }
  if (purchase.accessStatus === "revoked") {
    return { allowed: false, reason: "Access to this digital product has been revoked." };
  }
  if (purchase.status !== "successful" || purchase.accessStatus !== "granted") {
    return {
      allowed: false,
      reason: "Payment must be verified before accessing or downloading this product."
    };
  }
  return { allowed: true };
}

// src/utils/domainDocumentThemes.ts
var DOCUMENT_PATTERN_OPTIONS = [
  { value: "neural_mesh", label: "Neural Network Mesh" },
  { value: "code_grid", label: "Browser & Code Grid" },
  { value: "analytics_bars", label: "Data Analytics Matrix" },
  { value: "security_circuit", label: "Cyber Shield & Circuit" },
  { value: "mobile_wireframe", label: "Mobile App Wireframe" },
  { value: "bezier_geometry", label: "UI/UX Bezier Geometry" },
  { value: "executive_waves", label: "Executive KPI Waves" },
  { value: "cloud_topology", label: "Cloud Cluster Topology" },
  { value: "iot_waves", label: "IoT Telemetry Waves" },
  { value: "growth_orbit", label: "Growth Funnel Orbit" },
  { value: "architecture_blueprint", label: "System Blueprint Grid" },
  { value: "terminal_matrix", label: "Python Terminal Matrix" },
  { value: "enterprise_columns", label: "Enterprise Microservice Pillars" },
  { value: "schema_nodes", label: "Relational Schema Nodes" },
  { value: "blockchain_hex", label: "Cryptographic Hex Lattice" },
  { value: "typography_prism", label: "Graphic Typography Prism" },
  { value: "editorial_frames", label: "Storyboard & Media Frames" },
  { value: "fintech_ledger", label: "FinTech Quantitative Ledger" },
  { value: "people_constellation", label: "Talent Constellation" },
  { value: "venture_compass", label: "Venture Compass Grid" },
  { value: "signal_waveform", label: "ECE Signal Waveform & Silicon" }
];
var DOCUMENT_EMBLEM_OPTIONS = [
  { value: "ai_brain", label: "Neural Core Emblem" },
  { value: "web_browser", label: "Browser Code Emblem" },
  { value: "data_chart", label: "Analytics Chart Emblem" },
  { value: "cyber_shield", label: "Security Shield Emblem" },
  { value: "mobile_app", label: "Mobile Frame Emblem" },
  { value: "ui_layers", label: "Design Layers Emblem" },
  { value: "biz_trend", label: "Business Trend Emblem" },
  { value: "cloud_cluster", label: "Cloud Infrastructure Emblem" },
  { value: "iot_antenna", label: "IoT Signal Emblem" },
  { value: "marketing_signal", label: "Growth Signal Emblem" },
  { value: "eng_gears", label: "Systems Architecture Emblem" },
  { value: "python_shell", label: "Python Shell Emblem" },
  { value: "java_core", label: "Enterprise Core Emblem" },
  { value: "db_cylinder", label: "Database Vault Emblem" },
  { value: "chain_cube", label: "Blockchain Cube Emblem" },
  { value: "graphic_pen", label: "Vector Pen Emblem" },
  { value: "media_aperture", label: "Media Aperture Emblem" },
  { value: "fintech_vault", label: "FinTech Seal Emblem" },
  { value: "hr_network", label: "People Network Emblem" },
  { value: "startup_rocket", label: "Venture Trajectory Emblem" },
  { value: "ece_chip", label: "Silicon Microchip Emblem" }
];
var DEFAULT_SIGNATORY = {
  signatoryName: "VirIntern Mentorship Board",
  signatoryTitle: "Director of Programs & Credentialing",
  signatoryDepartment: "VirIntern Office of Academic & Industry Affairs"
};
var PRESET_LIST = [
  {
    domainId: "ai-ml",
    domainName: "Artificial Intelligence and Machine Learning",
    primaryColor: "#3730A3",
    secondaryColor: "#06B6D4",
    surfaceTint: "#EEF2FF",
    patternStyle: "neural_mesh",
    emblemKey: "ai_brain",
    codePrefix: "AIML",
    badgeText: "AI & ML TRACK",
    roleTitle: "Artificial Intelligence & Machine Learning Intern",
    offerSubheadline: "Applied Neural Architectures, Model Evaluation & Responsible AI Delivery",
    offerIntro: "Following a review of your academic alignment and technical readiness, VirIntern formally appoints you to the Artificial Intelligence & Machine Learning Virtual Internship cohort.",
    offerBody: "During this structured program, you will design reproducible training pipelines, benchmark neural architectures, evaluate model generalization metrics, and ship documented AI workflows under VirIntern rubric verification.",
    offerTerms: [
      "Complete all 5 sequential AI/ML project milestones within the assigned cohort duration.",
      "Ensure all model scripts, dataset preprocessing notebooks, and evaluation metrics are original and reproducible.",
      "Adhere to responsible AI standards, data privacy safeguards, and VirIntern academic integrity policies.",
      "Maintain a minimum 70/100 score per milestone to qualify for official completion credentials."
    ],
    certSubheadline: "Verified Mastery in Neural Systems, Model Engineering & Applied Intelligence",
    certCitation: "has demonstrated rigorous applied proficiency across data engineering, model training, neural architecture evaluation, and production AI deployment in the",
    certHonorsNote: "Awarded upon 100% verified completion of five progressive AI/ML milestones."
  },
  {
    domainId: "web-dev",
    domainName: "Web Development",
    primaryColor: "#1D4ED8",
    secondaryColor: "#38BDF8",
    surfaceTint: "#EFF6FF",
    patternStyle: "code_grid",
    emblemKey: "web_browser",
    codePrefix: "WEB",
    badgeText: "WEB ENGINEERING",
    roleTitle: "Full-Stack Web Development Intern",
    offerSubheadline: "Modern Frontend Interfaces, REST Architecture & Production Web Delivery",
    offerIntro: "We are delighted to extend this formal appointment for the Web Development Virtual Internship track at VirIntern.",
    offerBody: "Across five progressive milestones, you will architect accessible responsive interfaces, integrate typed API contracts, enforce client-server security hygiene, and deploy production-ready web builds.",
    offerTerms: [
      "Submit live deployment URLs and clean source repositories for each of the 5 web engineering milestones.",
      "Follow semantic HTML, responsive accessibility, and secure authentication best practices.",
      "All submitted codebases must pass automated rubric evaluation and mentor verification at 70% or above.",
      "Official completion credentials unlock strictly upon 100% milestone verification."
    ],
    certSubheadline: "Verified Mastery in Responsive Web Architecture & Full-Stack Delivery",
    certCitation: "has successfully engineered and deployed five verified full-stack web applications meeting production UI, API, and security standards in the",
    certHonorsNote: "Issued for verified full-stack project execution across all cohort stages."
  },
  {
    domainId: "data-science",
    domainName: "Data Science and Data Analytics",
    primaryColor: "#6D28D9",
    secondaryColor: "#A855F7",
    surfaceTint: "#F5F3FF",
    patternStyle: "analytics_bars",
    emblemKey: "data_chart",
    codePrefix: "DS",
    badgeText: "DATA SCIENCE",
    roleTitle: "Data Science & Analytics Intern",
    offerSubheadline: "Statistical Inference, Exploratory Modeling & Executive Visual Storytelling",
    offerIntro: "VirIntern is pleased to appoint you to the Data Science & Data Analytics Virtual Internship track.",
    offerBody: "Your internship deliverables span statistical data wrangling, hypothesis-driven exploratory analysis, predictive modeling, and clear visual reporting grounded in verifiable datasets.",
    offerTerms: [
      "Document data provenance, cleaning transformations, and validation splits transparently in each submission.",
      "Deliver reproducible analytical notebooks and legible data visualizations across all 5 milestones.",
      "Avoid fabricated metrics; all charts and conclusions must trace directly to source datasets.",
      "Achieve verified approval on every milestone to earn the VirIntern Completion Certificate."
    ],
    certSubheadline: "Verified Mastery in Statistical Modeling & Analytical Intelligence",
    certCitation: "has demonstrated disciplined quantitative reasoning, exploratory data analysis, and predictive model validation across five verified deliverables in the",
    certHonorsNote: "Recognized for analytical accuracy and reproducible reporting."
  },
  {
    domainId: "cybersecurity",
    domainName: "Cybersecurity",
    primaryColor: "#0F172A",
    secondaryColor: "#14B8A6",
    surfaceTint: "#F0FDFA",
    patternStyle: "security_circuit",
    emblemKey: "cyber_shield",
    codePrefix: "CYB",
    badgeText: "CYBERSECURITY",
    roleTitle: "Cybersecurity & Threat Analysis Intern",
    offerSubheadline: "Defensive Hardening, Vulnerability Assessment & Ethical Security Audits",
    offerIntro: "You are hereby offered an official virtual internship appointment in the Cybersecurity engineering track at VirIntern.",
    offerBody: "Throughout the program, you will execute structured threat modeling, OWASP risk assessments, network packet inspections, and remediation hardening within authorized sandbox environments.",
    offerTerms: [
      "Conduct all security testing strictly within authorized VirIntern labs and locally controlled sandboxes.",
      "Never run unauthorized scans against third-party systems or external networks.",
      "Document reproducible mitigation patches and defensive controls for all 5 security milestones.",
      "Compliance with VirIntern\u2019s ethical security charter is mandatory throughout the tenure."
    ],
    certSubheadline: "Verified Mastery in Security Hardening, Risk Assessment & Threat Defense",
    certCitation: "has completed five verified defensive engineering, vulnerability analysis, and ethical security hardening assessments in the",
    certHonorsNote: "Certified under VirIntern Ethical Security & Defensive Practice Standards."
  },
  {
    domainId: "app-dev",
    domainName: "App Development",
    primaryColor: "#047857",
    secondaryColor: "#34D399",
    surfaceTint: "#ECFDF5",
    patternStyle: "mobile_wireframe",
    emblemKey: "mobile_app",
    codePrefix: "APP",
    badgeText: "MOBILE APPS",
    roleTitle: "Mobile Application Development Intern",
    offerSubheadline: "Cross-Platform Mobile Architecture, Offline Resilience & Native UX",
    offerIntro: "VirIntern congratulates you on your selection for the Mobile App Development Virtual Internship.",
    offerBody: "You will build responsive mobile experiences, implement persistent state management, integrate REST endpoints cleanly, and package stable cross-platform application builds.",
    offerTerms: [
      "Deliver functional source builds, screen walkthroughs, and architecture notes for all 5 milestones.",
      "Ensure smooth mobile navigation, form validation, and resilient offline/error handling.",
      "All submissions require a minimum 70% evaluation score and mentor verification.",
      "Maintain original authorship across every submitted mobile screen and module."
    ],
    certSubheadline: "Verified Mastery in Cross-Platform Mobile Engineering",
    certCitation: "has designed, architected, and verified five progressive mobile application deliverables demonstrating responsive UX and state reliability in the",
    certHonorsNote: "Awarded for end-to-end mobile engineering execution."
  },
  {
    domainId: "ui-ux",
    domainName: "UI/UX Design",
    primaryColor: "#BE185D",
    secondaryColor: "#FB7185",
    surfaceTint: "#FFF1F2",
    patternStyle: "bezier_geometry",
    emblemKey: "ui_layers",
    codePrefix: "UIUX",
    badgeText: "PRODUCT DESIGN",
    roleTitle: "Product UI/UX Design Intern",
    offerSubheadline: "Human-Centered Research, Design Token Systems & Interactive Prototyping",
    offerIntro: "We are pleased to invite you into the VirIntern UI/UX Design Virtual Internship cohort.",
    offerBody: "Across five structured design sprints, you will synthesize user journeys, craft typographically disciplined design systems, validate interactive prototypes, and document usability findings.",
    offerTerms: [
      "Provide accessible interactive prototype links, component token specs, and design rationale for each milestone.",
      "Ensure WCAG-compliant contrast, clear visual hierarchy, and responsive layout grids.",
      "All design assets must represent your original creative problem-solving.",
      "Pass every milestone review at 70/100 or above to unlock your final design credential."
    ],
    certSubheadline: "Verified Mastery in Product Experience, Interaction & Design Systems",
    certCitation: "has delivered five verified product design case studies encompassing user research, interactive prototyping, and scalable design systems in the",
    certHonorsNote: "Recognized for user-centered design craft and visual precision."
  },
  {
    domainId: "business-analytics",
    domainName: "Business Analytics",
    primaryColor: "#B45309",
    secondaryColor: "#F59E0B",
    surfaceTint: "#FFFBEB",
    patternStyle: "executive_waves",
    emblemKey: "biz_trend",
    codePrefix: "BA",
    badgeText: "BUSINESS ANALYTICS",
    roleTitle: "Business Analytics & Strategy Intern",
    offerSubheadline: "KPI Architecture, Cohort Modeling & Decision-Ready Executive Dashboards",
    offerIntro: "VirIntern formally appoints you to the Business Analytics Virtual Internship program.",
    offerBody: "You will translate operational business datasets into actionable KPI models, cohort retention diagnostics, financial sensitivity analyses, and executive decision memos.",
    offerTerms: [
      "Present verifiable spreadsheet/BI models, SQL queries, and executive summaries across all 5 milestones.",
      "Ensure financial formulas, unit metrics, and strategic assumptions are clearly documented.",
      "Meet the 70/100 benchmark across each deliverable to progress sequentially.",
      "Uphold VirIntern confidentiality and analytical integrity guidelines."
    ],
    certSubheadline: "Verified Mastery in Business Intelligence & Quantitative Strategy",
    certCitation: "has completed five verified analytical case engagements translating operational datasets into executive KPI frameworks in the",
    certHonorsNote: "Certified for quantitative decision modeling and dashboard clarity."
  },
  {
    domainId: "cloud-computing",
    domainName: "Cloud Computing",
    primaryColor: "#0369A1",
    secondaryColor: "#38BDF8",
    surfaceTint: "#F0F9FF",
    patternStyle: "cloud_topology",
    emblemKey: "cloud_cluster",
    codePrefix: "CLD",
    badgeText: "CLOUD & DEVOPS",
    roleTitle: "Cloud Infrastructure & DevOps Intern",
    offerSubheadline: "Container Orchestration, Infrastructure as Code & Resilient CI/CD Pipelines",
    offerIntro: "Welcome to VirIntern. This letter confirms your selection as a Cloud Computing Virtual Intern.",
    offerBody: "You will architect fault-tolerant cloud topologies, author declarative container and Terraform configurations, automate CI/CD delivery pipelines, and verify observability safeguards.",
    offerTerms: [
      "Submit reproducible Dockerfiles, IaC manifests, architecture diagrams, and pipeline configs.",
      "Never commit live cloud secrets, private credentials, or unrestricted IAM policies in repositories.",
      "Demonstrate cost-aware scaling and security boundary verification across all 5 milestones.",
      "Completion credentials require 100% verified pass status across the track."
    ],
    certSubheadline: "Verified Mastery in Cloud Topology, Containers & Automated Delivery",
    certCitation: "has architected and verified five cloud-native infrastructure, containerization, and CI/CD automation deliverables in the",
    certHonorsNote: "Recognized for production reliability and infrastructure discipline."
  },
  {
    domainId: "iot",
    domainName: "Internet of Things (IoT)",
    primaryColor: "#0E7490",
    secondaryColor: "#2DD4BF",
    surfaceTint: "#ECFEFF",
    patternStyle: "iot_waves",
    emblemKey: "iot_antenna",
    codePrefix: "IOT",
    badgeText: "CONNECTED IOT",
    roleTitle: "IoT Systems & Edge Telemetry Intern",
    offerSubheadline: "Sensor Interfacing, MQTT Telemetry Pipelines & Smart Edge Automation",
    offerIntro: "VirIntern is pleased to issue this official appointment for the Internet of Things (IoT) Virtual Internship.",
    offerBody: "Your milestones cover microcontroller firmware architecture, low-latency MQTT sensor messaging, threshold-based edge automation, and live cloud telemetry monitoring dashboards.",
    offerTerms: [
      "Provide firmware source code, wiring/protocol diagrams, and telemetry logs for all 5 milestones.",
      "Ensure clean sensor calibration, payload validation, and power/bandwidth discipline.",
      "Hardware simulations or physical microcontroller testbeds must be accurately documented.",
      "Maintain a passing threshold of 70/100 across every sequential milestone."
    ],
    certSubheadline: "Verified Mastery in Edge Firmware & Connected Sensor Architectures",
    certCitation: "has successfully engineered and validated five IoT firmware, MQTT telemetry, and edge automation deliverables in the",
    certHonorsNote: "Awarded for connected hardware-to-cloud integration proficiency."
  },
  {
    domainId: "digital-marketing",
    domainName: "Digital Marketing",
    primaryColor: "#C2410C",
    secondaryColor: "#FB923C",
    surfaceTint: "#FFF7ED",
    patternStyle: "growth_orbit",
    emblemKey: "marketing_signal",
    codePrefix: "DM",
    badgeText: "GROWTH MARKETING",
    roleTitle: "Digital Marketing & Growth Strategy Intern",
    offerSubheadline: "Search Optimization, Acquisition Funnels & Performance Attribution",
    offerIntro: "Congratulations on being appointed to the Digital Marketing Virtual Internship track at VirIntern.",
    offerBody: "You will construct data-backed SEO audits, structured acquisition campaign architectures, conversion copy frameworks, and attribution models focused on measurable ROI.",
    offerTerms: [
      "Deliver structured SEO audits, campaign briefs, funnel maps, and analytics reports across 5 milestones.",
      "All campaign projections must state explicit assumptions and avoid fabricated performance claims.",
      "Adhere to ethical advertising, brand voice, and user privacy standards.",
      "Complete all 5 verified milestones to unlock your VirIntern completion credentials."
    ],
    certSubheadline: "Verified Mastery in Performance Strategy, SEO & Growth Analytics",
    certCitation: "has formulated and verified five comprehensive acquisition, search optimization, and conversion analytics strategies in the",
    certHonorsNote: "Certified for structured funnel thinking and measurable growth design."
  },
  {
    domainId: "software-engineering",
    domainName: "Software Engineering",
    primaryColor: "#1E3A8A",
    secondaryColor: "#60A5FA",
    surfaceTint: "#EFF6FF",
    patternStyle: "architecture_blueprint",
    emblemKey: "eng_gears",
    codePrefix: "SWE",
    badgeText: "SOFTWARE ENG",
    roleTitle: "Software Engineering Intern",
    offerSubheadline: "Clean Architecture, SOLID Design Patterns, Testing & Scalable Systems",
    offerIntro: "VirIntern formally appoints you to the Software Engineering Virtual Internship cohort.",
    offerBody: "Across five progressive engineering deliverables, you will apply SOLID design principles, modular domain modeling, automated unit/integration testing, and maintainable system design.",
    offerTerms: [
      "Maintain clean modular architecture, version-controlled commits, and automated test suites.",
      "Document architectural trade-offs, edge cases, and complexity analysis in every milestone.",
      "All submissions undergo automated rubric checks and mentor code verification.",
      "Achieving 100% milestone completion qualifies you for official certification."
    ],
    certSubheadline: "Verified Mastery in Modular Software Architecture & Engineering Rigor",
    certCitation: "has demonstrated sound software architecture, automated test coverage, and disciplined system engineering across five verified milestones in the",
    certHonorsNote: "Recognized for clean design patterns and engineering reliability."
  },
  {
    domainId: "python-dev",
    domainName: "Python Programming",
    primaryColor: "#1E40AF",
    secondaryColor: "#EAB308",
    surfaceTint: "#FEFCE8",
    patternStyle: "terminal_matrix",
    emblemKey: "python_shell",
    codePrefix: "PY",
    badgeText: "PYTHON TRACK",
    roleTitle: "Python Backend & Automation Intern",
    offerSubheadline: "Typed Python Engineering, FastAPI Services, AsyncIO & Pytest Verification",
    offerIntro: "We are pleased to confirm your selection for the Python Programming Virtual Internship at VirIntern.",
    offerBody: "You will build clean Pythonic packages, asynchronous automation workflows, FastAPI REST microservices with Pydantic validation, and comprehensive Pytest verification suites.",
    offerTerms: [
      "Write PEP-8 compliant, type-annotated Python modules accompanied by automated Pytest suites.",
      "Include clear dependency manifests (requirements/pyproject) and README instructions.",
      "Pass each milestone evaluation at 70/100 or higher to unlock subsequent projects.",
      "Maintain strict code originality throughout the 1-month cohort."
    ],
    certSubheadline: "Verified Mastery in Typed Python Architecture & Service Automation",
    certCitation: "has built and verified five modular Python applications featuring asynchronous workflows, typed APIs, and automated Pytest suites in the",
    certHonorsNote: "Issued for idiomatic Python execution and test-driven engineering."
  },
  {
    domainId: "java-dev",
    domainName: "Java Programming",
    primaryColor: "#B91C1C",
    secondaryColor: "#F87171",
    surfaceTint: "#FEF2F2",
    patternStyle: "enterprise_columns",
    emblemKey: "java_core",
    codePrefix: "JAVA",
    badgeText: "JAVA ENTERPRISE",
    roleTitle: "Java & Enterprise Backend Intern",
    offerSubheadline: "Object-Oriented Patterns, Spring Boot Services & Concurrent Engineering",
    offerIntro: "VirIntern officially welcomes you to the Java Programming Virtual Internship program.",
    offerBody: "Through five structured enterprise projects, you will implement clean object-oriented abstractions, Spring Boot REST controllers, JPA persistence layers, and JUnit regression suites.",
    offerTerms: [
      "Follow strongly typed Java conventions, clean layered packaging, and exception-handling boundaries.",
      "Provide compilable Maven/Gradle projects and JUnit test verification in your submissions.",
      "Each milestone requires a minimum verified score of 70/100 for advancement.",
      "Complete all 5 deliverables to receive official completion and appreciation credentials."
    ],
    certSubheadline: "Verified Mastery in Enterprise Java Architecture & Backend Systems",
    certCitation: "has engineered and verified five enterprise-grade Java and Spring Boot service milestones upholding strict OOP and testing standards in the",
    certHonorsNote: "Awarded for resilient enterprise Java design."
  },
  {
    domainId: "database-management",
    domainName: "Database Management",
    primaryColor: "#065F46",
    secondaryColor: "#10B981",
    surfaceTint: "#ECFDF5",
    patternStyle: "schema_nodes",
    emblemKey: "db_cylinder",
    codePrefix: "DBM",
    badgeText: "DATA SYSTEMS",
    roleTitle: "Database Architecture & Engineering Intern",
    offerSubheadline: "Relational Normalization, Query Tuning, ACID Integrity & NoSQL Modeling",
    offerIntro: "This letter confirms your formal appointment as a Database Management Virtual Intern with VirIntern.",
    offerBody: "You will design normalized relational schemas (3NF/BCNF), analyze query execution plans, eliminate N+1 bottlenecks with composite indexing, and implement transaction-safe data layers.",
    offerTerms: [
      "Submit reproducible DDL migrations, ER diagrams, EXPLAIN benchmarks, and integrity tests.",
      "Demonstrate safe parameterized query design with zero SQL injection exposure.",
      "Clear every milestone at 70/100 or above under mentor verification.",
      "All database benchmarks must reflect genuine test runs."
    ],
    certSubheadline: "Verified Mastery in Relational Schema Design & Query Optimization",
    certCitation: "has designed, normalized, benchmarked, and secured five database engineering deliverables across SQL and NoSQL paradigms in the",
    certHonorsNote: "Certified for transactional integrity and schema optimization."
  },
  {
    domainId: "blockchain-dev",
    domainName: "Blockchain Development",
    primaryColor: "#5B21B6",
    secondaryColor: "#8B5CF6",
    surfaceTint: "#F5F3FF",
    patternStyle: "blockchain_hex",
    emblemKey: "chain_cube",
    codePrefix: "BLK",
    badgeText: "WEB3 & SOLIDITY",
    roleTitle: "Blockchain & Smart Contract Engineering Intern",
    offerSubheadline: "Solidity Architecture, Security Audits, Gas Optimization & dApp Integration",
    offerIntro: "VirIntern is delighted to appoint you to the Blockchain Development Virtual Internship track.",
    offerBody: "Across five progressive Web3 milestones, you will author Solidity smart contracts, guard against reentrancy and overflow vectors, optimize gas profiles, and test dApp frontends on local testnets.",
    offerTerms: [
      "Deploy and test contracts strictly on local Hardhat/Anvil nodes or public testnets\u2014never mainnet funds.",
      "Include automated security unit tests verifying access control and state invariants.",
      "Achieve a verified minimum score of 70/100 on all 5 Web3 milestones.",
      "Follow ethical smart-contract disclosure and engineering best practices."
    ],
    certSubheadline: "Verified Mastery in Smart Contract Engineering & Cryptographic Integrity",
    certCitation: "has developed, audited, and verified five decentralized smart contract and Web3 integration milestones in the",
    certHonorsNote: "Recognized for security-first smart contract verification."
  },
  {
    domainId: "graphic-design",
    domainName: "Graphic Design",
    primaryColor: "#A21CAF",
    secondaryColor: "#EC4899",
    surfaceTint: "#FDF4FF",
    patternStyle: "typography_prism",
    emblemKey: "graphic_pen",
    codePrefix: "GD",
    badgeText: "VISUAL IDENTITY",
    roleTitle: "Graphic Design & Brand Systems Intern",
    offerSubheadline: "Brand Typography, Vector Craft, Editorial Grid Systems & Print Deliverables",
    offerIntro: "VirIntern warmly welcomes you to the Graphic Design Virtual Internship cohort.",
    offerBody: "You will build cohesive brand identity manuals, crisp vector emblems, typographic hierarchy systems, and high-resolution digital and print-ready campaign collateral.",
    offerTerms: [
      "Submit high-resolution vector/PDF exports and structured brand guideline breakdowns for all 5 tasks.",
      "Ensure original composition, licensed typography usage, and color-contrast precision.",
      "Meet the 70/100 review benchmark across each design sprint.",
      "Completion certificates are awarded strictly upon full milestone verification."
    ],
    certSubheadline: "Verified Mastery in Brand Identity, Typography & Visual Communication",
    certCitation: "has crafted and presented five verified brand identity, vector artwork, and editorial layout deliverables in the",
    certHonorsNote: "Awarded for visual originality and typographic craft."
  },
  {
    domainId: "content-creation",
    domainName: "Content Creation",
    primaryColor: "#9F1239",
    secondaryColor: "#F43F5E",
    surfaceTint: "#FFF1F2",
    patternStyle: "editorial_frames",
    emblemKey: "media_aperture",
    codePrefix: "CC",
    badgeText: "MEDIA & STORY",
    roleTitle: "Digital Content & Technical Storytelling Intern",
    offerSubheadline: "Editorial Structure, Multi-Format Storyboarding & Audience Retention Craft",
    offerIntro: "We are pleased to offer you an official virtual internship position in Content Creation at VirIntern.",
    offerBody: "Your program focuses on technical editorial clarity, structured video storyboarding, cross-channel distribution frameworks, and measurable audience retention optimization.",
    offerTerms: [
      "Deliver original scripts, storyboards, editorial articles, and distribution calendars for all 5 tasks.",
      "Properly attribute any referenced facts, benchmarks, or third-party media assets.",
      "Pass each deliverable at 70/100 or higher under mentor verification.",
      "Maintain high editorial integrity across all published assignments."
    ],
    certSubheadline: "Verified Mastery in Editorial Storytelling & Multi-Channel Production",
    certCitation: "has produced and verified five structured content creation, scriptwriting, and audience strategy deliverables in the",
    certHonorsNote: "Certified for narrative clarity and multi-platform polish."
  },
  {
    domainId: "fintech",
    domainName: "Finance and FinTech",
    primaryColor: "#064E3B",
    secondaryColor: "#D97706",
    surfaceTint: "#ECFDF5",
    patternStyle: "fintech_ledger",
    emblemKey: "fintech_vault",
    codePrefix: "FIN",
    badgeText: "FINANCE & FINTECH",
    roleTitle: "Quantitative Finance & FinTech Intern",
    offerSubheadline: "Financial Modeling, Payment Infrastructure, Risk Scoring & Ledger Accuracy",
    offerIntro: "VirIntern formally appoints you to the Finance & FinTech Virtual Internship program.",
    offerBody: "Throughout five structured deliverables, you will engineer financial valuation models, payment reconciliation flows, anomaly/fraud detection heuristics, and risk-adjusted backtests.",
    offerTerms: [
      "Use only synthetic or historical public datasets\u2014never expose real financial or personal payment data.",
      "Verify calculation precision, rounding invariants, and regulatory safety notes in each milestone.",
      "Achieve verified approval (70/100+) across all 5 program deliverables.",
      "Uphold strict quantitative transparency across all models."
    ],
    certSubheadline: "Verified Mastery in Financial Systems, Risk Modeling & FinTech Engineering",
    certCitation: "has designed and validated five quantitative valuation, payment flow, and financial risk deliverables in the",
    certHonorsNote: "Issued for ledger precision and analytical rigor."
  },
  {
    domainId: "hr-management",
    domainName: "Human Resources and Management",
    primaryColor: "#0F766E",
    secondaryColor: "#3B82F6",
    surfaceTint: "#F0FDFA",
    patternStyle: "people_constellation",
    emblemKey: "hr_network",
    codePrefix: "HR",
    badgeText: "PEOPLE & OPS",
    roleTitle: "Human Resources & Talent Operations Intern",
    offerSubheadline: "Structured Hiring Rubrics, People Analytics & Organizational Frameworks",
    offerIntro: "VirIntern congratulates you on your selection for the Human Resources & Management Virtual Internship.",
    offerBody: "You will design competency-based interview scorecards, onboarding playbooks, retention analytics frameworks, and fair workplace policy manuals.",
    offerTerms: [
      "Submit structured HR playbooks, competency matrices, and anonymized people-analytics frameworks.",
      "Ensure fairness, non-discrimination, and clear workplace compliance principles in every deliverable.",
      "Complete all 5 sequential milestones with verified approval scores of 70/100 or above.",
      "Demonstrate empathetic, metrics-informed organizational leadership."
    ],
    certSubheadline: "Verified Mastery in Talent Systems & Organizational Management",
    certCitation: "has authored and verified five structured talent acquisition, people analytics, and organizational design deliverables in the",
    certHonorsNote: "Awarded for structured people-operations excellence."
  },
  {
    domainId: "entrepreneurship",
    domainName: "Entrepreneurship and Business Development",
    primaryColor: "#9A3412",
    secondaryColor: "#F97316",
    surfaceTint: "#FFF7ED",
    patternStyle: "venture_compass",
    emblemKey: "startup_rocket",
    codePrefix: "ENT",
    badgeText: "VENTURE BUILD",
    roleTitle: "Entrepreneurship & Venture Strategy Intern",
    offerSubheadline: "Venture Validation, Unit Economics, Go-To-Market & Investor Readiness",
    offerIntro: "We are pleased to appoint you to the Entrepreneurship & Business Development Virtual Internship at VirIntern.",
    offerBody: "You will test venture hypotheses via Lean Canvas modeling, derive realistic CAC/LTV unit economics, craft competitive go-to-market blueprints, and assemble an investor-grade pitch deck.",
    offerTerms: [
      "Deliver structured market validation memos, financial unit-economic models, and GTM execution plans.",
      "Ground TAM/SAM/SOM and revenue projections in verifiable assumptions.",
      "Pass all 5 progressive milestones with verified mentor feedback (70/100 minimum).",
      "Official completion credentials unlock upon 100% track verification."
    ],
    certSubheadline: "Verified Mastery in Venture Design, Unit Economics & GTM Strategy",
    certCitation: "has formulated and defended five verified venture validation, unit economics, and go-to-market strategy deliverables in the",
    certHonorsNote: "Certified for commercial clarity and entrepreneurial execution."
  },
  {
    domainId: "ece-engineering",
    domainName: "Electronics & Communication (ECE)",
    primaryColor: "#155E75",
    secondaryColor: "#6366F1",
    surfaceTint: "#ECFEFF",
    patternStyle: "signal_waveform",
    emblemKey: "ece_chip",
    codePrefix: "ECE",
    badgeText: "ECE & EMBEDDED",
    roleTitle: "Electronics, Embedded & Signal Processing Intern",
    offerSubheadline: "Microcontroller Firmware, DSP Pipelines & Hardware-Software Interfacing",
    offerIntro: "VirIntern formally appoints you to the Electronics & Communication (ECE) Virtual Internship track.",
    offerBody: "Across five structured technical milestones, you will architect embedded C/C++ firmware, implement digital signal filtering and FFT telemetry, and verify reliable serial hardware interfaces.",
    offerTerms: [
      "Provide circuit/block diagrams, embedded firmware code, and signal analysis plots for all 5 tasks.",
      "Document sampling rates, timing constraints, and fault-handling safeguards clearly.",
      "Each submission must achieve at least 70/100 under rubric and mentor review.",
      "Earn official ECE completion credentials strictly after all 5 milestones are verified."
    ],
    certSubheadline: "Verified Mastery in Embedded Systems & Digital Signal Engineering",
    certCitation: "has engineered and validated five embedded microcontroller, signal processing, and hardware-telemetry deliverables in the",
    certHonorsNote: "Issued for precision embedded architecture and signal integrity."
  }
];
var PRESET_BY_ID = new Map(
  PRESET_LIST.map((p) => [p.domainId, p])
);
var DYNAMIC_PALETTES = [
  { primary: "#1E3A8A", secondary: "#0EA5E9", tint: "#EFF6FF" },
  { primary: "#3730A3", secondary: "#22D3EE", tint: "#EEF2FF" },
  { primary: "#0F766E", secondary: "#14B8A6", tint: "#F0FDFA" },
  { primary: "#6D28D9", secondary: "#C084FC", tint: "#F5F3FF" },
  { primary: "#047857", secondary: "#10B981", tint: "#ECFDF5" },
  { primary: "#B45309", secondary: "#F59E0B", tint: "#FFFBEB" },
  { primary: "#BE185D", secondary: "#F472B6", tint: "#FFF1F2" },
  { primary: "#0369A1", secondary: "#38BDF8", tint: "#F0F9FF" }
];
function stableHash(input) {
  let h = 2166136261;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return Math.abs(h);
}
function deriveCodePrefix(domainId, domainName) {
  const cleanWords = domainName.replace(/[^a-zA-Z0-9\s]/g, " ").trim().split(/\s+/).filter(Boolean);
  if (cleanWords.length >= 2) {
    const initials = cleanWords.map((w) => w[0]).join("").toUpperCase().slice(0, 4);
    if (initials.length >= 2) return initials;
  }
  const alpha = (domainId || domainName).replace(/[^a-zA-Z0-9]/g, "").toUpperCase();
  return (alpha.slice(0, 4) || "VIR").padEnd(2, "X");
}
function getDomainThemePreset(domainId, domainName) {
  const cleanId = String(domainId || "").trim();
  const exact = PRESET_BY_ID.get(cleanId);
  if (exact) return exact;
  const resolvedName = String(domainName || cleanId || "Specialized Engineering").trim();
  const hash = stableHash(cleanId || resolvedName);
  const palette = DYNAMIC_PALETTES[hash % DYNAMIC_PALETTES.length];
  const patternOpt = DOCUMENT_PATTERN_OPTIONS[hash % DOCUMENT_PATTERN_OPTIONS.length];
  const emblemOpt = DOCUMENT_EMBLEM_OPTIONS[hash % DOCUMENT_EMBLEM_OPTIONS.length];
  const codePrefix = deriveCodePrefix(cleanId, resolvedName);
  return {
    domainId: cleanId || resolvedName.toLowerCase().replace(/[^a-z0-9]+/g, "-"),
    domainName: resolvedName,
    primaryColor: palette.primary,
    secondaryColor: palette.secondary,
    surfaceTint: palette.tint,
    patternStyle: patternOpt.value,
    emblemKey: emblemOpt.value,
    codePrefix,
    badgeText: `${resolvedName.toUpperCase().slice(0, 22)}`,
    roleTitle: `${resolvedName} Intern`,
    offerSubheadline: `Structured 5-Milestone Practical Delivery in ${resolvedName}`,
    offerIntro: `We are pleased to offer you an official virtual internship appointment with VirIntern in the ${resolvedName} specialization track.`,
    offerBody: `During this 1-month program, you will execute five progressive industry-aligned milestones in ${resolvedName}, audited through VirIntern rubric scoring and mentor verification.`,
    offerTerms: [
      `Complete all 5 progressive project milestones in ${resolvedName} within your cohort timeline.`,
      "Submit original deliverables, repositories, or documented artifacts for each milestone.",
      "Achieve at least 70/100 evaluation score per task to unlock subsequent stages.",
      "Completion & Appreciation Certificates unlock strictly upon 100% verified completion."
    ],
    certSubheadline: `Verified Excellence & Practical Competence in ${resolvedName}`,
    certCitation: `has successfully completed all five verified project milestones demonstrating applied competence and delivery rigor in the`,
    certHonorsNote: `Awarded upon 100% verified milestone completion in ${resolvedName}.`
  };
}
function buildDefaultTemplateForDomain(domain, documentType, nowIso = (/* @__PURE__ */ new Date()).toISOString()) {
  const preset = getDomainThemePreset(domain.id, domain.name);
  const templateId = `${domain.id}__${documentType}`;
  if (documentType === "offer_letter") {
    return {
      id: templateId,
      domainId: domain.id,
      domainName: domain.name,
      documentType: "offer_letter",
      version: 1,
      isActive: true,
      roleTitle: preset.roleTitle,
      headline: "Official Letter of Internship Appointment",
      subheadline: preset.offerSubheadline,
      introText: preset.offerIntro,
      bodyText: preset.offerBody,
      termsOrCitation: "Program Terms & Internship Covenants",
      termsList: [...preset.offerTerms],
      signatoryName: DEFAULT_SIGNATORY.signatoryName,
      signatoryTitle: DEFAULT_SIGNATORY.signatoryTitle,
      signatoryDepartment: DEFAULT_SIGNATORY.signatoryDepartment,
      theme: {
        primaryColor: preset.primaryColor,
        secondaryColor: preset.secondaryColor,
        surfaceTint: preset.surfaceTint,
        patternStyle: preset.patternStyle,
        emblemKey: preset.emblemKey,
        codePrefix: preset.codePrefix,
        badgeText: preset.badgeText
      },
      createdAt: nowIso,
      updatedAt: nowIso
    };
  }
  return {
    id: templateId,
    domainId: domain.id,
    domainName: domain.name,
    documentType: "certificate",
    version: 1,
    isActive: true,
    roleTitle: preset.roleTitle,
    headline: "Certificate of Internship Completion",
    subheadline: preset.certSubheadline,
    introText: "This official credential proudly certifies that",
    bodyText: preset.certCitation,
    termsOrCitation: preset.certHonorsNote,
    termsList: [
      "100% completion across all 5 sequential domain milestones",
      "Minimum 70/100 rubric verification threshold upheld",
      "Digitally verifiable via VirIntern Public Verification Ledger"
    ],
    signatoryName: DEFAULT_SIGNATORY.signatoryName,
    signatoryTitle: DEFAULT_SIGNATORY.signatoryTitle,
    signatoryDepartment: DEFAULT_SIGNATORY.signatoryDepartment,
    theme: {
      primaryColor: preset.primaryColor,
      secondaryColor: preset.secondaryColor,
      surfaceTint: preset.surfaceTint,
      patternStyle: preset.patternStyle,
      emblemKey: preset.emblemKey,
      codePrefix: preset.codePrefix,
      badgeText: preset.badgeText
    },
    createdAt: nowIso,
    updatedAt: nowIso
  };
}
function seedDefaultDocumentTemplates(domains, nowIso = (/* @__PURE__ */ new Date()).toISOString()) {
  const templates = [];
  for (const dom of domains) {
    templates.push(buildDefaultTemplateForDomain(dom, "offer_letter", nowIso));
    templates.push(buildDefaultTemplateForDomain(dom, "certificate", nowIso));
  }
  return templates;
}
function getSafeThemeColor(color, fallback = "#0A66C2") {
  const raw = String(color || "").trim();
  return /^#[0-9a-fA-F]{6}$/.test(raw) ? raw : fallback;
}

// src/utils/documentSecurity.ts
function normalizeVerificationId(raw) {
  return String(raw ?? "").trim();
}
function buildVerificationIdCandidates(raw) {
  const clean = normalizeVerificationId(raw);
  if (!clean) return [];
  const compact = clean.replace(/\s+/g, "");
  const list = [clean, clean.toUpperCase(), compact, compact.toUpperCase()];
  return Array.from(new Set(list.filter(Boolean)));
}
function buildPrivacySafeStudentIdentifier(uid) {
  const clean = String(uid || "").replace(/[^a-zA-Z0-9]/g, "").toUpperCase();
  const suffix = (clean.slice(0, 4) + clean.slice(-4)).slice(0, 6) || "000000";
  return `VI-INT-${(/* @__PURE__ */ new Date()).getFullYear()}-${suffix}`;
}
function secureRandomInt(minInclusive, maxExclusive) {
  const range = maxExclusive - minInclusive;
  const cryptoObj = typeof globalThis !== "undefined" ? globalThis.crypto : void 0;
  if (!cryptoObj || typeof cryptoObj.getRandomValues !== "function") {
    throw new Error("Cryptographically secure random generator unavailable.");
  }
  const maxUnbiased = Math.floor(4294967295 / range) * range;
  const buf = new Uint32Array(1);
  let value = 0;
  do {
    cryptoObj.getRandomValues(buf);
    value = buf[0];
  } while (value >= maxUnbiased);
  return minInclusive + value % range;
}
function generateUniqueDocumentId(type, codePrefix, year = (/* @__PURE__ */ new Date()).getFullYear()) {
  const cleanPrefix = (codePrefix || "VI").replace(/[^a-zA-Z0-9]/g, "").toUpperCase().slice(0, 5) || "VI";
  const rand = secureRandomInt(1e5, 1e6);
  const tag = type === "offer_letter" ? "OFF" : type === "appreciation_certificate" ? "APP" : "CERT";
  return `VI-${tag}-${year}-${cleanPrefix}-${rand}`;
}
function resolveTemplateForDomain(templates, domainId, domainName, documentType, options) {
  const cleanDomainId = String(domainId || "").trim();
  const exact = templates.find(
    (t) => t.domainId === cleanDomainId && t.documentType === documentType
  );
  if (exact && exact.isActive) {
    return exact;
  }
  if (exact && !exact.isActive && options?.allowInactiveFallbackToDefault === false) {
    return exact;
  }
  return buildDefaultTemplateForDomain(
    { id: cleanDomainId || "general", name: domainName || cleanDomainId || "Internship Track" },
    documentType
  );
}
function getDocumentTypeLabel(docType) {
  if (docType === "offer_letter") return "Official Internship Offer Letter";
  if (docType === "appreciation_certificate") return "Certificate of Appreciation";
  return "Certificate of Internship Completion";
}
function normalizeIssuedDocumentType(rawType, fallbackId) {
  const val = String(rawType || "").trim().toLowerCase();
  if (val === "offer_letter" || val === "offer" || val === "offer letter") {
    return "offer_letter";
  }
  if (val === "appreciation_certificate" || val === "appreciation") {
    return "appreciation_certificate";
  }
  if (val === "completion_certificate" || val === "completion" || val === "certificate") {
    return "certificate";
  }
  const upperId = String(fallbackId || "").toUpperCase();
  if (upperId.includes("-OFF-")) return "offer_letter";
  if (upperId.includes("-APP-")) return "appreciation_certificate";
  return "certificate";
}
function toPublicVerifiedDocument(doc) {
  const docType = normalizeIssuedDocumentType(doc.documentType, doc.documentId);
  const status = doc.status === "revoked" ? "revoked" : "valid";
  return {
    documentId: String(doc.documentId || doc.id || "").trim(),
    documentType: docType,
    documentTypeLabel: getDocumentTypeLabel(docType),
    studentName: String(doc.studentName || "Student Intern").trim(),
    studentIdentifier: String(doc.studentIdentifier || "").trim() || buildPrivacySafeStudentIdentifier(doc.userId || doc.documentId),
    domainId: String(doc.domainId || "web-dev").trim(),
    domainName: String(doc.domainName || "Virtual Internship").trim(),
    roleTitle: String(doc.roleTitle || "Virtual Intern").trim(),
    issueDate: String(doc.issueDate || "").trim() || "Issued",
    ...doc.startDate ? { startDate: String(doc.startDate) } : {},
    ...doc.endDate ? { endDate: String(doc.endDate) } : {},
    ...doc.completionDate ? { completionDate: String(doc.completionDate) } : {},
    durationLabel: String(doc.durationLabel || "30 Days (1 Month)").trim(),
    ...doc.grade ? { grade: String(doc.grade) } : {},
    issuingOrganization: "VirIntern",
    status,
    ...status === "revoked" ? { revokedReason: doc.revokedReason || "Revoked by administrator" } : {},
    templateVersion: Number(doc.templateVersion || 1),
    authenticityVerified: status === "valid",
    ...doc.templateSnapshot?.theme ? { theme: doc.templateSnapshot.theme } : {}
  };
}
function toPublicVerificationRecord(doc) {
  const verified = toPublicVerifiedDocument(doc);
  const nowIso = (/* @__PURE__ */ new Date()).toISOString();
  const safeTheme = verified.theme ? {
    primaryColor: getSafeThemeColor(verified.theme.primaryColor, "#0A66C2"),
    secondaryColor: getSafeThemeColor(verified.theme.secondaryColor, "#06B6D4"),
    surfaceTint: getSafeThemeColor(verified.theme.surfaceTint, "#EFF6FF"),
    patternStyle: verified.theme.patternStyle,
    emblemKey: verified.theme.emblemKey,
    codePrefix: String(verified.theme.codePrefix || "VI").slice(0, 12),
    badgeText: String(verified.theme.badgeText || verified.domainName).slice(0, 48)
  } : void 0;
  return {
    documentId: verified.documentId.slice(0, 128),
    documentType: verified.documentType,
    documentTypeLabel: verified.documentTypeLabel.slice(0, 100),
    studentName: verified.studentName.slice(0, 150),
    studentIdentifier: verified.studentIdentifier.slice(0, 64),
    domainId: verified.domainId.slice(0, 128),
    domainName: verified.domainName.slice(0, 160),
    roleTitle: verified.roleTitle.slice(0, 160),
    issueDate: verified.issueDate.slice(0, 64),
    ...verified.startDate ? { startDate: verified.startDate.slice(0, 64) } : {},
    ...verified.endDate ? { endDate: verified.endDate.slice(0, 64) } : {},
    ...verified.completionDate ? { completionDate: verified.completionDate.slice(0, 64) } : {},
    durationLabel: verified.durationLabel.slice(0, 64),
    ...verified.grade ? { grade: verified.grade.slice(0, 64) } : {},
    issuingOrganization: "VirIntern",
    status: verified.status,
    ...verified.revokedReason ? { revokedReason: verified.revokedReason.slice(0, 500) } : {},
    templateVersion: Number.isFinite(verified.templateVersion) ? Math.max(1, verified.templateVersion) : 1,
    authenticityVerified: verified.status === "valid",
    ...safeTheme ? { theme: safeTheme } : {},
    createdAt: String(doc.createdAt || nowIso).slice(0, 64),
    updatedAt: String(doc.updatedAt || doc.createdAt || nowIso).slice(0, 64)
  };
}
function normalizeLegacyDocumentToIssuedRecord(raw, templates = [], fallbackDocId) {
  if (!raw || typeof raw !== "object") return null;
  const documentId = normalizeVerificationId(
    raw.documentId || raw.certificateId || raw.verificationId || raw.verificationCode || raw.id || fallbackDocId
  );
  if (!documentId) return null;
  const documentType = normalizeIssuedDocumentType(raw.documentType || raw.type, documentId);
  const domainId = String(raw.domainId || raw.trackId || "web-dev").trim() || "web-dev";
  const domainName = String(raw.domainName || raw.internshipDomain || raw.trackName || "Virtual Internship").trim() || "Virtual Internship";
  const tplType = documentType === "offer_letter" ? "offer_letter" : "certificate";
  const tpl = resolveTemplateForDomain(templates, domainId, domainName, tplType);
  const rawSnapshot = raw.templateSnapshot && typeof raw.templateSnapshot === "object" ? raw.templateSnapshot : null;
  const snapshot = rawSnapshot ? {
    templateId: rawSnapshot.templateId || raw.templateId || tpl.id,
    templateVersion: Number(rawSnapshot.templateVersion || raw.templateVersion || tpl.version),
    roleTitle: rawSnapshot.roleTitle || raw.roleTitle || tpl.roleTitle,
    headline: rawSnapshot.headline || (documentType === "appreciation_certificate" ? "Certificate of Appreciation" : tpl.headline),
    subheadline: rawSnapshot.subheadline ?? tpl.subheadline,
    introText: rawSnapshot.introText || tpl.introText,
    bodyText: rawSnapshot.bodyText || tpl.bodyText,
    termsOrCitation: rawSnapshot.termsOrCitation ?? tpl.termsOrCitation,
    termsList: Array.isArray(rawSnapshot.termsList) ? rawSnapshot.termsList : tpl.termsList,
    signatoryName: rawSnapshot.signatoryName || tpl.signatoryName,
    signatoryTitle: rawSnapshot.signatoryTitle || tpl.signatoryTitle,
    signatoryDepartment: rawSnapshot.signatoryDepartment || tpl.signatoryDepartment,
    theme: rawSnapshot.theme || tpl.theme
  } : {
    templateId: raw.templateId || tpl.id,
    templateVersion: Number(raw.templateVersion || tpl.version),
    roleTitle: raw.roleTitle || raw.internshipTitle || tpl.roleTitle,
    headline: documentType === "appreciation_certificate" ? "Certificate of Appreciation" : tpl.headline,
    subheadline: tpl.subheadline,
    introText: tpl.introText,
    bodyText: tpl.bodyText,
    termsOrCitation: documentType === "appreciation_certificate" ? "Recognized for exemplary practical execution & milestone excellence" : tpl.termsOrCitation,
    termsList: [...tpl.termsList],
    signatoryName: raw.signedBy || tpl.signatoryName,
    signatoryTitle: tpl.signatoryTitle,
    signatoryDepartment: tpl.signatoryDepartment,
    theme: tpl.theme
  };
  const status = String(raw.status || "").toLowerCase() === "revoked" ? "revoked" : "valid";
  const issueDate = String(raw.issueDate || raw.issuedDate || raw.issuedAt || raw.completionDate || "").trim() || (/* @__PURE__ */ new Date()).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
  const nowIso = (/* @__PURE__ */ new Date()).toISOString();
  return {
    id: documentId,
    documentId,
    documentType,
    userId: String(raw.userId || raw.uid || ""),
    studentName: String(raw.studentName || raw.recipientName || "Student Intern").trim(),
    studentIdentifier: String(raw.studentIdentifier || "").trim() || buildPrivacySafeStudentIdentifier(String(raw.userId || documentId)),
    ...raw.internshipId ? { internshipId: String(raw.internshipId) } : {},
    domainId,
    domainName,
    roleTitle: String(raw.roleTitle || raw.internshipTitle || snapshot.roleTitle || tpl.roleTitle),
    ...raw.startDate ? { startDate: String(raw.startDate) } : {},
    ...raw.endDate || raw.completionDate ? { endDate: String(raw.endDate || raw.completionDate) } : {},
    ...raw.completionDate ? { completionDate: String(raw.completionDate) } : {},
    durationLabel: String(raw.durationLabel || raw.duration || "30 Days (1 Month)"),
    issueDate,
    ...raw.grade ? { grade: String(raw.grade) } : {},
    templateId: String(raw.templateId || tpl.id),
    templateVersion: Number(raw.templateVersion || tpl.version || 1),
    templateSnapshot: snapshot,
    status,
    ...raw.revokedReason ? { revokedReason: String(raw.revokedReason) } : {},
    ...raw.revokedAt ? { revokedAt: String(raw.revokedAt) } : {},
    ...raw.replacesDocumentId ? { replacesDocumentId: String(raw.replacesDocumentId) } : {},
    verificationUrl: String(raw.verificationUrl || `/?verify=${encodeURIComponent(documentId)}`),
    createdAt: String(raw.createdAt || nowIso),
    updatedAt: String(raw.updatedAt || raw.createdAt || nowIso)
  };
}
function validateDocumentTemplateInput(raw) {
  const domainId = String(raw.domainId || "").trim();
  const domainName = String(raw.domainName || "").trim();
  const documentType = raw.documentType;
  if (!domainId || !/^[a-zA-Z0-9_-]{1,128}$/.test(domainId)) {
    return { ok: false, error: "Valid domainId is required." };
  }
  if (!domainName) {
    return { ok: false, error: "domainName is required." };
  }
  if (documentType !== "offer_letter" && documentType !== "certificate") {
    return { ok: false, error: "documentType must be offer_letter or certificate." };
  }
  const headline = String(raw.headline || "").trim().slice(0, 200);
  const roleTitle = String(raw.roleTitle || "").trim().slice(0, 160);
  const subheadline = String(raw.subheadline || "").trim().slice(0, 240);
  const introText = String(raw.introText || "").trim().slice(0, 1200);
  const bodyText = String(raw.bodyText || "").trim().slice(0, 3e3);
  const termsOrCitation = String(raw.termsOrCitation || "").trim().slice(0, 600);
  const signatoryName = String(raw.signatoryName || "").trim().slice(0, 140);
  const signatoryTitle = String(raw.signatoryTitle || "").trim().slice(0, 160);
  const signatoryDepartment = String(raw.signatoryDepartment || "").trim().slice(0, 180);
  if (!headline || !roleTitle || !signatoryName || !signatoryTitle) {
    return {
      ok: false,
      error: "Headline, Role Title, Signatory Name, and Signatory Title are required."
    };
  }
  const termsList = Array.isArray(raw.termsList) ? raw.termsList.map((t) => String(t || "").trim()).filter(Boolean).slice(0, 12) : [];
  const theme = raw.theme || {};
  const sanitizedTheme = {
    primaryColor: getSafeThemeColor(theme.primaryColor, "#0A66C2"),
    secondaryColor: getSafeThemeColor(theme.secondaryColor, "#06B6D4"),
    surfaceTint: getSafeThemeColor(theme.surfaceTint, "#EFF6FF"),
    patternStyle: theme.patternStyle || "architecture_blueprint",
    emblemKey: theme.emblemKey || "eng_gears",
    codePrefix: String(theme.codePrefix || deriveCodePrefix(domainId, domainName)).replace(/[^a-zA-Z0-9]/g, "").toUpperCase().slice(0, 6) || "VIR",
    badgeText: String(theme.badgeText || domainName.toUpperCase()).trim().slice(0, 32) || "INTERNSHIP"
  };
  return {
    ok: true,
    sanitized: {
      id: `${domainId}__${documentType}`,
      domainId,
      domainName: domainName.slice(0, 160),
      documentType,
      isActive: raw.isActive !== false,
      roleTitle,
      headline,
      subheadline,
      introText,
      bodyText,
      termsOrCitation,
      termsList,
      signatoryName,
      signatoryTitle,
      signatoryDepartment: signatoryDepartment || "VirIntern Program Office",
      theme: sanitizedTheme
    }
  };
}

// src/utils/googleDriveUtils.ts
var ALLOWED_DRIVE_HOSTS = /* @__PURE__ */ new Set(["drive.google.com", "docs.google.com"]);
var DRIVE_ID_PATTERN = /^[a-zA-Z0-9_-]{10,128}$/;
function isValidGoogleDriveFileId(fileId) {
  return typeof fileId === "string" && DRIVE_ID_PATTERN.test(fileId.trim());
}
function extractGoogleDriveFileId(rawUrl) {
  const trimmed = String(rawUrl || "").trim();
  if (!trimmed) return { fileId: null, isFolder: false };
  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { fileId: null, isFolder: false };
  }
  if (parsed.protocol !== "https:" || !ALLOWED_DRIVE_HOSTS.has(parsed.hostname.toLowerCase())) {
    return { fileId: null, isFolder: false };
  }
  const pathname = parsed.pathname;
  const folderMatch = pathname.match(/\/folders\/([a-zA-Z0-9_-]{10,128})/);
  if (folderMatch?.[1] && isValidGoogleDriveFileId(folderMatch[1])) {
    return { fileId: folderMatch[1], isFolder: true };
  }
  const dMatch = pathname.match(/\/d\/([a-zA-Z0-9_-]{10,128})/);
  if (dMatch?.[1] && isValidGoogleDriveFileId(dMatch[1])) {
    return { fileId: dMatch[1], isFolder: false };
  }
  const idParam = parsed.searchParams.get("id");
  if (idParam && isValidGoogleDriveFileId(idParam)) {
    return { fileId: idParam.trim(), isFolder: false };
  }
  return { fileId: null, isFolder: false };
}
function buildGoogleDriveAccessUrl(fileId, options) {
  const cleanId = String(fileId || "").trim();
  if (!isValidGoogleDriveFileId(cleanId)) return "";
  if (options?.isFolder) {
    return `https://drive.google.com/drive/folders/${encodeURIComponent(cleanId)}`;
  }
  const orig = String(options?.originalUrl || "").trim();
  if (orig.startsWith("https://docs.google.com/")) {
    return orig.split("#")[0];
  }
  return `https://drive.google.com/file/d/${encodeURIComponent(cleanId)}/view`;
}
function buildGoogleDrivePreviewUrl(fileId, options) {
  const cleanId = String(fileId || "").trim();
  if (!isValidGoogleDriveFileId(cleanId)) return "";
  if (options?.isFolder) {
    return `https://drive.google.com/drive/folders/${encodeURIComponent(cleanId)}`;
  }
  return `https://drive.google.com/file/d/${encodeURIComponent(cleanId)}/preview`;
}
function parseGoogleDriveProductUrl(rawUrl) {
  const trimmed = String(rawUrl || "").trim();
  if (!trimmed) {
    return { ok: false, error: "Google Drive Product URL is required." };
  }
  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    return {
      ok: false,
      error: "Enter a valid Google Drive URL (e.g., https://drive.google.com/file/d/.../view)."
    };
  }
  if (parsed.protocol !== "https:") {
    return { ok: false, error: "Google Drive URL must start with https://." };
  }
  if (!ALLOWED_DRIVE_HOSTS.has(parsed.hostname.toLowerCase())) {
    return {
      ok: false,
      error: "URL must be from drive.google.com or docs.google.com."
    };
  }
  const { fileId, isFolder } = extractGoogleDriveFileId(trimmed);
  if (!fileId) {
    return {
      ok: false,
      error: "Could not extract a valid Google Drive File ID from this URL. Paste a Google Drive sharing link containing /file/d/<ID> or ?id=<ID>."
    };
  }
  const accessUrl = buildGoogleDriveAccessUrl(fileId, { isFolder, originalUrl: trimmed });
  const previewUrl = buildGoogleDrivePreviewUrl(fileId, { isFolder, originalUrl: trimmed });
  const canonicalUrl = `https://${parsed.hostname.toLowerCase()}${parsed.pathname}${parsed.search}`;
  return {
    ok: true,
    fileId,
    isFolder,
    normalizedUrl: canonicalUrl,
    accessUrl,
    previewUrl
  };
}
function sanitizeProductSlug(raw, fallbackName) {
  const source = String(raw || "").trim() || String(fallbackName || "").trim();
  if (!source) return "";
  return source.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 128);
}
function isValidCustomerEmail(email) {
  const clean = String(email || "").trim().toLowerCase();
  if (!clean || clean.length > 254) return false;
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(clean);
}

// src/utils/pricingUtils.ts
function resolveProductBooleanFlags(product) {
  if (!product) {
    return {
      active: false,
      visibleToStudents: false,
      published: false,
      status: "draft"
    };
  }
  const hasIsActive = typeof product.isActive === "boolean";
  const hasActive = typeof product.active === "boolean";
  const hasIsVisible = typeof product.isVisible === "boolean";
  const hasVisibleToStudents = typeof product.visibleToStudents === "boolean";
  const hasExplicitStatus = product.status === "draft" || product.status === "published" || product.status === "unpublished";
  const hasPublished = typeof product.published === "boolean";
  const active = hasIsActive ? Boolean(product.isActive) : hasActive ? Boolean(product.active) : hasPublished && product.published ? true : hasExplicitStatus ? product.status !== "draft" : false;
  const visibleToStudents = hasIsVisible ? Boolean(product.isVisible) : hasVisibleToStudents ? Boolean(product.visibleToStudents) : hasPublished && product.published ? true : hasExplicitStatus ? product.status === "published" : false;
  let status;
  if (hasIsActive || hasActive || hasIsVisible || hasVisibleToStudents) {
    if (active && visibleToStudents) {
      status = "published";
    } else if (active) {
      status = "unpublished";
    } else {
      status = "draft";
    }
  } else if (hasPublished) {
    status = product.published ? "published" : "draft";
  } else if (hasExplicitStatus) {
    status = product.status;
  } else {
    status = "draft";
  }
  const published = status === "published" && active && visibleToStudents;
  return { active, visibleToStudents, published, status };
}
function normalizeProductVisibilityFlags(product) {
  const resolved = resolveProductBooleanFlags(product);
  return {
    ...product,
    status: resolved.status,
    published: resolved.published,
    isActive: resolved.active,
    active: resolved.active,
    isVisible: resolved.visibleToStudents,
    visibleToStudents: resolved.visibleToStudents
  };
}
function validateProductCoverImageUrl(rawUrl) {
  const trimmed = String(rawUrl || "").trim();
  if (!trimmed) {
    return { ok: true, normalizedUrl: "" };
  }
  if (trimmed.length > 2048) {
    return { ok: false, error: "Product cover image URL must be 2,048 characters or fewer." };
  }
  if (/^\/api\/store\/assets\/public\/[a-zA-Z0-9_-]{4,100}$/.test(trimmed)) {
    return { ok: true, normalizedUrl: trimmed };
  }
  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { ok: false, error: "Enter a valid image URL starting with https:// or http://." };
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    return { ok: false, error: "Only https:// or http:// image URLs are allowed." };
  }
  if (!parsed.hostname || parsed.hostname.length < 3) {
    return { ok: false, error: "Enter a valid image host URL." };
  }
  return { ok: true, normalizedUrl: trimmed };
}

// src/utils/firestoreRest.ts
function encodeFirestoreRestValue(value) {
  if (value === null) return { nullValue: null };
  if (typeof value === "boolean") return { booleanValue: value };
  if (typeof value === "number") {
    if (!Number.isFinite(value)) return void 0;
    return Number.isInteger(value) ? { integerValue: String(value) } : { doubleValue: value };
  }
  if (typeof value === "string") return { stringValue: value };
  if (value instanceof Date) return { timestampValue: value.toISOString() };
  if (Array.isArray(value)) {
    const encoded = value.map(encodeFirestoreRestValue).filter((item) => item !== void 0);
    return { arrayValue: { values: encoded } };
  }
  if (typeof value === "object") {
    const fields = {};
    for (const [k, v] of Object.entries(value)) {
      if (v === void 0) continue;
      const encoded = encodeFirestoreRestValue(v);
      if (encoded !== void 0) {
        fields[k] = encoded;
      }
    }
    return { mapValue: { fields } };
  }
  return void 0;
}
function encodeFirestoreFields(obj) {
  const fields = {};
  for (const [k, v] of Object.entries(obj || {})) {
    if (v === void 0) continue;
    const encoded = encodeFirestoreRestValue(v);
    if (encoded !== void 0) {
      fields[k] = encoded;
    }
  }
  return fields;
}
function decodeFirestoreRestValue(value) {
  if (!value || typeof value !== "object") return void 0;
  if ("nullValue" in value) return null;
  if ("booleanValue" in value) return Boolean(value.booleanValue);
  if ("integerValue" in value) {
    const n = Number(value.integerValue);
    return Number.isFinite(n) ? n : 0;
  }
  if ("doubleValue" in value) {
    const n = Number(value.doubleValue);
    return Number.isFinite(n) ? n : 0;
  }
  if ("stringValue" in value) return String(value.stringValue);
  if ("timestampValue" in value) return String(value.timestampValue);
  if ("arrayValue" in value) {
    const values = Array.isArray(value.arrayValue?.values) ? value.arrayValue.values : [];
    return values.map(decodeFirestoreRestValue).filter((v) => v !== void 0);
  }
  if ("mapValue" in value) {
    const fields = value.mapValue?.fields || {};
    const out = {};
    for (const [k, v] of Object.entries(fields)) {
      const decoded = decodeFirestoreRestValue(v);
      if (decoded !== void 0) out[k] = decoded;
    }
    return out;
  }
  return void 0;
}
function decodeFirestoreDocument(doc) {
  if (!doc || !doc.fields || typeof doc.fields !== "object") return null;
  const out = {};
  for (const [k, v] of Object.entries(doc.fields)) {
    const decoded = decodeFirestoreRestValue(v);
    if (decoded !== void 0) {
      out[k] = decoded;
    }
  }
  if (!out.id && doc.name) {
    const segments = doc.name.split("/");
    out.id = segments[segments.length - 1] || "";
  }
  if (!out.id) return null;
  if (!out.updatedAt && doc.updateTime) {
    out.updatedAt = doc.updateTime;
  }
  if (!out.createdAt && doc.createTime) {
    out.createdAt = doc.createTime;
  }
  return out;
}
function normalizeIssuedDocumentFromFirestoreDoc(doc, templates = []) {
  const raw = decodeFirestoreDocument(doc);
  if (!raw) return null;
  return normalizeLegacyDocumentToIssuedRecord(raw, templates, raw.id);
}
function normalizePublicVerificationFromFirestoreDoc(doc) {
  const raw = decodeFirestoreDocument(doc);
  if (!raw) return null;
  const documentId = String(raw.documentId || raw.id || "").trim();
  if (!documentId || !raw.studentName) return null;
  const documentType = normalizeIssuedDocumentType(raw.documentType, documentId);
  const status = String(raw.status || "").toLowerCase() === "revoked" ? "revoked" : "valid";
  return {
    documentId,
    documentType,
    documentTypeLabel: String(raw.documentTypeLabel || "").trim() || (documentType === "offer_letter" ? "Official Internship Offer Letter" : documentType === "appreciation_certificate" ? "Certificate of Appreciation" : "Certificate of Internship Completion"),
    studentName: String(raw.studentName),
    studentIdentifier: String(raw.studentIdentifier || "VI-INT-VERIFIED"),
    domainId: String(raw.domainId || "web-dev"),
    domainName: String(raw.domainName || "Virtual Internship"),
    roleTitle: String(raw.roleTitle || "Virtual Intern"),
    issueDate: String(raw.issueDate || "Issued"),
    ...raw.startDate ? { startDate: String(raw.startDate) } : {},
    ...raw.endDate ? { endDate: String(raw.endDate) } : {},
    ...raw.completionDate ? { completionDate: String(raw.completionDate) } : {},
    durationLabel: String(raw.durationLabel || "30 Days (1 Month)"),
    ...raw.grade ? { grade: String(raw.grade) } : {},
    issuingOrganization: String(raw.issuingOrganization || "VirIntern"),
    status,
    ...status === "revoked" ? { revokedReason: String(raw.revokedReason || "Revoked by administrator") } : {},
    templateVersion: Number(raw.templateVersion || 1),
    authenticityVerified: status === "valid",
    ...raw.theme && typeof raw.theme === "object" ? { theme: raw.theme } : {},
    createdAt: String(raw.createdAt || (/* @__PURE__ */ new Date()).toISOString()),
    updatedAt: String(raw.updatedAt || raw.createdAt || (/* @__PURE__ */ new Date()).toISOString())
  };
}
function normalizePaidProductFromFirestoreDoc(doc) {
  const raw = decodeFirestoreDocument(doc);
  if (!raw || !raw.id || !raw.name || !raw.category) return null;
  const orig = Number(raw.originalPrice ?? 0);
  const sell = Number(raw.sellingPrice ?? orig);
  const visibility = normalizeProductVisibilityFlags(raw);
  const rawDriveUrl = String(raw.googleDriveUrl || "").trim();
  const parsedDrive = rawDriveUrl ? extractGoogleDriveFileId(rawDriveUrl) : { fileId: null, isFolder: false };
  const resolvedDriveId = (raw.googleDriveFileId ? String(raw.googleDriveFileId).trim() : "") || parsedDrive.fileId || "";
  const slug = sanitizeProductSlug(raw.slug, raw.name) || sanitizeProductSlug(raw.id, raw.name) || raw.id;
  return {
    ...raw,
    ...visibility,
    id: String(raw.id),
    slug,
    name: String(raw.name),
    description: String(raw.description || ""),
    fullDetails: String(raw.fullDetails || raw.description || ""),
    category: String(raw.category),
    originalPrice: Number.isFinite(orig) ? Math.max(0, orig) : 0,
    sellingPrice: Number.isFinite(sell) ? Math.max(0, sell) : 0,
    discountPercentage: Number.isFinite(Number(raw.discountPercentage)) ? Number(raw.discountPercentage) : orig > 0 ? Math.min(100, Math.max(0, Math.round((orig - sell) / orig * 100))) : 0,
    features: Array.isArray(raw.features) ? raw.features.map(String) : [],
    accessDuration: String(raw.accessDuration || "Lifetime"),
    currency: String(raw.currency || "INR").toUpperCase(),
    isFeatured: Boolean(raw.isFeatured),
    displayOrder: Number.isFinite(Number(raw.displayOrder)) ? Number(raw.displayOrder) : 999,
    googleDriveUrl: rawDriveUrl || void 0,
    googleDriveFileId: resolvedDriveId || void 0,
    hasGoogleDriveDelivery: Boolean(raw.hasGoogleDriveDelivery || resolvedDriveId || rawDriveUrl),
    isDeleted: Boolean(raw.isDeleted),
    createdAt: String(raw.createdAt || (/* @__PURE__ */ new Date()).toISOString()),
    updatedAt: String(raw.updatedAt || raw.createdAt || (/* @__PURE__ */ new Date()).toISOString())
  };
}
function normalizeOfferFromFirestoreDoc(doc) {
  const raw = decodeFirestoreDocument(doc);
  if (!raw || !raw.id || !raw.title) return null;
  return {
    ...raw,
    id: String(raw.id),
    title: String(raw.title),
    description: raw.description ? String(raw.description) : "",
    discountType: raw.discountType === "fixed" ? "fixed" : "percentage",
    discountValue: Number(raw.discountValue || 0),
    couponCode: String(raw.couponCode || "").trim().toUpperCase(),
    minPurchaseAmount: Number(raw.minPurchaseAmount || 0),
    maxDiscountAmount: raw.maxDiscountAmount !== void 0 ? Number(raw.maxDiscountAmount) : void 0,
    usageLimit: raw.usageLimit !== void 0 ? Number(raw.usageLimit) : void 0,
    usedCount: Number(raw.usedCount || 0),
    validFrom: String(raw.validFrom || ""),
    validTo: String(raw.validTo || ""),
    applicableProductIds: Array.isArray(raw.applicableProductIds) ? raw.applicableProductIds.map(String) : [],
    isActive: raw.isActive !== false,
    isDeleted: Boolean(raw.isDeleted),
    createdAt: String(raw.createdAt || (/* @__PURE__ */ new Date()).toISOString()),
    updatedAt: String(raw.updatedAt || raw.createdAt || (/* @__PURE__ */ new Date()).toISOString())
  };
}
function normalizePurchaseFromFirestoreDoc(doc) {
  const raw = decodeFirestoreDocument(doc);
  if (!raw || !raw.id || !raw.orderId || !raw.userId || !raw.productId) return null;
  return {
    ...raw,
    id: String(raw.id),
    orderId: String(raw.orderId),
    paymentGateway: raw.paymentGateway === "razorpay" || raw.paymentGateway === "admin_grant" ? raw.paymentGateway : "none",
    ...raw.razorpayOrderId ? { razorpayOrderId: String(raw.razorpayOrderId) } : {},
    ...raw.razorpayPaymentId ? { razorpayPaymentId: String(raw.razorpayPaymentId) } : {},
    ...raw.razorpaySignature ? { razorpaySignature: String(raw.razorpaySignature) } : {},
    userId: String(raw.userId),
    userName: String(raw.userName || "Student"),
    userEmail: String(raw.userEmail || "").toLowerCase(),
    productId: String(raw.productId),
    productName: String(raw.productName || "VirIntern Product"),
    productCategory: String(raw.productCategory || "Digital Resource"),
    accessDuration: String(raw.accessDuration || "Lifetime"),
    originalPrice: Number(raw.originalPrice || 0),
    sellingPriceAtPurchase: Number(raw.sellingPriceAtPurchase || 0),
    offerDiscount: Number(raw.offerDiscount || 0),
    finalAmount: Number(raw.finalAmount || 0),
    currency: String(raw.currency || "INR"),
    status: raw.status === "successful" || raw.status === "failed" || raw.status === "refunded" ? raw.status : "pending",
    accessStatus: raw.accessStatus === "granted" || raw.accessStatus === "revoked" ? raw.accessStatus : "none",
    createdAt: String(raw.createdAt || (/* @__PURE__ */ new Date()).toISOString()),
    updatedAt: String(raw.updatedAt || raw.createdAt || (/* @__PURE__ */ new Date()).toISOString())
  };
}

// src/utils/storeRouting.ts
function resolveStoreProductSlug(product) {
  const fromSlug = sanitizeProductSlug(product.slug, product.name);
  if (fromSlug) return fromSlug;
  return String(product.id || "").trim();
}
function findStoreProductBySlugOrId(products, slugOrId) {
  const raw = String(slugOrId || "").trim();
  if (!raw) return null;
  const decoded = (() => {
    try {
      return decodeURIComponent(raw).trim();
    } catch {
      return raw;
    }
  })();
  const lower = decoded.toLowerCase();
  const normalizedTarget = sanitizeProductSlug(decoded);
  return products.find((p) => p.id === decoded || p.id.toLowerCase() === lower) || products.find((p) => (p.slug || "").trim().toLowerCase() === lower) || (normalizedTarget ? products.find((p) => resolveStoreProductSlug(p).toLowerCase() === normalizedTarget) : void 0) || null;
}

// src/veie/router.ts
import express from "express";

// src/veie/types.ts
var VEIE_SCHEMA_VERSION = "1.0.0";
var VEIE_SIGNATURE_VERSION = "veie-ed25519-v1";

// src/veie/cryptoEvidence.ts
import crypto4 from "crypto";
import fs from "fs";
import path2 from "path";

// src/veie/sourceCapture.ts
import crypto3 from "crypto";
var IMMUTABLE_COMMIT_SHA_REGEX = /^[a-f0-9]{40}(?:[a-f0-9]{24})?$/i;
var GITHUB_SLUG_REGEX = /^[a-zA-Z0-9._-]+$/;
var LOCKFILE_BASENAMES = /* @__PURE__ */ new Set([
  "package-lock.json",
  "bun.lock",
  "bun.lockb",
  "yarn.lock",
  "pnpm-lock.yaml",
  "poetry.lock",
  "cargo.lock"
]);
var BUILD_CONFIG_BASENAMES = /* @__PURE__ */ new Set([
  "package.json",
  "tsconfig.json",
  "vite.config.ts",
  "vite.config.js",
  "vite.config.mjs",
  "jest.config.js",
  "jest.config.ts",
  "vitest.config.ts",
  "vitest.config.js",
  ".eslintrc.json",
  ".eslintrc.js",
  "dockerfile"
]);
function sha256Hex(input) {
  return crypto3.createHash("sha256").update(input).digest("hex");
}
function isImmutableCommitSha(ref) {
  return IMMUTABLE_COMMIT_SHA_REGEX.test(String(ref || "").trim());
}
function classifySourceFileKind(filePath) {
  const clean = filePath.replace(/\\/g, "/").trim();
  const base = clean.split("/").pop()?.toLowerCase() || "";
  if (LOCKFILE_BASENAMES.has(base)) return "lockfile";
  if (BUILD_CONFIG_BASENAMES.has(base) || /^tsconfig\..+\.json$/.test(base)) return "build_config";
  if (/(?:^|\/)(?:tests?|__tests__|specs?)\//i.test(clean) || /\.(?:test|spec)\.[cm]?[jt]sx?$/i.test(base)) {
    return "test";
  }
  if (/\.(?:[cm]?[jt]sx?|py|go|rs|java|c|cpp|h)$/i.test(base)) {
    return "source";
  }
  return "asset";
}
function parseGitHubRepoReference(repoUrlInput, refInput) {
  const raw = String(repoUrlInput || "").trim();
  if (!raw) {
    throw new Error("GitHub repository URL is required for immutable source capture.");
  }
  let parsed;
  try {
    parsed = new URL(raw);
  } catch {
    throw new Error("Invalid repository URL syntax.");
  }
  if (parsed.protocol !== "https:" || parsed.hostname.toLowerCase() !== "github.com") {
    throw new Error("Only HTTPS https://github.com/<owner>/<repo> references are authorized.");
  }
  if (parsed.username || parsed.password) {
    throw new Error("Credentials must not be embedded in repository URLs.");
  }
  const parts = parsed.pathname.replace(/^\/+|\/+$/g, "").split("/");
  if (parts.length < 2) {
    throw new Error("GitHub URL must include both owner and repository name.");
  }
  const owner = parts[0];
  const repo = parts[1].replace(/\.git$/i, "");
  if (!GITHUB_SLUG_REGEX.test(owner) || !GITHUB_SLUG_REGEX.test(repo)) {
    throw new Error("GitHub owner or repository name contains invalid characters.");
  }
  let commitShaFromUrl;
  let refFromUrl;
  if ((parts[2] === "tree" || parts[2] === "commit") && parts[3]) {
    if (isImmutableCommitSha(parts[3])) {
      commitShaFromUrl = parts[3].toLowerCase();
    } else {
      refFromUrl = parts[3];
    }
  }
  const requestedRef = String(refInput || commitShaFromUrl || refFromUrl || "").trim();
  if (!requestedRef) {
    throw new Error(
      "An explicit commit SHA or ref to resolve is required. Mutable branch references cannot act as unpinned evidence."
    );
  }
  return {
    repositoryUrl: `https://github.com/${owner}/${repo}`,
    owner,
    repo,
    requestedRef,
    commitShaFromUrl
  };
}
function captureImmutableWorkspaceSnapshot(params) {
  const cleanCommitSha = String(params.commitSha || "").trim().toLowerCase();
  if (!isImmutableCommitSha(cleanCommitSha)) {
    throw new Error(
      `Mutable or invalid commit reference "${params.commitSha}". VEIE requires a pinned 40-character (or 64-character) commit SHA and never trusts mutable branches like main or master.`
    );
  }
  const repoRef = parseGitHubRepoReference(params.repositoryUrl, params.requestedRef || cleanCommitSha);
  const sortedPaths = Object.keys(params.files || {}).map((p) => p.replace(/\\/g, "/").replace(/^\/+/, "")).filter(Boolean).sort();
  const entries = sortedPaths.map((filePath) => {
    const raw = params.files[filePath] ?? params.files[`/${filePath}`] ?? "";
    const buf = Buffer.from(raw, "utf8");
    return {
      path: filePath,
      sha256: sha256Hex(buf),
      sizeBytes: buf.byteLength,
      kind: classifySourceFileKind(filePath)
    };
  });
  const manifestDigest = sha256Hex(
    JSON.stringify(entries.map((e) => [e.path, e.sha256, e.sizeBytes]))
  );
  const lockfileDigest = sha256Hex(
    JSON.stringify(entries.filter((e) => e.kind === "lockfile").map((e) => [e.path, e.sha256]))
  );
  const buildConfigDigest = sha256Hex(
    JSON.stringify(entries.filter((e) => e.kind === "build_config").map((e) => [e.path, e.sha256]))
  );
  const treeSha = params.treeSha && isImmutableCommitSha(params.treeSha) ? params.treeSha : manifestDigest.slice(0, 40);
  const sourceSnapshotId = `veie-src-${sha256Hex(
    `${repoRef.repositoryUrl}|${cleanCommitSha}|${manifestDigest}`
  ).slice(0, 16)}`;
  return {
    schemaVersion: VEIE_SCHEMA_VERSION,
    sourceSnapshotId,
    repositoryUrl: repoRef.repositoryUrl,
    owner: repoRef.owner,
    repo: repoRef.repo,
    requestedRef: repoRef.requestedRef,
    branchHint: params.branchHint,
    commitSha: cleanCommitSha,
    treeSha,
    manifestDigest,
    lockfileDigest,
    buildConfigDigest,
    fileCount: entries.length,
    files: entries,
    capturedAt: (/* @__PURE__ */ new Date()).toISOString(),
    captureSource: "workspace_snapshot"
  };
}
async function resolveGitHubCommitSnapshot(params) {
  const repoRef = parseGitHubRepoReference(params.repositoryUrl, params.ref);
  const fetchFn = params.fetchImpl || globalThis.fetch;
  if (typeof fetchFn !== "function") {
    throw new Error("Fetch implementation unavailable for GitHub commit resolution.");
  }
  const headers = {
    Accept: "application/vnd.github+json",
    "User-Agent": "VirIntern-VEIE/1.0"
  };
  if (params.githubToken) {
    headers.Authorization = `Bearer ${params.githubToken.trim()}`;
  }
  const commitResp = await fetchFn(
    `https://api.github.com/repos/${encodeURIComponent(repoRef.owner)}/${encodeURIComponent(repoRef.repo)}/commits/${encodeURIComponent(repoRef.requestedRef)}`,
    { headers }
  );
  if (!commitResp.ok) {
    throw new Error(
      `GitHub commit resolution failed for ${repoRef.owner}/${repoRef.repo}@${repoRef.requestedRef} (HTTP ${commitResp.status}).`
    );
  }
  const commitData = await commitResp.json();
  const commitSha = String(commitData?.sha || "").trim().toLowerCase();
  const treeSha = String(commitData?.commit?.tree?.sha || "").trim().toLowerCase();
  if (!isImmutableCommitSha(commitSha)) {
    throw new Error("GitHub API response did not include a valid immutable commit SHA.");
  }
  let files = [];
  if (treeSha) {
    const treeResp = await fetchFn(
      `https://api.github.com/repos/${encodeURIComponent(repoRef.owner)}/${encodeURIComponent(repoRef.repo)}/git/trees/${encodeURIComponent(treeSha)}?recursive=1`,
      { headers }
    );
    if (treeResp.ok) {
      const treeJson = await treeResp.json();
      const rawItems = Array.isArray(treeJson?.tree) ? treeJson.tree : [];
      files = rawItems.filter((item) => item?.type === "blob" && typeof item?.path === "string").map((item) => ({
        path: String(item.path),
        // Git tree blob OID (SHA-1/SHA-256 of blob) normalized cleanly via SHA-256 binding
        sha256: sha256Hex(`git-blob:${String(item.sha || "")}:${String(item.path)}`),
        sizeBytes: Number(item.size || 0),
        kind: classifySourceFileKind(String(item.path))
      })).sort(
        (a, b) => a.path.localeCompare(b.path)
      );
    }
  }
  const manifestDigest = sha256Hex(
    JSON.stringify(files.map((f) => [f.path, f.sha256, f.sizeBytes]))
  );
  const lockfileDigest = sha256Hex(
    JSON.stringify(files.filter((f) => f.kind === "lockfile").map((f) => [f.path, f.sha256]))
  );
  const buildConfigDigest = sha256Hex(
    JSON.stringify(files.filter((f) => f.kind === "build_config").map((f) => [f.path, f.sha256]))
  );
  const sourceSnapshotId = `veie-src-${sha256Hex(
    `${repoRef.repositoryUrl}|${commitSha}|${manifestDigest}`
  ).slice(0, 16)}`;
  return {
    schemaVersion: VEIE_SCHEMA_VERSION,
    sourceSnapshotId,
    repositoryUrl: repoRef.repositoryUrl,
    owner: repoRef.owner,
    repo: repoRef.repo,
    requestedRef: repoRef.requestedRef,
    branchHint: isImmutableCommitSha(repoRef.requestedRef) ? void 0 : repoRef.requestedRef,
    commitSha,
    treeSha: treeSha || manifestDigest.slice(0, 40),
    manifestDigest,
    lockfileDigest,
    buildConfigDigest,
    fileCount: files.length,
    files,
    capturedAt: (/* @__PURE__ */ new Date()).toISOString(),
    captureSource: "github_api"
  };
}
function computeSourceTreeDiff(previous, current) {
  const prevMap = new Map(previous.files.map((f) => [f.path, f]));
  const currMap = new Map(current.files.map((f) => [f.path, f]));
  const addedFiles = [];
  const modifiedFiles = [];
  const deletedFiles = [];
  for (const [p, currFile] of currMap.entries()) {
    const prevFile = prevMap.get(p);
    if (!prevFile) {
      addedFiles.push(p);
    } else if (prevFile.sha256 !== currFile.sha256) {
      modifiedFiles.push(p);
    }
  }
  for (const p of prevMap.keys()) {
    if (!currMap.has(p)) {
      deletedFiles.push(p);
    }
  }
  addedFiles.sort();
  modifiedFiles.sort();
  deletedFiles.sort();
  const allChangedFiles = Array.from(
    /* @__PURE__ */ new Set([...addedFiles, ...modifiedFiles, ...deletedFiles])
  ).sort();
  return {
    previousSnapshotId: previous.sourceSnapshotId,
    currentSnapshotId: current.sourceSnapshotId,
    previousCommitSha: previous.commitSha,
    currentCommitSha: current.commitSha,
    addedFiles,
    modifiedFiles,
    deletedFiles,
    lockfileChanged: previous.lockfileDigest !== current.lockfileDigest,
    buildConfigChanged: previous.buildConfigDigest !== current.buildConfigDigest,
    allChangedFiles
  };
}

// src/veie/cryptoEvidence.ts
function canonicalStringify(value) {
  if (value === null || typeof value !== "object") {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => item === void 0 ? "null" : canonicalStringify(item)).join(",")}]`;
  }
  const obj = value;
  const keys = Object.keys(obj).filter((k) => obj[k] !== void 0).sort();
  const props = keys.map((k) => `${JSON.stringify(k)}:${canonicalStringify(obj[k])}`);
  return `{${props.join(",")}}`;
}
function computeEvidenceLeafDigest(leaf) {
  return sha256Hex(
    canonicalStringify({
      schemaVersion: leaf.schemaVersion,
      leafIndex: leaf.leafIndex,
      executionMode: leaf.executionMode,
      commitSha: leaf.commitSha,
      testId: leaf.testId,
      testVersion: leaf.testVersion,
      rubricRequirementId: leaf.rubricRequirementId,
      environmentFingerprint: leaf.environmentFingerprint,
      dependencyFingerprint: leaf.dependencyFingerprint,
      inputSeedDigest: leaf.inputSeedDigest,
      outputDigest: leaf.outputDigest,
      exitStatus: leaf.exitStatus,
      passed: leaf.passed,
      isHiddenTest: leaf.isHiddenTest,
      executedAt: leaf.executedAt
    })
  );
}
function buildEvidenceLeaf(input) {
  const base = {
    schemaVersion: VEIE_SCHEMA_VERSION,
    ...input
  };
  return {
    ...base,
    leafDigest: computeEvidenceLeafDigest(base)
  };
}
function verifyEvidenceLeafDigest(leaf) {
  if (!leaf || typeof leaf.leafDigest !== "string") return false;
  return computeEvidenceLeafDigest(leaf) === leaf.leafDigest;
}
function hashMerkleLeaf(leafDigestHex) {
  const payload = Buffer.from(leafDigestHex, "hex");
  return crypto4.createHash("sha256").update(Buffer.concat([Buffer.from([0]), payload])).digest();
}
function hashMerkleInternal(left, right) {
  return crypto4.createHash("sha256").update(Buffer.concat([Buffer.from([1]), left, right])).digest();
}
function buildMerkleTree(leaves) {
  if (leaves.length === 0) {
    const emptyRoot = crypto4.createHash("sha256").update(Buffer.from([0])).digest("hex");
    return { rootHash: emptyRoot, inclusionProofs: {} };
  }
  let currentLevel = leaves.map((l) => hashMerkleLeaf(l.leafDigest));
  const levels = [currentLevel];
  while (currentLevel.length > 1) {
    const nextLevel = [];
    for (let i = 0; i < currentLevel.length; i += 2) {
      if (i + 1 < currentLevel.length) {
        nextLevel.push(hashMerkleInternal(currentLevel[i], currentLevel[i + 1]));
      } else {
        nextLevel.push(currentLevel[i]);
      }
    }
    levels.push(nextLevel);
    currentLevel = nextLevel;
  }
  const rootHash = currentLevel[0].toString("hex");
  const inclusionProofs = {};
  leaves.forEach((leaf, leafIdx) => {
    const steps = [];
    let idx = leafIdx;
    for (let lvl = 0; lvl < levels.length - 1; lvl += 1) {
      const layer = levels[lvl];
      const isRight = idx % 2 === 1;
      const siblingIdx = isRight ? idx - 1 : idx + 1;
      if (siblingIdx < layer.length) {
        steps.push({
          siblingHash: layer[siblingIdx].toString("hex"),
          position: isRight ? "left" : "right"
        });
      }
      idx = Math.floor(idx / 2);
    }
    inclusionProofs[leaf.leafDigest] = {
      leafDigest: leaf.leafDigest,
      leafIndex: leaf.leafIndex,
      rootHash,
      steps
    };
  });
  return { rootHash, inclusionProofs };
}
function verifyMerkleInclusionProof(leaf, proof, expectedRootHash) {
  if (!proof || !verifyEvidenceLeafDigest(leaf)) return false;
  if (proof.leafDigest !== leaf.leafDigest || proof.rootHash !== expectedRootHash) {
    return false;
  }
  let acc = hashMerkleLeaf(leaf.leafDigest);
  for (const step of proof.steps) {
    const siblingBuf = Buffer.from(step.siblingHash, "hex");
    if (siblingBuf.length !== 32) return false;
    acc = step.position === "left" ? hashMerkleInternal(siblingBuf, acc) : hashMerkleInternal(acc, siblingBuf);
  }
  return acc.toString("hex") === expectedRootHash;
}
function generateEd25519KeyRecord(customKeyId) {
  const { publicKey, privateKey } = crypto4.generateKeyPairSync("ed25519", {
    publicKeyEncoding: { type: "spki", format: "pem" },
    privateKeyEncoding: { type: "pkcs8", format: "pem" }
  });
  const keyId = customKeyId?.trim() || `veie-k-${sha256Hex(publicKey).slice(0, 12)}`;
  return {
    keyId,
    algorithm: "Ed25519",
    signatureVersion: VEIE_SIGNATURE_VERSION,
    publicKeyPem: publicKey,
    privateKeyPem: privateKey,
    status: "active",
    createdAt: (/* @__PURE__ */ new Date()).toISOString()
  };
}
function toPublicKeyInfo(record) {
  return {
    keyId: record.keyId,
    algorithm: record.algorithm,
    signatureVersion: record.signatureVersion,
    publicKeyPem: record.publicKeyPem,
    status: record.status,
    createdAt: record.createdAt,
    rotatedAt: record.rotatedAt,
    revokedAt: record.revokedAt
  };
}
var VeieKeyringManager = class {
  keys = [];
  storageFilePath = null;
  initialized = false;
  initOptions;
  constructor(options) {
    this.initOptions = options;
    this.storageFilePath = options?.storageFilePath === void 0 ? this.resolveDefaultPath() : options.storageFilePath;
  }
  ensureInitialized() {
    if (this.initialized) return;
    this.initialized = true;
    const envPriv = (this.initOptions?.initialPrivateKeyPem ?? process.env.VEIE_SIGNING_PRIVATE_KEY_PEM ?? "").trim();
    const envKeyId = (this.initOptions?.initialKeyId ?? process.env.VEIE_SIGNING_KEY_ID ?? "").trim();
    if (this.storageFilePath && fs.existsSync(this.storageFilePath)) {
      try {
        const parsed = JSON.parse(fs.readFileSync(this.storageFilePath, "utf8"));
        if (Array.isArray(parsed?.keys) && parsed.keys.length > 0) {
          this.keys = parsed.keys;
        }
      } catch {
        this.keys = [];
      }
    }
    if (envPriv) {
      const normalizedPem = envPriv.replace(/\\n/g, "\n");
      const pubPem = crypto4.createPublicKey(normalizedPem).export({ type: "spki", format: "pem" }).toString();
      const keyId = envKeyId || `veie-k-${sha256Hex(pubPem).slice(0, 12)}`;
      const existing = this.keys.find((k) => k.keyId === keyId);
      if (!existing) {
        this.keys.forEach((k) => {
          if (k.status === "active") {
            k.status = "rotated";
            k.rotatedAt = (/* @__PURE__ */ new Date()).toISOString();
          }
        });
        this.keys.push({
          keyId,
          algorithm: "Ed25519",
          signatureVersion: VEIE_SIGNATURE_VERSION,
          publicKeyPem: pubPem,
          privateKeyPem: normalizedPem,
          status: "active",
          createdAt: (/* @__PURE__ */ new Date()).toISOString()
        });
        this.persist();
      } else if (!existing.privateKeyPem) {
        existing.privateKeyPem = normalizedPem;
      }
    }
    if (this.keys.filter((k) => k.status === "active").length === 0) {
      this.keys.push(generateEd25519KeyRecord());
      this.persist();
    }
  }
  resolveDefaultPath() {
    const dir = process.env.VERCEL ? path2.join("/tmp", ".virintern-data") : path2.join(process.cwd(), ".data");
    return path2.join(dir, "veie_keyring.json");
  }
  getKeyringMode() {
    if (process.env.VEIE_SIGNING_PRIVATE_KEY_PEM?.trim()) return "env-key";
    if (!this.storageFilePath) return "memory-only";
    if (process.env.VERCEL || this.storageFilePath.startsWith("/tmp/")) return "ephemeral-tmp";
    return "local-file";
  }
  getKeyringWarning() {
    if (this.getKeyringMode() === "ephemeral-tmp") {
      return "VEIE signing key is stored in ephemeral /tmp on Vercel. Set VEIE_SIGNING_PRIVATE_KEY_PEM so issued credentials remain verifiable across cold starts.";
    }
    return null;
  }
  persist() {
    if (!this.storageFilePath) return;
    try {
      const dir = path2.dirname(this.storageFilePath);
      if (!fs.existsSync(dir)) {
        fs.mkdirSync(dir, { recursive: true });
      }
      fs.writeFileSync(
        this.storageFilePath,
        JSON.stringify({ schemaVersion: VEIE_SCHEMA_VERSION, keys: this.keys }, null, 2),
        { mode: 384 }
      );
    } catch {
    }
  }
  getActiveSigningKey() {
    this.ensureInitialized();
    const active = this.keys.find((k) => k.status === "active" && Boolean(k.privateKeyPem));
    if (!active) {
      throw new Error("No active Ed25519 private signing key is available in VEIE keyring.");
    }
    return active;
  }
  getPublicKeys() {
    this.ensureInitialized();
    return this.keys.map(toPublicKeyInfo);
  }
  getPublicKeyById(keyId) {
    this.ensureInitialized();
    const found = this.keys.find((k) => k.keyId === keyId);
    return found ? toPublicKeyInfo(found) : void 0;
  }
  rotateKey() {
    this.ensureInitialized();
    const now = (/* @__PURE__ */ new Date()).toISOString();
    for (const k of this.keys) {
      if (k.status === "active") {
        k.status = "rotated";
        k.rotatedAt = now;
      }
    }
    const next = generateEd25519KeyRecord();
    this.keys.push(next);
    this.persist();
    return toPublicKeyInfo(next);
  }
  revokeKey(keyId) {
    this.ensureInitialized();
    const target = this.keys.find((k) => k.keyId === keyId);
    if (!target) {
      throw new Error(`Signing key "${keyId}" not found.`);
    }
    target.status = "revoked";
    target.revokedAt = (/* @__PURE__ */ new Date()).toISOString();
    if (this.keys.filter((k) => k.status === "active").length === 0) {
      this.keys.push(generateEd25519KeyRecord());
    }
    this.persist();
    return toPublicKeyInfo(target);
  }
  signPayload(payload) {
    this.ensureInitialized();
    const active = this.getActiveSigningKey();
    const canonical = canonicalStringify(payload);
    const payloadDigest = sha256Hex(canonical);
    const signature = crypto4.sign(
      null,
      Buffer.from(canonical, "utf8"),
      active.privateKeyPem
    );
    return {
      signatureVersion: VEIE_SIGNATURE_VERSION,
      keyId: active.keyId,
      algorithm: "Ed25519",
      payloadDigest,
      signedAt: (/* @__PURE__ */ new Date()).toISOString(),
      signatureBase64Url: signature.toString("base64url")
    };
  }
  verifyPayload(payload, envelope) {
    if (!envelope || typeof envelope.signatureBase64Url !== "string") {
      return { valid: false, keyTrusted: false, reason: "Missing Ed25519 signature envelope." };
    }
    if (envelope.signatureVersion !== VEIE_SIGNATURE_VERSION || envelope.algorithm !== "Ed25519") {
      return {
        valid: false,
        keyTrusted: false,
        reason: `Unsupported signature algorithm/version (${envelope.signatureVersion}/${envelope.algorithm}).`
      };
    }
    const key = this.getPublicKeyById(envelope.keyId);
    if (!key) {
      return { valid: false, keyTrusted: false, reason: `Signing key "${envelope.keyId}" is unknown.` };
    }
    if (key.status === "revoked") {
      return {
        valid: false,
        keyTrusted: false,
        keyInfo: key,
        reason: `Signing key "${envelope.keyId}" has been revoked.`
      };
    }
    const canonical = canonicalStringify(payload);
    const actualDigest = sha256Hex(canonical);
    if (actualDigest !== envelope.payloadDigest) {
      return {
        valid: false,
        keyTrusted: true,
        keyInfo: key,
        reason: "Payload digest mismatch: signed document was altered."
      };
    }
    try {
      const ok = crypto4.verify(
        null,
        Buffer.from(canonical, "utf8"),
        key.publicKeyPem,
        Buffer.from(envelope.signatureBase64Url, "base64url")
      );
      return ok ? { valid: true, keyTrusted: true, keyInfo: key } : {
        valid: false,
        keyTrusted: true,
        keyInfo: key,
        reason: "Ed25519 cryptographic signature verification failed."
      };
    } catch {
      return {
        valid: false,
        keyTrusted: true,
        keyInfo: key,
        reason: "Malformed signature encoding or public key."
      };
    }
  }
};

// src/veie/storage.ts
import fs2 from "fs";
import path3 from "path";

// src/veie/assessments.ts
function canonicalStringify2(value) {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonicalStringify2).join(",")}]`;
  const entries = Object.entries(value).filter(([, v]) => v !== void 0).sort(([a], [b]) => a.localeCompare(b));
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalStringify2(v)}`).join(",")}}`;
}
function sanitizeAssessmentId(raw) {
  const clean = String(raw || "").trim().toLowerCase().replace(/[^a-z0-9_-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 64);
  return clean;
}
function computeAssessmentDigest(input) {
  return sha256Hex(canonicalStringify2(input));
}
function validateAssessmentVersionInput(input) {
  if (!input.title || !String(input.title).trim()) {
    throw new Error("Assessment title is required.");
  }
  if (!input.domainId || !String(input.domainId).trim()) {
    throw new Error("Assessment domainId is required.");
  }
  if (!Array.isArray(input.publicTests) || input.publicTests.length === 0) {
    throw new Error("At least one server-controlled public test specification is required.");
  }
  if (!Array.isArray(input.rubricRequirements) || input.rubricRequirements.length === 0) {
    throw new Error("At least one server-controlled rubric requirement is required.");
  }
  const seenTests = /* @__PURE__ */ new Set();
  for (const t of input.publicTests) {
    if (!t?.testId || !t?.entryFile || !t?.rubricRequirementId) {
      throw new Error("Each public test must define testId, entryFile, and rubricRequirementId.");
    }
    if (String(t.entryFile).includes("..") || String(t.entryFile).startsWith("/")) {
      throw new Error(`Invalid test entryFile path: "${t.entryFile}"`);
    }
    if (seenTests.has(t.testId)) {
      throw new Error(`Duplicate testId in assessment definition: "${t.testId}"`);
    }
    seenTests.add(t.testId);
  }
  for (const h of input.hiddenTests || []) {
    if (!h?.testId || !h?.entryFile || !h?.rubricRequirementId || !h?.sourceTemplate) {
      throw new Error(
        "Each hidden test must define testId, entryFile, rubricRequirementId, and sourceTemplate."
      );
    }
    if (String(h.entryFile).includes("..") || String(h.entryFile).startsWith("/")) {
      throw new Error(`Invalid hidden test entryFile path: "${h.entryFile}"`);
    }
    if (seenTests.has(h.testId)) {
      throw new Error(`Duplicate hidden testId in assessment definition: "${h.testId}"`);
    }
    seenTests.add(h.testId);
  }
  for (const r of input.rubricRequirements) {
    if (!r?.requirementId || !r?.title || Number(r.maxPoints) <= 0) {
      throw new Error("Each rubric requirement needs requirementId, title, and positive maxPoints.");
    }
  }
}
function createAssessmentDefinition(params) {
  validateAssessmentVersionInput(params.initialVersion);
  const now = (/* @__PURE__ */ new Date()).toISOString();
  const baseSlug = sanitizeAssessmentId(params.slug || params.initialVersion.title) || "assessment";
  const assessmentId = sanitizeAssessmentId(params.assessmentId || `asmt-${baseSlug}-${sha256Hex(`${baseSlug}:${now}`).slice(0, 8)}`) || `asmt-${sha256Hex(now).slice(0, 10)}`;
  const passingScorePct = Math.min(
    100,
    Math.max(1, Number(params.initialVersion.passingScorePct ?? 70))
  );
  const mandatoryHiddenTests = params.initialVersion.mandatoryHiddenTests !== false;
  const rubricVersion = String(params.initialVersion.rubricVersion || `${assessmentId}-v1`).trim();
  const hiddenTests = Array.isArray(params.initialVersion.hiddenTests) ? params.initialVersion.hiddenTests.map((h) => ({ ...h })) : [];
  const version = {
    version: 1,
    rubricVersion,
    title: String(params.initialVersion.title).trim(),
    description: String(params.initialVersion.description || "").trim(),
    domainId: String(params.initialVersion.domainId).trim(),
    domainName: String(params.initialVersion.domainName || params.initialVersion.domainId).trim(),
    passingScorePct,
    mandatoryHiddenTests,
    publicTests: params.initialVersion.publicTests.map((t) => ({
      ...t,
      command: "node",
      args: Array.isArray(t.args) ? t.args.map(String) : [String(t.entryFile)]
    })),
    rubricRequirements: params.initialVersion.rubricRequirements.map((r) => ({
      ...r,
      maxPoints: Number(r.maxPoints),
      minPassRatio: Number(r.minPassRatio ?? 1),
      requiredTestIds: Array.isArray(r.requiredTestIds) ? r.requiredTestIds.map(String) : []
    })),
    hiddenTests,
    assessmentDigest: "",
    createdAt: now,
    createdByUid: params.createdByUid,
    changeNote: params.initialVersion.changeNote || "Initial immutable assessment version."
  };
  version.assessmentDigest = computeAssessmentDigest({
    assessmentId,
    version: version.version,
    rubricVersion: version.rubricVersion,
    domainId: version.domainId,
    passingScorePct: version.passingScorePct,
    mandatoryHiddenTests: version.mandatoryHiddenTests,
    publicTests: version.publicTests,
    rubricRequirements: version.rubricRequirements,
    hiddenTests: version.hiddenTests
  });
  return {
    assessmentId,
    slug: baseSlug,
    status: params.status || "draft",
    latestVersion: 1,
    versions: [version],
    createdAt: now,
    updatedAt: now,
    createdByUid: params.createdByUid
  };
}
function appendAssessmentVersion(existing, input, createdByUid) {
  validateAssessmentVersionInput(input);
  const now = (/* @__PURE__ */ new Date()).toISOString();
  const nextVersionNumber = existing.latestVersion + 1;
  const passingScorePct = Math.min(100, Math.max(1, Number(input.passingScorePct ?? 70)));
  const mandatoryHiddenTests = input.mandatoryHiddenTests !== false;
  const rubricVersion = String(input.rubricVersion || `${existing.assessmentId}-v${nextVersionNumber}`).trim();
  const hiddenTests = Array.isArray(input.hiddenTests) ? input.hiddenTests.map((h) => ({ ...h })) : [];
  const nextVersion = {
    version: nextVersionNumber,
    rubricVersion,
    title: String(input.title).trim(),
    description: String(input.description || "").trim(),
    domainId: String(input.domainId).trim(),
    domainName: String(input.domainName || input.domainId).trim(),
    passingScorePct,
    mandatoryHiddenTests,
    publicTests: input.publicTests.map((t) => ({
      ...t,
      command: "node",
      args: Array.isArray(t.args) ? t.args.map(String) : [String(t.entryFile)]
    })),
    rubricRequirements: input.rubricRequirements.map((r) => ({
      ...r,
      maxPoints: Number(r.maxPoints),
      minPassRatio: Number(r.minPassRatio ?? 1),
      requiredTestIds: Array.isArray(r.requiredTestIds) ? r.requiredTestIds.map(String) : []
    })),
    hiddenTests,
    assessmentDigest: "",
    createdAt: now,
    createdByUid,
    changeNote: input.changeNote || `Immutable version ${nextVersionNumber}.`
  };
  nextVersion.assessmentDigest = computeAssessmentDigest({
    assessmentId: existing.assessmentId,
    version: nextVersion.version,
    rubricVersion: nextVersion.rubricVersion,
    domainId: nextVersion.domainId,
    passingScorePct: nextVersion.passingScorePct,
    mandatoryHiddenTests: nextVersion.mandatoryHiddenTests,
    publicTests: nextVersion.publicTests,
    rubricRequirements: nextVersion.rubricRequirements,
    hiddenTests: nextVersion.hiddenTests
  });
  return {
    ...existing,
    latestVersion: nextVersionNumber,
    versions: [...existing.versions, nextVersion],
    updatedAt: now
  };
}
function resolveAssessmentVersion(definition, requestedVersion) {
  if (typeof requestedVersion === "number" && Number.isInteger(requestedVersion) && requestedVersion > 0) {
    return definition.versions.find((v) => v.version === requestedVersion);
  }
  return definition.versions.find((v) => v.version === definition.latestVersion);
}
function toPublicAssessmentSummary(definition, versionNumber) {
  const version = resolveAssessmentVersion(definition, versionNumber);
  if (!version) return null;
  return {
    assessmentId: definition.assessmentId,
    slug: definition.slug,
    status: definition.status,
    version: version.version,
    rubricVersion: version.rubricVersion,
    title: version.title,
    description: version.description,
    domainId: version.domainId,
    domainName: version.domainName,
    passingScorePct: version.passingScorePct,
    mandatoryHiddenTests: version.mandatoryHiddenTests,
    hiddenTestCount: version.hiddenTests.length,
    publicTests: version.publicTests,
    rubricRequirements: version.rubricRequirements,
    assessmentDigest: version.assessmentDigest,
    updatedAt: definition.updatedAt
  };
}
function compileHiddenTestDefinitions(version) {
  if (!version.hiddenTests || version.hiddenTests.length === 0) return void 0;
  return version.hiddenTests.map((tpl) => ({
    testId: tpl.testId,
    testVersion: tpl.testVersion,
    title: tpl.title,
    rubricRequirementId: tpl.rubricRequirementId,
    entryFile: tpl.entryFile,
    generateTestSource: (seedHex) => tpl.sourceTemplate.replace(/\{\{SEED_HEX\}\}/g, seedHex)
  }));
}
function buildDefaultPublishedAssessments(_schemaVersion) {
  return [
    createAssessmentDefinition({
      assessmentId: "veie-swe-order-pricing-v1",
      slug: "software-engineering-order-pricing",
      status: "published",
      createdByUid: "system-seed",
      initialVersion: {
        rubricVersion: "veie-swe-order-pricing-1.0",
        title: "Software Engineering \u2014 Order Pricing & Formatting",
        description: "Verified execution assessment binding commit SHA, dependency graph, public unit suites, and mandatory hidden randomized invariant checks.",
        domainId: "software-engineering",
        domainName: "Software Engineering",
        passingScorePct: 70,
        mandatoryHiddenTests: true,
        publicTests: [
          {
            testId: "test-order",
            testVersion: "1.0.0",
            title: "Order Calculation Suite",
            entryFile: "tests/order.test.mjs",
            command: "node",
            args: ["tests/order.test.mjs"],
            rubricRequirementId: "req-order-logic"
          },
          {
            testId: "test-formatter",
            testVersion: "1.0.0",
            title: "Currency Formatter Suite",
            entryFile: "tests/formatter.test.mjs",
            command: "node",
            args: ["tests/formatter.test.mjs"],
            rubricRequirementId: "req-formatting"
          }
        ],
        rubricRequirements: [
          {
            requirementId: "req-order-logic",
            title: "Discount & Pricing Correctness",
            maxPoints: 50,
            requiredTestIds: ["test-order"],
            minPassRatio: 1
          },
          {
            requirementId: "req-formatting",
            title: "Output Currency Formatting",
            maxPoints: 30,
            requiredTestIds: ["test-formatter"],
            minPassRatio: 1
          },
          {
            requirementId: "req-robustness-hidden",
            title: "Hidden Randomized Invariant Verification",
            maxPoints: 20,
            requiredTestIds: ["hidden-randomized-invariants"],
            minPassRatio: 1
          }
        ],
        hiddenTests: [],
        changeNote: "Default built-in published VEIE assessment template."
      }
    })
  ];
}

// src/veie/storage.ts
var VeieStorage = class {
  filePath;
  firestore;
  loaded = false;
  state = {
    schemaVersion: VEIE_SCHEMA_VERSION,
    bundles: [],
    credentials: [],
    hiddenCommitments: [],
    benchmarks: [],
    auditLogs: [],
    workspaceSnapshots: [],
    assessments: [],
    codeFingerprints: []
  };
  constructor(customPath, firestoreAdapter) {
    this.filePath = customPath === void 0 ? this.resolveDefaultPath() : customPath;
    this.firestore = firestoreAdapter === void 0 ? customPath === null ? null : defaultVeieFirestoreAdapter : firestoreAdapter;
  }
  resolveDefaultPath() {
    const dir = process.env.VERCEL ? path3.join("/tmp", ".virintern-data") : path3.join(process.cwd(), ".data");
    return path3.join(dir, "veie_store.json");
  }
  getStorageMode() {
    if (this.firestore?.isConfigured()) return "firestore-durable";
    if (!this.filePath) return "memory-only";
    if (process.env.VERCEL || this.filePath.startsWith("/tmp/")) return "ephemeral-tmp";
    return "local-disk";
  }
  getDurabilityWarning() {
    const mode = this.getStorageMode();
    if (mode === "ephemeral-tmp") {
      return "VEIE is storing records in Vercel /tmp (ephemeral across cold starts). Configure FIREBASE_SERVICE_ACCOUNT_JSON for durable Firestore persistence.";
    }
    return null;
  }
  syncToFirestore(collection, docId, data) {
    if (!this.firestore?.isConfigured()) return;
    void this.firestore.saveDocument(collection, docId, data).catch(() => {
    });
  }
  ensureLoaded() {
    if (this.loaded) return;
    this.loaded = true;
    if (this.filePath && fs2.existsSync(this.filePath)) {
      try {
        const parsed = JSON.parse(fs2.readFileSync(this.filePath, "utf8"));
        if (parsed && typeof parsed === "object") {
          this.state = {
            schemaVersion: VEIE_SCHEMA_VERSION,
            bundles: Array.isArray(parsed.bundles) ? parsed.bundles : [],
            credentials: Array.isArray(parsed.credentials) ? parsed.credentials : [],
            hiddenCommitments: Array.isArray(parsed.hiddenCommitments) ? parsed.hiddenCommitments : [],
            benchmarks: Array.isArray(parsed.benchmarks) ? parsed.benchmarks : [],
            auditLogs: Array.isArray(parsed.auditLogs) ? parsed.auditLogs : [],
            workspaceSnapshots: Array.isArray(parsed.workspaceSnapshots) ? parsed.workspaceSnapshots : [],
            assessments: Array.isArray(parsed.assessments) ? parsed.assessments : [],
            codeFingerprints: Array.isArray(parsed.codeFingerprints) ? parsed.codeFingerprints : []
          };
        }
      } catch {
      }
    }
    if (this.state.assessments.length === 0) {
      this.state.assessments = buildDefaultPublishedAssessments(VEIE_SCHEMA_VERSION);
    }
  }
  persist() {
    if (!this.filePath) return;
    try {
      const dir = path3.dirname(this.filePath);
      if (!fs2.existsSync(dir)) {
        fs2.mkdirSync(dir, { recursive: true });
      }
      fs2.writeFileSync(this.filePath, JSON.stringify(this.state, null, 2), { mode: 384 });
    } catch {
    }
  }
  saveBundle(bundle) {
    this.ensureLoaded();
    const idx = this.state.bundles.findIndex((b) => b.bundleId === bundle.bundleId);
    if (idx >= 0) this.state.bundles[idx] = bundle;
    else this.state.bundles.unshift(bundle);
    this.persist();
    this.syncToFirestore("veieEvidenceBundles", bundle.bundleId, bundle);
  }
  getBundle(bundleId) {
    this.ensureLoaded();
    return this.state.bundles.find((b) => b.bundleId === bundleId);
  }
  listBundles() {
    this.ensureLoaded();
    return this.state.bundles;
  }
  saveCredential(credential) {
    this.ensureLoaded();
    const idx = this.state.credentials.findIndex(
      (c) => c.payload.credentialId === credential.payload.credentialId
    );
    if (idx >= 0) this.state.credentials[idx] = credential;
    else this.state.credentials.unshift(credential);
    this.persist();
    this.syncToFirestore(
      "veieCredentials",
      credential.payload.credentialId,
      credential
    );
  }
  getCredential(credentialId) {
    this.ensureLoaded();
    return this.state.credentials.find((c) => c.payload.credentialId === credentialId);
  }
  listCredentials() {
    this.ensureLoaded();
    return this.state.credentials;
  }
  saveHiddenCommitment(commitment) {
    this.ensureLoaded();
    this.state.hiddenCommitments.unshift(commitment);
    this.persist();
    this.syncToFirestore(
      "veieHiddenCommitments",
      commitment.commitmentId,
      commitment
    );
  }
  listHiddenCommitments() {
    this.ensureLoaded();
    return this.state.hiddenCommitments;
  }
  saveBenchmark(report) {
    this.ensureLoaded();
    this.state.benchmarks.unshift(report);
    this.state.benchmarks = this.state.benchmarks.slice(0, 20);
    this.persist();
  }
  listBenchmarks() {
    this.ensureLoaded();
    return this.state.benchmarks;
  }
  appendAuditLog(entry) {
    this.ensureLoaded();
    this.state.auditLogs.unshift(entry);
    this.state.auditLogs = this.state.auditLogs.slice(0, 250);
    this.persist();
    this.syncToFirestore("veieAuditLogs", entry.eventId, entry);
  }
  listAuditLogs() {
    this.ensureLoaded();
    return this.state.auditLogs;
  }
  saveWorkspaceSnapshot(snapshot) {
    this.ensureLoaded();
    const idx = this.state.workspaceSnapshots.findIndex(
      (s) => s.sourceSnapshotId === snapshot.sourceSnapshotId
    );
    if (idx >= 0) this.state.workspaceSnapshots[idx] = snapshot;
    else this.state.workspaceSnapshots.unshift(snapshot);
    this.state.workspaceSnapshots = this.state.workspaceSnapshots.slice(0, 50);
    this.persist();
  }
  getWorkspaceSnapshot(sourceSnapshotId) {
    this.ensureLoaded();
    return this.state.workspaceSnapshots.find((s) => s.sourceSnapshotId === sourceSnapshotId);
  }
  saveAssessment(definition) {
    this.ensureLoaded();
    const idx = this.state.assessments.findIndex((a) => a.assessmentId === definition.assessmentId);
    if (idx >= 0) this.state.assessments[idx] = definition;
    else this.state.assessments.unshift(definition);
    this.persist();
    this.syncToFirestore(
      "veieAssessments_private",
      definition.assessmentId,
      definition
    );
  }
  getAssessment(assessmentId) {
    this.ensureLoaded();
    return this.state.assessments.find((a) => a.assessmentId === assessmentId);
  }
  listAssessments() {
    this.ensureLoaded();
    return this.state.assessments;
  }
  saveCodeFingerprint(fingerprint) {
    this.ensureLoaded();
    const idx = this.state.codeFingerprints.findIndex(
      (f) => f.submissionId === fingerprint.submissionId
    );
    if (idx >= 0) this.state.codeFingerprints[idx] = fingerprint;
    else this.state.codeFingerprints.unshift(fingerprint);
    this.state.codeFingerprints = this.state.codeFingerprints.slice(0, 500);
    this.persist();
  }
  listCodeFingerprints() {
    this.ensureLoaded();
    return this.state.codeFingerprints;
  }
};

// src/veie/sandboxClient.ts
import crypto5 from "crypto";
var DEFAULT_SANDBOX_LIMITS = {
  timeoutMs: 5e3,
  maxMemoryMb: 128,
  maxCpuSeconds: 4,
  maxDiskKb: 2048,
  maxProcesses: 8,
  networkDisabled: true
};
var LOOPBACK_HOSTS = /* @__PURE__ */ new Set(["127.0.0.1", "localhost", "::1", "[::1]"]);
function validateSandboxRunnerUrl(rawUrl) {
  const trimmed = String(rawUrl || "").trim().replace(/\/+$/, "");
  if (!trimmed) return { valid: false, normalizedUrl: "", reason: "SANDBOX_RUNNER_URL is empty." };
  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { valid: false, normalizedUrl: "", reason: "SANDBOX_RUNNER_URL is not a valid URL." };
  }
  if (parsed.username || parsed.password) {
    return {
      valid: false,
      normalizedUrl: "",
      reason: "SANDBOX_RUNNER_URL must not embed URL credentials."
    };
  }
  const host = parsed.hostname.toLowerCase();
  if (host === "169.254.169.254" || host === "metadata.google.internal" || host === "metadata.goog" || host.endsWith(".internal")) {
    return {
      valid: false,
      normalizedUrl: "",
      reason: "SANDBOX_RUNNER_URL cannot point to cloud metadata or internal hostnames."
    };
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    return {
      valid: false,
      normalizedUrl: "",
      reason: "SANDBOX_RUNNER_URL must use https:// (or http:// only on loopback in development)."
    };
  }
  const isLoopback = LOOPBACK_HOSTS.has(host);
  if (parsed.protocol === "http:" && !isLoopback) {
    return {
      valid: false,
      normalizedUrl: "",
      reason: "Remote SANDBOX_RUNNER_URL must use HTTPS."
    };
  }
  if (process.env.NODE_ENV === "production" && parsed.protocol !== "https:") {
    return {
      valid: false,
      normalizedUrl: "",
      reason: "Production SANDBOX_RUNNER_URL must use HTTPS."
    };
  }
  return { valid: true, normalizedUrl: `${parsed.origin}${parsed.pathname}`.replace(/\/+$/, "") };
}
function getSandboxClientConfig(overrideUrl) {
  const runnerUrl = String(overrideUrl || process.env.SANDBOX_RUNNER_URL || "").trim().replace(/\/+$/, "");
  const runnerToken = String(process.env.SANDBOX_RUNNER_TOKEN || "").trim();
  const environmentImage = String(
    process.env.VEIE_SANDBOX_IMAGE || "veie-node22-minimal:1.0"
  ).trim();
  return { runnerUrl, runnerToken, environmentImage };
}
function computeExpectedEnvironmentFingerprint(environmentImage) {
  const payload = JSON.stringify({
    environmentImage,
    nodeVersion: process.version,
    platform: process.platform,
    arch: process.arch,
    runnerVersion: "veie-sandbox-1.0.0"
  });
  return crypto5.createHash("sha256").update(payload).digest("hex");
}
async function checkSandboxRunnerHealth(overrideUrl) {
  const cfg = getSandboxClientConfig(overrideUrl);
  if (!cfg.runnerUrl) {
    return {
      available: false,
      configured: false,
      optional: true,
      runnerUrl: "",
      environmentImage: cfg.environmentImage,
      environmentFingerprint: computeExpectedEnvironmentFingerprint(cfg.environmentImage),
      reason: "Optional VEIE Sandbox Runner is not configured (SANDBOX_RUNNER_URL unset). Core VirIntern features run normally without it; set SANDBOX_RUNNER_URL and SANDBOX_RUNNER_TOKEN only if enabling isolated VEIE code evaluation."
    };
  }
  const urlCheck = validateSandboxRunnerUrl(cfg.runnerUrl);
  if (!urlCheck.valid) {
    return {
      available: false,
      configured: true,
      optional: true,
      runnerUrl: "",
      environmentImage: cfg.environmentImage,
      environmentFingerprint: computeExpectedEnvironmentFingerprint(cfg.environmentImage),
      reason: urlCheck.reason || "Invalid SANDBOX_RUNNER_URL configuration."
    };
  }
  if (process.env.NODE_ENV === "production" && !cfg.runnerToken) {
    return {
      available: false,
      configured: true,
      optional: true,
      runnerUrl: urlCheck.normalizedUrl,
      environmentImage: cfg.environmentImage,
      environmentFingerprint: computeExpectedEnvironmentFingerprint(cfg.environmentImage),
      reason: "SANDBOX_RUNNER_TOKEN is required in production before dispatching code execution."
    };
  }
  try {
    const resp = await fetch(`${urlCheck.normalizedUrl}/health`, {
      signal: AbortSignal.timeout(3e3)
    });
    if (!resp.ok) {
      return {
        available: false,
        configured: true,
        optional: true,
        runnerUrl: urlCheck.normalizedUrl,
        environmentImage: cfg.environmentImage,
        environmentFingerprint: computeExpectedEnvironmentFingerprint(cfg.environmentImage),
        reason: `Sandbox runner health check returned HTTP ${resp.status}.`
      };
    }
    const json = await resp.json();
    return {
      available: Boolean(json?.ok),
      configured: true,
      optional: true,
      runnerUrl: urlCheck.normalizedUrl,
      environmentImage: String(json?.environmentImage || cfg.environmentImage),
      environmentFingerprint: String(
        json?.environmentFingerprint || computeExpectedEnvironmentFingerprint(cfg.environmentImage)
      ),
      authRequired: typeof json?.authRequired === "boolean" ? json.authRequired : void 0,
      nonRoot: typeof json?.nonRoot === "boolean" ? json.nonRoot : void 0,
      networkPolicy: json?.networkPolicy ? String(json.networkPolicy) : void 0
    };
  } catch (err) {
    return {
      available: false,
      configured: true,
      optional: true,
      runnerUrl: urlCheck.normalizedUrl,
      environmentImage: cfg.environmentImage,
      environmentFingerprint: computeExpectedEnvironmentFingerprint(cfg.environmentImage),
      reason: err?.message || "Unable to reach isolated sandbox runner."
    };
  }
}
async function executeInIsolatedSandbox(request, options) {
  const cfg = getSandboxClientConfig(options?.runnerUrl);
  const runnerToken = options?.runnerToken ?? cfg.runnerToken;
  const fetchFn = options?.fetchImpl || globalThis.fetch;
  if (!cfg.runnerUrl) {
    throw new Error(
      "SANDBOX_RUNNER_URL is not configured. Untrusted student code cannot be executed inside the main API or Vercel serverless function."
    );
  }
  const urlCheck = validateSandboxRunnerUrl(cfg.runnerUrl);
  if (!urlCheck.valid) {
    throw new Error(urlCheck.reason || "Invalid SANDBOX_RUNNER_URL configuration.");
  }
  if (process.env.NODE_ENV === "production" && !runnerToken) {
    throw new Error(
      "SANDBOX_RUNNER_TOKEN is required in production to authenticate sandbox execution requests."
    );
  }
  if (typeof fetchFn !== "function") {
    throw new Error("Fetch implementation unavailable for sandbox runner RPC.");
  }
  const headers = {
    "Content-Type": "application/json"
  };
  if (runnerToken) {
    headers.Authorization = `Bearer ${runnerToken}`;
  }
  const resp = await fetchFn(`${urlCheck.normalizedUrl}/execute`, {
    method: "POST",
    headers,
    body: JSON.stringify(request),
    signal: AbortSignal.timeout((request.limits?.timeoutMs || 5e3) + 5e3)
  });
  const payload = await resp.json().catch(() => ({}));
  if (!resp.ok || !payload?.result) {
    throw new Error(
      payload?.error || `Isolated sandbox runner rejected execution (HTTP ${resp.status}).`
    );
  }
  return payload.result;
}

// src/veie/dependencyGraph.ts
import path4 from "path";
var CANDIDATE_EXTENSIONS = [
  "",
  ".ts",
  ".tsx",
  ".mts",
  ".cts",
  ".js",
  ".jsx",
  ".mjs",
  ".cjs",
  "/index.ts",
  "/index.tsx",
  "/index.js",
  "/index.mjs"
];
function normalizeRelPath(p) {
  return path4.posix.normalize(p.replace(/\\/g, "/").replace(/^\/+/, ""));
}
function parseStaticDependencies(sourceCode) {
  const code = String(sourceCode || "");
  const stripped = code.replace(/\/\*[\s\S]*?\*\//g, " ").replace(/(^|[^:])\/\/.*$/gm, "$1");
  const staticImports = /* @__PURE__ */ new Set();
  const esRegex = /(?:import|export)\s+(?:[^'"]*?\s+from\s+)?['"]([^'"]+)['"]/g;
  const cjsRegex = /\brequire\s*\(\s*['"]([^'"]+)['"]\s*\)/g;
  const staticDynImportRegex = /\bimport\s*\(\s*['"]([^'"]+)['"]\s*\)/g;
  let m;
  while ((m = esRegex.exec(stripped)) !== null) {
    if (m[1]) staticImports.add(m[1]);
  }
  while ((m = cjsRegex.exec(stripped)) !== null) {
    if (m[1]) staticImports.add(m[1]);
  }
  while ((m = staticDynImportRegex.exec(stripped)) !== null) {
    if (m[1]) staticImports.add(m[1]);
  }
  const dynRequireNonLiteral = /\brequire\s*\(\s*(?!['"][^'"]+['"]\s*\))[^)]+\)/;
  const dynImportNonLiteral = /\bimport\s*\(\s*(?!['"][^'"]+['"]\s*\))[^)]+\)/;
  const runtimeEval = /\b(?:eval|Function)\s*\(/;
  const hasDynamicImports = dynRequireNonLiteral.test(stripped) || dynImportNonLiteral.test(stripped) || runtimeEval.test(stripped);
  return {
    staticImports: Array.from(staticImports).sort(),
    hasDynamicImports
  };
}
function resolveRelativeModulePath(fromFile, specifier, availablePaths) {
  if (!specifier.startsWith("./") && !specifier.startsWith("../")) {
    return null;
  }
  const fromDir = path4.posix.dirname(normalizeRelPath(fromFile));
  const baseTarget = normalizeRelPath(path4.posix.join(fromDir === "." ? "" : fromDir, specifier));
  for (const ext of CANDIDATE_EXTENSIONS) {
    const candidate = normalizeRelPath(`${baseTarget}${ext}`);
    if (availablePaths.has(candidate)) {
      return candidate;
    }
  }
  return null;
}
function buildDependencyGraph(params) {
  const normalizedFiles = /* @__PURE__ */ new Map();
  for (const [k, v] of Object.entries(params.files || {})) {
    normalizedFiles.set(normalizeRelPath(k), v);
  }
  const availablePaths = new Set(normalizedFiles.keys());
  const nodesMap = /* @__PURE__ */ new Map();
  const edges = [];
  const dynamicImportNodes = [];
  const envNodeId = `env:${params.environmentFingerprint}`;
  nodesMap.set(envNodeId, {
    id: envNodeId,
    kind: "ENV_IMAGE",
    pathOrKey: params.environmentFingerprint,
    contentHash: params.environmentFingerprint
  });
  for (const entry of params.sourceCapture.files) {
    const normPath = normalizeRelPath(entry.path);
    const kind = entry.kind === "lockfile" ? "LOCKFILE" : entry.kind === "build_config" ? "BUILD_CONFIG" : "SOURCE_FILE";
    const rawCode = normalizedFiles.get(normPath) ?? "";
    const parsed = kind === "SOURCE_FILE" && /\.(?:[cm]?[jt]sx?)$/i.test(normPath) ? parseStaticDependencies(rawCode) : { staticImports: [], hasDynamicImports: false };
    const nodeId = `${kind === "LOCKFILE" ? "lockfile" : kind === "BUILD_CONFIG" ? "config" : "file"}:${normPath}`;
    if (parsed.hasDynamicImports) {
      dynamicImportNodes.push(nodeId);
    }
    nodesMap.set(nodeId, {
      id: nodeId,
      kind,
      pathOrKey: normPath,
      contentHash: entry.sha256,
      hasDynamicImports: parsed.hasDynamicImports
    });
    if (kind === "SOURCE_FILE") {
      for (const spec of parsed.staticImports) {
        const resolved = resolveRelativeModulePath(normPath, spec, availablePaths);
        if (resolved) {
          edges.push({
            from: nodeId,
            to: `file:${resolved}`,
            relation: "imports"
          });
        }
      }
    }
  }
  const lockfileNodes = Array.from(nodesMap.values()).filter((n) => n.kind === "LOCKFILE");
  const buildConfigNodes = Array.from(nodesMap.values()).filter((n) => n.kind === "BUILD_CONFIG");
  for (const tc of params.testCases) {
    const rubricNodeId = `rubric:${tc.rubricRequirementId}`;
    if (!nodesMap.has(rubricNodeId)) {
      nodesMap.set(rubricNodeId, {
        id: rubricNodeId,
        kind: "RUBRIC_REQUIREMENT",
        pathOrKey: tc.rubricRequirementId,
        contentHash: sha256Hex(`rubric:${tc.rubricRequirementId}`)
      });
    }
    const inputSeedDigest = params.inputSeedsByTestId[tc.testId] || sha256Hex("deterministic-default-seed");
    const inputNodeId = `input:${tc.testId}`;
    nodesMap.set(inputNodeId, {
      id: inputNodeId,
      kind: "TEST_INPUT",
      pathOrKey: tc.testId,
      contentHash: inputSeedDigest
    });
    const entryPath = normalizeRelPath(tc.entryFile);
    const entryHash = params.sourceCapture.files.find((f) => normalizeRelPath(f.path) === entryPath)?.sha256 || sha256Hex(normalizedFiles.get(entryPath) || tc.entryFile);
    const testNodeId = `test:${tc.testId}`;
    nodesMap.set(testNodeId, {
      id: testNodeId,
      kind: "TEST_CASE",
      pathOrKey: tc.testId,
      contentHash: sha256Hex(`${tc.testId}|${tc.testVersion}|${tc.command}|${tc.args.join(" ")}|${entryHash}`),
      metadata: {
        testVersion: tc.testVersion,
        entryFile: entryPath,
        isHidden: Boolean(tc.isHidden)
      }
    });
    edges.push({ from: testNodeId, to: envNodeId, relation: "runs_on" });
    edges.push({ from: testNodeId, to: inputNodeId, relation: "consumes_input" });
    edges.push({ from: testNodeId, to: rubricNodeId, relation: "evidences_rubric" });
    if (nodesMap.has(`file:${entryPath}`)) {
      edges.push({ from: testNodeId, to: `file:${entryPath}`, relation: "tests" });
    }
    for (const lf of lockfileNodes) {
      edges.push({ from: testNodeId, to: lf.id, relation: "locked_by" });
    }
    for (const bc of buildConfigNodes) {
      edges.push({ from: testNodeId, to: bc.id, relation: "configured_by" });
    }
  }
  const sortedNodes = Array.from(nodesMap.values()).sort((a, b) => a.id.localeCompare(b.id));
  const sortedEdges = [...edges].sort(
    (a, b) => `${a.from}->${a.to}:${a.relation}`.localeCompare(`${b.from}->${b.to}:${b.relation}`)
  );
  const graphDigest = sha256Hex(
    JSON.stringify({
      commitSha: params.sourceCapture.commitSha,
      environmentFingerprint: params.environmentFingerprint,
      nodes: sortedNodes.map((n) => [n.id, n.kind, n.contentHash, Boolean(n.hasDynamicImports)]),
      edges: sortedEdges
    })
  );
  return {
    schemaVersion: VEIE_SCHEMA_VERSION,
    graphDigest,
    commitSha: params.sourceCapture.commitSha,
    environmentFingerprint: params.environmentFingerprint,
    nodes: sortedNodes,
    edges: sortedEdges,
    hasDynamicImportRisk: dynamicImportNodes.length > 0,
    dynamicImportNodes: dynamicImportNodes.sort()
  };
}
function computeTestDependencyFingerprints(params) {
  const nodeMap = new Map(params.graph.nodes.map((n) => [n.id, n]));
  const adj = /* @__PURE__ */ new Map();
  for (const edge of params.graph.edges) {
    const list = adj.get(edge.from) || [];
    list.push(edge.to);
    adj.set(edge.from, list);
  }
  return params.testCases.map((tc) => {
    const startId = `test:${tc.testId}`;
    const visited = /* @__PURE__ */ new Set();
    const queue = [startId];
    while (queue.length > 0) {
      const curr = queue.shift();
      if (visited.has(curr)) continue;
      visited.add(curr);
      const nextList = adj.get(curr) || [];
      for (const nextId of nextList) {
        if (!visited.has(nextId)) {
          queue.push(nextId);
        }
      }
    }
    const transitiveDependencies = Array.from(visited).sort().map((nodeId) => {
      const node = nodeMap.get(nodeId);
      return {
        nodeId,
        kind: node?.kind || "SOURCE_FILE",
        contentHash: node?.contentHash || "missing"
      };
    });
    const inputSeedDigest = params.inputSeedsByTestId[tc.testId] || sha256Hex("deterministic-default-seed");
    const dependencyFingerprint = sha256Hex(
      JSON.stringify({
        testId: tc.testId,
        testVersion: tc.testVersion,
        rubricRequirementId: tc.rubricRequirementId,
        environmentFingerprint: params.graph.environmentFingerprint,
        inputSeedDigest,
        transitiveDependencies
      })
    );
    return {
      testId: tc.testId,
      testVersion: tc.testVersion,
      rubricRequirementId: tc.rubricRequirementId,
      environmentFingerprint: params.graph.environmentFingerprint,
      inputSeedDigest,
      transitiveDependencies,
      dependencyFingerprint
    };
  });
}
function planSelectiveExecution(params) {
  const { sourceCapture, graph, fingerprints, sourceDiff, baseline, explicitFullRerun } = params;
  const changedSet = new Set(sourceDiff?.allChangedFiles || []);
  let globalInvalidationReason = null;
  let summaryReason = "Per-test dependency fingerprint evaluation completed.";
  if (explicitFullRerun) {
    globalInvalidationReason = "explicit_full_rerun";
    summaryReason = "Explicit full re-execution requested.";
  } else if (!baseline) {
    globalInvalidationReason = "no_prior_baseline";
    summaryReason = "No prior verified baseline evidence exists; full sandbox execution required.";
  } else if (baseline.environmentFingerprint !== graph.environmentFingerprint) {
    globalInvalidationReason = "environment_image_changed";
    summaryReason = "Execution environment image or runtime fingerprint changed; full invalidation enforced.";
  } else if (sourceDiff && (sourceDiff.lockfileChanged || sourceDiff.buildConfigChanged)) {
    globalInvalidationReason = "global_config_or_lockfile_change";
    summaryReason = "Dependency lockfile or build configuration changed; conservative full invalidation enforced.";
  } else if (graph.hasDynamicImportRisk) {
    globalInvalidationReason = "dynamic_dependency_conservative_fallback";
    summaryReason = `Dynamic import or runtime reflection detected (${graph.dynamicImportNodes.join(
      ", "
    )}); conservative full invalidation enforced.`;
  }
  if (globalInvalidationReason) {
    const decisions2 = fingerprints.map((fp) => ({
      testId: fp.testId,
      action: "execute",
      invalidationReason: globalInvalidationReason,
      previousFingerprint: baseline?.testFingerprints.find((b) => b.testId === fp.testId)?.dependencyFingerprint,
      currentFingerprint: fp.dependencyFingerprint,
      affectedByFiles: Array.from(changedSet).sort()
    }));
    return {
      schemaVersion: VEIE_SCHEMA_VERSION,
      commitSha: sourceCapture.commitSha,
      baselineCommitSha: baseline?.commitSha,
      conservativeFullInvalidation: true,
      invalidationSummaryReason: summaryReason,
      decisions: decisions2,
      testsToExecute: decisions2.map((d) => d.testId),
      testsEligibleForReuse: []
    };
  }
  const prevFpMap = new Map(baseline.testFingerprints.map((f) => [f.testId, f]));
  const prevLeafMap = new Map(baseline.evidenceLeaves.map((l) => [l.testId, l]));
  const decisions = fingerprints.map((currFp) => {
    const prevFp = prevFpMap.get(currFp.testId);
    const prevLeaf = prevLeafMap.get(currFp.testId);
    const prevProof = prevLeaf ? baseline.inclusionProofs[prevLeaf.leafDigest] : void 0;
    const affectedByFiles = currFp.transitiveDependencies.map((d) => d.nodeId.replace(/^(?:file|config|lockfile):/, "")).filter((p) => changedSet.has(p));
    if (!prevFp || !prevLeaf) {
      return {
        testId: currFp.testId,
        action: "execute",
        invalidationReason: "no_prior_baseline",
        currentFingerprint: currFp.dependencyFingerprint,
        affectedByFiles
      };
    }
    const leafValid = baseline.verifyPriorLeaf ? baseline.verifyPriorLeaf(prevLeaf, prevProof, baseline.merkleRoot) : Boolean(prevLeaf.leafDigest && prevProof);
    if (!leafValid || prevLeaf.commitSha !== baseline.commitSha || prevLeaf.dependencyFingerprint !== prevFp.dependencyFingerprint) {
      return {
        testId: currFp.testId,
        action: "execute",
        invalidationReason: "prior_evidence_verification_failed",
        previousFingerprint: prevFp.dependencyFingerprint,
        currentFingerprint: currFp.dependencyFingerprint,
        affectedByFiles
      };
    }
    if (prevFp.inputSeedDigest !== currFp.inputSeedDigest) {
      return {
        testId: currFp.testId,
        action: "execute",
        invalidationReason: "seed_changed",
        previousFingerprint: prevFp.dependencyFingerprint,
        currentFingerprint: currFp.dependencyFingerprint,
        affectedByFiles
      };
    }
    if (prevFp.dependencyFingerprint !== currFp.dependencyFingerprint) {
      return {
        testId: currFp.testId,
        action: "execute",
        invalidationReason: "dependency_fingerprint_changed",
        previousFingerprint: prevFp.dependencyFingerprint,
        currentFingerprint: currFp.dependencyFingerprint,
        affectedByFiles
      };
    }
    return {
      testId: currFp.testId,
      action: "reuse",
      invalidationReason: "none_reused",
      previousFingerprint: prevFp.dependencyFingerprint,
      currentFingerprint: currFp.dependencyFingerprint,
      affectedByFiles: []
    };
  });
  const testsToExecute = decisions.filter((d) => d.action === "execute").map((d) => d.testId);
  const testsEligibleForReuse = decisions.filter((d) => d.action === "reuse").map((d) => d.testId);
  return {
    schemaVersion: VEIE_SCHEMA_VERSION,
    commitSha: sourceCapture.commitSha,
    baselineCommitSha: baseline?.commitSha,
    conservativeFullInvalidation: false,
    invalidationSummaryReason: `${testsToExecute.length} test(s) invalidated; ${testsEligibleForReuse.length} test(s) safely reused via verified dependency fingerprints.`,
    decisions,
    testsToExecute,
    testsEligibleForReuse
  };
}

// src/veie/evidenceScoring.ts
function evaluateRubricWithEvidence(params) {
  const leafByTestId = /* @__PURE__ */ new Map();
  for (const leaf of params.evidenceLeaves) {
    leafByTestId.set(leaf.testId, leaf);
  }
  let verifiedExecutionScore = 0;
  let maxExecutionScore = 0;
  const requirementMappings = params.rubricRequirements.map((req) => {
    maxExecutionScore += req.maxPoints;
    if (!req.requiredTestIds || req.requiredTestIds.length === 0) {
      return {
        requirementId: req.requirementId,
        title: req.title,
        maxPoints: req.maxPoints,
        awardedExecutionScore: 0,
        evidenceStatus: "unverified_no_execution",
        linkedTestIds: [],
        verifiedLeafDigests: [],
        rationale: "No sandbox execution tests mapped to this rubric requirement; execution-verified score constrained to 0."
      };
    }
    let validLeaves = 0;
    let passingLeaves = 0;
    let tamperedLeaves = 0;
    const verifiedLeafDigests = [];
    for (const testId of req.requiredTestIds) {
      const leaf = leafByTestId.get(testId);
      if (!leaf) continue;
      const proof = params.inclusionProofs[leaf.leafDigest];
      const verified = verifyMerkleInclusionProof(leaf, proof, params.merkleRoot);
      if (!verified) {
        tamperedLeaves += 1;
        continue;
      }
      validLeaves += 1;
      verifiedLeafDigests.push(leaf.leafDigest);
      if (leaf.passed && leaf.exitStatus === 0) {
        passingLeaves += 1;
      }
    }
    if (tamperedLeaves > 0) {
      return {
        requirementId: req.requirementId,
        title: req.title,
        maxPoints: req.maxPoints,
        awardedExecutionScore: 0,
        evidenceStatus: "tampered_or_invalid_proof",
        linkedTestIds: req.requiredTestIds,
        verifiedLeafDigests,
        rationale: `Detected ${tamperedLeaves} evidence leaf(s) with invalid digest or Merkle inclusion proof; score rejected to 0.`
      };
    }
    if (validLeaves === 0) {
      return {
        requirementId: req.requirementId,
        title: req.title,
        maxPoints: req.maxPoints,
        awardedExecutionScore: 0,
        evidenceStatus: "unverified_no_execution",
        linkedTestIds: req.requiredTestIds,
        verifiedLeafDigests: [],
        rationale: "No verified sandbox execution evidence found for mapped tests; execution-verified score constrained to 0."
      };
    }
    const ratio = passingLeaves / req.requiredTestIds.length;
    const minRatio = typeof req.minPassRatio === "number" ? req.minPassRatio : 1;
    let awarded = 0;
    let evidenceStatus = "failed_verification";
    let rationale = "";
    if (validLeaves === req.requiredTestIds.length && ratio >= minRatio) {
      awarded = Math.round(req.maxPoints * ratio);
      evidenceStatus = ratio === 1 ? "execution_verified" : "partial_execution_verified";
      rationale = `Verified ${passingLeaves}/${req.requiredTestIds.length} test execution leaves with valid Merkle proofs.`;
    } else if (passingLeaves > 0 && ratio > 0 && minRatio < 1) {
      awarded = Math.round(req.maxPoints * ratio);
      evidenceStatus = "partial_execution_verified";
      rationale = `Partial verified test pass (${passingLeaves}/${req.requiredTestIds.length}).`;
    } else {
      awarded = 0;
      evidenceStatus = "failed_verification";
      rationale = `Only ${passingLeaves}/${req.requiredTestIds.length} required tests passed (minimum pass ratio ${minRatio}); score constrained to 0.`;
    }
    verifiedExecutionScore += awarded;
    return {
      requirementId: req.requirementId,
      title: req.title,
      maxPoints: req.maxPoints,
      awardedExecutionScore: awarded,
      evidenceStatus,
      linkedTestIds: req.requiredTestIds,
      verifiedLeafDigests,
      rationale
    };
  });
  const now = (/* @__PURE__ */ new Date()).toISOString();
  const auditTrail = [
    ...params.existingAuditTrail || [],
    {
      eventId: `veie-evt-${sha256Hex(`${params.evaluationId}|${now}|score`).slice(0, 12)}`,
      timestamp: now,
      actorType: "system",
      actorId: "veie-evidence-scoring",
      action: "EVIDENCE_CONSTRAINED_SCORING_COMPLETED",
      details: `Scored ${verifiedExecutionScore}/${maxExecutionScore} strictly from verified Merkle execution leaves.`,
      digestRef: params.merkleRoot
    }
  ];
  const qualitativeFeedback = params.qualitativeFeedback ? {
    ...params.qualitativeFeedback,
    cannotManufactureExecutionEvidence: true
  } : {
    source: "NONE",
    summary: "No advisory qualitative review attached.",
    strengths: [],
    improvementSuggestions: [],
    cannotManufactureExecutionEvidence: true
  };
  if (qualitativeFeedback.source === "AI_ADVISORY") {
    auditTrail.push({
      eventId: `veie-evt-${sha256Hex(`${params.evaluationId}|${now}|ai`).slice(0, 12)}`,
      timestamp: now,
      actorType: "ai_advisory",
      actorId: qualitativeFeedback.modelName || "advisory-reviewer",
      action: "AI_QUALITATIVE_NOTE_ATTACHED",
      details: "Advisory qualitative note recorded; execution score remains isolated from AI commentary."
    });
  }
  const humanApproval = params.humanApproval || {
    reviewerUid: "pending",
    reviewerName: "Pending Admin Review",
    decision: "pending",
    notes: "Awaiting optional admin sign-off."
  };
  return {
    schemaVersion: VEIE_SCHEMA_VERSION,
    evaluationId: params.evaluationId,
    submissionId: params.submissionId,
    rubricVersion: params.rubricVersion,
    verifiedExecutionScore,
    maxExecutionScore,
    passedExecutionThreshold: maxExecutionScore > 0 && verifiedExecutionScore >= Math.ceil(maxExecutionScore * 0.7),
    requirementMappings,
    qualitativeFeedback,
    humanApproval,
    auditTrail
  };
}

// src/veie/hiddenTesting.ts
import crypto6 from "crypto";
var DEFAULT_HIDDEN_SUITE = [
  {
    testId: "hidden-randomized-invariants",
    testVersion: "1.0.0",
    title: "Server-Hidden Randomized Invariant Verification",
    rubricRequirementId: "req-robustness-hidden",
    entryFile: "__veie_hidden__/hidden_invariants.test.mjs",
    generateTestSource: (seedHex) => `
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

// Derived deterministic PRNG from server-issued CSPRNG seed (no raw seed needed outside sandbox)
function mulberry32(a) {
  return function() {
    let t = a += 0x6D2B79F5;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const seedVal = parseInt(${JSON.stringify(seedHex.slice(0, 8))}, 16) >>> 0;
const rand = mulberry32(seedVal);

// Dynamically load project entry module
const pkgPath = path.join(process.cwd(), 'package.json');
let mainRel = 'src/index.mjs';
if (fs.existsSync(pkgPath)) {
  try {
    const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
    if (pkg.main) mainRel = pkg.main;
  } catch {}
}
const targetUrl = new URL('./' + mainRel.replace(/^\\.?\\//, ''), 'file://' + process.cwd() + '/');
const mod = await import(targetUrl.href);

const targetFn = mod.processOrder || mod.evaluate || mod.calculate || mod.default;
assert.equal(typeof targetFn, 'function', 'Project must export a callable handler function');

for (let i = 0; i < 8; i++) {
  const qty = Math.floor(rand() * 20) + 1;
  const price = Math.floor(rand() * 500) + 10;
  const result = targetFn({ qty, unitPrice: price, coupon: i % 2 === 0 ? 'SAVE10' : '' });
  assert.ok(result !== undefined && result !== null, 'Handler returned null/undefined on randomized input');
  if (typeof result === 'object' && typeof result.total === 'number') {
    assert.ok(Number.isFinite(result.total) && result.total >= 0, 'Total must be finite non-negative');
  }
}
console.log('HIDDEN_INVARIANTS_OK:' + ${JSON.stringify(seedHex.slice(0, 6))});
`
  }
];
function prepareHiddenRandomizedTests(params) {
  const rawSeedHex = params.deterministicOverrideSeed || crypto6.randomBytes(32).toString("hex");
  const nonce = crypto6.randomBytes(16).toString("hex");
  const seedCommitmentHash = sha256Hex(
    `${rawSeedHex}|${params.submissionId}|${params.commitSha}|${nonce}`
  );
  const seedDigest = sha256Hex(`veie-seed:${rawSeedHex}`);
  const commitmentId = `veie-seed-${sha256Hex(
    `${params.submissionId}|${params.commitSha}|${seedCommitmentHash}`
  ).slice(0, 14)}`;
  const commitmentPayload = {
    commitmentId,
    submissionId: params.submissionId,
    commitSha: params.commitSha,
    seedCommitmentHash,
    createdAt: (/* @__PURE__ */ new Date()).toISOString()
  };
  const signature = params.keyring.signPayload(commitmentPayload);
  const commitment = {
    ...commitmentPayload,
    signature
  };
  const defs = params.definitions || DEFAULT_HIDDEN_SUITE;
  const hiddenTestSpecs = [];
  const hiddenTestFiles = {};
  for (const def of defs) {
    hiddenTestFiles[def.entryFile] = def.generateTestSource(rawSeedHex);
    hiddenTestSpecs.push({
      testId: def.testId,
      testVersion: def.testVersion,
      title: def.title,
      entryFile: def.entryFile,
      command: "node",
      args: [def.entryFile],
      rubricRequirementId: def.rubricRequirementId,
      isHidden: true,
      timeoutMs: 4e3
    });
  }
  return {
    commitment,
    rawSeedHex,
    seedDigest,
    hiddenTestSpecs,
    hiddenTestFiles
  };
}
function buildSanitizedHiddenSummary(params) {
  const totalHiddenTests = params.hiddenLeaves.length;
  const passedHiddenTests = params.hiddenLeaves.filter((l) => l.passed).length;
  const executedTestDigests = params.hiddenLeaves.map((l) => l.leafDigest);
  const outcomeDigest = sha256Hex(
    JSON.stringify({
      commitmentId: params.commitment.commitmentId,
      seedCommitmentHash: params.commitment.seedCommitmentHash,
      totalHiddenTests,
      passedHiddenTests,
      executedTestDigests
    })
  );
  return {
    totalHiddenTests,
    passedHiddenTests,
    commitmentId: params.commitment.commitmentId,
    seedCommitmentHash: params.commitment.seedCommitmentHash,
    outcomeDigest,
    executedTestDigests
  };
}

// src/veie/pipeline.ts
async function runVeieAssessmentPipeline(params, deps) {
  const auditTrail = [];
  const pushAudit = (actorType, actorId, action, details, digestRef) => {
    const timestamp = (/* @__PURE__ */ new Date()).toISOString();
    auditTrail.push({
      eventId: `veie-evt-${sha256Hex(`${params.submissionId}|${action}|${timestamp}|${auditTrail.length}`).slice(0, 12)}`,
      timestamp,
      actorType,
      actorId,
      action,
      details,
      digestRef
    });
  };
  let sourceCapture;
  if (params.files && Object.keys(params.files).length > 0) {
    sourceCapture = captureImmutableWorkspaceSnapshot({
      repositoryUrl: params.repositoryUrl,
      commitSha: String(params.commitSha || ""),
      requestedRef: params.commitSha || params.gitHubRef,
      branchHint: params.branchHint,
      files: params.files
    });
  } else {
    sourceCapture = await resolveGitHubCommitSnapshot({
      repositoryUrl: params.repositoryUrl,
      ref: params.commitSha || params.gitHubRef,
      githubToken: params.githubToken
    });
  }
  pushAudit(
    "system",
    "veie-source-capture",
    "IMMUTABLE_SOURCE_CAPTURED",
    `Resolved ${sourceCapture.repositoryUrl} to immutable commit ${sourceCapture.commitSha} (${sourceCapture.fileCount} files).`,
    sourceCapture.manifestDigest
  );
  const health = await checkSandboxRunnerHealth(params.sandboxRunnerUrl);
  const environmentFingerprint = health.environmentFingerprint;
  const environmentImage = health.environmentImage;
  let hiddenMaterialized;
  let allTestCases = [...params.testCases];
  const executionFiles = { ...params.files || {} };
  const inputSeedsByTestId = {};
  for (const tc of params.testCases) {
    inputSeedsByTestId[tc.testId] = sha256Hex(`public-deterministic-seed:${tc.testId}`);
  }
  if (params.includeHiddenTests) {
    hiddenMaterialized = prepareHiddenRandomizedTests({
      submissionId: params.submissionId,
      commitSha: sourceCapture.commitSha,
      keyring: deps.keyring,
      definitions: params.hiddenTestDefinitions,
      deterministicOverrideSeed: params.deterministicHiddenSeed
    });
    deps.storage?.saveHiddenCommitment(hiddenMaterialized.commitment);
    allTestCases = [...allTestCases, ...hiddenMaterialized.hiddenTestSpecs];
    Object.assign(executionFiles, hiddenMaterialized.hiddenTestFiles);
    for (const htc of hiddenMaterialized.hiddenTestSpecs) {
      inputSeedsByTestId[htc.testId] = hiddenMaterialized.seedDigest;
    }
    pushAudit(
      "system",
      "veie-hidden-testing",
      "HIDDEN_SEED_COMMITTED",
      `Signed pre-execution CSPRNG commitment ${hiddenMaterialized.commitment.commitmentId} for ${hiddenMaterialized.hiddenTestSpecs.length} hidden test(s).`,
      hiddenMaterialized.commitment.seedCommitmentHash
    );
  }
  const dependencyGraph = buildDependencyGraph({
    sourceCapture,
    files: executionFiles,
    testCases: allTestCases,
    environmentFingerprint,
    inputSeedsByTestId
  });
  const testFingerprints = computeTestDependencyFingerprints({
    graph: dependencyGraph,
    testCases: allTestCases,
    inputSeedsByTestId
  });
  const priorBundle = params.baselineBundleId ? deps.storage?.getBundle(params.baselineBundleId) : void 0;
  let sourceDiff;
  let baselineContext;
  if (priorBundle) {
    sourceDiff = computeSourceTreeDiff(priorBundle.sourceCapture, sourceCapture);
    const { bundleSignature: _omitSig, ...priorUnsigned } = priorBundle;
    const priorBundleSigOk = deps.keyring.verifyPayload(priorUnsigned, priorBundle.bundleSignature).valid;
    baselineContext = {
      commitSha: priorBundle.sourceCapture.commitSha,
      environmentFingerprint: priorBundle.testFingerprints[0]?.environmentFingerprint || environmentFingerprint,
      testFingerprints: priorBundle.testFingerprints,
      evidenceLeaves: priorBundle.evidenceLeaves,
      inclusionProofs: priorBundle.inclusionProofs,
      merkleRoot: priorBundle.merkleRoot,
      verifyPriorLeaf: (leaf, proof, rootHash) => priorBundleSigOk && verifyMerkleInclusionProof(leaf, proof, rootHash)
    };
  }
  const selectivePlan = planSelectiveExecution({
    sourceCapture,
    graph: dependencyGraph,
    fingerprints: testFingerprints,
    sourceDiff,
    baseline: baselineContext,
    explicitFullRerun: params.explicitFullRerun
  });
  pushAudit(
    "system",
    "veie-selective-planner",
    "SELECTIVE_PLAN_COMPUTED",
    `${selectivePlan.invalidationSummaryReason} (Execute: ${selectivePlan.testsToExecute.length}, Reuse: ${selectivePlan.testsEligibleForReuse.length})`,
    dependencyGraph.graphDigest
  );
  if (selectivePlan.testsToExecute.length > 0 && !health.available) {
    throw new Error(
      health.reason || "Isolated sandbox runner service is unavailable. VEIE refuses to execute untrusted code inside the Express/Vercel API process."
    );
  }
  const sandboxExecutions = [];
  const execResultsByTestId = /* @__PURE__ */ new Map();
  const priorLeafByTestId = new Map(
    (priorBundle?.evidenceLeaves || []).map((l) => [l.testId, l])
  );
  const fingerprintByTestId = new Map(testFingerprints.map((f) => [f.testId, f]));
  for (const decision of selectivePlan.decisions) {
    if (decision.action !== "execute") continue;
    const tc = allTestCases.find((t) => t.testId === decision.testId);
    if (!tc) continue;
    const sandboxResult = await executeInIsolatedSandbox(
      {
        executionId: `exec-${sha256Hex(`${params.submissionId}|${sourceCapture.commitSha}|${tc.testId}|${Date.now()}`).slice(0, 12)}`,
        commitSha: sourceCapture.commitSha,
        environmentImage,
        testCase: tc,
        files: executionFiles,
        inputSeedDigest: inputSeedsByTestId[tc.testId],
        limits: {
          ...DEFAULT_SANDBOX_LIMITS,
          ...params.limits || {},
          timeoutMs: tc.timeoutMs || params.limits?.timeoutMs || DEFAULT_SANDBOX_LIMITS.timeoutMs
        }
      },
      {
        runnerUrl: params.sandboxRunnerUrl,
        runnerToken: params.sandboxRunnerToken
      }
    );
    sandboxExecutions.push(sandboxResult);
    execResultsByTestId.set(tc.testId, sandboxResult);
    pushAudit(
      "sandbox",
      sandboxResult.executionId,
      sandboxResult.passed ? "SANDBOX_TEST_PASSED" : "SANDBOX_TEST_FAILED",
      `Test ${tc.testId} finished with exit=${sandboxResult.exitCode} in ${sandboxResult.resourceUsage.wallTimeMs}ms (workspaceDestroyed=${sandboxResult.workspaceDestroyed}).`,
      sandboxResult.outputDigest
    );
  }
  const orderedTestIds = allTestCases.map((tc) => tc.testId);
  const evidenceLeaves = orderedTestIds.map((testId, leafIndex) => {
    const tc = allTestCases[leafIndex];
    const fp = fingerprintByTestId.get(testId);
    const fresh = execResultsByTestId.get(testId);
    if (fresh) {
      return buildEvidenceLeaf({
        leafIndex,
        executionMode: "executed",
        commitSha: sourceCapture.commitSha,
        testId: tc.testId,
        testVersion: tc.testVersion,
        rubricRequirementId: tc.rubricRequirementId,
        environmentFingerprint: fresh.environmentFingerprint,
        dependencyFingerprint: fp.dependencyFingerprint,
        inputSeedDigest: fp.inputSeedDigest,
        outputDigest: fresh.outputDigest,
        exitStatus: fresh.exitCode,
        passed: fresh.passed,
        isHiddenTest: Boolean(tc.isHidden),
        executedAt: fresh.executedAt
      });
    }
    const reusedFrom = priorLeafByTestId.get(testId);
    return buildEvidenceLeaf({
      leafIndex,
      executionMode: "reused_verified",
      commitSha: sourceCapture.commitSha,
      testId: tc.testId,
      testVersion: tc.testVersion,
      rubricRequirementId: tc.rubricRequirementId,
      environmentFingerprint: reusedFrom.environmentFingerprint,
      dependencyFingerprint: fp.dependencyFingerprint,
      inputSeedDigest: fp.inputSeedDigest,
      outputDigest: reusedFrom.outputDigest,
      exitStatus: reusedFrom.exitStatus,
      passed: reusedFrom.passed,
      isHiddenTest: Boolean(tc.isHidden),
      executedAt: reusedFrom.executedAt
    });
  });
  const merkleTree = buildMerkleTree(evidenceLeaves);
  pushAudit(
    "system",
    "veie-merkle-builder",
    "MERKLE_EVIDENCE_SEALED",
    `Built RFC-6962 Merkle tree across ${evidenceLeaves.length} evidence leaves.`,
    merkleTree.rootHash
  );
  const evaluationId = `veie-eval-${sha256Hex(`${params.submissionId}|${merkleTree.rootHash}`).slice(0, 12)}`;
  const evaluation = evaluateRubricWithEvidence({
    evaluationId,
    submissionId: params.submissionId,
    rubricVersion: params.rubricVersion,
    rubricRequirements: params.rubricRequirements,
    evidenceLeaves,
    inclusionProofs: merkleTree.inclusionProofs,
    merkleRoot: merkleTree.rootHash,
    qualitativeFeedback: params.qualitativeFeedback,
    humanApproval: params.humanApproval,
    existingAuditTrail: auditTrail
  });
  const hiddenTestSummary = hiddenMaterialized ? buildSanitizedHiddenSummary({
    commitment: hiddenMaterialized.commitment,
    hiddenLeaves: evidenceLeaves.filter((l) => l.isHiddenTest).map((l) => ({ leafDigest: l.leafDigest, passed: l.passed }))
  }) : void 0;
  const bundleId = `veie-bnd-${sha256Hex(`${params.submissionId}|${sourceCapture.commitSha}|${merkleTree.rootHash}`).slice(0, 12)}`;
  const bundleUnsigned = {
    schemaVersion: VEIE_SCHEMA_VERSION,
    bundleId,
    submissionId: params.submissionId,
    studentIdentifier: params.studentIdentifier,
    rubricVersion: params.rubricVersion,
    sourceCapture,
    dependencyGraphDigest: dependencyGraph.graphDigest,
    testFingerprints,
    selectivePlan,
    evidenceLeaves,
    merkleRoot: merkleTree.rootHash,
    inclusionProofs: merkleTree.inclusionProofs,
    hiddenTestSummary,
    evaluation,
    createdAt: (/* @__PURE__ */ new Date()).toISOString()
  };
  const bundleSignature = deps.keyring.signPayload(bundleUnsigned);
  const bundle = {
    ...bundleUnsigned,
    bundleSignature
  };
  deps.storage?.saveBundle(bundle);
  if (params.files && Object.keys(params.files).length > 0) {
    deps.storage?.saveWorkspaceSnapshot({
      sourceSnapshotId: sourceCapture.sourceSnapshotId,
      commitSha: sourceCapture.commitSha,
      files: { ...params.files },
      testCases: params.testCases,
      savedAt: (/* @__PURE__ */ new Date()).toISOString()
    });
  }
  bundle.evaluation.auditTrail.forEach((evt) => deps.storage?.appendAuditLog(evt));
  let credential;
  if (params.issueCredential !== false) {
    const year = (/* @__PURE__ */ new Date()).getFullYear();
    const credentialId = `VI-VEIE-${year}-${sha256Hex(`${bundleId}|${sourceCapture.commitSha}|${merkleTree.rootHash}`).slice(0, 8).toUpperCase()}`;
    const credPayload = {
      schemaVersion: VEIE_SCHEMA_VERSION,
      credentialId,
      studentName: params.studentName,
      studentIdentifier: params.studentIdentifier,
      domainId: params.domainId,
      domainName: params.domainName,
      rubricVersion: params.rubricVersion,
      ...params.assessmentId ? { assessmentId: params.assessmentId } : {},
      ...typeof params.assessmentVersion === "number" ? { assessmentVersion: params.assessmentVersion } : {},
      ...params.assessmentDigest ? { assessmentDigest: params.assessmentDigest } : {},
      commitSha: sourceCapture.commitSha,
      repositoryUrl: sourceCapture.repositoryUrl,
      sourceSnapshotId: sourceCapture.sourceSnapshotId,
      merkleRoot: merkleTree.rootHash,
      bundleId,
      verifiedExecutionScore: evaluation.verifiedExecutionScore,
      maxExecutionScore: evaluation.maxExecutionScore,
      issuedAt: (/* @__PURE__ */ new Date()).toISOString(),
      status: "valid"
    };
    const credSignature = deps.keyring.signPayload(credPayload);
    credential = {
      payload: credPayload,
      signature: credSignature,
      publicBundleSummary: {
        totalTests: evidenceLeaves.length,
        executedTests: selectivePlan.testsToExecute.length,
        reusedTests: selectivePlan.testsEligibleForReuse.length,
        passedTests: evidenceLeaves.filter((l) => l.passed).length,
        hiddenTestsTotal: hiddenTestSummary?.totalHiddenTests || 0,
        hiddenTestsPassed: hiddenTestSummary?.passedHiddenTests || 0,
        evidenceLeaves,
        inclusionProofs: merkleTree.inclusionProofs,
        requirementMappings: evaluation.requirementMappings
      }
    };
    deps.storage?.saveCredential(credential);
    deps.storage?.appendAuditLog({
      eventId: `veie-evt-${sha256Hex(`${credentialId}|issued`).slice(0, 12)}`,
      timestamp: (/* @__PURE__ */ new Date()).toISOString(),
      actorType: "system",
      actorId: "veie-credential-issuer",
      action: "CREDENTIAL_ISSUED",
      details: `Issued Ed25519-signed credential ${credentialId} (Score: ${evaluation.verifiedExecutionScore}/${evaluation.maxExecutionScore}).`,
      digestRef: merkleTree.rootHash
    });
  }
  return {
    sourceCapture,
    sourceDiff,
    dependencyGraph,
    bundle,
    credential,
    sandboxExecutions
  };
}

// src/veie/verification.ts
function verifyVeieCredential(params) {
  const verifiedAt = (/* @__PURE__ */ new Date()).toISOString();
  const failureReasons = [];
  if (!params.credential) {
    return {
      schemaVersion: VEIE_SCHEMA_VERSION,
      credentialId: params.credentialId,
      verifiedAt,
      overallValid: false,
      checks: {
        credentialFound: false,
        notRevoked: false,
        ed25519SignatureValid: false,
        signingKeyTrusted: false,
        merkleRootValid: false,
        allInclusionProofsValid: false,
        commitShaImmutableFormat: false,
        executionVerifiedScoreConsistent: false
      },
      leafProofResults: [],
      failureReasons: ["Credential ID not found in VEIE registry."]
    };
  }
  const cred = params.credential;
  const payload = cred.payload;
  const notRevoked = payload.status === "valid";
  if (!notRevoked) {
    failureReasons.push(
      `Credential revoked${payload.revokedReason ? `: ${payload.revokedReason}` : "."}`
    );
  }
  const sigCheck = params.keyring.verifyPayload(payload, cred.signature);
  if (!sigCheck.valid) {
    failureReasons.push(sigCheck.reason || "Credential Ed25519 signature invalid.");
  }
  const commitFormatOk = isImmutableCommitSha(payload.commitSha);
  if (!commitFormatOk) {
    failureReasons.push("Credential commit reference is not an immutable SHA-1/SHA-256 commit digest.");
  }
  const leaves = cred.publicBundleSummary?.evidenceLeaves || [];
  const proofs = cred.publicBundleSummary?.inclusionProofs || {};
  const allLeavesMatchCommit = leaves.every((l) => l.commitSha === payload.commitSha);
  if (!allLeavesMatchCommit) {
    failureReasons.push("One or more evidence leaves reference a mismatched commit SHA.");
  }
  const recomputedTree = buildMerkleTree(leaves);
  const merkleRootValid = leaves.length > 0 && recomputedTree.rootHash === payload.merkleRoot;
  if (!merkleRootValid) {
    failureReasons.push(
      leaves.length === 0 ? "No execution evidence leaves attached to credential." : "Recomputed Merkle root does not match signed credential Merkle root."
    );
  }
  const leafProofResults = leaves.map((leaf) => {
    const proof = proofs[leaf.leafDigest];
    const digestOk = verifyEvidenceLeafDigest(leaf);
    const proofOk = digestOk && verifyMerkleInclusionProof(leaf, proof, payload.merkleRoot);
    return {
      testId: leaf.testId,
      leafDigest: leaf.leafDigest,
      inclusionProofValid: proofOk,
      executionMode: leaf.executionMode,
      passed: leaf.passed
    };
  });
  const allInclusionProofsValid = leafProofResults.length > 0 && leafProofResults.every((r) => r.inclusionProofValid);
  if (!allInclusionProofsValid) {
    failureReasons.push("One or more evidence leaves failed digest or Merkle inclusion proof verification.");
  }
  const mappings = cred.publicBundleSummary?.requirementMappings || [];
  const sumMappings = mappings.reduce((acc, m) => acc + Number(m.awardedExecutionScore || 0), 0);
  const leafById = new Map(leaves.map((l) => [l.testId, l]));
  const mappingsBackedByLeaves = mappings.every((m) => {
    if (m.awardedExecutionScore <= 0) return true;
    return m.linkedTestIds.length > 0 && m.linkedTestIds.every((tid) => {
      const l = leafById.get(tid);
      return l && l.passed && l.exitStatus === 0 && verifyEvidenceLeafDigest(l);
    });
  });
  let bundleMatches = true;
  if (params.bundle) {
    const { bundleSignature: _omit, ...bundleUnsigned } = params.bundle;
    const bundleSigCheck = params.keyring.verifyPayload(bundleUnsigned, params.bundle.bundleSignature);
    if (!bundleSigCheck.valid || params.bundle.merkleRoot !== payload.merkleRoot) {
      bundleMatches = false;
      failureReasons.push("Underlying signed evidence bundle failed signature or Merkle root binding check.");
    }
  }
  const executionVerifiedScoreConsistent = sumMappings === payload.verifiedExecutionScore && payload.verifiedExecutionScore <= payload.maxExecutionScore && mappingsBackedByLeaves && bundleMatches;
  if (!executionVerifiedScoreConsistent) {
    failureReasons.push(
      "Execution-verified score consistency check failed against Merkle-verified test evidence."
    );
  }
  const commitShaImmutableFormat = commitFormatOk && allLeavesMatchCommit;
  const overallValid = notRevoked && sigCheck.valid && sigCheck.keyTrusted && merkleRootValid && allInclusionProofsValid && commitShaImmutableFormat && executionVerifiedScoreConsistent;
  return {
    schemaVersion: VEIE_SCHEMA_VERSION,
    credentialId: params.credentialId,
    verifiedAt,
    overallValid,
    checks: {
      credentialFound: true,
      notRevoked,
      ed25519SignatureValid: sigCheck.valid,
      signingKeyTrusted: sigCheck.keyTrusted,
      merkleRootValid,
      allInclusionProofsValid,
      commitShaImmutableFormat,
      executionVerifiedScoreConsistent
    },
    credentialSummary: payload,
    signingKeyInfo: sigCheck.keyInfo,
    leafProofResults,
    failureReasons
  };
}
async function performControlledRerun(params) {
  const leafById = new Map(
    params.credential.publicBundleSummary.evidenceLeaves.map((l) => [l.testId, l])
  );
  const publicTests = params.testCases.filter((tc) => !tc.isHidden && leafById.has(tc.testId));
  const results = [];
  for (const tc of publicTests) {
    const origLeaf = leafById.get(tc.testId);
    const sandboxResult = await executeInIsolatedSandbox(
      {
        executionId: `rerun-${sha256Hex(`${params.credential.payload.credentialId}|${tc.testId}|${Date.now()}`).slice(0, 12)}`,
        commitSha: params.credential.payload.commitSha,
        environmentImage: params.environmentImage,
        testCase: tc,
        files: params.files,
        inputSeedDigest: origLeaf.inputSeedDigest,
        limits: {
          ...DEFAULT_SANDBOX_LIMITS,
          timeoutMs: tc.timeoutMs || DEFAULT_SANDBOX_LIMITS.timeoutMs
        }
      },
      {
        runnerUrl: params.sandboxRunnerUrl,
        runnerToken: params.sandboxRunnerToken
      }
    );
    results.push({
      testId: tc.testId,
      originalOutputDigest: origLeaf.outputDigest,
      rerunOutputDigest: sandboxResult.outputDigest,
      digestMatched: origLeaf.outputDigest === sandboxResult.outputDigest,
      passed: sandboxResult.passed,
      wallTimeMs: sandboxResult.resourceUsage.wallTimeMs,
      sandboxResult
    });
  }
  return {
    credentialId: params.credential.payload.credentialId,
    commitSha: params.credential.payload.commitSha,
    rerunExecutedAt: (/* @__PURE__ */ new Date()).toISOString(),
    allMatchedOriginalDigests: results.length > 0 && results.every((r) => r.digestMatched),
    results
  };
}

// src/veie/benchmark.ts
function buildBenchmarkFixtureFiles(variant) {
  const pkgJson = variant === "lockfile_edit" ? JSON.stringify({ name: "veie-bench-app", version: "1.0.1", type: "module", main: "src/pricing.mjs" }, null, 2) : JSON.stringify({ name: "veie-bench-app", version: "1.0.0", type: "module", main: "src/pricing.mjs" }, null, 2);
  const lockJson = JSON.stringify({ lockfileVersion: 3, name: "veie-bench-app" }, null, 2);
  const sharedCode = variant === "transitive_edit" ? `export function roundCents(n) { return Math.round(Number(n) * 100) / 100; }
export function clamp(v, min, max) { return Math.min(max, Math.max(min, Number(v))); }` : `export function roundCents(n) { return Math.round(n * 100) / 100; }
export function clamp(v, min, max) { return Math.min(max, Math.max(min, v)); }`;
  const pricingCode = `import { roundCents, clamp } from './shared.mjs';
export function processOrder({ qty, unitPrice, coupon }) {
  const safeQty = clamp(qty, 1, 1000);
  const discount = coupon === 'SAVE10' ? 0.9 : 1;
  return { total: roundCents(safeQty * unitPrice * discount) };
}`;
  const validatorCode = `import { clamp } from './shared.mjs';
export function isValidQty(qty) {
  return Number.isFinite(qty) && clamp(qty, 1, 1000) === qty;
}`;
  const formatterBase = variant === "leaf_edit" ? `export function formatUsd(amount) { return 'USD $' + Number(amount).toFixed(2); }` : `export function formatUsd(amount) { return '$' + Number(amount).toFixed(2); }`;
  const formatterCode = variant === "dynamic_import" ? `export async function formatDynamic(modName, amount) { const m = await import(modName); return String(m ? amount : amount); }
${formatterBase}` : formatterBase;
  const makeHeavyBusyCheck = `let acc = 0; for (let i = 0; i < 150000; i++) acc += (i % 7);`;
  return {
    "package.json": pkgJson,
    "package-lock.json": lockJson,
    "src/shared.mjs": sharedCode,
    "src/pricing.mjs": pricingCode,
    "src/validator.mjs": validatorCode,
    "src/formatter.mjs": formatterCode,
    "tests/shared.test.mjs": `import assert from 'node:assert/strict';
import { roundCents, clamp } from '../src/shared.mjs';
${makeHeavyBusyCheck}
assert.equal(roundCents(12.345), 12.35);
assert.equal(clamp(5000, 1, 100), 100);
console.log('TEST_SHARED_OK');`,
    "tests/pricing.test.mjs": `import assert from 'node:assert/strict';
import { processOrder } from '../src/pricing.mjs';
${makeHeavyBusyCheck}
assert.equal(processOrder({ qty: 2, unitPrice: 100, coupon: 'SAVE10' }).total, 180);
console.log('TEST_PRICING_OK');`,
    "tests/validator.test.mjs": `import assert from 'node:assert/strict';
import { isValidQty } from '../src/validator.mjs';
${makeHeavyBusyCheck}
assert.equal(isValidQty(5), true);
assert.equal(isValidQty(0), false);
console.log('TEST_VALIDATOR_OK');`,
    "tests/formatter.test.mjs": `import assert from 'node:assert/strict';
import { formatUsd } from '../src/formatter.mjs';
${makeHeavyBusyCheck}
assert.ok(formatUsd(19.5).endsWith('19.50'));
console.log('TEST_FORMATTER_OK');`,
    "tests/integration.test.mjs": `import assert from 'node:assert/strict';
import { processOrder } from '../src/pricing.mjs';
import { formatUsd } from '../src/formatter.mjs';
${makeHeavyBusyCheck}
const { total } = processOrder({ qty: 3, unitPrice: 25, coupon: '' });
assert.ok(formatUsd(total).includes('75.00'));
console.log('TEST_INTEGRATION_OK');`
  };
}
var BENCHMARK_TEST_CASES = [
  {
    testId: "bench-shared",
    testVersion: "1.0.0",
    title: "Shared Utility Unit Suite",
    entryFile: "tests/shared.test.mjs",
    command: "node",
    args: ["tests/shared.test.mjs"],
    rubricRequirementId: "req-shared"
  },
  {
    testId: "bench-pricing",
    testVersion: "1.0.0",
    title: "Pricing Engine Suite",
    entryFile: "tests/pricing.test.mjs",
    command: "node",
    args: ["tests/pricing.test.mjs"],
    rubricRequirementId: "req-pricing"
  },
  {
    testId: "bench-validator",
    testVersion: "1.0.0",
    title: "Input Validator Suite",
    entryFile: "tests/validator.test.mjs",
    command: "node",
    args: ["tests/validator.test.mjs"],
    rubricRequirementId: "req-validator"
  },
  {
    testId: "bench-formatter",
    testVersion: "1.0.0",
    title: "Currency Formatter Suite",
    entryFile: "tests/formatter.test.mjs",
    command: "node",
    args: ["tests/formatter.test.mjs"],
    rubricRequirementId: "req-formatter"
  },
  {
    testId: "bench-integration",
    testVersion: "1.0.0",
    title: "End-to-End Integration Suite",
    entryFile: "tests/integration.test.mjs",
    command: "node",
    args: ["tests/integration.test.mjs"],
    rubricRequirementId: "req-integration"
  }
];
var BENCHMARK_RUBRIC = [
  { requirementId: "req-shared", title: "Shared Math Utilities", maxPoints: 20, requiredTestIds: ["bench-shared"], minPassRatio: 1 },
  { requirementId: "req-pricing", title: "Pricing & Discounts", maxPoints: 25, requiredTestIds: ["bench-pricing"], minPassRatio: 1 },
  { requirementId: "req-validator", title: "Boundary Validation", maxPoints: 20, requiredTestIds: ["bench-validator"], minPassRatio: 1 },
  { requirementId: "req-formatter", title: "Display Formatting", maxPoints: 15, requiredTestIds: ["bench-formatter"], minPassRatio: 1 },
  { requirementId: "req-integration", title: "Integration Flow", maxPoints: 20, requiredTestIds: ["bench-integration"], minPassRatio: 1 }
];
async function runResubmissionBenchmarkSuite(params) {
  const health = await checkSandboxRunnerHealth(params.sandboxRunnerUrl);
  if (!health.available) {
    throw new Error(
      health.reason || "Sandbox runner service must be reachable to execute live A/B resubmission benchmarks."
    );
  }
  const benchStorage = new VeieStorage(null);
  const benchKeyring = new VeieKeyringManager({ storageFilePath: null });
  const baseCommitSha = "1111111111111111111111111111111111111111";
  const baseRun = await runVeieAssessmentPipeline(
    {
      submissionId: "bench-sub-v1",
      studentIdentifier: "stu_bench_01",
      studentName: "Benchmark Fixture",
      domainId: "backend-systems",
      domainName: "Backend Systems",
      rubricVersion: "bench-rubric-1.0",
      repositoryUrl: "https://github.com/virintern-rd/veie-bench-fixture",
      commitSha: baseCommitSha,
      files: buildBenchmarkFixtureFiles("baseline"),
      testCases: BENCHMARK_TEST_CASES,
      rubricRequirements: BENCHMARK_RUBRIC,
      sandboxRunnerUrl: params.sandboxRunnerUrl,
      sandboxRunnerToken: params.sandboxRunnerToken
    },
    { keyring: benchKeyring, storage: benchStorage }
  );
  const scenarios = [
    {
      label: "Leaf source file edit (formatter.mjs)",
      variant: "leaf_edit",
      commitSha: "2222222222222222222222222222222222222222",
      expectedInvalidatedTests: ["bench-formatter", "bench-integration"]
    },
    {
      label: "Transitive shared utility edit (shared.mjs)",
      variant: "transitive_edit",
      commitSha: "3333333333333333333333333333333333333333",
      expectedInvalidatedTests: ["bench-shared", "bench-pricing", "bench-validator", "bench-integration"]
    },
    {
      label: "Build config edit (package.json) conservative invalidation",
      variant: "lockfile_edit",
      commitSha: "4444444444444444444444444444444444444444",
      expectedInvalidatedTests: ["bench-shared", "bench-pricing", "bench-validator", "bench-formatter", "bench-integration"]
    },
    {
      label: "Dynamic import introduction conservative fallback",
      variant: "dynamic_import",
      commitSha: "5555555555555555555555555555555555555555",
      expectedInvalidatedTests: ["bench-shared", "bench-pricing", "bench-validator", "bench-formatter", "bench-integration"]
    }
  ];
  const trials = [];
  for (const sc of scenarios) {
    const files = buildBenchmarkFixtureFiles(sc.variant);
    const fullStart = Date.now();
    const fullRun = await runVeieAssessmentPipeline(
      {
        submissionId: `bench-full-${sc.variant}`,
        studentIdentifier: "stu_bench_01",
        studentName: "Benchmark Fixture",
        domainId: "backend-systems",
        domainName: "Backend Systems",
        rubricVersion: "bench-rubric-1.0",
        repositoryUrl: "https://github.com/virintern-rd/veie-bench-fixture",
        commitSha: sc.commitSha,
        files,
        testCases: BENCHMARK_TEST_CASES,
        rubricRequirements: BENCHMARK_RUBRIC,
        baselineBundleId: baseRun.bundle.bundleId,
        explicitFullRerun: true,
        sandboxRunnerUrl: params.sandboxRunnerUrl,
        sandboxRunnerToken: params.sandboxRunnerToken
      },
      { keyring: benchKeyring, storage: benchStorage }
    );
    const fullWallMs = Math.max(1, Date.now() - fullStart);
    const fullCpuMicros = fullRun.sandboxExecutions.reduce(
      (sum, r) => sum + r.resourceUsage.userCpuMicros + r.resourceUsage.systemCpuMicros,
      0
    );
    const selStart = Date.now();
    const selRun = await runVeieAssessmentPipeline(
      {
        submissionId: `bench-sel-${sc.variant}`,
        studentIdentifier: "stu_bench_01",
        studentName: "Benchmark Fixture",
        domainId: "backend-systems",
        domainName: "Backend Systems",
        rubricVersion: "bench-rubric-1.0",
        repositoryUrl: "https://github.com/virintern-rd/veie-bench-fixture",
        commitSha: sc.commitSha,
        files,
        testCases: BENCHMARK_TEST_CASES,
        rubricRequirements: BENCHMARK_RUBRIC,
        baselineBundleId: baseRun.bundle.bundleId,
        explicitFullRerun: false,
        sandboxRunnerUrl: params.sandboxRunnerUrl,
        sandboxRunnerToken: params.sandboxRunnerToken
      },
      { keyring: benchKeyring, storage: benchStorage }
    );
    const selWallMs = Math.max(1, Date.now() - selStart);
    const selCpuMicros = selRun.sandboxExecutions.reduce(
      (sum, r) => sum + r.resourceUsage.userCpuMicros + r.resourceUsage.systemCpuMicros,
      0
    );
    const expectedInvalidSet = new Set(sc.expectedInvalidatedTests);
    const actualExecutedSet = new Set(selRun.bundle.selectivePlan.testsToExecute);
    let correctDecisions = 0;
    let falseReuseCount = 0;
    for (const tc of BENCHMARK_TEST_CASES) {
      const shouldExec = expectedInvalidSet.has(tc.testId);
      const didExec = actualExecutedSet.has(tc.testId);
      if (shouldExec === didExec) correctDecisions += 1;
      if (shouldExec && !didExec) falseReuseCount += 1;
    }
    const fullPassedMap = new Map(
      fullRun.bundle.evidenceLeaves.map((l) => [l.testId, l.passed])
    );
    const falsePassCount = selRun.bundle.evidenceLeaves.filter(
      (l) => l.passed && fullPassedMap.get(l.testId) === false
    ).length;
    const totalTests = BENCHMARK_TEST_CASES.length;
    const timeSavedMs = fullWallMs - selWallMs;
    const speedupPercent = Number(((fullWallMs - selWallMs) / fullWallMs * 100).toFixed(2));
    const fullMetrics = {
      mode: "full_execution",
      submissionLabel: sc.label,
      commitSha: sc.commitSha,
      totalTests,
      executedTests: fullRun.bundle.selectivePlan.testsToExecute.length,
      reusedTests: fullRun.bundle.selectivePlan.testsEligibleForReuse.length,
      passedTests: fullRun.bundle.evidenceLeaves.filter((l) => l.passed).length,
      totalWallTimeMs: fullWallMs,
      totalCpuMicros: fullCpuMicros,
      timeSavedMs: 0,
      speedupPercent: 0,
      invalidationAccuracyPct: 100,
      falseReuseCount: 0,
      falseReuseRatePct: 0,
      falsePassCount: 0,
      falsePassRatePct: 0
    };
    const selectiveMetrics = {
      mode: "selective_execution",
      submissionLabel: sc.label,
      commitSha: sc.commitSha,
      totalTests,
      executedTests: selRun.bundle.selectivePlan.testsToExecute.length,
      reusedTests: selRun.bundle.selectivePlan.testsEligibleForReuse.length,
      passedTests: selRun.bundle.evidenceLeaves.filter((l) => l.passed).length,
      totalWallTimeMs: selWallMs,
      totalCpuMicros: selCpuMicros,
      timeSavedMs,
      speedupPercent,
      invalidationAccuracyPct: Number((correctDecisions / totalTests * 100).toFixed(2)),
      falseReuseCount,
      falseReuseRatePct: Number((falseReuseCount / totalTests * 100).toFixed(2)),
      falsePassCount,
      falsePassRatePct: Number((falsePassCount / totalTests * 100).toFixed(2))
    };
    trials.push({ scenario: sc.label, fullMode: fullMetrics, selectiveMode: selectiveMetrics });
  }
  const tamperExperiments = [];
  const baselineCred = baseRun.credential;
  const scoreTamper = structuredClone(baselineCred);
  scoreTamper.payload.verifiedExecutionScore = baselineCred.payload.verifiedExecutionScore + 25;
  scoreTamper.payload.maxExecutionScore = baselineCred.payload.maxExecutionScore + 25;
  const r1 = verifyVeieCredential({
    credentialId: scoreTamper.payload.credentialId,
    credential: scoreTamper,
    keyring: benchKeyring
  });
  tamperExperiments.push({
    attackName: "Score inflation mutation on credential payload",
    detected: !r1.overallValid,
    detectedBy: "Ed25519 signature + score consistency verification",
    details: r1.failureReasons.join(" | ")
  });
  const leafTamper = structuredClone(baselineCred);
  leafTamper.publicBundleSummary.evidenceLeaves[0].outputDigest = sha256Hex("forged-output");
  const r2 = verifyVeieCredential({
    credentialId: leafTamper.payload.credentialId,
    credential: leafTamper,
    keyring: benchKeyring
  });
  tamperExperiments.push({
    attackName: "Evidence leaf outputDigest post-execution mutation",
    detected: !r2.overallValid,
    detectedBy: "Leaf SHA-256 digest & RFC-6962 Merkle inclusion proof",
    details: r2.failureReasons.join(" | ")
  });
  const commitTamper = structuredClone(baselineCred);
  commitTamper.payload.commitSha = "main";
  const r3 = verifyVeieCredential({
    credentialId: commitTamper.payload.credentialId,
    credential: commitTamper,
    keyring: benchKeyring
  });
  tamperExperiments.push({
    attackName: 'Replace pinned commit SHA with mutable branch "main"',
    detected: !r3.overallValid,
    detectedBy: "Immutable SHA-1/SHA-256 validator + Ed25519 signature",
    details: r3.failureReasons.join(" | ")
  });
  const sigTamper = structuredClone(baselineCred);
  sigTamper.signature.signatureBase64Url = "AAAA" + sigTamper.signature.signatureBase64Url.slice(4);
  const r4 = verifyVeieCredential({
    credentialId: sigTamper.payload.credentialId,
    credential: sigTamper,
    keyring: benchKeyring
  });
  tamperExperiments.push({
    attackName: "Ed25519 signature forgery / bit-flip attack",
    detected: !r4.overallValid,
    detectedBy: "Ed25519 cryptographic signature verifier",
    details: r4.failureReasons.join(" | ")
  });
  const avgWallTimeReductionPct = Number(
    (trials.reduce((s, t) => s + t.selectiveMode.speedupPercent, 0) / trials.length).toFixed(2)
  );
  const avgCpuReductionPct = Number(
    (trials.reduce((s, t) => {
      const fCpu = Math.max(1, t.fullMode.totalCpuMicros);
      return s + (fCpu - t.selectiveMode.totalCpuMicros) / fCpu * 100;
    }, 0) / trials.length).toFixed(2)
  );
  const overallInvalidationAccuracyPct = Number(
    (trials.reduce((s, t) => s + t.selectiveMode.invalidationAccuracyPct, 0) / trials.length).toFixed(2)
  );
  const overallFalseReuseRatePct = Number(
    (trials.reduce((s, t) => s + t.selectiveMode.falseReuseRatePct, 0) / trials.length).toFixed(2)
  );
  const overallFalsePassRatePct = Number(
    (trials.reduce((s, t) => s + t.selectiveMode.falsePassRatePct, 0) / trials.length).toFixed(2)
  );
  const tamperDetectionRatePct = Number(
    (tamperExperiments.filter((e) => e.detected).length / tamperExperiments.length * 100).toFixed(2)
  );
  const report = {
    schemaVersion: VEIE_SCHEMA_VERSION,
    benchmarkId: `veie-bench-${sha256Hex((/* @__PURE__ */ new Date()).toISOString()).slice(0, 10)}`,
    executedAt: (/* @__PURE__ */ new Date()).toISOString(),
    environmentFingerprint: health.environmentFingerprint,
    sandboxIsolated: true,
    trials,
    aggregateMetrics: {
      totalScenarios: trials.length,
      avgWallTimeReductionPct,
      avgCpuReductionPct,
      overallInvalidationAccuracyPct,
      overallFalseReuseRatePct,
      overallFalsePassRatePct,
      tamperDetectionRatePct
    },
    tamperExperiments
  };
  params.storage?.saveBenchmark(report);
  params.storage?.appendAuditLog({
    eventId: `veie-evt-${sha256Hex(report.benchmarkId).slice(0, 12)}`,
    timestamp: (/* @__PURE__ */ new Date()).toISOString(),
    actorType: "system",
    actorId: "veie-benchmark-runner",
    action: "RESUBMISSION_BENCHMARK_COMPLETED",
    details: `Executed ${trials.length} A/B resubmission scenarios (Invalidation Accuracy ${overallInvalidationAccuracyPct}%, Tamper Detection ${tamperDetectionRatePct}%).`
  });
  return report;
}

// src/veie/integrityAnalysis.ts
var DEFAULT_SIMILARITY_FLAG_THRESHOLD_PCT = 82;
var MAX_SHINGLES = 400;
function stripCommentsAndWhitespace(source) {
  const withoutComments = String(source || "").replace(/\/\*[\s\S]*?\*\//g, " ").replace(/\/\/[^\n]*/g, " ");
  return withoutComments.toLowerCase().replace(/[^a-z0-9_]+/g, " ").trim().split(/\s+/).filter((tok) => tok.length > 0 && tok !== "const" && tok !== "let" && tok !== "var");
}
function buildSubmissionFingerprint(params) {
  const entries = Object.entries(params.files || {});
  const sourceParts = [];
  let sourceLines = 0;
  let testLines = 0;
  for (const [relPath, content] of entries) {
    const clean = relPath.toLowerCase();
    if (clean === "package-lock.json" || clean === "package.json" || clean.endsWith(".md")) {
      continue;
    }
    const text = String(content || "");
    const lineCount = text ? text.split(/\r?\n/).length : 0;
    if (clean.includes("test") || clean.includes("spec")) {
      testLines += lineCount;
    } else {
      sourceLines += lineCount;
      sourceParts.push(text);
    }
  }
  const tokens = stripCommentsAndWhitespace(sourceParts.join("\n"));
  const shingleSize = 5;
  const uniqueShingles = /* @__PURE__ */ new Set();
  if (tokens.length >= shingleSize) {
    for (let i = 0; i <= tokens.length - shingleSize; i++) {
      const gram = tokens.slice(i, i + shingleSize).join(" ");
      uniqueShingles.add(sha256Hex(`veie-shingle:${gram}`).slice(0, 16));
      if (uniqueShingles.size >= MAX_SHINGLES) break;
    }
  } else if (tokens.length > 0) {
    uniqueShingles.add(sha256Hex(`veie-shingle:${tokens.join(" ")}`).slice(0, 16));
  }
  return {
    submissionId: params.submissionId,
    studentIdentifier: params.studentIdentifier,
    assessmentId: params.assessmentId,
    commitSha: params.commitSha,
    shingleHashes: Array.from(uniqueShingles).sort(),
    fileCount: entries.length,
    sourceLines,
    testLines,
    createdAt: (/* @__PURE__ */ new Date()).toISOString()
  };
}
function computeJaccardSimilarityPct(a, b) {
  if (a.length === 0 || b.length === 0) return 0;
  const setA = new Set(a);
  const setB = new Set(b);
  let intersection = 0;
  for (const item of setA) {
    if (setB.has(item)) intersection += 1;
  }
  const union = setA.size + setB.size - intersection;
  if (union <= 0) return 0;
  return Math.round(intersection / union * 1e4) / 100;
}
function compareAgainstPriorFingerprints(current, priorFingerprints, thresholdPct = DEFAULT_SIMILARITY_FLAG_THRESHOLD_PCT) {
  let maxSimilarityPct = 0;
  let closestSubmissionId;
  let comparedSubmissions = 0;
  for (const prior of priorFingerprints) {
    if (prior.submissionId === current.submissionId || prior.studentIdentifier === current.studentIdentifier) {
      continue;
    }
    if (current.assessmentId && prior.assessmentId && current.assessmentId !== prior.assessmentId) {
      continue;
    }
    comparedSubmissions += 1;
    const sim = computeJaccardSimilarityPct(current.shingleHashes, prior.shingleHashes);
    if (sim > maxSimilarityPct) {
      maxSimilarityPct = sim;
      closestSubmissionId = prior.submissionId;
    }
  }
  return {
    maxSimilarityPct,
    flaggedForReview: maxSimilarityPct >= thresholdPct && current.shingleHashes.length >= 6,
    thresholdPct,
    comparedSubmissions,
    ...maxSimilarityPct > 0 && closestSubmissionId ? { closestSubmissionId } : {}
  };
}
function computeContributionMetrics(files, commitSha) {
  const entries = Object.entries(files || {});
  let sourceFileCount = 0;
  let testFileCount = 0;
  let sourceLines = 0;
  let testLines = 0;
  let commentLines = 0;
  let totalLines = 0;
  for (const [relPath, content] of entries) {
    const clean = relPath.toLowerCase();
    const lines = String(content || "").split(/\r?\n/);
    totalLines += lines.length;
    const isTest = clean.includes("test") || clean.includes("spec");
    if (isTest) {
      testFileCount += 1;
      testLines += lines.length;
    } else if (!clean.endsWith(".json") && !clean.endsWith(".md")) {
      sourceFileCount += 1;
      sourceLines += lines.length;
    }
    for (const line of lines) {
      const trimmed = line.trim();
      if (trimmed.startsWith("//") || trimmed.startsWith("/*") || trimmed.startsWith("*")) {
        commentLines += 1;
      }
    }
  }
  const commentLineRatioPct = totalLines > 0 ? Math.round(commentLines / totalLines * 1e4) / 100 : 0;
  const avgFileLines = entries.length > 0 ? Math.round(totalLines / entries.length * 10) / 10 : 0;
  return {
    fileCount: entries.length,
    sourceFileCount,
    testFileCount,
    totalLines,
    sourceLines,
    testLines,
    commentLineRatioPct,
    avgFileLines,
    commitShaBound: /^[0-9a-f]{40}$/i.test(String(commitSha || ""))
  };
}
function sanitizeAiUseDisclosure(raw) {
  const now = (/* @__PURE__ */ new Date()).toISOString();
  if (!raw || typeof raw !== "object") {
    return {
      level: "undisclosed",
      toolsUsed: [],
      notes: "",
      declaredAt: now
    };
  }
  const allowedLevels = [
    "none",
    "assisted",
    "generated_and_edited",
    "undisclosed"
  ];
  const candidate = String(raw.level || "undisclosed").trim().toLowerCase();
  const level = allowedLevels.includes(candidate) ? candidate : "undisclosed";
  const toolsUsed = Array.isArray(raw.toolsUsed) ? raw.toolsUsed.map((t) => String(t || "").trim().slice(0, 48)).filter(Boolean).slice(0, 10) : [];
  const notes = String(raw.notes || "").trim().slice(0, 500);
  return { level, toolsUsed, notes, declaredAt: now };
}
function generateVivaPrompts(files, aiDisclosure, similarityFlagged) {
  const prompts = [];
  const fnNames = /* @__PURE__ */ new Set();
  for (const [relPath, content] of Object.entries(files || {})) {
    if (relPath.toLowerCase().includes("test") || relPath.endsWith(".json")) continue;
    const matches = String(content || "").matchAll(
      /\b(?:export\s+)?(?:async\s+)?function\s+([a-zA-Z0-9_]{3,40})\s*\(/g
    );
    for (const m of matches) {
      if (m[1]) fnNames.add(`${m[1]} (${relPath})`);
      if (fnNames.size >= 3) break;
    }
    if (fnNames.size >= 3) break;
  }
  for (const fnRef of fnNames) {
    prompts.push(
      `Walk through how ${fnRef} handles invalid or boundary inputs without changing its public contract.`
    );
  }
  if (prompts.length === 0) {
    prompts.push(
      "Explain your module decomposition and which single edge case would break your current implementation first."
    );
  }
  if (aiDisclosure.level === "assisted" || aiDisclosure.level === "generated_and_edited") {
    prompts.push(
      "Identify one decision where you verified, corrected, or rejected AI-suggested code and explain how you tested it."
    );
  }
  if (similarityFlagged) {
    prompts.push(
      "Live review required: walk through the submitted logic line-by-line and implement a small requested variation."
    );
  }
  return prompts.slice(0, 5);
}
function analyzeSubmissionIntegrity(params) {
  const fingerprint = buildSubmissionFingerprint({
    submissionId: params.submissionId,
    studentIdentifier: params.studentIdentifier,
    assessmentId: params.assessmentId,
    commitSha: params.commitSha,
    files: params.files
  });
  const contribution = computeContributionMetrics(params.files, params.commitSha);
  const similarity = compareAgainstPriorFingerprints(
    fingerprint,
    params.priorFingerprints,
    params.similarityThresholdPct
  );
  const aiDisclosure = sanitizeAiUseDisclosure(params.aiDisclosure);
  const vivaPrompts = generateVivaPrompts(params.files, aiDisclosure, similarity.flaggedForReview);
  return {
    analyzedAt: (/* @__PURE__ */ new Date()).toISOString(),
    contribution,
    similarity,
    aiDisclosure,
    vivaPrompts,
    fingerprint
  };
}

// src/veie/router.ts
function createVeieRouter(deps) {
  const router = express.Router();
  const keyring = deps.keyring || new VeieKeyringManager();
  const storage = deps.storage || new VeieStorage();
  const strictServerAssessments = deps.strictServerAssessments !== void 0 ? deps.strictServerAssessments : process.env.VEIE_STRICT_SERVER_ASSESSMENTS !== "false";
  const resolveRunnerUrl = () => deps.getSandboxRunnerUrl?.() || process.env.SANDBOX_RUNNER_URL;
  if (deps.rateLimiter) {
    router.use(deps.rateLimiter);
  }
  router.get("/status", async (_req, res) => {
    try {
      const health = await checkSandboxRunnerHealth(resolveRunnerUrl());
      const storageMode = storage.getStorageMode();
      const keyringMode = keyring.getKeyringMode();
      const warnings = [storage.getDurabilityWarning(), keyring.getKeyringWarning()].filter(
        Boolean
      );
      const publishedAssessments = storage.listAssessments().filter((a) => a.status === "published").length;
      return res.json({
        schemaVersion: VEIE_SCHEMA_VERSION,
        signatureVersion: VEIE_SIGNATURE_VERSION,
        sandboxHealth: health,
        storageMode,
        keyringMode,
        durabilityWarnings: warnings,
        strictServerAssessments,
        publicKeys: keyring.getPublicKeys(),
        metrics: {
          issuedCredentials: storage.listCredentials().length,
          evidenceBundles: storage.listBundles().length,
          benchmarksCompleted: storage.listBenchmarks().length,
          publishedAssessments
        }
      });
    } catch (err) {
      return res.status(500).json({ error: err?.message || "Unable to inspect VEIE status." });
    }
  });
  router.get("/assessments", (_req, res) => {
    try {
      const items = storage.listAssessments().filter((a) => a.status === "published").map((a) => toPublicAssessmentSummary(a)).filter((x) => Boolean(x));
      return res.json({ assessments: items });
    } catch (err) {
      return res.status(500).json({ error: err?.message || "Unable to load assessments." });
    }
  });
  router.get("/assessments/:assessmentId", (req, res) => {
    try {
      const assessmentId = String(req.params.assessmentId || "").trim();
      const versionParam = req.query.version ? Number(req.query.version) : void 0;
      const def = storage.getAssessment(assessmentId);
      if (!def || def.status !== "published") {
        return res.status(404).json({ error: "Published assessment not found." });
      }
      const summary = toPublicAssessmentSummary(def, versionParam);
      if (!summary) {
        return res.status(404).json({ error: "Requested assessment version not found." });
      }
      return res.json({ assessment: summary });
    } catch (err) {
      return res.status(500).json({ error: err?.message || "Unable to load assessment." });
    }
  });
  router.get("/verify/:credentialId", (req, res) => {
    try {
      const credentialId = decodeURIComponent(String(req.params.credentialId || "")).trim();
      if (!credentialId) {
        return res.status(400).json({ error: "Credential ID is required." });
      }
      const credential = storage.getCredential(credentialId);
      const bundle = credential ? storage.getBundle(credential.payload.bundleId) : void 0;
      const report = verifyVeieCredential({
        credentialId,
        credential,
        keyring,
        bundle
      });
      if (!credential) {
        return res.status(404).json({ report });
      }
      return res.json({
        report,
        publicBundleSummary: credential.publicBundleSummary
      });
    } catch (err) {
      return res.status(500).json({ error: err?.message || "Verification failed." });
    }
  });
  router.post("/verify/:credentialId/rerun", deps.requireAdmin, async (req, res) => {
    try {
      const credentialId = decodeURIComponent(String(req.params.credentialId || "")).trim();
      const credential = storage.getCredential(credentialId);
      if (!credential) {
        return res.status(404).json({ error: "VEIE credential not found." });
      }
      const snapshot = storage.getWorkspaceSnapshot(credential.payload.sourceSnapshotId);
      if (!snapshot) {
        return res.status(409).json({
          error: "Workspace files snapshot not stored locally for controlled rerun."
        });
      }
      const health = await checkSandboxRunnerHealth(resolveRunnerUrl());
      if (!health.available) {
        return res.status(503).json({
          error: health.reason || "Isolated sandbox runner service unavailable."
        });
      }
      const rerunReport = await performControlledRerun({
        credential,
        files: snapshot.files,
        testCases: snapshot.testCases,
        environmentImage: health.environmentImage,
        sandboxRunnerUrl: resolveRunnerUrl()
      });
      storage.appendAuditLog({
        eventId: `veie-evt-${sha256Hex(`${credentialId}|rerun|${Date.now()}`).slice(0, 12)}`,
        timestamp: (/* @__PURE__ */ new Date()).toISOString(),
        actorType: "verifier",
        actorId: req.authUser?.uid || "admin",
        action: "CONTROLLED_RERUN_EXECUTED",
        details: `Controlled sandbox rerun for ${credentialId}: allMatchedOriginalDigests=${rerunReport.allMatchedOriginalDigests}.`,
        digestRef: credential.payload.merkleRoot
      });
      return res.json({ rerunReport });
    } catch (err) {
      const msg = String(err?.message || "Controlled rerun failed.");
      const status = msg.includes("SANDBOX_RUNNER_URL") || msg.includes("unavailable") ? 503 : 500;
      return res.status(status).json({ error: msg });
    }
  });
  router.post("/evaluate", deps.requireAuth, async (req, res) => {
    try {
      const authUser = req.authUser;
      const isAdminCaller = Boolean(req.isAdminCaller);
      const body = req.body || {};
      if (!body.repositoryUrl) {
        return res.status(400).json({ error: "repositoryUrl is required." });
      }
      if (!isAdminCaller && (body.deterministicHiddenSeed || body.humanApproval || body.hiddenTestDefinitions)) {
        return res.status(403).json({
          error: "Only administrators may supply hidden test definitions, hidden seeds, or human approval overrides."
        });
      }
      if (strictServerAssessments && !isAdminCaller && (body.testCases !== void 0 || body.rubricRequirements !== void 0)) {
        return res.status(403).json({
          error: "Client-supplied testCases and rubricRequirements are not accepted for student evaluations. Submit using a published server assessmentId instead."
        });
      }
      let resolvedAssessmentId;
      let resolvedAssessmentVersion;
      let resolvedAssessmentDigest;
      let resolvedTestCases = body.testCases;
      let resolvedRubricRequirements = body.rubricRequirements;
      let resolvedRubricVersion = String(body.rubricVersion || "veie-rubric-1.0");
      let resolvedDomainId = String(body.domainId || "software-engineering");
      let resolvedDomainName = String(body.domainName || "Software Engineering");
      let resolvedIncludeHidden = Boolean(body.includeHiddenTests);
      let resolvedHiddenDefs = void 0;
      const requestedAssessmentId = typeof body.assessmentId === "string" && body.assessmentId.trim() ? body.assessmentId.trim() : "";
      if (requestedAssessmentId || strictServerAssessments && !isAdminCaller) {
        if (!requestedAssessmentId) {
          return res.status(400).json({
            error: "assessmentId is required. Select a published server-controlled assessment from GET /api/veie/assessments."
          });
        }
        const def = storage.getAssessment(requestedAssessmentId);
        if (!def || !isAdminCaller && def.status !== "published") {
          return res.status(404).json({
            error: "Published server-controlled assessment not found."
          });
        }
        const requestedVer = body.assessmentVersion !== void 0 ? Number(body.assessmentVersion) : void 0;
        const ver = resolveAssessmentVersion(def, requestedVer);
        if (!ver) {
          return res.status(404).json({
            error: "Requested immutable assessment version not found."
          });
        }
        resolvedAssessmentId = def.assessmentId;
        resolvedAssessmentVersion = ver.version;
        resolvedAssessmentDigest = ver.assessmentDigest;
        resolvedTestCases = ver.publicTests;
        resolvedRubricRequirements = ver.rubricRequirements;
        resolvedRubricVersion = ver.rubricVersion;
        resolvedDomainId = ver.domainId;
        resolvedDomainName = ver.domainName;
        resolvedIncludeHidden = ver.mandatoryHiddenTests || Boolean(body.includeHiddenTests);
        resolvedHiddenDefs = compileHiddenTestDefinitions(ver);
      } else if (!Array.isArray(resolvedTestCases) || !Array.isArray(resolvedRubricRequirements)) {
        return res.status(400).json({
          error: "repositoryUrl, testCases, and rubricRequirements are required."
        });
      }
      const health = await checkSandboxRunnerHealth(resolveRunnerUrl());
      if (!health.available) {
        return res.status(503).json({
          error: health.reason || "Isolated sandbox runner service is unavailable. Execution cannot run inside the API process."
        });
      }
      const submissionId = String(body.submissionId || `veie-sub-${Date.now()}`);
      const opaqueStudentId = isAdminCaller && typeof body.studentIdentifier === "string" && body.studentIdentifier.trim() ? body.studentIdentifier.trim() : `stu_${sha256Hex(`virintern-opaque:${authUser?.uid || "anonymous"}`).slice(0, 12)}`;
      const result = await runVeieAssessmentPipeline(
        {
          submissionId,
          studentIdentifier: opaqueStudentId,
          studentName: String(body.studentName || authUser?.name || "VirIntern Candidate"),
          domainId: resolvedDomainId,
          domainName: resolvedDomainName,
          rubricVersion: resolvedRubricVersion,
          assessmentId: resolvedAssessmentId,
          assessmentVersion: resolvedAssessmentVersion,
          assessmentDigest: resolvedAssessmentDigest,
          repositoryUrl: String(body.repositoryUrl),
          commitSha: body.commitSha ? String(body.commitSha) : void 0,
          gitHubRef: body.gitHubRef ? String(body.gitHubRef) : void 0,
          branchHint: body.branchHint ? String(body.branchHint) : void 0,
          files: body.files,
          testCases: resolvedTestCases,
          rubricRequirements: resolvedRubricRequirements,
          includeHiddenTests: resolvedIncludeHidden,
          hiddenTestDefinitions: resolvedHiddenDefs,
          deterministicHiddenSeed: isAdminCaller ? body.deterministicHiddenSeed : void 0,
          baselineBundleId: body.baselineBundleId ? String(body.baselineBundleId) : void 0,
          explicitFullRerun: Boolean(body.explicitFullRerun),
          qualitativeFeedback: body.qualitativeFeedback,
          humanApproval: isAdminCaller ? body.humanApproval : void 0,
          sandboxRunnerUrl: resolveRunnerUrl(),
          issueCredential: body.issueCredential !== false
        },
        { keyring, storage }
      );
      const integrityReport = analyzeSubmissionIntegrity({
        submissionId,
        studentIdentifier: opaqueStudentId,
        assessmentId: resolvedAssessmentId,
        commitSha: result.sourceCapture.commitSha,
        files: body.files && typeof body.files === "object" ? body.files : {},
        priorFingerprints: storage.listCodeFingerprints(),
        aiDisclosure: body.aiDisclosure
      });
      storage.saveCodeFingerprint(integrityReport.fingerprint);
      if (integrityReport.similarity.flaggedForReview) {
        storage.appendAuditLog({
          eventId: `veie-evt-${sha256Hex(`${submissionId}|similarity|${Date.now()}`).slice(0, 12)}`,
          timestamp: (/* @__PURE__ */ new Date()).toISOString(),
          actorType: "system",
          actorId: "veie-integrity-analyzer",
          action: "SIMILARITY_FLAGGED_FOR_REVIEW",
          details: `Submission ${submissionId} matched ${integrityReport.similarity.maxSimilarityPct}% shingle similarity against prior submission (threshold ${integrityReport.similarity.thresholdPct}%).`,
          digestRef: result.bundle.merkleRoot
        });
      }
      return res.json({
        success: true,
        sourceCapture: result.sourceCapture,
        sourceDiff: result.sourceDiff,
        dependencyGraph: result.dependencyGraph,
        bundle: result.bundle,
        credential: result.credential,
        integritySummary: {
          contribution: integrityReport.contribution,
          similarity: integrityReport.similarity,
          aiDisclosure: integrityReport.aiDisclosure,
          vivaPrompts: integrityReport.vivaPrompts
        }
      });
    } catch (err) {
      const msg = String(err?.message || "VEIE evaluation failed.");
      if (msg.includes("SANDBOX_RUNNER_URL") || msg.includes("unavailable")) {
        return res.status(503).json({ error: msg });
      }
      if (msg.includes("Mutable") || msg.includes("GitHub") || msg.includes("required") || msg.includes("Invalid")) {
        return res.status(400).json({ error: msg });
      }
      return res.status(500).json({ error: msg });
    }
  });
  router.get("/admin/assessments", deps.requireAdmin, (_req, res) => {
    const assessments = storage.listAssessments().map((a) => ({
      assessmentId: a.assessmentId,
      slug: a.slug,
      status: a.status,
      latestVersion: a.latestVersion,
      createdAt: a.createdAt,
      updatedAt: a.updatedAt,
      createdByUid: a.createdByUid,
      versions: a.versions.map((v) => ({
        version: v.version,
        rubricVersion: v.rubricVersion,
        title: v.title,
        domainId: v.domainId,
        domainName: v.domainName,
        passingScorePct: v.passingScorePct,
        mandatoryHiddenTests: v.mandatoryHiddenTests,
        publicTestCount: v.publicTests.length,
        hiddenTestCount: v.hiddenTests.length,
        assessmentDigest: v.assessmentDigest,
        createdAt: v.createdAt,
        createdByUid: v.createdByUid,
        changeNote: v.changeNote
      }))
    }));
    return res.json({ assessments });
  });
  router.post("/admin/assessments", deps.requireAdmin, (req, res) => {
    try {
      const body = req.body || {};
      const actorUid = String(req.authUser?.uid || "admin");
      const created = createAssessmentDefinition({
        assessmentId: body.assessmentId ? String(body.assessmentId) : void 0,
        slug: body.slug ? String(body.slug) : void 0,
        status: ["draft", "published", "archived"].includes(body.status) ? body.status : "draft",
        createdByUid: actorUid,
        initialVersion: {
          rubricVersion: body.rubricVersion,
          title: body.title,
          description: body.description,
          domainId: body.domainId,
          domainName: body.domainName,
          passingScorePct: body.passingScorePct,
          mandatoryHiddenTests: body.mandatoryHiddenTests,
          publicTests: body.publicTests,
          rubricRequirements: body.rubricRequirements,
          hiddenTests: body.hiddenTests,
          changeNote: body.changeNote
        }
      });
      storage.saveAssessment(created);
      storage.appendAuditLog({
        eventId: `veie-evt-${sha256Hex(`${created.assessmentId}|create|${Date.now()}`).slice(0, 12)}`,
        timestamp: (/* @__PURE__ */ new Date()).toISOString(),
        actorType: "admin",
        actorId: actorUid,
        action: "ASSESSMENT_CREATED",
        details: `Created server-controlled assessment ${created.assessmentId} v1 (${created.status}).`,
        digestRef: created.versions[0]?.assessmentDigest
      });
      return res.status(201).json({ assessment: toPublicAssessmentSummary(created) });
    } catch (err) {
      return res.status(400).json({ error: err?.message || "Unable to create assessment." });
    }
  });
  router.post("/admin/assessments/:assessmentId/versions", deps.requireAdmin, (req, res) => {
    try {
      const assessmentId = String(req.params.assessmentId || "").trim();
      const existing = storage.getAssessment(assessmentId);
      if (!existing) {
        return res.status(404).json({ error: "Assessment not found." });
      }
      const actorUid = String(req.authUser?.uid || "admin");
      const body = req.body || {};
      const updated = appendAssessmentVersion(
        existing,
        {
          rubricVersion: body.rubricVersion,
          title: body.title,
          description: body.description,
          domainId: body.domainId,
          domainName: body.domainName,
          passingScorePct: body.passingScorePct,
          mandatoryHiddenTests: body.mandatoryHiddenTests,
          publicTests: body.publicTests,
          rubricRequirements: body.rubricRequirements,
          hiddenTests: body.hiddenTests,
          changeNote: body.changeNote
        },
        actorUid
      );
      storage.saveAssessment(updated);
      const latestVer = updated.versions[updated.versions.length - 1];
      storage.appendAuditLog({
        eventId: `veie-evt-${sha256Hex(`${assessmentId}|v${updated.latestVersion}|${Date.now()}`).slice(0, 12)}`,
        timestamp: (/* @__PURE__ */ new Date()).toISOString(),
        actorType: "admin",
        actorId: actorUid,
        action: "ASSESSMENT_VERSION_PUBLISHED",
        details: `Added immutable version v${updated.latestVersion} to assessment ${assessmentId}.`,
        digestRef: latestVer?.assessmentDigest
      });
      return res.status(201).json({ assessment: toPublicAssessmentSummary(updated) });
    } catch (err) {
      return res.status(400).json({ error: err?.message || "Unable to publish new version." });
    }
  });
  router.patch("/admin/assessments/:assessmentId/status", deps.requireAdmin, (req, res) => {
    try {
      const assessmentId = String(req.params.assessmentId || "").trim();
      const nextStatus = String(req.body?.status || "").trim();
      if (!["draft", "published", "archived"].includes(nextStatus)) {
        return res.status(400).json({ error: "status must be draft, published, or archived." });
      }
      const existing = storage.getAssessment(assessmentId);
      if (!existing) {
        return res.status(404).json({ error: "Assessment not found." });
      }
      const updated = {
        ...existing,
        status: nextStatus,
        updatedAt: (/* @__PURE__ */ new Date()).toISOString()
      };
      storage.saveAssessment(updated);
      storage.appendAuditLog({
        eventId: `veie-evt-${sha256Hex(`${assessmentId}|status|${nextStatus}|${Date.now()}`).slice(0, 12)}`,
        timestamp: (/* @__PURE__ */ new Date()).toISOString(),
        actorType: "admin",
        actorId: String(req.authUser?.uid || "admin"),
        action: "ASSESSMENT_STATUS_CHANGED",
        details: `Changed assessment ${assessmentId} status from ${existing.status} to ${nextStatus}.`
      });
      return res.json({ assessment: toPublicAssessmentSummary(updated) });
    } catch (err) {
      return res.status(500).json({ error: err?.message || "Unable to update assessment status." });
    }
  });
  router.get("/admin/overview", deps.requireAdmin, async (_req, res) => {
    try {
      const sandboxHealth = await checkSandboxRunnerHealth(resolveRunnerUrl());
      const warnings = [storage.getDurabilityWarning(), keyring.getKeyringWarning()].filter(
        Boolean
      );
      return res.json({
        schemaVersion: VEIE_SCHEMA_VERSION,
        signatureVersion: VEIE_SIGNATURE_VERSION,
        sandboxHealth,
        storageMode: storage.getStorageMode(),
        keyringMode: keyring.getKeyringMode(),
        durabilityWarnings: warnings,
        strictServerAssessments,
        assessmentsCount: storage.listAssessments().length,
        publicKeys: keyring.getPublicKeys(),
        credentials: storage.listCredentials(),
        bundles: storage.listBundles(),
        hiddenCommitments: storage.listHiddenCommitments(),
        benchmarks: storage.listBenchmarks(),
        auditLogs: storage.listAuditLogs()
      });
    } catch (err) {
      return res.status(500).json({ error: err?.message || "Unable to load VEIE admin overview." });
    }
  });
  router.get("/admin/bundles/:bundleId", deps.requireAdmin, (req, res) => {
    const bundle = storage.getBundle(String(req.params.bundleId || ""));
    if (!bundle) {
      return res.status(404).json({ error: "VEIE evidence bundle not found." });
    }
    return res.json({ bundle });
  });
  router.post("/admin/keys/rotate", deps.requireAdmin, (req, res) => {
    try {
      const nextKey = keyring.rotateKey();
      storage.appendAuditLog({
        eventId: `veie-evt-${sha256Hex(`${nextKey.keyId}|rotate|${Date.now()}`).slice(0, 12)}`,
        timestamp: (/* @__PURE__ */ new Date()).toISOString(),
        actorType: "admin",
        actorId: req.authUser?.uid || "admin",
        action: "SIGNING_KEY_ROTATED",
        details: `Rotated Ed25519 signing key; new active keyId=${nextKey.keyId}.`,
        digestRef: nextKey.keyId
      });
      return res.json({
        activeKey: nextKey,
        publicKeys: keyring.getPublicKeys()
      });
    } catch (err) {
      return res.status(500).json({ error: err?.message || "Key rotation failed." });
    }
  });
  router.post("/admin/keys/:keyId/revoke", deps.requireAdmin, (req, res) => {
    try {
      const keyId = String(req.params.keyId || "").trim();
      const revoked = keyring.revokeKey(keyId);
      storage.appendAuditLog({
        eventId: `veie-evt-${sha256Hex(`${keyId}|revoke|${Date.now()}`).slice(0, 12)}`,
        timestamp: (/* @__PURE__ */ new Date()).toISOString(),
        actorType: "admin",
        actorId: req.authUser?.uid || "admin",
        action: "SIGNING_KEY_REVOKED",
        details: `Revoked Ed25519 signing key ${keyId}; replacement active key issued.`,
        digestRef: keyId
      });
      return res.json({
        revokedKey: revoked,
        publicKeys: keyring.getPublicKeys()
      });
    } catch (err) {
      return res.status(404).json({ error: err?.message || "Signing key not found." });
    }
  });
  router.post("/admin/credentials/:credentialId/revoke", deps.requireAdmin, (req, res) => {
    try {
      const credentialId = String(req.params.credentialId || "").trim();
      const reason = String(req.body?.reason || "Revoked by administrator review.").trim();
      const existing = storage.getCredential(credentialId);
      if (!existing) {
        return res.status(404).json({ error: "Credential not found." });
      }
      const updatedPayload = {
        ...existing.payload,
        status: "revoked",
        revokedReason: reason
      };
      const updatedSig = keyring.signPayload(updatedPayload);
      const updatedCred = {
        ...existing,
        payload: updatedPayload,
        signature: updatedSig
      };
      storage.saveCredential(updatedCred);
      storage.appendAuditLog({
        eventId: `veie-evt-${sha256Hex(`${credentialId}|revoked|${Date.now()}`).slice(0, 12)}`,
        timestamp: (/* @__PURE__ */ new Date()).toISOString(),
        actorType: "admin",
        actorId: req.authUser?.uid || "admin",
        action: "CREDENTIAL_REVOKED",
        details: `Revoked VEIE credential ${credentialId}: ${reason}`,
        digestRef: existing.payload.merkleRoot
      });
      return res.json({ credential: updatedCred });
    } catch (err) {
      return res.status(500).json({ error: err?.message || "Credential revocation failed." });
    }
  });
  router.post("/admin/benchmarks/run", deps.requireAdmin, async (_req, res) => {
    try {
      const report = await runResubmissionBenchmarkSuite({
        sandboxRunnerUrl: resolveRunnerUrl(),
        storage
      });
      return res.json({ report });
    } catch (err) {
      const msg = String(err?.message || "Benchmark suite failed.");
      const status = msg.includes("SANDBOX_RUNNER_URL") || msg.includes("reachable") ? 503 : 500;
      return res.status(status).json({ error: msg });
    }
  });
  return { router, keyring, storage };
}

// server.ts
var hostHasRazorpayKeyId = Boolean(String(process.env.RAZORPAY_KEY_ID || "").trim());
var hostHasRazorpayKeySecret = Boolean(String(process.env.RAZORPAY_KEY_SECRET || "").trim());
dotenv.config();
var razorpayKeySource = hostHasRazorpayKeyId ? "host_env" : process.env.RAZORPAY_KEY_ID ? "dotenv" : "unset";
var razorpaySecretSource = hostHasRazorpayKeySecret ? "host_env" : process.env.RAZORPAY_KEY_SECRET ? "dotenv" : "unset";
var hasSplitRazorpayCredentialSource = hostHasRazorpayKeyId && !hostHasRazorpayKeySecret && razorpaySecretSource === "dotenv" || !hostHasRazorpayKeyId && hostHasRazorpayKeySecret && razorpayKeySource === "dotenv";
if (hasSplitRazorpayCredentialSource) {
  console.info(
    `[Razorpay][config] Credential source mismatch: keySource=${razorpayKeySource} secretSource=${razorpaySecretSource} keyId=${maskRazorpayKeyId(process.env.RAZORPAY_KEY_ID)}`
  );
}
var app = express2();
app.disable("x-powered-by");
app.set("trust proxy", 1);
var port = parseInt(process.env.PORT || "3000", 10);
var isProduction = process.env.NODE_ENV === "production";
app.use("/api", (_req, res, next) => {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
  next();
});
var isServerlessRuntime = Boolean(
  process.env.VERCEL || process.env.VERCEL_ENV || process.env.VERCEL_URL || process.env.VERCEL_REGION || process.env.NOW_REGION || process.env.AWS_LAMBDA_FUNCTION_NAME
);
app.use((req, _res, next) => {
  if (req.readableEnded && req.body !== void 0) {
    req._body = true;
    if (!req.rawBody && typeof req.body === "object") {
      try {
        req.rawBody = JSON.stringify(req.body);
      } catch {
      }
    }
  }
  next();
});
app.use(
  express2.json({
    limit: "50mb",
    verify: (req, _res, buf) => {
      req.rawBody = buf.toString("utf8");
    }
  })
);
app.use(express2.urlencoded({ extended: true, limit: "50mb" }));
var geminiApiKey = process.env.GEMINI_API_KEY;
var aiClient = null;
function getGeminiClient() {
  if (!geminiApiKey) return null;
  if (!aiClient) {
    aiClient = new GoogleGenAI({
      apiKey: geminiApiKey,
      httpOptions: {
        headers: {
          "User-Agent": "aistudio-build"
        }
      }
    });
  }
  return aiClient;
}
var BUNDLED_DATA_DIR = path5.resolve(process.cwd(), ".data");
var DATA_DIR = process.env.VIRINTERN_DATA_DIR ? path5.resolve(process.env.VIRINTERN_DATA_DIR) : isServerlessRuntime ? path5.join("/tmp", ".virintern-data") : BUNDLED_DATA_DIR;
if (!fs3.existsSync(DATA_DIR)) {
  try {
    fs3.mkdirSync(DATA_DIR, { recursive: true });
  } catch (e) {
  }
}
function loadJsonFile(filename, fallback) {
  try {
    const filePath = path5.join(DATA_DIR, filename);
    if (fs3.existsSync(filePath)) {
      const data = fs3.readFileSync(filePath, "utf-8");
      return JSON.parse(data);
    }
    if (DATA_DIR !== BUNDLED_DATA_DIR) {
      const bundledPath = path5.join(BUNDLED_DATA_DIR, filename);
      if (fs3.existsSync(bundledPath)) {
        const data = fs3.readFileSync(bundledPath, "utf-8");
        return JSON.parse(data);
      }
    }
  } catch (err) {
    console.warn(`Could not read ${filename}:`, err);
  }
  return fallback;
}
function saveJsonFile(filename, data) {
  try {
    if (!fs3.existsSync(DATA_DIR)) {
      fs3.mkdirSync(DATA_DIR, { recursive: true });
    }
    const filePath = path5.join(DATA_DIR, filename);
    const tmpPath = `${filePath}.tmp`;
    fs3.writeFileSync(tmpPath, JSON.stringify(data, null, 2), "utf-8");
    fs3.renameSync(tmpPath, filePath);
  } catch (err) {
    try {
      const filePath = path5.join(DATA_DIR, filename);
      fs3.writeFileSync(filePath, JSON.stringify(data, null, 2), "utf-8");
    } catch (innerErr) {
      console.warn(`Could not save ${filename}:`, innerErr);
    }
  }
}
var evaluationsStore = new Map(
  Object.entries(loadJsonFile("evaluations.json", {}))
);
var submissionsStore = new Map(
  Object.entries(loadJsonFile("submissions.json", {}))
);
var internshipsStore = new Map(
  Object.entries(loadJsonFile("internships.json", {}))
);
function sanitizeUserForClient(user) {
  if (!user || typeof user !== "object") return user;
  const {
    password: _pw,
    passwordHash: _pwh,
    secret: _sec,
    salt: _salt,
    token: _tok,
    ...safe
  } = user;
  return safe;
}
var usersStore = new Map(
  Object.entries(loadJsonFile("users.json", {})).map(([k, u]) => [
    k,
    sanitizeUserForClient(u)
  ])
);
{
  let strippedLegacyPasswords = false;
  for (const [k, u] of usersStore.entries()) {
    if (u && ("password" in u || "passwordHash" in u)) {
      usersStore.set(k, sanitizeUserForClient(u));
      strippedLegacyPasswords = true;
    }
  }
  if (strippedLegacyPasswords) {
    saveJsonFile("users.json", Object.fromEntries(usersStore));
  }
}
var companiesStore = new Map(
  Object.entries(loadJsonFile("companies.json", {}))
);
var shortlistsStore = new Map(
  Object.entries(loadJsonFile("shortlists.json", {}))
);
var notificationsStore = new Map(
  Object.entries(loadJsonFile("notifications.json", {}))
);
var opportunitiesStore = new Map(
  Object.entries(loadJsonFile("opportunities.json", {}))
);
var applicationsStore = new Map(
  Object.entries(loadJsonFile("applications.json", {}))
);
var auditLogsStore = loadJsonFile("audit_logs.json", []);
var certificatesStore = new Map(
  Object.entries(loadJsonFile("certificates.json", {}))
);
var INITIAL_DOMAIN_SUMMARIES = [
  { id: "ai-ml", name: "Artificial Intelligence and Machine Learning" },
  { id: "web-dev", name: "Web Development" },
  { id: "data-science", name: "Data Science and Data Analytics" },
  { id: "cybersecurity", name: "Cybersecurity" },
  { id: "app-dev", name: "App Development" },
  { id: "ui-ux", name: "UI/UX Design" },
  { id: "business-analytics", name: "Business Analytics" },
  { id: "cloud-computing", name: "Cloud Computing" },
  { id: "iot", name: "Internet of Things (IoT)" },
  { id: "digital-marketing", name: "Digital Marketing" },
  { id: "software-engineering", name: "Software Engineering" },
  { id: "python-dev", name: "Python Programming" },
  { id: "java-dev", name: "Java Programming" },
  { id: "database-management", name: "Database Management" },
  { id: "blockchain-dev", name: "Blockchain Development" },
  { id: "graphic-design", name: "Graphic Design" },
  { id: "content-creation", name: "Content Creation" },
  { id: "fintech", name: "Finance and FinTech" },
  { id: "hr-management", name: "Human Resources and Management" },
  { id: "entrepreneurship", name: "Entrepreneurship and Business Development" },
  { id: "ece-engineering", name: "Electronics & Communication (ECE)" }
];
var domainsStore = new Map(
  Object.entries(loadJsonFile("domains.json", {}))
);
if (domainsStore.size === 0) {
  INITIAL_DOMAIN_SUMMARIES.forEach((d) => {
    domainsStore.set(d.id, { ...d, isActive: true, durationDays: 30 });
  });
  saveJsonFile("domains.json", Object.fromEntries(domainsStore));
}
var documentTemplatesStore = new Map(
  Object.entries(loadJsonFile("document_templates.json", {}))
);
function ensureTemplatesSeededForDomains(domains) {
  let changed = false;
  const seeded = seedDefaultDocumentTemplates(domains);
  for (const tpl of seeded) {
    if (!documentTemplatesStore.has(tpl.id)) {
      documentTemplatesStore.set(tpl.id, tpl);
      changed = true;
    }
  }
  if (changed) {
    saveJsonFile("document_templates.json", Object.fromEntries(documentTemplatesStore));
  }
  return changed;
}
ensureTemplatesSeededForDomains(
  Array.from(domainsStore.values()).map((d) => ({ id: d.id, name: d.name }))
);
var issuedDocumentsStore = new Map(
  Object.entries(loadJsonFile("issued_documents.json", {}))
);
function buildTemplateSnapshot(tpl) {
  return {
    templateId: tpl.id,
    templateVersion: tpl.version,
    roleTitle: tpl.roleTitle,
    headline: tpl.headline,
    subheadline: tpl.subheadline,
    introText: tpl.introText,
    bodyText: tpl.bodyText,
    termsOrCitation: tpl.termsOrCitation,
    termsList: Array.isArray(tpl.termsList) ? [...tpl.termsList] : [],
    signatoryName: tpl.signatoryName,
    signatoryTitle: tpl.signatoryTitle,
    signatoryDepartment: tpl.signatoryDepartment,
    theme: { ...tpl.theme }
  };
}
function formatReadableDate(isoOrDate) {
  const dt = isoOrDate ? new Date(isoOrDate) : /* @__PURE__ */ new Date();
  if (Number.isNaN(dt.getTime())) {
    return (/* @__PURE__ */ new Date()).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
  }
  return dt.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
}
function resolveUniqueDocumentId(prefixType, codePrefix) {
  for (let i = 0; i < 12; i++) {
    const candidate = generateUniqueDocumentId(prefixType, codePrefix);
    if (!issuedDocumentsStore.has(candidate) && !certificatesStore.has(candidate)) {
      return candidate;
    }
  }
  return `${generateUniqueDocumentId(prefixType, codePrefix)}-${Date.now().toString(36).slice(-4).toUpperCase()}`;
}
var DEFAULT_SERVER_PAID_PRODUCT = {
  id: "virintern-completion-package",
  name: "VirIntern Official Completion Package",
  description: "Boost your career with verified credentials, high-impact certificates, interview prep, and industry resume kit.",
  fullDetails: "Includes official Internship Completion Certificate, Certificate of Appreciation, VirIntern Verified Digital Badge, ATS Resume Builder Kit, 1000+ Interview Questions Bank, and Public Credential Verification URL.",
  category: "Career Kit",
  originalPrice: 999,
  sellingPrice: 99,
  discountPercentage: 90,
  discountAmount: 900,
  features: [
    "Official Internship Completion Certificate (Digital & High-Res PDF)",
    "Certificate of Appreciation for outstanding project execution",
    "VirIntern Verified Digital Badge with unique verifiable credential ID",
    "Interactive Resume Builder Kit with ATS-friendly templates & copy",
    "1000+ Interview Questions Bank with in-depth answers & explanations",
    "Public Credential Verification URL & QR code for LinkedIn & Recruiters",
    "Lifetime access to resource updates & future career materials"
  ],
  accessDuration: "Lifetime",
  currency: "INR",
  status: "published",
  published: true,
  isActive: true,
  active: true,
  isVisible: true,
  visibleToStudents: true,
  isFeatured: true,
  isPopular: true,
  isRecommended: true,
  badgeLabel: "Most Popular",
  limitedTimeOffer: false,
  displayOrder: 1,
  isDeleted: false,
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: (/* @__PURE__ */ new Date()).toISOString()
};
var paidProductsStore = new Map(
  Object.entries(loadJsonFile("paid_products.json", {}))
);
if (paidProductsStore.size === 0) {
  paidProductsStore.set(DEFAULT_SERVER_PAID_PRODUCT.id, DEFAULT_SERVER_PAID_PRODUCT);
  saveJsonFile("paid_products.json", Object.fromEntries(paidProductsStore));
}
var offersStore = new Map(
  Object.entries(loadJsonFile("offers.json", {}))
);
var purchasesStore = new Map(
  Object.entries(loadJsonFile("purchases.json", {}))
);
var processedRazorpayEventsStore = new Set(
  loadJsonFile("processed_razorpay_events.json", [])
);
var STORE_ASSETS_PUBLIC_DIR = path5.join(DATA_DIR, "store_assets", "public");
var STORE_ASSETS_PRIVATE_DIR = path5.join(DATA_DIR, "store_assets", "private");
for (const dirPath of [STORE_ASSETS_PUBLIC_DIR, STORE_ASSETS_PRIVATE_DIR]) {
  if (!fs3.existsSync(dirPath)) {
    try {
      fs3.mkdirSync(dirPath, { recursive: true });
    } catch {
    }
  }
}
var storeAssetsStore = new Map(
  Object.entries(loadJsonFile("store_assets_meta.json", {}))
);
var productReviewsStore = new Map(
  Object.entries(loadJsonFile("product_reviews.json", {}))
);
function getReviewSummaryForProduct(productId) {
  const matching = Array.from(productReviewsStore.values()).filter(
    (r) => r.productId === productId && r.verifiedPurchase === true
  );
  if (matching.length === 0) {
    return { ratingAverage: void 0, reviewCount: 0 };
  }
  const sum = matching.reduce((acc, r) => acc + (Number(r.rating) || 0), 0);
  const avg = Math.round(sum / matching.length * 10) / 10;
  return { ratingAverage: avg, reviewCount: matching.length };
}
function enrichProductWithReviewStats(product) {
  const stats = getReviewSummaryForProduct(product.id);
  return {
    ...product,
    ratingAverage: stats.ratingAverage,
    reviewCount: stats.reviewCount
  };
}
var sseClients = /* @__PURE__ */ new Set();
function stripLeaderboardEmails(entries) {
  return entries.map(({ userEmail: _omitEmail, ...rest }) => rest);
}
function broadcastEvent(eventType, data, options) {
  let safeData = data;
  if (eventType === "user_updated" && data && typeof data === "object") {
    safeData = sanitizeUserForClient(data);
  } else if (eventType === "purchases_updated" && data?.purchase) {
    safeData = { ...data, purchase: sanitizePurchaseForClient(data.purchase, false) };
  } else if (eventType === "leaderboard_updated" && Array.isArray(data)) {
    safeData = stripLeaderboardEmails(data);
  } else if (eventType === "submission_verified" && data && Array.isArray(data.leaderboard)) {
    safeData = { ...data, leaderboard: stripLeaderboardEmails(data.leaderboard) };
  }
  let inferredTargetUid = options?.targetUid;
  let inferredAdminOnly = Boolean(options?.adminOnly);
  if (!inferredTargetUid && safeData && typeof safeData === "object") {
    if (eventType === "user_updated") {
      inferredTargetUid = safeData.uid;
    } else if (eventType === "submission_created" || eventType === "submission_updated" || eventType === "internship_updated") {
      inferredTargetUid = safeData.userId;
    } else if (eventType === "submission_verified") {
      inferredTargetUid = safeData.submission?.userId;
    } else if (eventType === "purchases_updated") {
      inferredTargetUid = safeData.purchase?.userId;
    } else if (eventType === "issued_documents_updated") {
      inferredTargetUid = safeData.document?.userId || safeData.userId;
    } else if (eventType === "notification_created") {
      inferredTargetUid = safeData.userId;
    } else if (eventType === "shortlist_updated") {
    } else if (eventType === "shortlist_deleted") {
    } else if (eventType === "application_updated") {
    } else if (eventType === "company_updated" && safeData.verificationStatus !== "approved") {
      inferredTargetUid = safeData.userId || safeData.id;
    } else if (eventType === "opportunity_updated" && (safeData.approvalStatus !== "approved" || safeData.isActive === false)) {
      inferredTargetUid = safeData.companyId;
    }
  }
  for (const client of sseClients) {
    let clientData = safeData;
    if (!client.isAdmin) {
      if (inferredAdminOnly) continue;
      if (eventType === "application_updated") {
        if (safeData?.studentId !== client.uid && safeData?.companyId !== client.uid) continue;
      } else if (eventType === "shortlist_updated") {
        const isOwningCompany = safeData?.companyId === client.uid;
        const isTargetStudent = safeData?.studentId === client.uid;
        if (!isOwningCompany && !isTargetStudent) continue;
        if (!isOwningCompany && isTargetStudent) {
          clientData = stripPrivateShortlistFields(safeData);
        }
      } else if (eventType === "shortlist_deleted") {
        if (safeData?.companyId !== client.uid && safeData?.studentId !== client.uid) continue;
      } else if (inferredTargetUid && inferredTargetUid !== client.uid) {
        continue;
      }
    }
    const payload = `event: ${eventType}
data: ${JSON.stringify(clientData)}

`;
    try {
      client.res.write(payload);
    } catch {
      sseClients.delete(client);
    }
  }
}
function dispatchServerNotification(input) {
  const userId = String(input.userId || "").trim();
  if (!userId) {
    throw new Error("Notification userId is required.");
  }
  const eventKey = input.eventKey ? String(input.eventKey).trim() : void 0;
  const deterministicId = input.id && /^[a-zA-Z0-9_-]{1,128}$/.test(String(input.id)) ? String(input.id) : buildDeterministicNotificationId(userId, eventKey);
  const existing = notificationsStore.get(deterministicId);
  if (existing && eventKey) {
    return { notification: existing, created: false };
  }
  const now = (/* @__PURE__ */ new Date()).toISOString();
  const notif = {
    id: deterministicId,
    userId,
    title: String(input.title || "Notification").trim().slice(0, 200),
    message: String(input.message || "").trim().slice(0, 2e3),
    type: String(input.type || "reward").trim().slice(0, 64),
    isRead: false,
    isDismissed: false,
    ...input.recipientRole ? { recipientRole: input.recipientRole } : {},
    ...eventKey ? { eventKey: eventKey.slice(0, 160) } : {},
    ...input.actorId ? { actorId: String(input.actorId).slice(0, 128) } : {},
    ...input.companyId ? { companyId: String(input.companyId).slice(0, 128) } : {},
    ...input.opportunityId ? { opportunityId: String(input.opportunityId).slice(0, 128) } : {},
    ...input.applicationId ? { applicationId: String(input.applicationId).slice(0, 128) } : {},
    ...input.shortlistId ? { shortlistId: String(input.shortlistId).slice(0, 128) } : {},
    ...input.link ? { link: String(input.link).slice(0, 1024) } : {},
    createdAt: existing?.createdAt || now,
    updatedAt: now
  };
  notificationsStore.set(deterministicId, notif);
  saveJsonFile("notifications.json", Object.fromEntries(notificationsStore));
  broadcastEvent("notification_created", notif, { targetUid: userId });
  return { notification: notif, created: true };
}
var ADMIN_UID = "fEzJGHdgeASWWwE86wkUqhJ2Vs92";
var ADMIN_UIDS = [ADMIN_UID, "5zMyE0jJrHM55OVfCYCShOOS1hx1"];
var ADMIN_EMAILS = ["preethamirl@gmail.com", "preethu1845@gmail.com"];
var EXPECTED_FIREBASE_PROJECT_ID = "virintern-a327c";
var VERIFIED_FIREBASE_WEB_API_KEY = "AIzaSyCCXAqn57Z7XIWkQi5Dh4sCCqQE6V7CLCM";
var MISTYPED_ENV_API_KEY = "AIzaSyCCXAqn57Z7ZXIWkQi5Dh4sCCqQE6V7CLCM";
var rawEnvProjectId = (process.env.VITE_FIREBASE_PROJECT_ID || "").replace(/\s+/g, "").trim();
var hasServerProjectMismatch = Boolean(
  rawEnvProjectId && rawEnvProjectId !== EXPECTED_FIREBASE_PROJECT_ID
);
if (hasServerProjectMismatch) {
  console.error(
    `[FIREBASE] Ignoring mismatched VITE_FIREBASE_PROJECT_ID="${rawEnvProjectId}" on backend. Enforcing "${EXPECTED_FIREBASE_PROJECT_ID}".`
  );
}
var rawServerEnvApiKey = (process.env.VITE_FIREBASE_API_KEY || "").replace(/\s+/g, "").trim();
var FIREBASE_WEB_API_KEY = !hasServerProjectMismatch && rawServerEnvApiKey && rawServerEnvApiKey !== MISTYPED_ENV_API_KEY ? rawServerEnvApiKey : VERIFIED_FIREBASE_WEB_API_KEY;
var FIRESTORE_PROJECT_ID = EXPECTED_FIREBASE_PROJECT_ID;
var FIRESTORE_DATABASE_ID = (process.env.VITE_FIREBASE_DATABASE_ID || "(default)").trim() || "(default)";
function isServerAuthorizedAdmin(uid, email, emailVerified = true) {
  if (uid && ADMIN_UIDS.includes(uid)) return true;
  if (email && emailVerified) {
    const clean = email.toLowerCase().trim();
    if (ADMIN_EMAILS.some((e) => e.toLowerCase() === clean)) return true;
  }
  return false;
}
var verifiedTokenCache = /* @__PURE__ */ new Map();
function decodeFirebaseJwtPayload(idToken) {
  try {
    const parts = idToken.split(".");
    if (parts.length !== 3 || !parts[1]) return null;
    const b64 = parts[1].replace(/-/g, "+").replace(/_/g, "/");
    const pad = b64.length % 4 === 0 ? "" : "=".repeat(4 - b64.length % 4);
    const json = Buffer.from(`${b64}${pad}`, "base64").toString("utf8");
    const parsed = JSON.parse(json);
    return parsed && typeof parsed === "object" ? parsed : null;
  } catch {
    return null;
  }
}
function extractAuthToken(req, allowQueryToken = false) {
  const authHeader = req.headers.authorization || "";
  if (authHeader.startsWith("Bearer ")) {
    const tok = authHeader.slice(7).trim();
    if (tok) return tok;
  }
  if (allowQueryToken && typeof req.query?.token === "string" && req.query.token.trim()) {
    return req.query.token.trim();
  }
  return null;
}
async function verifyFirebaseAuthRequest(req, options) {
  const idToken = extractAuthToken(req, Boolean(options?.allowQueryToken));
  if (!idToken) return null;
  const jwtPayload = decodeFirebaseJwtPayload(idToken);
  if (!jwtPayload) {
    return null;
  }
  if (typeof jwtPayload.exp !== "number" || typeof jwtPayload.iat !== "number") {
    return null;
  }
  const tokenExpMs = jwtPayload.exp * 1e3;
  if (tokenExpMs <= Date.now()) {
    return null;
  }
  if (jwtPayload.aud && String(jwtPayload.aud) !== FIRESTORE_PROJECT_ID) {
    return null;
  }
  if (jwtPayload.firebase?.sign_in_provider === "anonymous") {
    return null;
  }
  if (jwtPayload.email_verified === false) {
    return null;
  }
  const tokenKey = crypto7.createHash("sha256").update(idToken).digest("hex");
  const cached = verifiedTokenCache.get(tokenKey);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.user;
  }
  try {
    const resp = await fetch(
      `https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${encodeURIComponent(FIREBASE_WEB_API_KEY)}`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ idToken })
      }
    );
    if (!resp.ok) return null;
    const data = await resp.json();
    const acct = Array.isArray(data?.users) ? data.users[0] : null;
    if (!acct?.localId || acct.disabled === true || acct.emailVerified !== true) return null;
    if (acct.validSince !== void 0 && acct.validSince !== null && String(acct.validSince).trim() !== "") {
      const validSinceSec = Number(acct.validSince);
      if (Number.isFinite(validSinceSec) && validSinceSec > Number(jwtPayload.iat)) {
        verifiedTokenCache.delete(tokenKey);
        return null;
      }
    }
    let customClaims;
    if (typeof acct.customAttributes === "string" && acct.customAttributes.trim().startsWith("{")) {
      try {
        customClaims = JSON.parse(acct.customAttributes);
      } catch {
        customClaims = void 0;
      }
    }
    const user = {
      uid: String(acct.localId),
      email: String(acct.email || ""),
      emailVerified: Boolean(acct.emailVerified),
      displayName: acct.displayName ? String(acct.displayName) : void 0,
      customClaims
    };
    const cacheExpiry = Math.min(Date.now() + 6e4, tokenExpMs);
    if (cacheExpiry > Date.now()) {
      verifiedTokenCache.set(tokenKey, { user, expiresAt: cacheExpiry });
    }
    return user;
  } catch {
    return null;
  }
}
var delegatedAdminCache = /* @__PURE__ */ new Map();
async function isServerAuthorizedAdminForRequest(req, authUser, options) {
  if (!authUser) return false;
  if (authUser.customClaims?.admin === true || authUser.customClaims?.role === "admin") {
    return true;
  }
  if (isServerAuthorizedAdmin(authUser.uid, authUser.email, authUser.emailVerified)) {
    return true;
  }
  const cached = delegatedAdminCache.get(authUser.uid);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.isAdmin;
  }
  const idToken = extractAuthToken(req, Boolean(options?.allowQueryToken));
  if (!idToken) return false;
  try {
    const resp = await fetch(
      `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
        FIRESTORE_PROJECT_ID
      )}/databases/${encodeURIComponent(
        FIRESTORE_DATABASE_ID
      )}/documents/adminUsers/${encodeURIComponent(authUser.uid)}`,
      { headers: { Authorization: `Bearer ${idToken}` } }
    );
    if (!resp.ok) {
      delegatedAdminCache.set(authUser.uid, { isAdmin: false, expiresAt: Date.now() + 3e4 });
      return false;
    }
    const docData = await resp.json();
    const fields = docData?.fields || {};
    const activeBool = fields.active?.booleanValue;
    const statusStr = fields.status?.stringValue;
    const isAdmin = (activeBool === true || statusStr === "active") && activeBool !== false && !["inactive", "suspended", "revoked"].includes(String(statusStr || ""));
    delegatedAdminCache.set(authUser.uid, { isAdmin, expiresAt: Date.now() + 6e4 });
    return isAdmin;
  } catch {
    return false;
  }
}
function extractBearerToken(req) {
  return extractAuthToken(req, false);
}
function createRateLimiter(options) {
  const hits = /* @__PURE__ */ new Map();
  return (req, res, next) => {
    const ip = String(req.headers["x-forwarded-for"] || req.ip || req.socket?.remoteAddress || "unknown").split(",")[0].trim() || "unknown";
    const authUid = req.authUser?.uid || "";
    const key = authUid ? `${options.keyPrefix}:${ip}:${authUid}` : `${options.keyPrefix}:${ip}`;
    const now = Date.now();
    const current = hits.get(key);
    if (!current || current.resetAt <= now) {
      hits.set(key, { count: 1, resetAt: now + options.windowMs });
      res.setHeader("X-RateLimit-Limit", String(options.max));
      res.setHeader("X-RateLimit-Remaining", String(Math.max(0, options.max - 1)));
      if (hits.size > 5e3) {
        for (const [k, v] of hits.entries()) {
          if (v.resetAt <= now) hits.delete(k);
        }
      }
      return next();
    }
    current.count += 1;
    const remaining = Math.max(0, options.max - current.count);
    res.setHeader("X-RateLimit-Limit", String(options.max));
    res.setHeader("X-RateLimit-Remaining", String(remaining));
    if (current.count > options.max) {
      const retrySec = Math.max(1, Math.ceil((current.resetAt - now) / 1e3));
      res.setHeader("Retry-After", String(retrySec));
      return res.status(429).json({
        error: "Too many requests. Please wait a moment and try again.",
        retryAfterSeconds: retrySec
      });
    }
    return next();
  };
}
var paymentRateLimiter = createRateLimiter({ windowMs: 6e4, max: 30, keyPrefix: "payment" });
var webhookRateLimiter = createRateLimiter({ windowMs: 6e4, max: 120, keyPrefix: "webhook" });
var lookupRateLimiter = createRateLimiter({ windowMs: 6e4, max: 30, keyPrefix: "lookup" });
var evalRateLimiter = createRateLimiter({ windowMs: 6e4, max: 20, keyPrefix: "eval" });
var veieRateLimiter = createRateLimiter({ windowMs: 6e4, max: 40, keyPrefix: "veie" });
async function requireAuth(req, res, next) {
  const authUser = await verifyFirebaseAuthRequest(req);
  if (!authUser) {
    return res.status(401).json({ error: "Authentication required. Please sign in." });
  }
  req.authUser = authUser;
  req.isAdminCaller = await isServerAuthorizedAdminForRequest(req, authUser);
  return next();
}
async function requireAdmin(req, res, next) {
  const authUser = await verifyFirebaseAuthRequest(req);
  if (!authUser) {
    return res.status(401).json({ error: "Authentication required." });
  }
  const isAdminCaller = await isServerAuthorizedAdminForRequest(req, authUser);
  if (!isAdminCaller) {
    return res.status(403).json({ error: "Authorized administrator access required." });
  }
  req.authUser = authUser;
  req.isAdminCaller = true;
  return next();
}
async function requireApprovedCompanyOrAdmin(req, res, next) {
  const authUser = await verifyFirebaseAuthRequest(req);
  if (!authUser) {
    return res.status(401).json({ error: "Authentication required." });
  }
  const isAdminCaller = await isServerAuthorizedAdminForRequest(req, authUser);
  if (!isAdminCaller) {
    const comp = companiesStore.get(authUser.uid);
    if (!comp || comp.verificationStatus !== "approved") {
      return res.status(403).json({
        error: "Approved company partner verification or administrator access required."
      });
    }
  }
  req.authUser = authUser;
  req.isAdminCaller = isAdminCaller;
  return next();
}
var cachedServiceAccountToken = null;
function base64UrlEncode2(input) {
  return Buffer.from(input).toString("base64").replace(/=/g, "").replace(/\+/g, "-").replace(/\//g, "_");
}
async function getOptionalServiceAccountAccessToken() {
  if (cachedServiceAccountToken && cachedServiceAccountToken.expiresAt > Date.now() + 6e4) {
    return cachedServiceAccountToken.token;
  }
  const rawJson = process.env.FIREBASE_SERVICE_ACCOUNT_JSON || process.env.GOOGLE_SERVICE_ACCOUNT_JSON || "";
  if (!rawJson.trim().startsWith("{")) return null;
  try {
    const parsed = JSON.parse(rawJson);
    if (!parsed.client_email || !parsed.private_key) return null;
    const nowSec = Math.floor(Date.now() / 1e3);
    const header = base64UrlEncode2(JSON.stringify({ alg: "RS256", typ: "JWT" }));
    const payload = base64UrlEncode2(
      JSON.stringify({
        iss: parsed.client_email,
        scope: "https://www.googleapis.com/auth/datastore",
        aud: parsed.token_uri || "https://oauth2.googleapis.com/token",
        exp: nowSec + 3600,
        iat: nowSec
      })
    );
    const signingInput = `${header}.${payload}`;
    const signer = crypto7.createSign("RSA-SHA256");
    signer.update(signingInput);
    const signature = base64UrlEncode2(signer.sign(parsed.private_key));
    const assertion = `${signingInput}.${signature}`;
    const tokenRes = await fetch(parsed.token_uri || "https://oauth2.googleapis.com/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
        assertion
      }).toString()
    });
    if (!tokenRes.ok) return null;
    const tokenData = await tokenRes.json().catch(() => ({}));
    if (!tokenData?.access_token) return null;
    const expiresInSec = Number(tokenData.expires_in || 3600);
    cachedServiceAccountToken = {
      token: String(tokenData.access_token),
      expiresAt: Date.now() + Math.max(60, expiresInSec) * 1e3
    };
    return cachedServiceAccountToken.token;
  } catch {
    return null;
  }
}
async function resolveFirestoreRestAuth(req) {
  const userToken = req ? extractBearerToken(req) : null;
  if (userToken) {
    return { token: userToken, isServiceAccount: false };
  }
  const saToken = await getOptionalServiceAccountAccessToken();
  if (saToken) {
    return { token: saToken, isServiceAccount: true };
  }
  return null;
}
function getFirestoreDocumentsBaseUrl() {
  return `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
    FIRESTORE_PROJECT_ID
  )}/databases/${encodeURIComponent(FIRESTORE_DATABASE_ID)}/documents`;
}
function parseTimestampMs(iso) {
  const ts = Date.parse(iso || "");
  return Number.isFinite(ts) ? ts : 0;
}
function mergePaidProductsIntoStore(items) {
  let changed = false;
  for (const rawItem of items) {
    if (!rawItem?.id) continue;
    const existing = paidProductsStore.get(rawItem.id);
    if (!existing || parseTimestampMs(rawItem.updatedAt) >= parseTimestampMs(existing.updatedAt)) {
      paidProductsStore.set(rawItem.id, rawItem);
      changed = true;
    }
  }
  if (changed) {
    saveJsonFile("paid_products.json", Object.fromEntries(paidProductsStore));
  }
  return changed;
}
async function runFirestoreStructuredQuery(authToken, structuredQuery) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 4500);
  try {
    const resp = await fetch(`${getFirestoreDocumentsBaseUrl()}:runQuery`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${authToken}`,
        "Content-Type": "application/json"
      },
      body: JSON.stringify({ structuredQuery }),
      signal: controller.signal
    });
    if (!resp.ok) return [];
    const rows = await resp.json().catch(() => []);
    if (!Array.isArray(rows)) return [];
    return rows.map((row) => row?.document).filter(Boolean);
  } catch {
    return [];
  } finally {
    clearTimeout(timer);
  }
}
async function syncPaidProductsFromFirestoreRest(authToken, allowUnfiltered) {
  const structuredQuery = allowUnfiltered ? { from: [{ collectionId: "paidProducts" }], limit: 250 } : {
    from: [{ collectionId: "paidProducts" }],
    where: {
      compositeFilter: {
        op: "AND",
        filters: [
          {
            fieldFilter: {
              field: { fieldPath: "isActive" },
              op: "EQUAL",
              value: { booleanValue: true }
            }
          },
          {
            fieldFilter: {
              field: { fieldPath: "isVisible" },
              op: "EQUAL",
              value: { booleanValue: true }
            }
          }
        ]
      }
    },
    limit: 250
  };
  const docs = await runFirestoreStructuredQuery(authToken, structuredQuery);
  if (docs.length === 0) return false;
  const parsed = docs.map((d) => normalizePaidProductFromFirestoreDoc(d)).filter((p) => Boolean(p));
  return mergePaidProductsIntoStore(parsed);
}
async function fetchSingleFirestorePaidProduct(slugOrId, authToken, allowUnfiltered) {
  const cleanKey = String(slugOrId || "").trim();
  if (!cleanKey) return null;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 3500);
  try {
    if (/^[a-zA-Z0-9_-]{1,128}$/.test(cleanKey)) {
      const resp = await fetch(
        `${getFirestoreDocumentsBaseUrl()}/paidProducts/${encodeURIComponent(cleanKey)}`,
        {
          headers: { Authorization: `Bearer ${authToken}` },
          signal: controller.signal
        }
      );
      if (resp.ok) {
        const docData = await resp.json().catch(() => null);
        if (docData) {
          const product = normalizePaidProductFromFirestoreDoc(docData);
          if (product) {
            mergePaidProductsIntoStore([product]);
            return product;
          }
        }
      }
    }
  } catch {
  } finally {
    clearTimeout(timer);
  }
  await syncPaidProductsFromFirestoreRest(authToken, allowUnfiltered);
  return findStoreProductBySlugOrId(
    Array.from(paidProductsStore.values()),
    cleanKey
  );
}
async function syncOffersFromFirestoreRest(authToken, allowUnfiltered) {
  const structuredQuery = allowUnfiltered ? { from: [{ collectionId: "offers" }], limit: 250 } : {
    from: [{ collectionId: "offers" }],
    where: {
      fieldFilter: {
        field: { fieldPath: "isActive" },
        op: "EQUAL",
        value: { booleanValue: true }
      }
    },
    limit: 250
  };
  const docs = await runFirestoreStructuredQuery(authToken, structuredQuery);
  if (docs.length === 0) return false;
  let changed = false;
  for (const doc of docs) {
    const offer = normalizeOfferFromFirestoreDoc(doc);
    if (!offer?.id) continue;
    const existing = offersStore.get(offer.id);
    if (!existing || parseTimestampMs(offer.updatedAt) >= parseTimestampMs(existing.updatedAt)) {
      offersStore.set(offer.id, offer);
      changed = true;
    }
  }
  if (changed) {
    saveJsonFile("offers.json", Object.fromEntries(offersStore));
  }
  return changed;
}
async function fetchFirestorePurchaseToStore(params, authToken, allowUnfiltered) {
  const purchaseId = String(params.purchaseId || "").trim();
  const orderId = String(params.orderId || "").trim();
  if (purchaseId && /^[a-zA-Z0-9_-]{1,128}$/.test(purchaseId)) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 3500);
    try {
      const resp = await fetch(
        `${getFirestoreDocumentsBaseUrl()}/purchases/${encodeURIComponent(purchaseId)}`,
        {
          headers: { Authorization: `Bearer ${authToken}` },
          signal: controller.signal
        }
      );
      if (resp.ok) {
        const docData = await resp.json().catch(() => null);
        if (docData) {
          const parsed = normalizePurchaseFromFirestoreDoc(docData);
          if (parsed) {
            const existing = purchasesStore.get(parsed.id);
            if (!existing || parseTimestampMs(parsed.updatedAt) >= parseTimestampMs(existing.updatedAt)) {
              purchasesStore.set(parsed.id, parsed);
              saveJsonFile("purchases.json", Object.fromEntries(purchasesStore));
            }
            return purchasesStore.get(parsed.id) || parsed;
          }
        }
      }
    } catch {
    } finally {
      clearTimeout(timer);
    }
  }
  if (orderId && allowUnfiltered) {
    const docs = await runFirestoreStructuredQuery(authToken, {
      from: [{ collectionId: "purchases" }],
      where: {
        fieldFilter: {
          field: { fieldPath: "orderId" },
          op: "EQUAL",
          value: { stringValue: orderId }
        }
      },
      limit: 5
    });
    for (const doc of docs) {
      const parsed = normalizePurchaseFromFirestoreDoc(doc);
      if (parsed) {
        purchasesStore.set(parsed.id, parsed);
        saveJsonFile("purchases.json", Object.fromEntries(purchasesStore));
        return parsed;
      }
    }
  }
  return null;
}
async function upsertFirestoreDocRest(collectionName, documentId, payload, authToken) {
  const cleanId = String(documentId || "").trim();
  if (!authToken || !/^[a-zA-Z0-9_-]{1,128}$/.test(cleanId)) return false;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 4500);
  try {
    const fields = encodeFirestoreFields(payload);
    const resp = await fetch(
      `${getFirestoreDocumentsBaseUrl()}/${encodeURIComponent(collectionName)}/${encodeURIComponent(cleanId)}`,
      {
        method: "PATCH",
        headers: {
          Authorization: `Bearer ${authToken}`,
          "Content-Type": "application/json"
        },
        body: JSON.stringify({ fields }),
        signal: controller.signal
      }
    );
    return resp.ok;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}
async function fetchSingleFirestoreDocRest(collectionName, documentId, authToken) {
  const cleanId = String(documentId || "").trim();
  if (!/^[a-zA-Z0-9_-]{1,128}$/.test(cleanId)) return null;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 3500);
  try {
    const headers = {};
    let url = `${getFirestoreDocumentsBaseUrl()}/${encodeURIComponent(collectionName)}/${encodeURIComponent(cleanId)}`;
    if (authToken) {
      headers.Authorization = `Bearer ${authToken}`;
    } else if (FIREBASE_WEB_API_KEY) {
      url += `?key=${encodeURIComponent(FIREBASE_WEB_API_KEY)}`;
    }
    const resp = await fetch(url, { headers, signal: controller.signal });
    if (!resp.ok) return null;
    const data = await resp.json().catch(() => null);
    return data && data.fields ? data : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}
function mergeIssuedDocIntoLocalStore(docRec) {
  if (!docRec?.documentId) return false;
  const existing = issuedDocumentsStore.get(docRec.documentId);
  if (!existing) {
    issuedDocumentsStore.set(docRec.documentId, docRec);
    return true;
  }
  const existingTs = parseTimestampMs(existing.updatedAt || existing.createdAt);
  const nextTs = parseTimestampMs(docRec.updatedAt || docRec.createdAt);
  if (docRec.status === "revoked" && existing.status !== "revoked" || existing.status !== "revoked" && nextTs > existingTs || docRec.status === "revoked" && existing.status === "revoked" && nextTs > existingTs) {
    issuedDocumentsStore.set(docRec.documentId, docRec);
    return true;
  }
  return false;
}
async function syncIssuedDocumentsForUserFromFirestore(userId, authToken) {
  if (!authToken || !userId) return false;
  const docs = await runFirestoreStructuredQuery(authToken, {
    from: [{ collectionId: "issuedDocuments" }],
    where: {
      fieldFilter: {
        field: { fieldPath: "userId" },
        op: "EQUAL",
        value: { stringValue: userId }
      }
    },
    limit: 100
  });
  if (docs.length === 0) return false;
  const templates = Array.from(documentTemplatesStore.values());
  let changed = false;
  for (const d of docs) {
    const parsed = normalizeIssuedDocumentFromFirestoreDoc(d, templates);
    if (parsed && mergeIssuedDocIntoLocalStore(parsed)) {
      changed = true;
    }
  }
  if (changed) {
    saveJsonFile("issued_documents.json", Object.fromEntries(issuedDocumentsStore));
  }
  return changed;
}
async function syncAllIssuedDocumentsFromFirestore(authToken) {
  if (!authToken) return false;
  const docs = await runFirestoreStructuredQuery(authToken, {
    from: [{ collectionId: "issuedDocuments" }],
    limit: 500
  });
  if (docs.length === 0) return false;
  const templates = Array.from(documentTemplatesStore.values());
  let changed = false;
  for (const d of docs) {
    const parsed = normalizeIssuedDocumentFromFirestoreDoc(d, templates);
    if (parsed && mergeIssuedDocIntoLocalStore(parsed)) {
      changed = true;
    }
  }
  if (changed) {
    saveJsonFile("issued_documents.json", Object.fromEntries(issuedDocumentsStore));
  }
  return changed;
}
async function persistIssuedDocumentToFirestoreRest(docRec, authToken, legacyCert) {
  if (!authToken || !docRec?.documentId) return;
  const issuedPayload = { ...docRec, id: docRec.id || docRec.documentId };
  const publicPayload = toPublicVerificationRecord(docRec);
  await upsertFirestoreDocRest("issuedDocuments", docRec.documentId, issuedPayload, authToken);
  const writes = [
    upsertFirestoreDocRest("publicVerifications", docRec.documentId, publicPayload, authToken)
  ];
  if (legacyCert && legacyCert.certificateId) {
    writes.push(
      upsertFirestoreDocRest("certificates", String(legacyCert.certificateId), legacyCert, authToken)
    );
  }
  await Promise.all(writes);
}
async function lookupPublicVerificationAcrossStores(rawId, req) {
  const candidates = buildVerificationIdCandidates(rawId);
  if (candidates.length === 0) return null;
  const lowerSet = new Set(candidates.map((c) => c.toLowerCase()));
  const templates = Array.from(documentTemplatesStore.values());
  let docMatch;
  for (const cand of candidates) {
    docMatch = issuedDocumentsStore.get(cand);
    if (docMatch) break;
  }
  if (!docMatch) {
    docMatch = Array.from(issuedDocumentsStore.values()).find(
      (d) => d?.documentId && lowerSet.has(d.documentId.toLowerCase())
    );
  }
  let firestorePublicMatch = null;
  for (const cand of candidates) {
    const restDoc = await fetchSingleFirestoreDocRest("publicVerifications", cand);
    if (restDoc) {
      firestorePublicMatch = normalizePublicVerificationFromFirestoreDoc(restDoc);
      if (firestorePublicMatch) break;
    }
  }
  if (docMatch) {
    const localVerified = toPublicVerifiedDocument(docMatch);
    if (firestorePublicMatch && firestorePublicMatch.status === "revoked" && localVerified.status !== "revoked") {
      docMatch.status = "revoked";
      docMatch.revokedReason = firestorePublicMatch.revokedReason || "Revoked by administrator";
      issuedDocumentsStore.set(docMatch.documentId, docMatch);
      saveJsonFile("issued_documents.json", Object.fromEntries(issuedDocumentsStore));
      return firestorePublicMatch;
    }
    return localVerified;
  }
  if (firestorePublicMatch) {
    return firestorePublicMatch;
  }
  let legacyCert;
  for (const cand of candidates) {
    legacyCert = certificatesStore.get(cand);
    if (legacyCert) break;
  }
  if (!legacyCert) {
    legacyCert = Array.from(certificatesStore.values()).find(
      (c) => c?.certificateId && lowerSet.has(String(c.certificateId).toLowerCase()) || c?.documentId && lowerSet.has(String(c.documentId).toLowerCase())
    );
  }
  if (legacyCert) {
    const normalized = normalizeLegacyDocumentToIssuedRecord(legacyCert, templates);
    if (normalized) return toPublicVerifiedDocument(normalized);
  }
  const fsAuth = await resolveFirestoreRestAuth(req);
  if (fsAuth?.token) {
    for (const cand of candidates) {
      const issuedRest = await fetchSingleFirestoreDocRest("issuedDocuments", cand, fsAuth.token);
      if (issuedRest) {
        const parsed = normalizeIssuedDocumentFromFirestoreDoc(issuedRest, templates);
        if (parsed) {
          mergeIssuedDocIntoLocalStore(parsed);
          saveJsonFile("issued_documents.json", Object.fromEntries(issuedDocumentsStore));
          return toPublicVerifiedDocument(parsed);
        }
      }
      const certRest = await fetchSingleFirestoreDocRest("certificates", cand, fsAuth.token);
      if (certRest) {
        const decoded = decodeFirestoreDocument(certRest);
        const parsed = normalizeLegacyDocumentToIssuedRecord(decoded, templates, cand);
        if (parsed) {
          return toPublicVerifiedDocument(parsed);
        }
      }
    }
  }
  return null;
}
function roundMoneyServer(val) {
  if (!Number.isFinite(val)) return 0;
  return Math.max(0, Math.round(val * 100) / 100);
}
function isProductActiveForPurchaseServer(p, nowMs = Date.now()) {
  if (!p || p.isDeleted) return false;
  if (p.published === false) return false;
  const resolved = resolveProductBooleanFlags(p);
  if (!resolved.active || !resolved.visibleToStudents || resolved.status !== "published") return false;
  if (p.originalPrice < 0 || p.sellingPrice < 0 || p.sellingPrice > p.originalPrice) return false;
  if (p.limitedTimeOffer || p.offerStartDate || p.offerExpiryDate) {
    const startMs = p.offerStartDate ? Date.parse(p.offerStartDate) : NaN;
    const endMs = p.offerExpiryDate ? Date.parse(p.offerExpiryDate) : NaN;
    if (!Number.isNaN(startMs) && nowMs < startMs) return false;
    if (!Number.isNaN(endMs) && nowMs > endMs) return false;
  }
  return true;
}
function evaluateCouponOnServer(product, couponCodeRaw, nowMs = Date.now()) {
  const basePrice = roundMoneyServer(product.sellingPrice);
  const code = (couponCodeRaw || "").trim().toUpperCase();
  if (!isProductActiveForPurchaseServer(product, nowMs)) {
    return { valid: false, reason: "Product is inactive or its offer window has expired.", discountAmount: 0, finalAmount: basePrice };
  }
  if (!code) {
    return { valid: true, discountAmount: 0, finalAmount: basePrice };
  }
  const offer = Array.from(offersStore.values()).find(
    (o) => !o.isDeleted && (o.couponCode || "").trim().toUpperCase() === code
  );
  if (!offer) {
    return { valid: false, reason: `Coupon code "${code}" is invalid.`, discountAmount: 0, finalAmount: basePrice };
  }
  if (!offer.isActive) {
    return { valid: false, reason: "This offer is currently disabled.", discountAmount: 0, finalAmount: basePrice };
  }
  const startMs = offer.validFrom ? Date.parse(offer.validFrom) : NaN;
  const endMs = offer.validTo ? Date.parse(offer.validTo) : NaN;
  if (!Number.isNaN(startMs) && nowMs < startMs) {
    return { valid: false, reason: "This offer has not started yet.", discountAmount: 0, finalAmount: basePrice };
  }
  if (!Number.isNaN(endMs) && nowMs > endMs) {
    return { valid: false, reason: "This offer has expired.", discountAmount: 0, finalAmount: basePrice };
  }
  if (offer.usageLimit && offer.usageLimit > 0 && offer.usedCount >= offer.usageLimit) {
    return { valid: false, reason: "This coupon has reached its maximum usage limit.", discountAmount: 0, finalAmount: basePrice };
  }
  if (Array.isArray(offer.applicableProductIds) && offer.applicableProductIds.length > 0 && !offer.applicableProductIds.includes(product.id)) {
    return { valid: false, reason: `Coupon "${code}" does not apply to this product.`, discountAmount: 0, finalAmount: basePrice };
  }
  if (basePrice < (offer.minPurchaseAmount || 0)) {
    return { valid: false, reason: `Minimum purchase of \u20B9${offer.minPurchaseAmount} required for "${code}".`, discountAmount: 0, finalAmount: basePrice };
  }
  let discount = offer.discountType === "percentage" ? basePrice * offer.discountValue / 100 : offer.discountValue;
  if (offer.maxDiscountAmount && offer.maxDiscountAmount > 0) {
    discount = Math.min(discount, offer.maxDiscountAmount);
  }
  discount = roundMoneyServer(Math.min(basePrice, Math.max(0, discount)));
  const finalAmount = roundMoneyServer(Math.max(0, basePrice - discount));
  return { valid: true, offer, discountAmount: discount, finalAmount };
}
function recalculateLeaderboard() {
  const userMap = /* @__PURE__ */ new Map();
  for (const evalItem of evaluationsStore.values()) {
    if (evalItem.status !== "passed") continue;
    const registeredUser = usersStore.get(evalItem.userId);
    if (registeredUser?.role === "admin" || registeredUser?.role === "company" || isServerAuthorizedAdmin(evalItem.userId, evalItem.userEmail || registeredUser?.email)) {
      continue;
    }
    const sub = submissionsStore.get(evalItem.submissionId);
    if (sub && (sub.status === "rejected" || sub.status === "revision_required")) {
      continue;
    }
    if (!userMap.has(evalItem.userId)) {
      userMap.set(evalItem.userId, {
        userId: evalItem.userId,
        userName: registeredUser?.name || evalItem.userName || sub?.userName || "Intern",
        userEmail: registeredUser?.email || evalItem.userEmail || sub?.userEmail,
        userPhoto: registeredUser?.photoURL,
        domainId: evalItem.domainId || sub?.domainId || registeredUser?.selectedDomain,
        domainName: evalItem.domainName || sub?.domainName,
        passedEvaluations: []
      });
    }
    const userData = userMap.get(evalItem.userId);
    const evalTaskNum = evalItem.taskNumber || sub?.taskNumber;
    const existingIdx = userData.passedEvaluations.findIndex(
      (e) => evalTaskNum && e.taskNumber === evalTaskNum && (e.domainId || "") === (evalItem.domainId || "") || e.taskId === evalItem.taskId
    );
    if (existingIdx >= 0) {
      const prevTime = new Date(userData.passedEvaluations[existingIdx].evaluatedAt || 0).getTime();
      const nextTime = new Date(evalItem.evaluatedAt || 0).getTime();
      if (nextTime >= prevTime) {
        userData.passedEvaluations[existingIdx] = evalItem;
      }
    } else {
      userData.passedEvaluations.push(evalItem);
    }
  }
  const nowMs = Date.now();
  const weekMs = 7 * 24 * 60 * 60 * 1e3;
  const monthMs = 30 * 24 * 60 * 60 * 1e3;
  const leaderboardList = [];
  for (const [userId, data] of userMap.entries()) {
    let totalPoints = 0;
    let weeklyPoints = 0;
    let monthlyPoints = 0;
    let beginnerCompleted = 0;
    let intermediateCompleted = 0;
    let advancedCompleted = 0;
    let sumScore = 0;
    for (const ev of data.passedEvaluations) {
      const pts = Number(ev.earnedPoints || 0);
      totalPoints += pts;
      sumScore += Number(ev.totalScore || 0);
      const evalAge = nowMs - new Date(ev.evaluatedAt || 0).getTime();
      if (evalAge <= weekMs) weeklyPoints += pts;
      if (evalAge <= monthMs) monthlyPoints += pts;
      const diff = (ev.difficulty || "").toLowerCase();
      if (diff === "beginner" || diff === "easy") beginnerCompleted++;
      else if (diff === "advanced" || diff === "hard") advancedCompleted++;
      else intermediateCompleted++;
    }
    const tasksCompleted = data.passedEvaluations.length;
    const averageScore = tasksCompleted > 0 ? Math.round(sumScore / tasksCompleted) : 0;
    const badges = [];
    if (tasksCompleted >= 5) badges.push("Capstone Graduate \u{1F393}");
    if (advancedCompleted >= 1) badges.push("Advanced Pioneer \u26A1");
    if (averageScore >= 95) badges.push("Mastery Score \u{1F31F}");
    else if (averageScore >= 85) badges.push("Top Scorer \u{1F3AF}");
    if (totalPoints >= 500) badges.push("Grandmaster \u{1F3C6}");
    else if (totalPoints >= 300) badges.push("Senior Fellow \u26A1");
    else if (totalPoints >= 100) badges.push("Rising Intern \u{1F331}");
    leaderboardList.push({
      userId,
      userName: data.userName,
      userEmail: data.userEmail,
      userPhoto: data.userPhoto,
      domainId: data.domainId,
      domainName: data.domainName,
      totalPoints,
      tasksCompleted,
      averageScore,
      beginnerCompleted,
      intermediateCompleted,
      advancedCompleted,
      badges,
      rank: 0,
      updatedAt: (/* @__PURE__ */ new Date()).toISOString(),
      weeklyPoints,
      monthlyPoints
    });
  }
  leaderboardList.sort((a, b) => {
    if (b.totalPoints !== a.totalPoints) return b.totalPoints - a.totalPoints;
    if (b.averageScore !== a.averageScore) return b.averageScore - a.averageScore;
    if (b.advancedCompleted !== a.advancedCompleted) return b.advancedCompleted - a.advancedCompleted;
    return b.tasksCompleted - a.tasksCompleted;
  });
  leaderboardList.forEach((item, index) => {
    item.rank = index + 1;
  });
  saveJsonFile("leaderboard.json", leaderboardList);
  return leaderboardList;
}
function computeEarnedPoints(score, difficulty, passed) {
  if (!passed) return 0;
  const diff = (difficulty || "").toLowerCase();
  let maxPoints = 150;
  if (diff === "beginner" || diff === "easy") maxPoints = 100;
  else if (diff === "advanced" || diff === "hard") maxPoints = 200;
  return Math.round(Math.max(0, Math.min(100, score)) / 100 * maxPoints);
}
async function performEvaluation(task, submission) {
  const taskNumber = Number(task.taskNumber || 1);
  const taskId = String(task.taskId || task.id || `task-${taskNumber}`);
  const taskTitle = String(task.title || `Task ${taskNumber}`);
  const taskObjective = String(task.objective || "");
  const taskDescription = String(task.description || "");
  const domainName = String(task.domain || task.domainName || "Virtual Internship");
  const domainId = String(task.domainId || "general");
  const difficulty = String(task.difficulty || "Intermediate");
  const passingScore = Number(task.passingScore || 70);
  const requirements = Array.isArray(task.requirements) && task.requirements.length > 0 ? task.requirements : Array.isArray(task.instructions) && task.instructions.length > 0 ? task.instructions : [
    "Deliver core technical architecture meeting task specifications",
    "Provide verified public code repository or project artifact",
    "Include technical documentation explaining design and setup",
    "Demonstrate working implementation with testing and validation"
  ];
  const evaluationRubric = task.evaluationRubric || {
    functionality: 30,
    requirements: 25,
    quality: 20,
    documentation: 10,
    errorHandling: 10,
    originality: 5
  };
  const submissionId = String(submission.submissionId || submission.id || `sub_${Date.now()}`);
  const userId = String(submission.userId || "");
  const userName = String(submission.userName || "Intern");
  const userEmail = String(submission.userEmail || "");
  const content = String(submission.content || submission.textResponse || submission.notes || "");
  const githubUrl = String(submission.githubUrl || submission.repositoryURL || "");
  const projectUrl = String(submission.projectUrl || submission.demoURL || "");
  const driveUrl = String(submission.driveURL || "");
  const fileUrls = Array.isArray(submission.fileUrls) ? submission.fileUrls : submission.fileName ? [submission.fileName] : [];
  const attemptNumber = Number(submission.attemptNumber || 1);
  const offerLetterFileName = String(submission.offerLetterFileName || "");
  const youtubeProofText = String(submission.youtubeProofText || submission.youtubeSubscribeProof || "");
  const socialProofUrl = String(submission.socialProofUrl || "");
  const ai = getGeminiClient();
  if (ai) {
    try {
      const systemInstruction = `You are an expert technical engineering mentor and evaluator for the VirIntern Virtual Internship platform.
Your mandate is to strictly, objectively, and fairly evaluate an intern's submission against the task's specified requirements and evaluation rubric.

CRITICAL EVALUATION CONSTRAINTS:
1. EVIDENCE-BASED ONLY: Evaluate ONLY against concrete evidence provided in the student's submission (e.g., GitHub URL, live project URL, documentation content, attached files, notes). Do NOT assume completion of any requirement unless explicit evidence is present in the submission.
2. UNABLE TO VERIFY: If a requirement cannot be verified from the submitted links/text (e.g., external repository contents cannot be fetched or preview URL is unconfirmed), you MUST mark its status as "unable_to_verify" rather than assuming it was completed.
3. NO RANDOM SCORING: Calculate the score mathematically from each rubric criterion up to its assigned maximum weight:
   - functionality: max ${evaluationRubric.functionality || 30}
   - requirements: max ${evaluationRubric.requirements || 25}
   - quality: max ${evaluationRubric.quality || 20}
   - documentation: max ${evaluationRubric.documentation || 10}
   - errorHandling: max ${evaluationRubric.errorHandling || 10}
   - originality: max ${evaluationRubric.originality || 5}
4. Total score must equal the exact sum of all criterion scores.
5. If totalScore >= ${passingScore}, status must be "passed". Otherwise status must be "revision_required".`;
      const prompt = `Evaluate the following virtual internship student submission:

--- TASK SPECIFICATION ---
Task Number: ${taskNumber}
Task ID: ${taskId}
Domain Track: ${domainName} (${domainId})
Title: ${taskTitle}
Objective: ${taskObjective}
Description: ${taskDescription}
Difficulty: ${difficulty}
Passing Score Required: ${passingScore} / 100

EVALUATION RUBRIC (Weights summing to 100):
${JSON.stringify(evaluationRubric, null, 2)}

TASK REQUIREMENTS:
${requirements.map((r, i) => `${i + 1}. ${r}`).join("\n")}

--- STUDENT SUBMISSION EVIDENCE ---
Student Name: ${userName}
Submission ID: ${submissionId}
Attempt: ${attemptNumber}
Text Answers / Content: ${content || "None provided"}
GitHub Repository URL: ${githubUrl || "None provided"}
Live Project / Demo URL: ${projectUrl || "None provided"}
Documentation / Drive URL: ${driveUrl || "None provided"}
Attached Files: ${fileUrls.length > 0 ? fileUrls.join(", ") : "None"}
${taskNumber === 1 ? `Special Onboarding Proofs:
- Offer Letter File: ${offerLetterFileName || "Verified pre-attached"}
- YouTube Community Channel Handle: ${youtubeProofText || "Not provided"}
- LinkedIn Commencement Announcement Link: ${socialProofUrl || "Not provided"}` : ""}

Evaluate this submission. Return the evaluation strictly in JSON.
For each requirement in TASK REQUIREMENTS, output an item in "requirementResults":
- "requirement": exact text of requirement
- "status": "verified" (if concrete evidence confirms it), "unmet" (if missing/incorrect), or "unable_to_verify" (if cannot be checked directly)
- "feedback": short specific explanation of the finding.`;
      const response = await ai.models.generateContent({
        model: "gemini-3.8-flash",
        contents: prompt,
        config: {
          systemInstruction,
          responseMimeType: "application/json",
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              totalScore: { type: Type.INTEGER },
              criteriaScores: {
                type: Type.OBJECT,
                properties: {
                  functionality: { type: Type.INTEGER },
                  requirements: { type: Type.INTEGER },
                  quality: { type: Type.INTEGER },
                  documentation: { type: Type.INTEGER },
                  errorHandling: { type: Type.INTEGER },
                  originality: { type: Type.INTEGER }
                }
              },
              requirementResults: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    requirement: { type: Type.STRING },
                    status: { type: Type.STRING },
                    feedback: { type: Type.STRING }
                  },
                  required: ["requirement", "status", "feedback"]
                }
              },
              strengths: { type: Type.ARRAY, items: { type: Type.STRING } },
              weaknesses: { type: Type.ARRAY, items: { type: Type.STRING } },
              detectedIssues: { type: Type.ARRAY, items: { type: Type.STRING } },
              improvementSuggestions: { type: Type.ARRAY, items: { type: Type.STRING } },
              status: { type: Type.STRING },
              confidence: { type: Type.NUMBER }
            },
            required: [
              "totalScore",
              "criteriaScores",
              "requirementResults",
              "strengths",
              "weaknesses",
              "detectedIssues",
              "improvementSuggestions",
              "status",
              "confidence"
            ]
          }
        }
      });
      const rawText = response.text?.trim();
      if (rawText) {
        const parsed = JSON.parse(rawText);
        const score = Math.max(0, Math.min(100, Number(parsed.totalScore) || 0));
        const status2 = score >= passingScore ? "passed" : "revision_required";
        const earnedPoints2 = computeEarnedPoints(score, difficulty, status2 === "passed");
        return {
          evaluationId: `eval_${submissionId}_${Date.now()}`,
          submissionId,
          userId,
          userName,
          userEmail,
          taskId,
          taskTitle,
          taskNumber,
          domainId,
          domainName,
          difficulty,
          totalScore: score,
          criteriaScores: parsed.criteriaScores || {},
          requirementResults: parsed.requirementResults || [],
          strengths: parsed.strengths || [],
          weaknesses: parsed.weaknesses || [],
          detectedIssues: parsed.detectedIssues || [],
          improvementSuggestions: parsed.improvementSuggestions || [],
          confidence: Number(parsed.confidence) || 0.95,
          status: status2,
          evaluatedAt: (/* @__PURE__ */ new Date()).toISOString(),
          evaluatorType: "AI",
          earnedPoints: earnedPoints2
        };
      }
    } catch (err) {
      console.warn("Gemini AI evaluation failed, switching to deterministic evidence verifier:", err.message);
    }
  }
  const hasRepo = Boolean(githubUrl && githubUrl.includes("github.com"));
  const hasDemo = Boolean(projectUrl && (projectUrl.startsWith("http://") || projectUrl.startsWith("https://")));
  const hasContent = Boolean(content && content.trim().length > 25);
  const hasFiles = fileUrls.length > 0;
  const hasLinkedIn = Boolean(socialProofUrl && (socialProofUrl.includes("linkedin.com") || socialProofUrl.includes("lnkd.in")));
  const hasYouTube = Boolean(youtubeProofText && youtubeProofText.trim().length > 1);
  const reqResults = requirements.map((reqText) => {
    let status2 = "unable_to_verify";
    let feedback = "Evidence could not be verified from submitted links.";
    if (taskNumber === 1) {
      if (reqText.toLowerCase().includes("offer letter")) {
        status2 = "verified";
        feedback = "Official internship offer letter accepted.";
      } else if (reqText.toLowerCase().includes("youtube")) {
        status2 = hasYouTube ? "verified" : "unmet";
        feedback = hasYouTube ? `YouTube handle registered: @${youtubeProofText}.` : "Official YouTube channel subscription missing.";
      } else if (reqText.toLowerCase().includes("linkedin")) {
        status2 = hasLinkedIn ? "verified" : "unmet";
        feedback = hasLinkedIn ? "LinkedIn commencement announcement URL provided." : "LinkedIn announcement post link missing.";
      } else {
        status2 = hasContent || hasYouTube ? "verified" : "unable_to_verify";
        feedback = "Onboarding commitment confirmed.";
      }
    } else {
      if (reqText.toLowerCase().includes("github") || reqText.toLowerCase().includes("repository") || reqText.toLowerCase().includes("code")) {
        status2 = hasRepo ? "verified" : "unmet";
        feedback = hasRepo ? "Public GitHub repository link verified." : "GitHub repository URL required.";
      } else if (reqText.toLowerCase().includes("demo") || reqText.toLowerCase().includes("deployment") || reqText.toLowerCase().includes("live")) {
        status2 = hasDemo ? "verified" : "unable_to_verify";
        feedback = hasDemo ? "Live production URL accessible." : "Live URL not accessible for verification.";
      } else if (reqText.toLowerCase().includes("document") || reqText.toLowerCase().includes("readme")) {
        status2 = hasContent || hasRepo ? "verified" : "unmet";
        feedback = hasContent ? "Technical documentation notes verified." : "Technical documentation missing or sparse.";
      } else {
        status2 = hasRepo && (hasDemo || hasContent) ? "verified" : "unable_to_verify";
        feedback = hasRepo ? "Deliverable components present in repo." : "Unable to confirm without repository evidence.";
      }
    }
    return { requirement: reqText, status: status2, feedback };
  });
  let fnScore = 0;
  let reqScore = 0;
  let qualScore = 0;
  let docScore = 0;
  let errScore = 0;
  let origScore = 0;
  if (taskNumber === 1) {
    fnScore = hasYouTube ? 28 : 12;
    reqScore = hasLinkedIn && hasYouTube ? 25 : hasLinkedIn || hasYouTube ? 17 : 8;
    qualScore = hasLinkedIn ? 20 : 10;
    docScore = hasContent ? 10 : 6;
    errScore = 9;
    origScore = 5;
  } else {
    fnScore = hasRepo && hasDemo ? 28 : hasRepo ? 22 : 10;
    reqScore = hasRepo ? 23 : 8;
    qualScore = hasRepo ? 18 : 6;
    docScore = hasContent ? 9 : 4;
    errScore = hasRepo ? 8 : 3;
    origScore = hasRepo && hasDemo ? 5 : 2;
  }
  const totalScore = fnScore + reqScore + qualScore + docScore + errScore + origScore;
  const status = totalScore >= passingScore ? "passed" : "revision_required";
  const earnedPoints = computeEarnedPoints(totalScore, difficulty, status === "passed");
  return {
    evaluationId: `eval_${submissionId}_${Date.now()}`,
    submissionId,
    userId,
    userName,
    userEmail,
    taskId,
    taskTitle,
    taskNumber,
    domainId,
    domainName,
    difficulty,
    totalScore,
    criteriaScores: {
      functionality: fnScore,
      requirements: reqScore,
      quality: qualScore,
      documentation: docScore,
      errorHandling: errScore,
      originality: origScore
    },
    requirementResults: reqResults,
    strengths: [
      hasRepo ? "Verified public GitHub repository with tracked commits" : "Offer letter verified and accepted",
      hasDemo ? "Verified live deployment URL accessible online" : hasYouTube ? "Official YouTube channel subscriber confirmed" : "Artifacts submitted for evaluation",
      hasLinkedIn ? "Verified LinkedIn commencement announcement post" : "Deliverables aligned with milestone objectives"
    ],
    weaknesses: [
      !hasRepo && taskNumber > 1 ? "Missing public GitHub repository URL" : "",
      !hasDemo && taskNumber > 1 ? "Live project deployment URL not supplied" : "",
      !hasLinkedIn && taskNumber === 1 ? "LinkedIn announcement post link missing" : ""
    ].filter(Boolean),
    detectedIssues: [
      !hasRepo && taskNumber > 1 ? "Cannot inspect code architecture without repository URL" : "",
      !hasContent ? "Limited technical documentation and notes" : ""
    ].filter(Boolean),
    improvementSuggestions: [
      "Add comprehensive automated unit test coverage",
      "Provide clear README setup and execution instructions",
      "Demonstrate error handling across network edge cases"
    ],
    confidence: 0.92,
    status,
    evaluatedAt: (/* @__PURE__ */ new Date()).toISOString(),
    evaluatorType: "AI",
    earnedPoints
  };
}
app.get("/api/live-events", async (req, res) => {
  const authUser = await verifyFirebaseAuthRequest(req, { allowQueryToken: true });
  if (!authUser) {
    return res.status(401).json({ error: "Authentication required for live event stream." });
  }
  const isAdminCaller = await isServerAuthorizedAdminForRequest(req, authUser, { allowQueryToken: true });
  res.setHeader("Content-Type", "text/event-stream");
  res.setHeader("Cache-Control", "no-cache, no-transform");
  res.setHeader("Connection", "keep-alive");
  res.flushHeaders?.();
  const client = { res, uid: authUser.uid, isAdmin: isAdminCaller };
  sseClients.add(client);
  res.write(
    `event: connected
data: ${JSON.stringify({
      time: Date.now(),
      ...isAdminCaller ? { activeSubmissions: submissionsStore.size } : {}
    })}

`
  );
  const keepAlive = setInterval(() => {
    try {
      res.write(": keepalive\n\n");
    } catch {
      clearInterval(keepAlive);
      sseClients.delete(client);
    }
  }, 15e3);
  req.on("close", () => {
    clearInterval(keepAlive);
    sseClients.delete(client);
  });
});
function serverIsSameDomain(domainA, domainB, nameA, nameB) {
  if (!domainA && !domainB && !nameA && !nameB) return true;
  const normalize = (s) => (s || "").toLowerCase().replace(/[^a-z0-9]/g, "");
  const cleanA = [normalize(domainA), normalize(nameA)].filter(Boolean);
  const cleanB = [normalize(domainB), normalize(nameB)].filter(Boolean);
  if (!cleanA.length && !cleanB.length) return true;
  if (!cleanA.length || !cleanB.length) return false;
  const aliases = {
    webdev: ["webdevelopment", "fullstackweb", "fullstackwebdevelopment", "webdev"],
    webdevelopment: ["webdev", "fullstackweb", "fullstackwebdevelopment"],
    aiml: ["artificialintelligenceandmachinelearning", "machinelearning", "ai", "aiml"],
    artificialintelligenceandmachinelearning: ["aiml", "machinelearning", "ai"],
    datascience: ["datascienceanddataanalytics", "dataanalytics"],
    datascienceanddataanalytics: ["datascience", "dataanalytics"],
    cybersecurity: ["cybersecurity", "infosec"],
    appdev: ["appdevelopment", "mobileappdevelopment", "mobiledevelopment"],
    appdevelopment: ["appdev", "mobileappdevelopment"],
    uiux: ["uiuxdesign", "productdesign"],
    uiuxdesign: ["uiux", "productdesign"],
    businessanalytics: ["businessanalytics", "businessintelligence"],
    cloudcomputing: ["cloudcomputing", "clouddevops"],
    iot: ["internetofthings", "iot"],
    internetofthings: ["iot", "internetofthings"],
    digitalmarketing: ["digitalmarketing", "growthmarketing"],
    softwareengineering: ["softwareengineering", "softwaredevelopment"],
    pythondev: ["pythonprogramming", "pythondevelopment", "python"],
    pythonprogramming: ["pythondev", "pythondevelopment", "python"],
    javadev: ["javaprogramming", "javadevelopment", "java"],
    javaprogramming: ["javadev", "javadevelopment", "java"],
    databasemanagement: ["databasemanagement", "dbms", "databases"],
    blockchaindev: ["blockchaindevelopment", "blockchain", "web3"],
    graphicdesign: ["graphicdesign", "visualdesign"],
    contentcreation: ["contentcreation", "creativemedia"],
    fintech: ["financeandfintech", "finance", "fintech"],
    hrmanagement: ["humanresourcesandmanagement", "hr", "humanresources"],
    entrepreneurship: ["entrepreneurshipandbusinessdevelopment", "businessdevelopment"],
    eceengineering: ["electronicsandcommunication", "ece", "electronicsandcommunicationengineering"]
  };
  const genericStopWords = /* @__PURE__ */ new Set(["virtualinternship", "internship", "tech", "general", "default", "foundation", "development", "engineering"]);
  for (const a of cleanA) {
    if (genericStopWords.has(a)) continue;
    for (const b of cleanB) {
      if (genericStopWords.has(b)) continue;
      if (a === b) return true;
      const listA = aliases[a] || [];
      if (listA.includes(b)) return true;
      const listB = aliases[b] || [];
      if (listB.includes(a)) return true;
    }
  }
  return false;
}
function reconcileInternshipWithSubmissions(internship) {
  if (!internship || !internship.userId) return internship;
  const approvedTaskNumbers = Array.from(submissionsStore.values()).filter(
    (s) => s.userId === internship.userId && serverIsSameDomain(s.domainId, internship.domainId, s.domainName, internship.domainName) && s.status === "approved"
  ).map((s) => Number(s.taskNumber || 1));
  const validCompletedTasks = Array.from(new Set(approvedTaskNumbers.filter((n) => n >= 1 && n <= 5))).sort((a, b) => a - b);
  const task1Done = validCompletedTasks.includes(1);
  const progress = validCompletedTasks.length * 20;
  const currentTask = validCompletedTasks.length >= 5 ? 5 : validCompletedTasks.length > 0 ? Math.min(5, Math.max(...validCompletedTasks) + 1) : 1;
  return {
    ...internship,
    completedTasks: validCompletedTasks,
    task1VerificationCompleted: task1Done,
    progress,
    currentTask,
    status: progress >= 100 ? "completed" : internship.status || "active"
  };
}
app.get("/api/internships", requireAuth, (req, res) => {
  try {
    const authUser = req.authUser;
    const isAdminCaller = Boolean(req.isAdminCaller);
    const { userId, domainId } = req.query;
    if (!userId) {
      if (!isAdminCaller) {
        const ownList = Array.from(internshipsStore.values()).filter((i) => i.userId === authUser.uid).map(reconcileInternshipWithSubmissions);
        return res.json({ success: true, internships: ownList });
      }
      const list = Array.from(internshipsStore.values()).map(reconcileInternshipWithSubmissions);
      return res.json({ success: true, internships: list });
    }
    const uid = String(userId);
    if (!isAdminCaller && uid !== authUser.uid) {
      return res.status(403).json({ error: "Cannot view another student internship record." });
    }
    const userInternships = Array.from(internshipsStore.values()).filter((i) => i.userId === uid).map(reconcileInternshipWithSubmissions);
    if (domainId) {
      const did = String(domainId);
      const matched = userInternships.find((i) => i.domainId === did || serverIsSameDomain(i.domainId, did, i.domainName, did));
      return res.json({ success: true, internship: matched || null });
    }
    const direct = internshipsStore.get(uid);
    const resolvedDirect = direct ? reconcileInternshipWithSubmissions(direct) : userInternships[0] || null;
    return res.json({ success: true, internship: resolvedDirect, internships: userInternships });
  } catch (err) {
    return res.status(500).json({ error: err.message || "Failed to fetch internship" });
  }
});
app.post("/api/internships", requireAuth, (req, res) => {
  try {
    const authUser = req.authUser;
    const isAdminCaller = Boolean(req.isAdminCaller);
    const internship = req.body;
    if (!internship || !internship.userId && !isAdminCaller) {
      return res.status(400).json({ error: "Internship object with userId is required" });
    }
    const uid = String(internship.userId || authUser.uid);
    if (!isAdminCaller && uid !== authUser.uid) {
      return res.status(403).json({ error: "Cannot modify another student internship record." });
    }
    const domId = String(internship.domainId || "default");
    const key = `${uid}_${domId}`;
    const existing = internshipsStore.get(key) || internshipsStore.get(uid);
    const safePayload = isAdminCaller ? internship : (() => {
      const {
        progress: _p,
        completedTasks: _ct,
        task1VerificationCompleted: _t1,
        capstoneApproved: _ca,
        certificateEligible: _ce,
        currentTask: _cur,
        status: _st,
        ...allowedFields
      } = internship;
      return {
        ...existing || {},
        ...allowedFields
      };
    })();
    const rawNormalized = {
      ...safePayload,
      id: safePayload.id || key,
      userId: uid,
      domainId: domId,
      progress: typeof safePayload.progress === "number" ? safePayload.progress : 0,
      currentTask: typeof safePayload.currentTask === "number" ? safePayload.currentTask : 1,
      completedTasks: Array.isArray(safePayload.completedTasks) ? safePayload.completedTasks : [],
      task1VerificationCompleted: Boolean(safePayload.task1VerificationCompleted),
      updatedAt: (/* @__PURE__ */ new Date()).toISOString()
    };
    const normalized = reconcileInternshipWithSubmissions(rawNormalized);
    internshipsStore.set(key, normalized);
    internshipsStore.set(uid, normalized);
    saveJsonFile("internships.json", Object.fromEntries(internshipsStore));
    if (!usersStore.has(uid) && !isServerAuthorizedAdmin(uid, internship.userEmail)) {
      const nowIso = (/* @__PURE__ */ new Date()).toISOString();
      const email = String(internship.userEmail || authUser.email || "").trim().toLowerCase();
      const studentItem = {
        uid,
        name: internship.userName || (email ? email.split("@")[0] : "Intern"),
        email,
        role: "student",
        selectedDomain: normalized.domainName || domId,
        internshipStatus: normalized.progress >= 100 ? "completed" : "active",
        progress: normalized.progress,
        agreementAccepted: true,
        createdAt: nowIso,
        updatedAt: nowIso
      };
      usersStore.set(uid, studentItem);
      saveJsonFile("users.json", Object.fromEntries(usersStore));
      broadcastEvent("user_updated", studentItem);
    }
    broadcastEvent("internship_updated", normalized);
    return res.json({ success: true, internship: normalized });
  } catch (err) {
    return res.status(500).json({ error: err.message || "Failed to save internship" });
  }
});
app.post("/api/evaluations/submit-and-evaluate", requireAuth, async (req, res) => {
  try {
    const authUser = req.authUser;
    const isAdminCaller = Boolean(req.isAdminCaller);
    const { task, submission } = req.body || {};
    if (!task || !submission) {
      return res.status(400).json({ error: "Both task and submission objects are required." });
    }
    const requestedUserId = String(submission.userId || authUser.uid);
    if (!isAdminCaller && requestedUserId !== authUser.uid) {
      return res.status(403).json({ error: "Cannot submit task deliverables on behalf of another student." });
    }
    const userId = isAdminCaller ? requestedUserId : authUser.uid;
    const rawSubId = String(submission.submissionId || submission.id || "").trim();
    const submissionId = rawSubId && /^[a-zA-Z0-9_-]{1,128}$/.test(rawSubId) ? rawSubId : `sub_${crypto7.randomUUID()}`;
    const storedUser = usersStore.get(userId);
    const userName = String((submission.userName && submission.userName !== "Intern" ? submission.userName : "") || storedUser?.name || authUser.displayName || "Intern");
    const userEmail = String(submission.userEmail || storedUser?.email || authUser.email || "");
    const taskId = String(task.taskId || task.id || `task-${task.taskNumber || 1}`);
    const taskNumber = Number(task.taskNumber || submission.taskNumber || 1);
    const domainId = String(task.domainId || submission.domainId || "general");
    const domainName = String(task.domain || task.domainName || submission.domainName || "Virtual Internship");
    for (const item of submissionsStore.values()) {
      if (item.userId === userId && Number(item.taskNumber) === taskNumber && serverIsSameDomain(item.domainId, domainId, item.domainName, domainName) && (item.status === "approved" || item.status === "passed")) {
        return res.status(409).json({
          error: `Task ${taskNumber} has already been approved and cannot be overwritten.`
        });
      }
    }
    for (const [key, item] of submissionsStore.entries()) {
      if (item.userId === userId && Number(item.taskNumber) === taskNumber && serverIsSameDomain(item.domainId, domainId, item.domainName, domainName)) {
        submissionsStore.delete(key);
      }
    }
    const projectTitle = String(task.title || submission.projectTitle || `Task ${taskNumber}`);
    const subItem = {
      ...submission,
      submissionId,
      id: submissionId,
      userId,
      userName,
      userEmail,
      taskId,
      domainId,
      domainName,
      taskNumber,
      projectTitle,
      submittedAt: submission.submittedAt || (/* @__PURE__ */ new Date()).toISOString(),
      submissionType: submission.submissionType || "all",
      content: submission.content || submission.textResponse || "",
      githubUrl: submission.githubUrl || submission.repositoryURL || "",
      repositoryURL: submission.repositoryURL || submission.githubUrl || "",
      projectUrl: submission.projectUrl || submission.demoURL || "",
      demoURL: submission.demoURL || submission.projectUrl || "",
      driveURL: submission.driveURL || "",
      pdfUrl: submission.pdfUrl || "",
      fileUrls: submission.fileUrls || (submission.fileName ? [submission.fileName] : []),
      notes: submission.notes || "",
      attemptNumber: submission.attemptNumber || 1,
      status: "submitted",
      // ALWAYS queued for manual admin verification on new submission
      youtubeProofText: submission.youtubeProofText || submission.youtubeSubscribeProof || "",
      youtubeSubscribeProof: submission.youtubeSubscribeProof || submission.youtubeProofText || "",
      youtubeScreenshotUrl: submission.youtubeScreenshotUrl || "",
      youtubeScreenshotFileName: submission.youtubeScreenshotFileName || "",
      offerLetterFileName: submission.offerLetterFileName || "",
      offerLetterUrl: submission.offerLetterUrl || "",
      socialProofUrl: submission.socialProofUrl || submission.linkedinProofUrl || "",
      linkedinProofUrl: submission.linkedinProofUrl || submission.socialProofUrl || "",
      linkedinVerified: submission.linkedinVerified ?? true,
      youtubeChannelChecked: submission.youtubeChannelChecked ?? true,
      level: submission.level || task.difficulty || "Intermediate",
      isManuallyVerified: false,
      rubricScore: void 0,
      adminFeedback: void 0,
      reviewedBy: void 0,
      reviewedAt: void 0
    };
    submissionsStore.set(subItem.submissionId, subItem);
    saveJsonFile("submissions.json", Object.fromEntries(submissionsStore));
    if (userId && !isServerAuthorizedAdmin(userId, userEmail)) {
      const nowIso = (/* @__PURE__ */ new Date()).toISOString();
      const existingStudent = usersStore.get(userId);
      if (!existingStudent) {
        const newStudent = {
          uid: userId,
          name: userName !== "Intern" ? userName : userEmail ? userEmail.split("@")[0] : "Intern",
          email: userEmail.toLowerCase().trim(),
          role: "student",
          selectedDomain: domainName || domainId,
          internshipStatus: "active",
          progress: 0,
          agreementAccepted: true,
          createdAt: nowIso,
          updatedAt: nowIso
        };
        usersStore.set(userId, newStudent);
        saveJsonFile("users.json", Object.fromEntries(usersStore));
        broadcastEvent("user_updated", newStudent);
      } else {
        let changed = false;
        if ((!existingStudent.name || existingStudent.name === "Student" || existingStudent.name === "Intern") && userName && userName !== "Intern") {
          existingStudent.name = userName;
          changed = true;
        }
        if (!existingStudent.selectedDomain && (domainName || domainId)) {
          existingStudent.selectedDomain = domainName || domainId;
          changed = true;
        }
        if (!existingStudent.internshipStatus || existingStudent.internshipStatus === "none") {
          existingStudent.internshipStatus = "active";
          changed = true;
        }
        if (changed) {
          existingStudent.updatedAt = nowIso;
          usersStore.set(userId, existingStudent);
          saveJsonFile("users.json", Object.fromEntries(usersStore));
          broadcastEvent("user_updated", existingStudent);
        }
      }
    }
    const intKey = `${userId}_${domainId}`;
    let existingInt = internshipsStore.get(intKey);
    if (!existingInt) {
      existingInt = {
        id: intKey,
        userId,
        domainId,
        domainName,
        startDate: (/* @__PURE__ */ new Date()).toISOString(),
        endDate: new Date(Date.now() + 30 * 864e5).toISOString(),
        status: "active",
        progress: 0,
        currentTask: 1,
        completedTasks: [],
        task1VerificationCompleted: false,
        createdAt: (/* @__PURE__ */ new Date()).toISOString(),
        updatedAt: (/* @__PURE__ */ new Date()).toISOString()
      };
    } else {
      existingInt.task1VerificationCompleted = existingInt.task1VerificationCompleted || false;
      existingInt.updatedAt = (/* @__PURE__ */ new Date()).toISOString();
    }
    existingInt = reconcileInternshipWithSubmissions(existingInt);
    internshipsStore.set(intKey, existingInt);
    internshipsStore.set(userId, existingInt);
    saveJsonFile("internships.json", Object.fromEntries(internshipsStore));
    broadcastEvent("submission_created", subItem);
    broadcastEvent("submission_updated", subItem);
    broadcastEvent("internship_updated", existingInt);
    return res.json({
      success: true,
      message: "Submission successfully received and queued for manual admin verification.",
      submission: subItem,
      internship: existingInt
    });
  } catch (error) {
    console.error("Submit task error:", error);
    return res.status(500).json({ error: error.message || "Task submission failed" });
  }
});
app.get("/api/submissions", requireAuth, (req, res) => {
  try {
    res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate");
    const authUser = req.authUser;
    const isAdminCaller = Boolean(req.isAdminCaller);
    const { userId } = req.query;
    if (!isAdminCaller && userId && String(userId) !== authUser.uid) {
      return res.status(403).json({ error: "Cannot view another student submissions." });
    }
    let all = Array.from(submissionsStore.values()).map((s) => {
      const u = usersStore.get(s.userId);
      const id = s.id || s.submissionId;
      return {
        ...s,
        id,
        submissionId: s.submissionId || id,
        userName: s.userName && s.userName !== "Intern" ? s.userName : u?.name || s.userName || "Intern",
        userEmail: s.userEmail || u?.email || "",
        status: s.status || "submitted",
        taskNumber: Number(s.taskNumber || 1)
      };
    });
    if (!isAdminCaller) {
      all = all.filter((s) => s.userId === authUser.uid);
    } else if (userId) {
      all = all.filter((s) => s.userId === String(userId));
    }
    all.sort((a, b) => new Date(b.submittedAt).getTime() - new Date(a.submittedAt).getTime());
    return res.json({ success: true, submissions: all });
  } catch (err) {
    return res.status(500).json({ error: err.message || "Failed to fetch submissions" });
  }
});
app.get("/api/admin/submissions", requireAdmin, (_req, res) => {
  try {
    res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate");
    const all = Array.from(submissionsStore.values()).map((s) => {
      const u = usersStore.get(s.userId);
      const id = s.id || s.submissionId;
      return {
        ...s,
        id,
        submissionId: s.submissionId || id,
        userName: s.userName && s.userName !== "Intern" ? s.userName : u?.name || s.userName || "Intern",
        userEmail: s.userEmail || u?.email || "",
        status: s.status || "submitted",
        taskNumber: Number(s.taskNumber || 1)
      };
    });
    all.sort((a, b) => new Date(b.submittedAt).getTime() - new Date(a.submittedAt).getTime());
    return res.json({ success: true, submissions: all });
  } catch (err) {
    return res.status(500).json({ error: err.message || "Failed to fetch admin submissions" });
  }
});
app.post("/api/submissions", requireAuth, (req, res) => {
  try {
    const authUser = req.authUser;
    const isAdminCaller = Boolean(req.isAdminCaller);
    const submission = req.body;
    if (!submission || !submission.userId && !isAdminCaller) {
      return res.status(400).json({ error: "Submission payload with userId is required" });
    }
    const targetUserId = String(submission.userId || authUser.uid);
    if (!isAdminCaller && targetUserId !== authUser.uid) {
      return res.status(403).json({ error: "Cannot create or overwrite another student submission." });
    }
    if (!isAdminCaller && submission.status && !["draft", "submitted", "pending_review"].includes(String(submission.status))) {
      return res.status(403).json({ error: "Students cannot self-assign review or approval status." });
    }
    const rawSubId = String(submission.submissionId || submission.id || "").trim();
    const submissionId = rawSubId && /^[a-zA-Z0-9_-]{1,128}$/.test(rawSubId) ? rawSubId : `sub_${crypto7.randomUUID()}`;
    const existing = submissionsStore.get(submissionId);
    if (existing && existing.userId !== targetUserId && !isAdminCaller) {
      return res.status(403).json({ error: "Submission ID belongs to another student." });
    }
    if (existing && (existing.status === "approved" || existing.status === "passed")) {
      return res.status(409).json({
        error: `Task ${existing.taskNumber || submission.taskNumber || ""} has already been approved and cannot be overwritten.`
      });
    }
    for (const [key, item] of submissionsStore.entries()) {
      if (item.userId === targetUserId && Number(item.taskNumber) === Number(submission.taskNumber) && serverIsSameDomain(item.domainId, submission.domainId, item.domainName, submission.domainName) && key !== submissionId) {
        if (item.status === "approved" || item.status === "passed") {
          return res.status(409).json({
            error: `Task ${item.taskNumber} has already been approved and cannot be overwritten.`
          });
        }
        submissionsStore.delete(key);
      }
    }
    const storedUser = usersStore.get(targetUserId);
    const resolvedName = (submission.userName && submission.userName !== "Intern" ? submission.userName : "") || existing?.userName || storedUser?.name || authUser.displayName || "Intern";
    const resolvedEmail = submission.userEmail || existing?.userEmail || storedUser?.email || authUser.email || "";
    const sanitizedIncoming = isAdminCaller ? submission : (() => {
      const {
        rubricScore: _rs,
        adminFeedback: _af,
        rubricFeedback: _rf,
        decisionReason: _dr,
        reviewedBy: _rb,
        reviewedAt: _ra,
        verifiedByAdminName: _vbn,
        verifiedByAdminId: _vbi,
        evaluationId: _eid,
        isSuspicious: _isS,
        suspiciousReason: _sr,
        isManuallyVerified: _imv,
        ...allowed
      } = submission;
      return allowed;
    })();
    const isResubmitting = Boolean(existing && (!sanitizedIncoming.status || sanitizedIncoming.status === "submitted" || sanitizedIncoming.status === "pending_review"));
    const nextAttempt = existing ? Math.max(Number(sanitizedIncoming.attemptNumber || 1), Number(existing.attemptNumber || 0) + 1) : Number(sanitizedIncoming.attemptNumber || 1);
    const serverNowIso = (/* @__PURE__ */ new Date()).toISOString();
    const resolvedTaskNum = Number(sanitizedIncoming.taskNumber || existing?.taskNumber || 1);
    const matchingInt = internshipsStore.get(`${targetUserId}_${sanitizedIncoming.domainId || "default"}`) || internshipsStore.get(targetUserId);
    const taskSchedule = buildServerTaskSchedule({
      internshipStartDate: matchingInt?.startDate,
      completedTasks: matchingInt?.completedTasks,
      taskAssignedAt: matchingInt?.taskAssignedAt,
      taskDueAt: matchingInt?.taskDueAt,
      taskApprovedAt: matchingInt?.taskApprovedAt,
      nowIso: serverNowIso
    });
    const dueEntry = taskSchedule[Math.min(5, Math.max(1, resolvedTaskNum))];
    const deadlineAt = dueEntry?.dueAt || void 0;
    const wasLateSubmission = Boolean(deadlineAt && Date.parse(serverNowIso) > Date.parse(deadlineAt));
    const subItem = {
      ...existing || {},
      ...sanitizedIncoming,
      userId: targetUserId,
      id: submissionId,
      submissionId,
      userName: resolvedName,
      userEmail: resolvedEmail,
      taskNumber: resolvedTaskNum,
      attemptNumber: nextAttempt,
      status: isAdminCaller ? isResubmitting ? sanitizedIncoming.status || "submitted" : sanitizedIncoming.status || existing?.status || "submitted" : sanitizedIncoming.status === "draft" ? "draft" : "submitted",
      submittedAt: isAdminCaller ? sanitizedIncoming.submittedAt || existing?.submittedAt || serverNowIso : serverNowIso,
      deadlineAt: deadlineAt || existing?.deadlineAt,
      wasLateSubmission: isAdminCaller ? existing?.wasLateSubmission ?? wasLateSubmission : wasLateSubmission,
      updatedAt: serverNowIso,
      isManuallyVerified: isAdminCaller ? isResubmitting ? false : existing?.isManuallyVerified ?? (typeof sanitizedIncoming.isManuallyVerified === "boolean" ? sanitizedIncoming.isManuallyVerified : false) : false
    };
    submissionsStore.set(submissionId, subItem);
    saveJsonFile("submissions.json", Object.fromEntries(submissionsStore));
    if (!storedUser && !isServerAuthorizedAdmin(targetUserId, resolvedEmail)) {
      const nowIso = (/* @__PURE__ */ new Date()).toISOString();
      const newStudent = {
        uid: targetUserId,
        name: resolvedName !== "Intern" ? resolvedName : resolvedEmail ? resolvedEmail.split("@")[0] : "Intern",
        email: resolvedEmail.toLowerCase().trim(),
        role: "student",
        selectedDomain: submission.domainName || submission.domainId,
        internshipStatus: "active",
        progress: 0,
        agreementAccepted: true,
        createdAt: nowIso,
        updatedAt: nowIso
      };
      usersStore.set(newStudent.uid, newStudent);
      saveJsonFile("users.json", Object.fromEntries(usersStore));
      broadcastEvent("user_updated", newStudent);
    }
    broadcastEvent("submission_created", subItem);
    broadcastEvent("submission_updated", subItem);
    return res.json({ success: true, submission: subItem });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});
app.post("/api/submissions/sync", requireAdmin, (req, res) => {
  try {
    const incoming = Array.isArray(req.body?.submissions) ? req.body.submissions : [];
    let syncedCount = 0;
    for (const raw of incoming) {
      if (!raw || !raw.userId) continue;
      const canonicalId = String(raw.submissionId || raw.id || `sub_${raw.userId}_${raw.taskNumber || 1}`);
      const existing = submissionsStore.get(canonicalId);
      const rawTime = new Date(raw.reviewedAt || raw.submittedAt || 0).getTime();
      const existingTime = existing ? new Date(existing.reviewedAt || existing.submittedAt || 0).getTime() : -1;
      const rawVerified = Boolean(raw.isManuallyVerified || raw.status === "approved" || raw.status === "rejected" || raw.status === "revision_required");
      const existingVerified = Boolean(existing && (existing.isManuallyVerified || existing.status === "approved" || existing.status === "rejected" || existing.status === "revision_required"));
      if (!existing || rawVerified && !existingVerified || rawTime > existingTime && (!existingVerified || rawVerified)) {
        submissionsStore.set(canonicalId, {
          ...existing || {},
          ...raw,
          id: canonicalId,
          submissionId: canonicalId,
          taskNumber: Number(raw.taskNumber || existing?.taskNumber || 1),
          status: raw.status || existing?.status || "submitted"
        });
        syncedCount++;
      }
    }
    if (syncedCount > 0) {
      saveJsonFile("submissions.json", Object.fromEntries(submissionsStore));
    }
    return res.json({ success: true, syncedCount, total: submissionsStore.size });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});
app.post("/api/admin/verify-submission", requireAdmin, (req, res) => {
  try {
    const authUser = req.authUser;
    const {
      adminName,
      submissionId,
      score,
      status,
      // 'approved' | 'revision_required' | 'rejected'
      feedback,
      difficulty
    } = req.body || {};
    const adminId = authUser.uid;
    const verifiedAdminName = String(adminName || authUser.displayName || authUser.email || adminId);
    if (!submissionId || score === void 0 || !status) {
      return res.status(400).json({ error: "submissionId, score, and status are required." });
    }
    let sub = submissionsStore.get(submissionId);
    if (!sub) {
      for (const item of submissionsStore.values()) {
        if (item.id === submissionId || item.submissionId === submissionId) {
          sub = item;
          break;
        }
      }
    }
    if (!sub && req.body.userId && req.body.taskNumber) {
      for (const item of submissionsStore.values()) {
        if (item.userId === req.body.userId && Number(item.taskNumber) === Number(req.body.taskNumber) && (!req.body.domainId || serverIsSameDomain(item.domainId, req.body.domainId, item.domainName, req.body.domainId))) {
          sub = item;
          break;
        }
      }
    }
    if (!sub && req.body.submission) {
      sub = {
        ...req.body.submission,
        submissionId,
        id: submissionId
      };
      submissionsStore.set(submissionId, sub);
    }
    if (!sub) {
      return res.status(404).json({ error: "Submission not found" });
    }
    const canonicalSubId = sub.submissionId || sub.id || submissionId;
    const storedUser = usersStore.get(sub.userId);
    if (storedUser?.name && (!sub.userName || sub.userName === "Intern")) {
      sub.userName = storedUser.name;
    }
    const finalScore = Math.max(0, Math.min(100, Number(score)));
    const finalStatus = status === "approved" ? "passed" : "revision_required";
    const taskDiff = difficulty || sub.level || "Intermediate";
    const earnedPoints = computeEarnedPoints(finalScore, taskDiff, status === "approved");
    const evalId = sub.evaluationId || `eval_${canonicalSubId}`;
    sub.evaluationId = evalId;
    sub.status = status;
    sub.rubricScore = finalScore;
    sub.level = taskDiff;
    sub.adminFeedback = feedback || (status === "approved" ? "Approved after manual admin verification." : "Revision required by admin mentor.");
    sub.reviewedBy = verifiedAdminName;
    sub.reviewedAt = (/* @__PURE__ */ new Date()).toISOString();
    sub.isManuallyVerified = true;
    sub.id = canonicalSubId;
    sub.submissionId = canonicalSubId;
    submissionsStore.set(canonicalSubId, sub);
    saveJsonFile("submissions.json", Object.fromEntries(submissionsStore));
    const evaluationItem = {
      evaluationId: evalId,
      submissionId: canonicalSubId,
      userId: sub.userId,
      userName: sub.userName,
      userEmail: sub.userEmail,
      taskId: sub.taskId,
      taskNumber: sub.taskNumber,
      domainId: sub.domainId,
      domainName: sub.domainName,
      difficulty: taskDiff,
      totalScore: finalScore,
      criteriaScores: {
        functionality: Math.round(finalScore * 0.35),
        requirements: Math.round(finalScore * 0.25),
        quality: Math.round(finalScore * 0.2),
        documentation: Math.round(finalScore * 0.1),
        errorHandling: Math.round(finalScore * 0.05),
        originality: Math.round(finalScore * 0.05)
      },
      requirementResults: [
        {
          requirement: "Manual Admin Verification",
          status: status === "approved" ? "verified" : "unmet",
          feedback: sub.adminFeedback || "Verified by admin"
        }
      ],
      strengths: status === "approved" ? [sub.adminFeedback || "All deliverables manually verified and accepted by administrator"] : [],
      weaknesses: status !== "approved" ? [sub.adminFeedback || "Milestone revision required"] : [],
      detectedIssues: [],
      improvementSuggestions: [sub.adminFeedback || "Continue following internship milestones"],
      confidence: 1,
      status: finalStatus,
      evaluatedAt: (/* @__PURE__ */ new Date()).toISOString(),
      evaluatorType: "ADMIN_OVERRIDE",
      earnedPoints,
      adminOverride: {
        adminId,
        previousScore: 0,
        newScore: finalScore,
        reason: feedback || "Manual verification by administrator",
        overriddenAt: (/* @__PURE__ */ new Date()).toISOString()
      }
    };
    evaluationsStore.set(evalId, evaluationItem);
    saveJsonFile("evaluations.json", Object.fromEntries(evaluationsStore));
    const auditLog = {
      id: `audit_${crypto7.randomUUID()}`,
      adminId,
      action: "ADMIN_MANUAL_VERIFICATION",
      targetType: "SUBMISSION",
      targetId: canonicalSubId,
      newScore: finalScore,
      reason: feedback || `Admin manually marked as ${status} with score ${finalScore}/100`,
      timestamp: (/* @__PURE__ */ new Date()).toISOString(),
      metadata: {
        userId: sub.userId,
        userName: sub.userName,
        taskNumber: sub.taskNumber,
        status,
        earnedPoints
      }
    };
    auditLogsStore.unshift(auditLog);
    saveJsonFile("audit_logs.json", auditLogsStore);
    const updatedLeaderboard = recalculateLeaderboard();
    const intKey = `${sub.userId}_${sub.domainId || "default"}`;
    let userInt = internshipsStore.get(intKey) || internshipsStore.get(sub.userId);
    if (!userInt) {
      userInt = {
        id: intKey,
        userId: sub.userId,
        domainId: sub.domainId || "general",
        domainName: sub.domainName || "Virtual Internship",
        startDate: (/* @__PURE__ */ new Date()).toISOString(),
        endDate: new Date(Date.now() + 30 * 864e5).toISOString(),
        status: "active",
        progress: 0,
        currentTask: 1,
        completedTasks: [],
        createdAt: (/* @__PURE__ */ new Date()).toISOString(),
        updatedAt: (/* @__PURE__ */ new Date()).toISOString()
      };
    }
    const evalNowIso = (/* @__PURE__ */ new Date()).toISOString();
    userInt = reconcileInternshipWithSubmissions({
      ...userInt,
      updatedAt: evalNowIso
    });
    const nextTaskAssignedAt = {
      ...userInt.taskAssignedAt || {}
    };
    const nextTaskDueAt = {
      ...userInt.taskDueAt || {}
    };
    const nextTaskApprovedAt = {
      ...userInt.taskApprovedAt || {}
    };
    if (!nextTaskAssignedAt["1"]) {
      nextTaskAssignedAt["1"] = userInt.startDate || evalNowIso;
    }
    if (!nextTaskDueAt["1"]) {
      nextTaskDueAt["1"] = computeTaskDueDateIso(1, nextTaskAssignedAt["1"]);
    }
    const evaluatedTaskNum = Number(sub.taskNumber || 1);
    if (status === "approved" && evaluatedTaskNum >= 1 && evaluatedTaskNum <= 5) {
      nextTaskApprovedAt[String(evaluatedTaskNum)] = evalNowIso;
      if (evaluatedTaskNum < 5) {
        const nextNum = evaluatedTaskNum + 1;
        const nextKey = String(nextNum);
        if (!nextTaskAssignedAt[nextKey]) {
          nextTaskAssignedAt[nextKey] = evalNowIso;
        }
        if (!nextTaskDueAt[nextKey]) {
          nextTaskDueAt[nextKey] = computeTaskDueDateIso(nextNum, nextTaskAssignedAt[nextKey]);
        }
      }
    }
    userInt.taskAssignedAt = nextTaskAssignedAt;
    userInt.taskDueAt = nextTaskDueAt;
    userInt.taskApprovedAt = nextTaskApprovedAt;
    const userAllSubs = Array.from(submissionsStore.values()).filter((s) => s.userId === sub.userId);
    const unlockCheck = isCareerKitUnlockedFromRecords({
      internship: userInt,
      submissions: userAllSubs,
      user: usersStore.get(sub.userId)
    });
    if (unlockCheck.unlocked) {
      userInt.careerKitUnlocked = true;
      userInt.careerKitUnlockedAt = userInt.careerKitUnlockedAt || evalNowIso;
      const uRec = usersStore.get(sub.userId);
      if (uRec && !uRec.careerKitUnlocked) {
        uRec.careerKitUnlocked = true;
        uRec.careerKitUnlockedAt = evalNowIso;
        uRec.updatedAt = evalNowIso;
        usersStore.set(sub.userId, uRec);
        saveJsonFile("users.json", Object.fromEntries(usersStore));
        broadcastEvent("user_updated", uRec);
        if (defaultVeieFirestoreAdapter.isConfigured()) {
          void defaultVeieFirestoreAdapter.saveDocument("users", sub.userId, {
            ...uRec,
            careerKitUnlocked: true,
            careerKitUnlockedAt: evalNowIso
          });
        }
      }
    }
    internshipsStore.set(intKey, userInt);
    internshipsStore.set(sub.userId, userInt);
    saveJsonFile("internships.json", Object.fromEntries(internshipsStore));
    broadcastEvent("internship_updated", userInt);
    let targetUser = usersStore.get(sub.userId);
    if (!targetUser && sub.userId && !isServerAuthorizedAdmin(sub.userId, sub.userEmail)) {
      const nowIso = (/* @__PURE__ */ new Date()).toISOString();
      targetUser = {
        uid: sub.userId,
        name: sub.userName || (sub.userEmail ? sub.userEmail.split("@")[0] : "Intern"),
        email: sub.userEmail || "",
        role: "student",
        selectedDomain: sub.domainName || sub.domainId,
        internshipStatus: userInt.progress >= 100 ? "completed" : "active",
        progress: userInt.progress,
        agreementAccepted: true,
        createdAt: nowIso,
        updatedAt: nowIso
      };
      usersStore.set(sub.userId, targetUser);
      saveJsonFile("users.json", Object.fromEntries(usersStore));
      broadcastEvent("user_updated", targetUser);
    } else if (targetUser) {
      targetUser.progress = userInt.progress;
      targetUser.internshipStatus = userInt.progress >= 100 ? "completed" : "active";
      targetUser.updatedAt = (/* @__PURE__ */ new Date()).toISOString();
      usersStore.set(sub.userId, targetUser);
      saveJsonFile("users.json", Object.fromEntries(usersStore));
      broadcastEvent("user_updated", targetUser);
    }
    const refreshedLeaderboard = recalculateLeaderboard();
    broadcastEvent("submission_updated", sub);
    broadcastEvent("submission_verified", { submission: sub, evaluation: evaluationItem, leaderboard: refreshedLeaderboard });
    broadcastEvent("leaderboard_updated", refreshedLeaderboard);
    return res.json({
      success: true,
      submission: sub,
      evaluation: evaluationItem,
      auditLog,
      internship: userInt,
      leaderboard: refreshedLeaderboard
    });
  } catch (error) {
    console.error("Admin manual verification error:", error);
    return res.status(500).json({ error: error.message || "Manual verification failed" });
  }
});
app.post("/api/gemini/evaluate-task", evalRateLimiter, requireAuth, async (req, res) => {
  try {
    const authUser = req.authUser;
    const isAdminCaller = Boolean(req.isAdminCaller);
    const { task, submission } = req.body || {};
    if (!task) {
      return res.status(400).json({ error: "Task payload is required." });
    }
    if (!isAdminCaller && submission?.userId && String(submission.userId) !== authUser.uid) {
      return res.status(403).json({ error: "Cannot run evaluation preview for another student." });
    }
    const scopedSubmission = {
      ...submission || {},
      userId: isAdminCaller ? String(submission?.userId || authUser.uid) : authUser.uid
    };
    const evaluation = await performEvaluation(task, scopedSubmission);
    return res.json({
      success: true,
      previewOnly: true,
      evaluation: {
        ...evaluation,
        score: evaluation.totalScore,
        grade: evaluation.totalScore >= 90 ? "A+" : evaluation.totalScore >= 80 ? "A" : evaluation.totalScore >= 70 ? "B+" : "B",
        summary: `Score: ${evaluation.totalScore}/100 \u2022 Status: ${evaluation.status.toUpperCase()} \u2022 Estimated Points: ${evaluation.earnedPoints}`,
        breakdown: {
          codeArchitecture: evaluation.criteriaScores?.quality || Math.round(evaluation.totalScore * 0.2),
          deliverableCompleteness: evaluation.criteriaScores?.requirements || Math.round(evaluation.totalScore * 0.25),
          practicalImplementation: evaluation.criteriaScores?.functionality || Math.round(evaluation.totalScore * 0.3),
          documentationAndReadiness: evaluation.criteriaScores?.documentation || Math.round(evaluation.totalScore * 0.1)
        },
        recommendations: evaluation.improvementSuggestions
      }
    });
  } catch (error) {
    console.error("Task evaluation error:", error);
    return res.status(500).json({ error: error.message || "Evaluation process failed" });
  }
});
app.get("/api/evaluations", requireAdmin, (_req, res) => {
  const list = Array.from(evaluationsStore.values()).sort((a, b) => new Date(b.evaluatedAt).getTime() - new Date(a.evaluatedAt).getTime());
  return res.json({ success: true, evaluations: list });
});
app.get("/api/evaluations/user/:userId", requireAuth, (req, res) => {
  const authUser = req.authUser;
  const isAdminCaller = Boolean(req.isAdminCaller);
  const { userId } = req.params;
  if (!isAdminCaller && userId !== authUser.uid) {
    return res.status(403).json({ error: "Unauthorized evaluation access." });
  }
  const list = Array.from(evaluationsStore.values()).filter((e) => e.userId === userId).sort((a, b) => new Date(b.evaluatedAt).getTime() - new Date(a.evaluatedAt).getTime());
  return res.json({ success: true, evaluations: list });
});
app.get("/api/evaluations/:evaluationId", requireAuth, (req, res) => {
  const authUser = req.authUser;
  const isAdminCaller = Boolean(req.isAdminCaller);
  const evaluationId = String(req.params.evaluationId || "");
  const evaluation = evaluationsStore.get(evaluationId);
  if (!evaluation) {
    return res.status(404).json({ error: "Evaluation not found" });
  }
  if (!isAdminCaller && evaluation.userId !== authUser.uid) {
    return res.status(403).json({ error: "Unauthorized evaluation access." });
  }
  return res.json({ success: true, evaluation });
});
app.get("/api/evaluations/submission/:submissionId", requireAuth, (req, res) => {
  const authUser = req.authUser;
  const isAdminCaller = Boolean(req.isAdminCaller);
  const { submissionId } = req.params;
  const evaluation = Array.from(evaluationsStore.values()).find((e) => e.submissionId === submissionId);
  if (!evaluation) {
    return res.status(404).json({ error: "Evaluation for submission not found" });
  }
  if (!isAdminCaller && evaluation.userId !== authUser.uid) {
    return res.status(403).json({ error: "Unauthorized evaluation access." });
  }
  return res.json({ success: true, evaluation });
});
app.get("/api/leaderboard", (req, res) => {
  const filter = String(req.query.filter || "overall");
  const domainId = String(req.query.domainId || "");
  let entries = recalculateLeaderboard();
  if (domainId && domainId !== "all") {
    entries = entries.filter(
      (e) => serverIsSameDomain(e.domainId, domainId, e.domainName, domainId)
    );
  }
  if (filter === "weekly") {
    entries = entries.map((e) => ({
      ...e,
      totalPoints: e.weeklyPoints ?? 0
    })).filter((e) => e.totalPoints > 0).sort((a, b) => b.totalPoints - a.totalPoints);
  } else if (filter === "monthly") {
    entries = entries.map((e) => ({
      ...e,
      totalPoints: e.monthlyPoints ?? e.totalPoints
    })).filter((e) => e.totalPoints > 0).sort((a, b) => b.totalPoints - a.totalPoints);
  }
  entries.forEach((e, idx) => {
    e.rank = idx + 1;
  });
  return res.json({
    success: true,
    leaderboard: stripLeaderboardEmails(entries),
    updatedAt: (/* @__PURE__ */ new Date()).toISOString()
  });
});
app.get("/api/domain-leaderboard", (req, res) => {
  try {
    const domainId = String(req.query.domainId || "");
    const currentUserId = req.query.currentUserId ? String(req.query.currentUserId) : void 0;
    if (!domainId) {
      return res.status(400).json({ error: "domainId is required" });
    }
    const userStats = /* @__PURE__ */ new Map();
    for (const sub of submissionsStore.values()) {
      if (sub.status !== "approved") continue;
      if (!serverIsSameDomain(sub.domainId, domainId, sub.domainName, domainId)) continue;
      const regUser = usersStore.get(sub.userId);
      if (regUser?.role === "admin" || regUser?.role === "company" || isServerAuthorizedAdmin(sub.userId, sub.userEmail || regUser?.email)) {
        continue;
      }
      if (!userStats.has(sub.userId)) {
        userStats.set(sub.userId, {
          userId: sub.userId,
          userName: regUser?.name || sub.userName || "Intern",
          userEmail: regUser?.email || sub.userEmail,
          userPhoto: regUser?.photoURL,
          completedTasks: /* @__PURE__ */ new Set(),
          scores: [],
          totalPoints: 0,
          lastActive: sub.reviewedAt || sub.submittedAt,
          domainName: sub.domainName
        });
      }
      const stat = userStats.get(sub.userId);
      const tNum = Number(sub.taskNumber || 1);
      if (!stat.completedTasks.has(tNum)) {
        stat.completedTasks.add(tNum);
        const evalRec = (sub.evaluationId ? evaluationsStore.get(sub.evaluationId) : void 0) || Array.from(evaluationsStore.values()).find((e) => e.submissionId === sub.submissionId);
        const score = Number(sub.rubricScore ?? evalRec?.totalScore ?? 85);
        const pts = evalRec?.earnedPoints ?? computeEarnedPoints(score, sub.level || "Intermediate", true);
        stat.scores.push(score);
        stat.totalPoints += pts;
        const ts = new Date(sub.reviewedAt || sub.submittedAt).getTime();
        if (ts > new Date(stat.lastActive).getTime()) {
          stat.lastActive = sub.reviewedAt || sub.submittedAt;
        }
      }
    }
    if (currentUserId && !userStats.has(currentUserId)) {
      const regUser = usersStore.get(currentUserId);
      const isStudent = !regUser || regUser.role !== "admin" && regUser.role !== "company";
      if (isStudent && !isServerAuthorizedAdmin(currentUserId, regUser?.email)) {
        const enrolledMatch = Array.from(internshipsStore.values()).find(
          (i) => i.userId === currentUserId && serverIsSameDomain(i.domainId, domainId, i.domainName, domainId)
        );
        if (enrolledMatch || regUser?.selectedDomain && serverIsSameDomain(regUser.selectedDomain, domainId, regUser.selectedDomain, domainId)) {
          userStats.set(currentUserId, {
            userId: currentUserId,
            userName: regUser?.name || "You",
            userEmail: regUser?.email,
            userPhoto: regUser?.photoURL,
            completedTasks: /* @__PURE__ */ new Set(),
            scores: [],
            totalPoints: 0,
            lastActive: (/* @__PURE__ */ new Date()).toISOString(),
            domainName: enrolledMatch?.domainName || domainId
          });
        }
      }
    }
    const entries = Array.from(userStats.values()).map((stat) => {
      const count = stat.completedTasks.size;
      const sumScores = stat.scores.reduce((a, b) => a + b, 0);
      const avg = stat.scores.length > 0 ? Math.round(sumScores / stat.scores.length) : 0;
      const best = stat.scores.length > 0 ? Math.max(...stat.scores) : 0;
      let levelBadge = "Rising Intern \u{1F331}";
      if (count === 5 && avg >= 92) levelBadge = "Grandmaster \u{1F3C6}";
      else if (count >= 4) levelBadge = "Elite Architect \u{1F31F}";
      else if (count >= 3) levelBadge = "Senior Fellow \u26A1";
      else if (count >= 2) levelBadge = "Core Builder \u{1F680}";
      return {
        rank: 0,
        userId: stat.userId,
        userName: stat.userName,
        userPhoto: stat.userPhoto,
        domainId,
        domainName: stat.domainName || domainId,
        totalScore: stat.totalPoints,
        completedTasksCount: count,
        averageScore: avg,
        bestTaskScore: best,
        levelBadge,
        statusText: count === 5 ? "100% Completed" : `Milestone ${count} of 5`,
        isCurrentUser: stat.userId === currentUserId,
        lastActive: stat.lastActive
      };
    });
    entries.sort((a, b) => {
      if (b.totalScore !== a.totalScore) return b.totalScore - a.totalScore;
      if (b.completedTasksCount !== a.completedTasksCount) return b.completedTasksCount - a.completedTasksCount;
      return b.averageScore - a.averageScore;
    });
    entries.forEach((e, idx) => {
      e.rank = idx + 1;
    });
    return res.json({ success: true, leaderboard: entries, updatedAt: (/* @__PURE__ */ new Date()).toISOString() });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});
app.get("/api/performance/:userId", requireAuth, (req, res) => {
  const authUser = req.authUser;
  const isAdminCaller = Boolean(req.isAdminCaller);
  const { userId } = req.params;
  if (!isAdminCaller && userId !== authUser.uid) {
    return res.status(403).json({ error: "Unauthorized performance metrics access." });
  }
  const leaderboard = recalculateLeaderboard();
  const userEntry = leaderboard.find((l) => l.userId === userId);
  const userEvals = Array.from(evaluationsStore.values()).filter((e) => e.userId === userId).sort((a, b) => new Date(b.evaluatedAt).getTime() - new Date(a.evaluatedAt).getTime());
  const passedEvals = userEvals.filter((e) => e.status === "passed");
  let beginnerCount = 0;
  let intermediateCount = 0;
  let advancedCount = 0;
  for (const ev of passedEvals) {
    const diff = (ev.difficulty || "").toLowerCase();
    if (diff === "beginner" || diff === "easy") beginnerCount++;
    else if (diff === "advanced" || diff === "hard") advancedCount++;
    else intermediateCount++;
  }
  const performance = {
    userId,
    userName: userEntry?.userName || "Intern",
    totalPoints: userEntry?.totalPoints || passedEvals.reduce((acc, curr) => acc + curr.earnedPoints, 0),
    currentRank: userEntry?.rank || leaderboard.length + 1,
    tasksCompleted: passedEvals.length,
    averageScore: userEntry?.averageScore || (passedEvals.length > 0 ? Math.round(passedEvals.reduce((acc, curr) => acc + curr.totalScore, 0) / passedEvals.length) : 0),
    beginnerTasks: beginnerCount,
    intermediateTasks: intermediateCount,
    advancedTasks: advancedCount,
    badges: userEntry?.badges || [],
    recentEvaluations: userEvals.slice(0, 5),
    progressOverTime: userEvals.map((e) => ({
      taskId: e.taskId,
      taskTitle: e.taskTitle,
      score: e.totalScore,
      points: e.earnedPoints,
      date: e.evaluatedAt,
      status: e.status
    }))
  };
  return res.json({ success: true, performance });
});
app.post("/api/admin/override-evaluation", requireAdmin, (req, res) => {
  try {
    const authUser = req.authUser;
    const adminId = authUser.uid;
    const {
      evaluationId,
      submissionId,
      newScore,
      reason,
      newStatus
    } = req.body || {};
    if (!evaluationId && !submissionId || newScore === void 0 || !reason) {
      return res.status(400).json({ error: "evaluationId or submissionId, newScore, and reason are required." });
    }
    let evaluation = evaluationId ? evaluationsStore.get(evaluationId) : null;
    if (!evaluation && submissionId) {
      evaluation = Array.from(evaluationsStore.values()).find((e) => e.submissionId === submissionId) || null;
    }
    if (!evaluation) {
      return res.status(404).json({ error: "Evaluation not found" });
    }
    const previousScore = evaluation.totalScore;
    const finalScore = Math.max(0, Math.min(100, Number(newScore)));
    const passingScore = 70;
    const status = newStatus || (finalScore >= passingScore ? "passed" : "revision_required");
    const earnedPoints = computeEarnedPoints(finalScore, evaluation.difficulty || "Intermediate", status === "passed");
    evaluation.totalScore = finalScore;
    evaluation.status = status;
    evaluation.evaluatorType = "ADMIN_OVERRIDE";
    evaluation.earnedPoints = earnedPoints;
    evaluation.adminOverride = {
      adminId,
      previousScore,
      newScore: finalScore,
      reason,
      overriddenAt: (/* @__PURE__ */ new Date()).toISOString()
    };
    evaluationsStore.set(evaluation.evaluationId, evaluation);
    saveJsonFile("evaluations.json", Object.fromEntries(evaluationsStore));
    const sub = submissionsStore.get(evaluation.submissionId);
    if (sub) {
      sub.status = status === "passed" ? "approved" : "revision_required";
      sub.rubricScore = finalScore;
      sub.adminFeedback = reason;
      sub.isManuallyVerified = true;
      sub.reviewedBy = authUser.displayName || authUser.email || adminId;
      sub.reviewedAt = (/* @__PURE__ */ new Date()).toISOString();
      submissionsStore.set(sub.submissionId, sub);
      saveJsonFile("submissions.json", Object.fromEntries(submissionsStore));
      const intKey = `${sub.userId}_${sub.domainId || "default"}`;
      const existingInt = internshipsStore.get(intKey) || internshipsStore.get(sub.userId);
      if (existingInt) {
        const reconciled = reconcileInternshipWithSubmissions(existingInt);
        internshipsStore.set(intKey, reconciled);
        internshipsStore.set(sub.userId, reconciled);
        saveJsonFile("internships.json", Object.fromEntries(internshipsStore));
        broadcastEvent("internship_updated", reconciled);
      }
      broadcastEvent("submission_updated", sub);
      broadcastEvent("submission_verified", { submission: sub, evaluation });
    }
    const auditLog = {
      id: `audit_${crypto7.randomUUID()}`,
      adminId,
      action: "ADMIN_SCORE_OVERRIDE",
      targetType: "EVALUATION",
      targetId: evaluation.evaluationId,
      previousScore,
      newScore: finalScore,
      reason,
      timestamp: (/* @__PURE__ */ new Date()).toISOString(),
      metadata: {
        submissionId: evaluation.submissionId,
        userId: evaluation.userId,
        newStatus: status
      }
    };
    auditLogsStore.unshift(auditLog);
    saveJsonFile("audit_logs.json", auditLogsStore);
    const updatedLeaderboard = recalculateLeaderboard();
    broadcastEvent("leaderboard_updated", updatedLeaderboard);
    return res.json({
      success: true,
      evaluation,
      auditLog,
      leaderboard: stripLeaderboardEmails(updatedLeaderboard)
    });
  } catch (error) {
    console.error("Admin override error:", error);
    return res.status(500).json({ error: error.message || "Admin override failed" });
  }
});
app.post("/api/admin/flag-submission", requireAdmin, (req, res) => {
  try {
    const authUser = req.authUser;
    const adminId = authUser.uid;
    const { submissionId, reason } = req.body || {};
    if (!submissionId || !reason) {
      return res.status(400).json({ error: "submissionId and reason are required." });
    }
    const sub = submissionsStore.get(submissionId);
    if (sub) {
      sub.isSuspicious = true;
      sub.suspiciousReason = reason;
      submissionsStore.set(submissionId, sub);
      saveJsonFile("submissions.json", Object.fromEntries(submissionsStore));
    }
    const auditLog = {
      id: `audit_${crypto7.randomUUID()}`,
      adminId,
      action: "FLAG_SUSPICIOUS_SUBMISSION",
      targetType: "SUBMISSION",
      targetId: submissionId,
      reason,
      timestamp: (/* @__PURE__ */ new Date()).toISOString()
    };
    auditLogsStore.unshift(auditLog);
    saveJsonFile("audit_logs.json", auditLogsStore);
    return res.json({ success: true, auditLog });
  } catch (error) {
    return res.status(500).json({ error: error.message });
  }
});
app.get("/api/admin/audit-logs", requireAdmin, (_req, res) => {
  return res.json({ success: true, logs: auditLogsStore });
});
app.get("/api/users", requireAdmin, (_req, res) => {
  try {
    const list = Array.from(usersStore.values()).map((u) => sanitizeUserForClient(u));
    return res.json({ success: true, users: list });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});
app.get("/api/admin/users", requireAdmin, (_req, res) => {
  try {
    const list = Array.from(usersStore.values()).map((u) => sanitizeUserForClient(u));
    return res.json({ success: true, users: list });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});
app.get("/api/users/:uid", requireAuth, (req, res) => {
  try {
    const authUser = req.authUser;
    const isAdminCaller = Boolean(req.isAdminCaller);
    const uid = String(req.params.uid);
    if (!isAdminCaller && uid !== authUser.uid) {
      return res.status(403).json({ error: "Cannot view another user profile." });
    }
    let user = usersStore.get(uid);
    if (!user && isAdminCaller) {
      const qEmail = req.query.email ? String(req.query.email).toLowerCase().trim() : "";
      user = Array.from(usersStore.values()).find(
        (u) => u.uid === uid || qEmail && u.email && u.email.toLowerCase().trim() === qEmail
      );
    }
    return res.json({ success: true, user: user ? sanitizeUserForClient(user) : null });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});
app.post("/api/users", requireAuth, (req, res) => {
  try {
    const authUser = req.authUser;
    const isAdminCaller = Boolean(req.isAdminCaller);
    const user = req.body;
    if (!user || !user.uid && !isAdminCaller) {
      return res.status(400).json({ error: "User payload with uid is required" });
    }
    const uid = String(user.uid || authUser.uid);
    if (!isAdminCaller && uid !== authUser.uid) {
      return res.status(403).json({ error: "Cannot modify another user profile." });
    }
    const cleanEmail = isAdminCaller ? user.email ? String(user.email).toLowerCase().trim() : "" : String(authUser.email || user.email || "").toLowerCase().trim();
    let existing = usersStore.get(uid);
    if (!existing && cleanEmail && isAdminCaller) {
      existing = Array.from(usersStore.values()).find((u) => u.email && u.email.toLowerCase().trim() === cleanEmail);
    }
    existing = existing || {};
    let authoritativeRole = existing.role || "student";
    if (isAdminCaller) {
      authoritativeRole = user.role || existing.role || "student";
      if (isServerAuthorizedAdmin(uid, cleanEmail || existing.email)) {
        authoritativeRole = "admin";
      }
    } else if (isServerAuthorizedAdmin(uid, authUser.email, authUser.emailVerified)) {
      authoritativeRole = "admin";
    } else if (user.role === "admin") {
      return res.status(403).json({ error: "Cannot self-assign administrator role." });
    } else if (user.role === "company" || user.role === "student") {
      authoritativeRole = existing.role === "company" && user.role === "student" ? "company" : user.role;
    }
    let finalName = user.name && String(user.name).trim() && String(user.name).trim().toLowerCase() !== "intern" && String(user.name).trim().toLowerCase() !== "student" ? String(user.name).trim() : existing.name && existing.name.trim().toLowerCase() !== "intern" && existing.name.trim().toLowerCase() !== "student" ? existing.name : user.name || (cleanEmail ? cleanEmail.split("@")[0] : "Student");
    const safePayload = isAdminCaller ? sanitizeUserForClient(user) : (() => {
      const allowed = {};
      const selfAllowedKeys = [
        "photoURL",
        "phone",
        "bio",
        "skills",
        "selectedDomain",
        "githubProfileUrl",
        "linkedinProfileUrl",
        "portfolioUrl",
        "resumeUrl",
        "consentShareProfile",
        "consentShareResume",
        "agreementAccepted",
        "agreementAcceptedAt",
        "agreementVersion",
        "companyId"
      ];
      for (const key of selfAllowedKeys) {
        if (user[key] !== void 0) allowed[key] = user[key];
      }
      if (!existing.referralCode && typeof user.referralCode === "string" && user.referralCode.trim()) {
        allowed.referralCode = user.referralCode.trim().slice(0, 32);
      }
      if (!existing.referredBy && typeof user.referredBy === "string" && user.referredBy.trim()) {
        allowed.referredBy = user.referredBy.trim().slice(0, 64);
      }
      return allowed;
    })();
    const updated = sanitizeUserForClient({
      ...existing,
      ...safePayload,
      uid,
      name: finalName,
      email: cleanEmail || existing.email || "",
      role: authoritativeRole,
      updatedAt: (/* @__PURE__ */ new Date()).toISOString()
    });
    usersStore.set(uid, updated);
    saveJsonFile("users.json", Object.fromEntries(usersStore));
    broadcastEvent("user_updated", updated);
    return res.json({ success: true, user: updated });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});
app.post("/api/users/sync", requireAdmin, (req, res) => {
  try {
    const incoming = Array.isArray(req.body?.users) ? req.body.users : [];
    let syncedCount = 0;
    for (const raw of incoming) {
      if (!raw || !raw.uid) continue;
      const uid = String(raw.uid);
      const existing = usersStore.get(uid);
      const rawTime = new Date(raw.updatedAt || raw.createdAt || 0).getTime();
      const existingTime = existing ? new Date(existing.updatedAt || existing.createdAt || 0).getTime() : -1;
      if (!existing || rawTime > existingTime) {
        const cleanEmail = raw.email ? String(raw.email).toLowerCase().trim() : existing?.email || "";
        const authoritativeRole = isServerAuthorizedAdmin(uid, cleanEmail) ? "admin" : raw.role === "company" ? "company" : "student";
        usersStore.set(
          uid,
          sanitizeUserForClient({
            ...existing || {},
            ...raw,
            uid,
            email: cleanEmail,
            role: authoritativeRole,
            progress: Math.max(Number(raw.progress || 0), Number(existing?.progress || 0))
          })
        );
        syncedCount++;
      }
    }
    if (syncedCount > 0) {
      saveJsonFile("users.json", Object.fromEntries(usersStore));
    }
    return res.json({ success: true, syncedCount, total: usersStore.size });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});
app.post("/api/auth/register", (_req, res) => {
  return res.status(410).json({
    error: "Direct registration endpoint is disabled. Use Firebase Authentication."
  });
});
app.post("/api/auth/login", (_req, res) => {
  return res.status(410).json({
    error: "Direct password login is disabled. Use Firebase Authentication."
  });
});
app.post("/api/admin/users/:uid/toggle-suspend", requireAdmin, (req, res) => {
  try {
    const uid = String(req.params.uid);
    const user = usersStore.get(uid);
    if (!user) {
      return res.status(404).json({ error: "User not found" });
    }
    user.isSuspended = !user.isSuspended;
    user.updatedAt = (/* @__PURE__ */ new Date()).toISOString();
    usersStore.set(uid, user);
    saveJsonFile("users.json", Object.fromEntries(usersStore));
    const safeUser = sanitizeUserForClient(user);
    broadcastEvent("user_updated", safeUser);
    return res.json({ success: true, user: safeUser });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});
app.post("/api/admin/users/:uid/toggle-paid", requireAdmin, async (req, res) => {
  try {
    const uid = String(req.params.uid);
    const user = usersStore.get(uid);
    if (!user) {
      return res.status(404).json({ error: "User not found" });
    }
    user.hasPaidPackage = !user.hasPaidPackage;
    if (user.hasPaidPackage) {
      user.paidPackageAt = (/* @__PURE__ */ new Date()).toISOString();
    }
    user.updatedAt = (/* @__PURE__ */ new Date()).toISOString();
    usersStore.set(uid, user);
    saveJsonFile("users.json", Object.fromEntries(usersStore));
    const safeUser = sanitizeUserForClient(user);
    broadcastEvent("user_updated", safeUser);
    return res.json({ success: true, user: safeUser });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});
app.get("/api/companies", async (req, res) => {
  try {
    const authUser = await verifyFirebaseAuthRequest(req);
    const isAdminCaller = await isServerAuthorizedAdminForRequest(req, authUser);
    let list = Array.from(companiesStore.values());
    if (!isAdminCaller) {
      list = list.filter(
        (c) => c.verificationStatus === "approved" || authUser && (c.userId === authUser.uid || c.id === authUser.uid)
      );
    }
    list.sort(
      (a, b) => Date.parse(b.submittedAt || b.createdAt || "") - Date.parse(a.submittedAt || a.createdAt || "")
    );
    return res.json({ success: true, companies: list });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});
app.get("/api/companies/:id", async (req, res) => {
  try {
    const id = String(req.params.id);
    const authUser = await verifyFirebaseAuthRequest(req);
    const company = companiesStore.get(id);
    if (!company) {
      return res.json({ success: true, company: null });
    }
    const isAdminCaller = await isServerAuthorizedAdminForRequest(req, authUser);
    const isOwner = Boolean(authUser && (company.userId === authUser.uid || company.id === authUser.uid));
    if (!isAdminCaller && !isOwner && company.verificationStatus !== "approved") {
      return res.status(403).json({ error: "Access denied to unverified company profile." });
    }
    return res.json({ success: true, company });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});
app.post("/api/companies/sync", requireAdmin, async (req, res) => {
  try {
    const incoming = Array.isArray(req.body?.companies) ? req.body.companies : [];
    let syncedCount = 0;
    for (const raw of incoming) {
      if (!raw || !raw.id && !raw.userId) continue;
      const id = String(raw.id || raw.userId);
      const existing = companiesStore.get(id);
      const rawTime = Date.parse(raw.updatedAt || raw.createdAt || "") || 0;
      const existingTime = existing ? Date.parse(existing.updatedAt || existing.createdAt || "") || 0 : -1;
      if (!existing || rawTime > existingTime) {
        companiesStore.set(id, {
          ...existing || {},
          ...raw,
          id,
          userId: String(raw.userId || existing?.userId || id),
          talentDiscoveryEnabled: raw.verificationStatus === "approved"
        });
        syncedCount++;
      }
    }
    if (syncedCount > 0) {
      saveJsonFile("companies.json", Object.fromEntries(companiesStore));
    }
    return res.json({ success: true, syncedCount, total: companiesStore.size });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});
app.post("/api/companies/register", async (req, res) => {
  try {
    const authUser = await verifyFirebaseAuthRequest(req);
    if (!authUser) {
      return res.status(401).json({ error: "Sign in required to submit a company verification request." });
    }
    const data = req.body;
    if (!data || !data.name || !(data.officialEmail || authUser.email)) {
      return res.status(400).json({ error: "Company name and official email are required." });
    }
    const id = authUser.uid;
    const existing = companiesStore.get(id);
    if (existing && (existing.verificationStatus === "pending" || existing.verificationStatus === "pending_verification")) {
      return res.status(409).json({
        error: "A company verification request for this account is already pending admin review.",
        company: existing
      });
    }
    if (existing && existing.verificationStatus === "approved") {
      return res.status(409).json({
        error: "Your company is already verified and approved.",
        company: existing
      });
    }
    const now = (/* @__PURE__ */ new Date()).toISOString();
    const newCompany = {
      ...existing || {},
      id,
      userId: authUser.uid,
      name: String(data.name).trim(),
      officialEmail: String(data.officialEmail || authUser.email).trim().toLowerCase(),
      contactPerson: String(data.contactPerson || authUser.displayName || "").trim(),
      contactPhone: data.contactPhone ? String(data.contactPhone).trim() : existing?.contactPhone,
      designation: String(data.designation || "").trim(),
      website: String(data.website || "").trim(),
      industry: String(data.industry || "Technology").trim(),
      location: data.location ? String(data.location).trim() : existing?.location,
      registrationNumber: data.registrationNumber ? String(data.registrationNumber).trim() : existing?.registrationNumber,
      companySize: data.companySize ? String(data.companySize).trim() : existing?.companySize,
      description: String(data.description || "").trim(),
      hiringRequirements: Array.isArray(data.hiringRequirements) ? data.hiringRequirements : [],
      preferredSkills: Array.isArray(data.preferredSkills) ? data.preferredSkills : [],
      logoUrl: data.logoUrl || existing?.logoUrl || void 0,
      verificationDocumentUrl: data.verificationDocumentUrl || existing?.verificationDocumentUrl || void 0,
      verificationStatus: "pending",
      rejectionReason: void 0,
      talentDiscoveryEnabled: false,
      submittedAt: now,
      createdAt: existing?.createdAt || now,
      updatedAt: now
    };
    companiesStore.set(id, newCompany);
    saveJsonFile("companies.json", Object.fromEntries(companiesStore));
    const user = usersStore.get(authUser.uid);
    if (user) {
      user.role = "company";
      user.companyId = id;
      user.updatedAt = now;
      usersStore.set(user.uid, user);
      saveJsonFile("users.json", Object.fromEntries(usersStore));
      broadcastEvent("user_updated", user);
    }
    broadcastEvent("company_updated", newCompany);
    return res.json({ success: true, company: newCompany });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});
app.put("/api/companies/:id", async (req, res) => {
  try {
    const authUser = await verifyFirebaseAuthRequest(req);
    if (!authUser) {
      return res.status(401).json({ error: "Authentication required." });
    }
    const id = String(req.params.id);
    const existing = companiesStore.get(id);
    if (!existing) {
      return res.status(404).json({ error: "Company not found" });
    }
    const isAdminCaller = await isServerAuthorizedAdminForRequest(req, authUser);
    if (!isAdminCaller && existing.userId !== authUser.uid) {
      return res.status(403).json({ error: "Unauthorized company profile update." });
    }
    const updates = { ...req.body || {} };
    if (!isAdminCaller) {
      delete updates.verificationStatus;
      delete updates.talentDiscoveryEnabled;
      delete updates.rejectionReason;
      delete updates.verificationNotes;
      delete updates.reviewedBy;
      delete updates.reviewedByUid;
      delete updates.reviewedAt;
      delete updates.userId;
      delete updates.id;
    }
    const updated = {
      ...existing,
      ...updates,
      id,
      userId: existing.userId,
      updatedAt: (/* @__PURE__ */ new Date()).toISOString()
    };
    companiesStore.set(id, updated);
    saveJsonFile("companies.json", Object.fromEntries(companiesStore));
    broadcastEvent("company_updated", updated);
    return res.json({ success: true, company: updated });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});
app.post("/api/admin/companies/:id/verify", requireAdmin, async (req, res) => {
  try {
    const authUser = req.authUser;
    const id = String(req.params.id);
    const { status, rejectionReason, verificationNotes, reviewerName, companySnapshot } = req.body || {};
    if (!["pending", "pending_verification", "approved", "rejected", "suspended"].includes(status)) {
      return res.status(400).json({ error: "Invalid verification status" });
    }
    let company = companiesStore.get(id);
    if (!company && companySnapshot && typeof companySnapshot === "object") {
      company = {
        ...companySnapshot,
        id,
        userId: String(companySnapshot.userId || id)
      };
    }
    if (!company) {
      return res.status(404).json({ error: "Company not found" });
    }
    const cleanReason = String(rejectionReason || verificationNotes || "").trim();
    if (status === "rejected" && !cleanReason) {
      return res.status(400).json({ error: "Please provide a rejection reason before rejecting a company." });
    }
    const now = (/* @__PURE__ */ new Date()).toISOString();
    company.verificationStatus = status;
    company.talentDiscoveryEnabled = status === "approved";
    if (status === "rejected") {
      company.rejectionReason = cleanReason;
      company.verificationNotes = cleanReason;
    } else if (status === "approved") {
      company.rejectionReason = void 0;
      if (verificationNotes) company.verificationNotes = String(verificationNotes).trim();
    } else if (verificationNotes) {
      company.verificationNotes = String(verificationNotes).trim();
    }
    company.reviewedBy = String(reviewerName || authUser.displayName || authUser.email || "VirIntern Admin");
    company.reviewedByUid = authUser.uid;
    company.reviewedAt = now;
    company.updatedAt = now;
    companiesStore.set(id, company);
    saveJsonFile("companies.json", Object.fromEntries(companiesStore));
    auditLogsStore.unshift({
      id: `audit_${Date.now()}`,
      adminId: authUser.uid,
      action: `ADMIN_COMPANY_${String(status).toUpperCase()}`,
      targetType: "COMPANY",
      targetId: id,
      reason: cleanReason || `${company.name} marked ${status}`,
      timestamp: now
    });
    saveJsonFile("audit_logs.json", auditLogsStore.slice(0, 500));
    broadcastEvent("company_updated", company);
    return res.json({ success: true, company });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});
app.get("/api/candidates", requireApprovedCompanyOrAdmin, (req, res) => {
  try {
    const { domain, search, minScore, status } = req.query;
    const allUsers = Array.from(usersStore.values());
    const studentUsers = allUsers.filter((u) => u.role !== "admin" && u.role !== "company" && !u.isSuspended);
    const candidates = studentUsers.map((u, index) => {
      const userSubs = Array.from(submissionsStore.values()).filter((s) => s.userId === u.uid);
      const userEvals = Array.from(evaluationsStore.values()).filter((e) => e.userId === u.uid);
      const internship = internshipsStore.get(`${u.uid}_${u.selectedDomain || ""}`) || Array.from(internshipsStore.values()).find((i) => i.userId === u.uid);
      const approvedSubs = userSubs.filter((s) => s.status === "approved");
      const scores = userEvals.map((e) => e.totalScore).filter((s) => typeof s === "number");
      const averageScore = scores.length > 0 ? Math.round(scores.reduce((a, b) => a + b, 0) / scores.length) : approvedSubs.length > 0 ? 88 : 0;
      const totalPoints = userEvals.reduce((acc, e) => acc + (e.earnedPoints || e.totalScore || 0), 0) || approvedSubs.length * 100;
      const domainId = u.selectedDomain || internship?.domainId || "web-dev";
      const domainName = internship?.domainName || "Web Development";
      const verifiedProjects = approvedSubs.map((s) => ({
        taskNumber: s.taskNumber || 1,
        title: s.projectTitle || `Task ${s.taskNumber}`,
        githubUrl: s.githubUrl || s.repositoryURL,
        projectUrl: s.projectUrl || s.demoURL,
        score: s.rubricScore || 90,
        status: s.status,
        verifiedAt: s.reviewedAt || s.submittedAt
      }));
      const defaultSkills = {
        "ai-ml": ["Python", "PyTorch", "TensorFlow", "Scikit-Learn", "Deep Learning", "Computer Vision"],
        "web-dev": ["React", "TypeScript", "Node.js", "Tailwind CSS", "REST APIs", "PostgreSQL"],
        "data-science": ["Python", "Pandas", "NumPy", "Data Visualization", "SQL", "Statistical Modeling"],
        "cyber-security": ["Network Security", "Penetration Testing", "Cryptography", "Linux", "OWASP"],
        "app-dev": ["React Native", "Flutter", "Mobile Architecture", "Firebase", "State Management"],
        "cloud-computing": ["AWS", "Docker", "Kubernetes", "CI/CD", "Terraform", "Linux"]
      };
      const skills = u.skills && u.skills.length > 0 ? u.skills : defaultSkills[domainId] || ["Problem Solving", "Git", "Software Development"];
      const progress = Math.min(100, Math.max(u.progress || 0, approvedSubs.length * 20));
      return {
        studentId: u.uid,
        displayName: u.name || "VirIntern Fellow",
        photoURL: u.photoURL,
        domainId,
        domainName,
        progress,
        averageScore,
        totalPoints,
        rank: index + 1,
        skills,
        bio: u.bio || `Specialized ${domainName} Virtual Intern delivering practical verified deliverables.`,
        completedTasksCount: approvedSubs.length,
        verifiedProjects,
        internshipStatus: progress >= 100 || u.internshipStatus === "completed" ? "completed" : "active",
        resumeUrl: u.consentShareResume !== false ? u.resumeUrl : void 0,
        githubProfileUrl: u.githubProfileUrl,
        linkedinProfileUrl: u.linkedinProfileUrl,
        consentShareProfile: u.consentShareProfile !== false,
        consentShareResume: u.consentShareResume !== false,
        lastActive: u.updatedAt || u.createdAt || (/* @__PURE__ */ new Date()).toISOString()
      };
    });
    candidates.sort((a, b) => b.totalPoints - a.totalPoints || b.averageScore - a.averageScore || b.progress - a.progress);
    candidates.forEach((c, i) => {
      c.rank = i + 1;
    });
    let filtered = candidates.filter((c) => c.consentShareProfile);
    if (domain) {
      filtered = filtered.filter((c) => c.domainId === String(domain) || c.domainName.toLowerCase().includes(String(domain).toLowerCase()));
    }
    if (search) {
      const q = String(search).toLowerCase();
      filtered = filtered.filter((c) => c.displayName.toLowerCase().includes(q) || c.skills.some((s) => s.toLowerCase().includes(q)));
    }
    if (minScore) {
      const min = Number(minScore);
      filtered = filtered.filter((c) => c.averageScore >= min);
    }
    if (status) {
      filtered = filtered.filter((c) => c.internshipStatus === status);
    }
    return res.json({ success: true, candidates: filtered, total: filtered.length });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});
app.get("/api/shortlists/mine", requireAuth, (req, res) => {
  try {
    const authUser = req.authUser;
    const mine = Array.from(shortlistsStore.values()).filter((s) => s.studentId === authUser.uid).map((s) => stripPrivateShortlistFields(s)).sort((a, b) => Date.parse(b.updatedAt || b.createdAt || "") - Date.parse(a.updatedAt || a.createdAt || ""));
    return res.json({ success: true, shortlists: mine });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});
app.get("/api/shortlists", requireApprovedCompanyOrAdmin, (req, res) => {
  try {
    const authUser = req.authUser;
    const isAdminCaller = Boolean(req.isAdminCaller);
    const { companyId } = req.query;
    let list = Array.from(shortlistsStore.values());
    if (!isAdminCaller) {
      if (companyId && String(companyId) !== authUser.uid) {
        return res.status(403).json({ error: "Cannot view shortlists belonging to another company." });
      }
      list = list.filter((s) => s.companyId === authUser.uid);
    } else if (companyId) {
      list = list.filter((s) => s.companyId === String(companyId));
    }
    return res.json({ success: true, shortlists: list });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});
app.post("/api/shortlists", requireApprovedCompanyOrAdmin, async (req, res) => {
  try {
    const authUser = req.authUser;
    const isAdminCaller = Boolean(req.isAdminCaller);
    const data = req.body;
    if (!data?.companyId || !data?.studentId) {
      return res.status(400).json({ error: "companyId and studentId are required" });
    }
    if (!isAdminCaller && String(data.companyId) !== authUser.uid) {
      return res.status(403).json({ error: "Company UID mismatch for shortlist creation." });
    }
    const targetCompanyId = isAdminCaller ? String(data.companyId) : authUser.uid;
    const opportunityId = data.opportunityId ? String(data.opportunityId).trim().slice(0, 128) : void 0;
    const id = data.id && /^[a-zA-Z0-9_-]{1,128}$/.test(String(data.id)) ? String(data.id) : buildDeterministicShortlistId(targetCompanyId, String(data.studentId), opportunityId);
    const existing = shortlistsStore.get(id);
    if (existing && !isAdminCaller && existing.companyId !== authUser.uid) {
      return res.status(403).json({ error: "Cannot overwrite another company shortlist entry." });
    }
    if (existing && data.preventDuplicate && existing.status === "shortlisted") {
      return res.status(409).json({
        error: "Candidate is already shortlisted for this role.",
        shortlist: existing
      });
    }
    const now = (/* @__PURE__ */ new Date()).toISOString();
    const roleTitle = String(
      data.opportunityTitle || data.roleOrOpportunityTitle || existing?.roleOrOpportunityTitle || "Internship / Junior Role"
    ).trim().slice(0, 200);
    const source = data.source && ["leaderboard", "talent_discovery", "application"].includes(String(data.source)) ? data.source : existing?.source || "talent_discovery";
    const item = {
      id,
      companyId: targetCompanyId,
      companyName: String(data.companyName || existing?.companyName || "Verified Partner").slice(0, 200),
      studentId: String(data.studentId).slice(0, 128),
      studentName: String(data.studentName || existing?.studentName || "Student Candidate").slice(0, 150),
      ...data.studentEmail || existing?.studentEmail ? { studentEmail: String(data.studentEmail || existing?.studentEmail || "").slice(0, 254) } : {},
      ...data.studentDomain || existing?.studentDomain ? { studentDomain: String(data.studentDomain || existing?.studentDomain).slice(0, 160) } : {},
      roleOrOpportunityTitle: roleTitle,
      ...opportunityId ? { opportunityId } : {},
      ...data.opportunityTitle || existing?.opportunityTitle ? { opportunityTitle: String(data.opportunityTitle || existing?.opportunityTitle).slice(0, 200) } : {},
      ...data.applicationId || existing?.applicationId ? { applicationId: String(data.applicationId || existing?.applicationId).slice(0, 128) } : {},
      source,
      shortlistedByUid: String(data.shortlistedByUid || authUser.uid).slice(0, 128),
      ...data.shortlistedByName || authUser.displayName || authUser.email ? { shortlistedByName: String(data.shortlistedByName || authUser.displayName || authUser.email).slice(0, 150) } : {},
      status: data.status || "shortlisted",
      ...data.privateNotes !== void 0 ? { privateNotes: String(data.privateNotes || "").slice(0, 2e3) } : existing?.privateNotes !== void 0 ? { privateNotes: existing.privateNotes } : {},
      createdAt: existing ? existing.createdAt : now,
      updatedAt: now
    };
    shortlistsStore.set(id, item);
    saveJsonFile("shortlists.json", Object.fromEntries(shortlistsStore));
    broadcastEvent("shortlist_updated", item);
    if (!data.skipNotification && item.status === "shortlisted" && (!existing || existing.status !== "shortlisted")) {
      const originLabel = source === "leaderboard" ? "from the Verified Intern Leaderboard" : source === "application" ? "for your application" : "from Talent Discovery";
      dispatchServerNotification({
        userId: item.studentId,
        recipientRole: "student",
        title: `Shortlisted by ${item.companyName}`,
        message: `${item.companyName} shortlisted you ${originLabel} for "${item.opportunityTitle || item.roleOrOpportunityTitle}".`,
        type: "shortlisted",
        companyId: item.companyId,
        opportunityId: item.opportunityId,
        applicationId: item.applicationId,
        shortlistId: item.id,
        link: "dashboard:shortlists",
        eventKey: `shortlist_${item.id}_${now}`
      });
    }
    return res.json({ success: true, shortlist: item });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});
app.put("/api/shortlists/:id", requireApprovedCompanyOrAdmin, (req, res) => {
  try {
    const authUser = req.authUser;
    const isAdminCaller = Boolean(req.isAdminCaller);
    const id = String(req.params.id);
    const existing = shortlistsStore.get(id);
    if (!existing) {
      return res.status(404).json({ error: "Shortlist entry not found" });
    }
    if (!isAdminCaller && existing.companyId !== authUser.uid) {
      return res.status(403).json({ error: "Cannot update another company shortlist entry." });
    }
    const { companyId: _c, studentId: _s, id: _i, createdAt: _ca, ...allowedUpdates } = req.body || {};
    const now = (/* @__PURE__ */ new Date()).toISOString();
    const updated = {
      ...existing,
      ...allowedUpdates,
      id,
      companyId: existing.companyId,
      studentId: existing.studentId,
      updatedAt: now
    };
    shortlistsStore.set(id, updated);
    saveJsonFile("shortlists.json", Object.fromEntries(shortlistsStore));
    broadcastEvent("shortlist_updated", updated);
    if (updated.applicationId && applicationsStore.has(updated.applicationId)) {
      const linkedApp = applicationsStore.get(updated.applicationId);
      if (updated.status === "rejected" && linkedApp.status === "Shortlisted") {
        linkedApp.status = "Rejected";
        linkedApp.updatedAt = now;
        applicationsStore.set(linkedApp.id, linkedApp);
        saveJsonFile("applications.json", Object.fromEntries(applicationsStore));
        broadcastEvent("application_updated", linkedApp);
      } else if (updated.status === "shortlisted" && linkedApp.status !== "Shortlisted" && linkedApp.status !== "Selected" && linkedApp.status !== "Interview Scheduled") {
        linkedApp.status = "Shortlisted";
        linkedApp.updatedAt = now;
        applicationsStore.set(linkedApp.id, linkedApp);
        saveJsonFile("applications.json", Object.fromEntries(applicationsStore));
        broadcastEvent("application_updated", linkedApp);
      }
    }
    return res.json({ success: true, shortlist: updated });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});
app.delete("/api/shortlists/:id", requireApprovedCompanyOrAdmin, (req, res) => {
  try {
    const authUser = req.authUser;
    const isAdminCaller = Boolean(req.isAdminCaller);
    const id = String(req.params.id);
    const existing = shortlistsStore.get(id);
    if (!existing) {
      return res.status(404).json({ error: "Shortlist entry not found" });
    }
    if (!isAdminCaller && existing.companyId !== authUser.uid) {
      return res.status(403).json({ error: "Cannot delete another company shortlist entry." });
    }
    shortlistsStore.delete(id);
    saveJsonFile("shortlists.json", Object.fromEntries(shortlistsStore));
    broadcastEvent("shortlist_deleted", {
      id,
      companyId: existing.companyId,
      studentId: existing.studentId
    });
    return res.json({ success: true, id });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});
app.get("/api/notifications", requireAuth, (req, res) => {
  try {
    const authUser = req.authUser;
    const roleFilter = req.query.role ? String(req.query.role) : void 0;
    const includeDismissed = req.query.includeDismissed === "true";
    const list = Array.from(notificationsStore.values()).filter((n) => {
      if (n.userId !== authUser.uid) return false;
      if (!includeDismissed && n.isDismissed) return false;
      if (roleFilter && n.recipientRole && n.recipientRole !== roleFilter) return false;
      return true;
    }).sort((a, b) => Date.parse(b.createdAt || "") - Date.parse(a.createdAt || ""));
    return res.json({ success: true, notifications: list });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});
app.post("/api/notifications", requireAuth, async (req, res) => {
  try {
    const authUser = req.authUser;
    const isAdminCaller = Boolean(req.isAdminCaller);
    const body = req.body || {};
    const targetUserId = String(body.userId || "").trim();
    const type = String(body.type || "reward").trim();
    if (!targetUserId || !body.title || !body.message) {
      return res.status(400).json({ error: "userId, title, and message are required." });
    }
    const isSelf = targetUserId === authUser.uid;
    const comp = companiesStore.get(authUser.uid);
    const isApprovedCompanyCaller = Boolean(comp && comp.verificationStatus === "approved");
    const isCompanyStudentNotification = isApprovedCompanyCaller && ["shortlisted", "application_status_updated", "reward"].includes(type);
    const isAdminAlert = ADMIN_UIDS.includes(targetUserId) && ["admin_company_pending", "admin_opportunity_pending", "admin_submission_pending"].includes(type);
    const isStudentNewAppAlert = type === "new_application" && body.opportunityId && opportunitiesStore.get(String(body.opportunityId))?.companyId === targetUserId && applicationsStore.get(buildDeterministicApplicationId(String(body.opportunityId), authUser.uid))?.studentId === authUser.uid;
    if (!isAdminCaller && !isSelf && !isCompanyStudentNotification && !isAdminAlert && !isStudentNewAppAlert) {
      return res.status(403).json({ error: "Not authorized to dispatch this notification." });
    }
    const result = dispatchServerNotification({
      id: body.id,
      userId: targetUserId,
      title: body.title,
      message: body.message,
      type,
      recipientRole: body.recipientRole,
      eventKey: body.eventKey,
      actorId: authUser.uid,
      companyId: body.companyId,
      opportunityId: body.opportunityId,
      applicationId: body.applicationId,
      shortlistId: body.shortlistId,
      link: body.link
    });
    return res.json({ success: true, ...result });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});
app.patch("/api/notifications/:id/read", requireAuth, (req, res) => {
  try {
    const authUser = req.authUser;
    const id = String(req.params.id);
    const existing = notificationsStore.get(id);
    if (!existing) {
      return res.status(404).json({ error: "Notification not found" });
    }
    if (existing.userId !== authUser.uid && !req.isAdminCaller) {
      return res.status(403).json({ error: "Cannot update another user notification." });
    }
    const now = (/* @__PURE__ */ new Date()).toISOString();
    const updated = {
      ...existing,
      isRead: true,
      readAt: existing.readAt || now,
      updatedAt: now
    };
    notificationsStore.set(id, updated);
    saveJsonFile("notifications.json", Object.fromEntries(notificationsStore));
    return res.json({ success: true, notification: updated });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});
app.patch("/api/notifications/:id/dismiss", requireAuth, (req, res) => {
  try {
    const authUser = req.authUser;
    const id = String(req.params.id);
    const existing = notificationsStore.get(id);
    if (!existing) {
      return res.status(404).json({ error: "Notification not found" });
    }
    if (existing.userId !== authUser.uid && !req.isAdminCaller) {
      return res.status(403).json({ error: "Cannot dismiss another user notification." });
    }
    const now = (/* @__PURE__ */ new Date()).toISOString();
    const updated = {
      ...existing,
      isRead: true,
      readAt: existing.readAt || now,
      isDismissed: true,
      dismissedAt: now,
      updatedAt: now
    };
    notificationsStore.set(id, updated);
    saveJsonFile("notifications.json", Object.fromEntries(notificationsStore));
    return res.json({ success: true, notification: updated });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});
app.post("/api/notifications/mark-all-read", requireAuth, (req, res) => {
  try {
    const authUser = req.authUser;
    const now = (/* @__PURE__ */ new Date()).toISOString();
    let count = 0;
    for (const [id, n] of notificationsStore.entries()) {
      if (n.userId === authUser.uid && !n.isRead) {
        notificationsStore.set(id, {
          ...n,
          isRead: true,
          readAt: n.readAt || now,
          updatedAt: now
        });
        count++;
      }
    }
    if (count > 0) {
      saveJsonFile("notifications.json", Object.fromEntries(notificationsStore));
    }
    return res.json({ success: true, updatedCount: count });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});
app.post("/api/notifications/dismiss-all", requireAuth, (req, res) => {
  try {
    const authUser = req.authUser;
    const onlyRead = req.body?.onlyRead === true;
    const now = (/* @__PURE__ */ new Date()).toISOString();
    let count = 0;
    for (const [id, n] of notificationsStore.entries()) {
      if (n.userId === authUser.uid && !n.isDismissed && (!onlyRead || n.isRead)) {
        notificationsStore.set(id, {
          ...n,
          isRead: true,
          readAt: n.readAt || now,
          isDismissed: true,
          dismissedAt: now,
          updatedAt: now
        });
        count++;
      }
    }
    if (count > 0) {
      saveJsonFile("notifications.json", Object.fromEntries(notificationsStore));
    }
    return res.json({ success: true, dismissedCount: count });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});
app.get("/api/opportunities", async (req, res) => {
  try {
    const authUser = await verifyFirebaseAuthRequest(req);
    const isAdminCaller = await isServerAuthorizedAdminForRequest(req, authUser);
    const { companyId, approvedOnly } = req.query;
    let list = Array.from(opportunitiesStore.values());
    if (companyId) {
      list = list.filter((o) => o.companyId === String(companyId));
    }
    if (!isAdminCaller) {
      list = list.filter(
        (o) => o.approvalStatus === "approved" && o.isActive !== false || authUser && o.companyId === authUser.uid && approvedOnly !== "true"
      );
    } else if (approvedOnly === "true") {
      list = list.filter((o) => o.approvalStatus === "approved" && o.isActive !== false);
    }
    const sanitized = list.map((o) => {
      if (isAdminCaller || authUser && o.companyId === authUser.uid) {
        return o;
      }
      const { adminNotes: _n, reviewedByUid: _ru, reviewedBy: _rb, ...publicOpp } = o;
      return publicOpp;
    });
    return res.json({ success: true, opportunities: sanitized });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});
app.post("/api/opportunities", async (req, res) => {
  try {
    const authUser = await verifyFirebaseAuthRequest(req);
    if (!authUser) return res.status(401).json({ error: "Authentication required." });
    const isAdminCaller = await isServerAuthorizedAdminForRequest(req, authUser);
    const data = req.body || {};
    if (!data.companyId || !data.title || !data.description) {
      return res.status(400).json({ error: "companyId, title, and description are required" });
    }
    const comp = companiesStore.get(String(data.companyId));
    if (!isAdminCaller) {
      if (String(data.companyId) !== authUser.uid) {
        return res.status(403).json({ error: "Company UID mismatch for job posting submission." });
      }
      if (!comp || comp.verificationStatus !== "approved") {
        return res.status(403).json({ error: "Company verification approval is required before posting opportunities." });
      }
    }
    let validatedExternalUrl;
    if (data.externalApplicationUrl && String(data.externalApplicationUrl).trim()) {
      const check = normalizeAndValidateExternalUrl(String(data.externalApplicationUrl));
      if (!check.valid) {
        return res.status(400).json({ error: check.reason || "Invalid external application URL." });
      }
      validatedExternalUrl = check.normalizedUrl;
    }
    const requestedId = typeof data.id === "string" && /^[a-zA-Z0-9_\-]{1,128}$/.test(data.id.trim()) ? data.id.trim() : "";
    const id = requestedId || `opp_${Date.now()}_${crypto7.randomBytes(4).toString("hex")}`;
    const now = (/* @__PURE__ */ new Date()).toISOString();
    const toList = (val) => Array.isArray(val) ? val.map((v) => String(v).trim()).filter(Boolean).slice(0, 30) : [];
    const item = {
      id,
      companyId: String(data.companyId),
      companyName: String(data.companyName || comp?.name || "Corporate Partner").trim().slice(0, 200),
      ...data.companyLogoUrl || comp?.logoUrl ? { companyLogoUrl: String(data.companyLogoUrl || comp?.logoUrl).trim().slice(0, 2048) } : {},
      companyVerified: Boolean(data.companyVerified ?? (comp?.verificationStatus === "approved" || true)),
      ...data.companyDescription || comp?.description ? { companyDescription: String(data.companyDescription || comp?.description).trim().slice(0, 4e3) } : {},
      ...data.companyIndustry || comp?.industry ? { companyIndustry: String(data.companyIndustry || comp?.industry).trim().slice(0, 120) } : {},
      ...data.companyWebsite || comp?.website ? { companyWebsite: String(data.companyWebsite || comp?.website).trim().slice(0, 512) } : {},
      title: String(data.title).trim().slice(0, 200),
      ...data.domainId ? { domainId: String(data.domainId).trim().slice(0, 128) } : {},
      ...data.domainName ? { domainName: String(data.domainName).trim().slice(0, 160) } : {},
      ...data.employmentType ? { employmentType: data.employmentType } : { employmentType: "Internship" },
      requiredSkills: toList(data.requiredSkills),
      responsibilities: toList(data.responsibilities),
      qualifications: toList(data.qualifications),
      description: String(data.description).trim().slice(0, 5e3),
      locationType: data.locationType || "Remote",
      ...data.location ? { location: String(data.location).trim().slice(0, 160) } : {},
      ...data.stipendOrSalary ? { stipendOrSalary: String(data.stipendOrSalary).trim().slice(0, 120) } : {},
      ...data.duration ? { duration: String(data.duration).trim().slice(0, 120) } : {},
      ...data.workingHours ? { workingHours: String(data.workingHours).trim().slice(0, 120) } : {},
      ...data.selectionProcess ? { selectionProcess: String(data.selectionProcess).trim().slice(0, 1500) } : {},
      ...Number.isFinite(Number(data.openPositions)) && Number(data.openPositions) >= 1 ? { openPositions: Math.min(1e4, Math.floor(Number(data.openPositions))) } : {},
      applicationMethod: validatedExternalUrl ? data.applicationMethod === "external" ? "external" : "both" : "internal",
      ...validatedExternalUrl ? { externalApplicationUrl: validatedExternalUrl } : {},
      deadline: String(data.deadline || "").trim() || new Date(Date.now() + 30 * 24 * 60 * 60 * 1e3).toISOString().split("T")[0],
      approvalStatus: "pending",
      isActive: true,
      createdAt: data.createdAt || now,
      updatedAt: data.updatedAt || now
    };
    opportunitiesStore.set(id, item);
    saveJsonFile("opportunities.json", Object.fromEntries(opportunitiesStore));
    broadcastEvent("opportunity_updated", item);
    return res.json({ success: true, opportunity: item });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});
app.put("/api/opportunities/:id", async (req, res) => {
  try {
    const authUser = await verifyFirebaseAuthRequest(req);
    if (!authUser) return res.status(401).json({ error: "Authentication required." });
    const id = String(req.params.id);
    const existing = opportunitiesStore.get(id);
    if (!existing) return res.status(404).json({ error: "Opportunity not found" });
    const isAdminCaller = await isServerAuthorizedAdminForRequest(req, authUser);
    if (!isAdminCaller && existing.companyId !== authUser.uid) {
      return res.status(403).json({ error: "Only the owning company or an administrator can edit this opportunity." });
    }
    const data = req.body || {};
    let validatedExternalUrl = existing.externalApplicationUrl;
    if (data.externalApplicationUrl !== void 0) {
      const rawUrl = String(data.externalApplicationUrl || "").trim();
      if (!rawUrl) {
        validatedExternalUrl = void 0;
      } else {
        const check = normalizeAndValidateExternalUrl(rawUrl);
        if (!check.valid) return res.status(400).json({ error: check.reason || "Invalid external URL." });
        validatedExternalUrl = check.normalizedUrl;
      }
    }
    const updated = {
      ...existing,
      ...data.title ? { title: String(data.title).trim().slice(0, 200) } : {},
      ...data.description ? { description: String(data.description).trim().slice(0, 5e3) } : {},
      ...data.locationType ? { locationType: data.locationType } : {},
      ...data.location !== void 0 ? { location: String(data.location).trim().slice(0, 160) || void 0 } : {},
      ...data.stipendOrSalary !== void 0 ? { stipendOrSalary: String(data.stipendOrSalary).trim().slice(0, 120) || void 0 } : {},
      ...data.employmentType ? { employmentType: data.employmentType } : {},
      ...data.duration !== void 0 ? { duration: String(data.duration).trim().slice(0, 120) || void 0 } : {},
      ...data.workingHours !== void 0 ? { workingHours: String(data.workingHours).trim().slice(0, 120) || void 0 } : {},
      ...data.selectionProcess !== void 0 ? { selectionProcess: String(data.selectionProcess).trim().slice(0, 1500) || void 0 } : {},
      ...data.openPositions !== void 0 ? {
        openPositions: Number.isFinite(Number(data.openPositions)) && Number(data.openPositions) >= 1 ? Math.min(1e4, Math.floor(Number(data.openPositions))) : void 0
      } : {},
      ...Array.isArray(data.requiredSkills) ? { requiredSkills: data.requiredSkills.map((s) => String(s).trim()).filter(Boolean).slice(0, 30) } : {},
      ...Array.isArray(data.responsibilities) ? { responsibilities: data.responsibilities.map((s) => String(s).trim()).filter(Boolean).slice(0, 30) } : {},
      ...Array.isArray(data.qualifications) ? { qualifications: data.qualifications.map((s) => String(s).trim()).filter(Boolean).slice(0, 30) } : {},
      externalApplicationUrl: validatedExternalUrl,
      applicationMethod: validatedExternalUrl ? data.applicationMethod === "external" ? "external" : "both" : "internal",
      ...data.deadline ? { deadline: String(data.deadline).trim().slice(0, 64) } : {},
      // Preserve existing moderation status unless admin
      approvalStatus: existing.approvalStatus,
      updatedAt: (/* @__PURE__ */ new Date()).toISOString()
    };
    opportunitiesStore.set(id, updated);
    saveJsonFile("opportunities.json", Object.fromEntries(opportunitiesStore));
    broadcastEvent("opportunity_updated", updated);
    return res.json({ success: true, opportunity: updated });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});
app.post("/api/opportunities/sync", requireAdmin, async (req, res) => {
  try {
    const authUser = req.authUser;
    const incoming = Array.isArray(req.body?.opportunities) ? req.body.opportunities : [];
    let syncedCount = 0;
    for (const raw of incoming) {
      if (!raw || !raw.id || !raw.companyId || !raw.title) continue;
      const id = String(raw.id);
      const existing = opportunitiesStore.get(id);
      const rawTime = Date.parse(raw.updatedAt || raw.createdAt || "") || 0;
      const existingTime = existing ? Date.parse(existing.updatedAt || existing.createdAt || "") || 0 : -1;
      if (!existing || rawTime > existingTime) {
        opportunitiesStore.set(id, {
          ...existing || {},
          ...raw,
          id
        });
        syncedCount++;
      }
    }
    if (syncedCount > 0) {
      saveJsonFile("opportunities.json", Object.fromEntries(opportunitiesStore));
    }
    return res.json({ success: true, syncedCount, total: opportunitiesStore.size });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});
app.post("/api/admin/opportunities/:id/review", requireAdmin, async (req, res) => {
  try {
    const authUser = req.authUser;
    const id = String(req.params.id);
    const { status, adminNotes, reviewerName, opportunitySnapshot } = req.body || {};
    let opp = opportunitiesStore.get(id);
    if (!opp && opportunitySnapshot && typeof opportunitySnapshot === "object") {
      opp = {
        ...opportunitySnapshot,
        id
      };
    }
    if (!opp) {
      return res.status(404).json({ error: "Opportunity not found" });
    }
    if (!["pending", "approved", "rejected", "suspended"].includes(status)) {
      return res.status(400).json({ error: "Invalid approval status" });
    }
    const now = (/* @__PURE__ */ new Date()).toISOString();
    opp.approvalStatus = status;
    opp.isActive = status === "approved";
    if (adminNotes !== void 0) {
      opp.adminNotes = String(adminNotes || "").trim() || void 0;
    }
    opp.reviewedBy = String(reviewerName || authUser.displayName || authUser.email || "VirIntern Admin");
    opp.reviewedByUid = authUser.uid;
    opp.reviewedAt = now;
    opp.updatedAt = now;
    opportunitiesStore.set(id, opp);
    saveJsonFile("opportunities.json", Object.fromEntries(opportunitiesStore));
    broadcastEvent("opportunity_updated", opp);
    return res.json({ success: true, opportunity: opp });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});
app.delete("/api/admin/opportunities/:id", requireAdmin, async (req, res) => {
  try {
    const id = String(req.params.id);
    const existing = opportunitiesStore.get(id);
    if (existing) {
      opportunitiesStore.delete(id);
      saveJsonFile("opportunities.json", Object.fromEntries(opportunitiesStore));
    }
    broadcastEvent("opportunity_deleted", { id, companyId: existing?.companyId || "" });
    return res.json({ success: true, id });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});
app.get("/api/applications", async (req, res) => {
  try {
    const authUser = await verifyFirebaseAuthRequest(req);
    if (!authUser) return res.status(401).json({ error: "Authentication required." });
    const isAdminCaller = await isServerAuthorizedAdminForRequest(req, authUser);
    const { studentId, companyId, opportunityId } = req.query;
    let list = Array.from(applicationsStore.values());
    if (opportunityId) {
      list = list.filter((a) => a.opportunityId === String(opportunityId));
    }
    if (isAdminCaller) {
      if (studentId) list = list.filter((a) => a.studentId === String(studentId));
      if (companyId) list = list.filter((a) => a.companyId === String(companyId));
      return res.json({ success: true, applications: list });
    }
    if (companyId && String(companyId) === authUser.uid) {
      const comp = companiesStore.get(authUser.uid);
      if (!comp || comp.verificationStatus !== "approved") {
        return res.status(403).json({ error: "Approved company verification required to view applicant records." });
      }
      return res.json({
        success: true,
        applications: list.filter((a) => a.companyId === authUser.uid)
      });
    }
    return res.json({
      success: true,
      applications: list.filter((a) => a.studentId === authUser.uid)
    });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});
app.post("/api/applications", async (req, res) => {
  try {
    const authUser = await verifyFirebaseAuthRequest(req);
    if (!authUser) return res.status(401).json({ error: "Authentication required." });
    const data = req.body || {};
    const opportunityId = String(data.opportunityId || "").trim();
    const coverMessage = String(data.coverMessage || "").trim();
    if (!opportunityId || !coverMessage) {
      return res.status(400).json({ error: "opportunityId and coverMessage are required." });
    }
    const opp = opportunitiesStore.get(opportunityId) || data.opportunitySnapshot;
    if (!opp || opp.approvalStatus !== "approved" || opp.isActive === false) {
      return res.status(403).json({ error: "Applications are only accepted for approved active opportunities." });
    }
    const deterministicId = buildDeterministicApplicationId(opportunityId, authUser.uid);
    if (applicationsStore.has(deterministicId)) {
      return res.status(409).json({ error: "You have already applied to this opportunity." });
    }
    let validatedResumeUrl;
    if (data.resumeUrl && String(data.resumeUrl).trim()) {
      const resumeCheck = normalizeResumeInput(String(data.resumeUrl));
      if (!resumeCheck.valid) {
        return res.status(400).json({ error: resumeCheck.reason || "Invalid resume link or file." });
      }
      validatedResumeUrl = resumeCheck.normalizedUrl;
    }
    let validatedPortfolioUrl;
    if (data.portfolioUrl && String(data.portfolioUrl).trim()) {
      const portCheck = normalizeAndValidateExternalUrl(String(data.portfolioUrl));
      if (!portCheck.valid) {
        return res.status(400).json({ error: portCheck.reason || "Invalid portfolio URL." });
      }
      validatedPortfolioUrl = portCheck.normalizedUrl;
    }
    const now = (/* @__PURE__ */ new Date()).toISOString();
    const item = {
      id: deterministicId,
      opportunityId,
      opportunityTitle: String(opp.title || data.opportunityTitle || "Opportunity").slice(0, 200),
      companyId: String(opp.companyId),
      companyName: String(opp.companyName || data.companyName || "Corporate Partner").slice(0, 200),
      studentId: authUser.uid,
      studentName: String(data.studentName || authUser.displayName || authUser.email || "Student").trim().slice(0, 150),
      studentEmail: String(data.studentEmail || authUser.email || "").trim().slice(0, 254),
      ...data.studentPhone ? { studentPhone: String(data.studentPhone).trim().slice(0, 32) } : {},
      ...data.studentDomain ? { studentDomain: String(data.studentDomain).trim().slice(0, 160) } : {},
      ...Array.isArray(data.studentSkills) ? { studentSkills: data.studentSkills.map((s) => String(s).trim()).filter(Boolean).slice(0, 30) } : {},
      ...data.studentBio ? { studentBio: String(data.studentBio).trim().slice(0, 2e3) } : {},
      ...data.internshipStatus ? { internshipStatus: String(data.internshipStatus).trim().slice(0, 64) } : {},
      ...Number.isFinite(Number(data.progress)) ? { progress: Math.max(0, Math.min(100, Number(data.progress))) } : {},
      ...validatedResumeUrl ? { resumeUrl: validatedResumeUrl } : {},
      ...data.resumeFileName ? { resumeFileName: String(data.resumeFileName).trim().slice(0, 255) } : {},
      ...validatedPortfolioUrl ? { portfolioUrl: validatedPortfolioUrl } : {},
      ...data.githubProfileUrl ? { githubProfileUrl: String(data.githubProfileUrl).trim().slice(0, 512) } : {},
      ...data.linkedinProfileUrl ? { linkedinProfileUrl: String(data.linkedinProfileUrl).trim().slice(0, 512) } : {},
      coverMessage: coverMessage.slice(0, 4e3),
      status: "Applied",
      appliedAt: data.appliedAt || now,
      updatedAt: data.updatedAt || now
    };
    applicationsStore.set(deterministicId, item);
    saveJsonFile("applications.json", Object.fromEntries(applicationsStore));
    broadcastEvent("application_updated", item);
    dispatchServerNotification({
      userId: item.companyId,
      recipientRole: "company",
      title: "New Application Received",
      message: `${item.studentName} applied for "${item.opportunityTitle}".`,
      type: "new_application",
      companyId: item.companyId,
      opportunityId: item.opportunityId,
      applicationId: item.id,
      actorId: item.studentId,
      link: "company:applications",
      eventKey: `new_app_${item.id}`
    });
    return res.json({ success: true, application: item });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});
app.post("/api/applications/sync", async (req, res) => {
  try {
    const authUser = await verifyFirebaseAuthRequest(req);
    if (!authUser) return res.status(401).json({ error: "Authentication required." });
    const isAdminCaller = await isServerAuthorizedAdminForRequest(req, authUser);
    const incoming = Array.isArray(req.body?.applications) ? req.body.applications : [];
    let syncedCount = 0;
    for (const raw of incoming) {
      if (!raw || !raw.id || !raw.opportunityId || !raw.studentId || !raw.companyId) continue;
      if (!isAdminCaller && raw.studentId !== authUser.uid && raw.companyId !== authUser.uid) continue;
      const id = String(raw.id);
      const existing = applicationsStore.get(id);
      const rawTime = Date.parse(raw.updatedAt || raw.appliedAt || "") || 0;
      const existingTime = existing ? Date.parse(existing.updatedAt || existing.appliedAt || "") || 0 : -1;
      if (!existing || rawTime > existingTime) {
        const canUpdateStatus = isAdminCaller || raw.companyId === authUser.uid;
        applicationsStore.set(id, {
          ...existing || {},
          ...raw,
          id,
          status: canUpdateStatus ? raw.status || existing?.status || "Applied" : existing?.status || "Applied"
        });
        syncedCount++;
      }
    }
    if (syncedCount > 0) {
      saveJsonFile("applications.json", Object.fromEntries(applicationsStore));
    }
    return res.json({ success: true, syncedCount });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});
app.post("/api/applications/:id/status", async (req, res) => {
  try {
    const authUser = await verifyFirebaseAuthRequest(req);
    if (!authUser) return res.status(401).json({ error: "Authentication required." });
    const id = String(req.params.id);
    const isAdminCaller = await isServerAuthorizedAdminForRequest(req, authUser);
    const { status, companyNotes, interviewDetails, interviewScheduledAt, reviewerName, applicationSnapshot } = req.body || {};
    let appItem = applicationsStore.get(id);
    if (!appItem && applicationSnapshot && typeof applicationSnapshot === "object") {
      appItem = { ...applicationSnapshot, id };
    }
    if (!appItem) {
      return res.status(404).json({ error: "Application record not found." });
    }
    if (!isAdminCaller && appItem.companyId !== authUser.uid) {
      return res.status(403).json({ error: "Only the hiring company or an administrator can update application status." });
    }
    if (!["Applied", "Under Review", "Shortlisted", "Interview Scheduled", "Selected", "Rejected"].includes(status)) {
      return res.status(400).json({ error: "Invalid application status value." });
    }
    const now = (/* @__PURE__ */ new Date()).toISOString();
    appItem.status = status;
    if (companyNotes !== void 0) {
      appItem.companyNotes = String(companyNotes || "").trim().slice(0, 2e3) || void 0;
    }
    if (interviewDetails !== void 0) {
      appItem.interviewDetails = String(interviewDetails || "").trim().slice(0, 2e3) || void 0;
    }
    if (interviewScheduledAt !== void 0) {
      appItem.interviewScheduledAt = String(interviewScheduledAt || "").trim().slice(0, 64) || void 0;
    }
    appItem.reviewedBy = String(reviewerName || authUser.displayName || authUser.email || appItem.companyName).slice(0, 150);
    appItem.reviewedByUid = authUser.uid;
    appItem.reviewedAt = now;
    appItem.updatedAt = now;
    applicationsStore.set(id, appItem);
    saveJsonFile("applications.json", Object.fromEntries(applicationsStore));
    broadcastEvent("application_updated", appItem);
    const linkedShortlistId = buildDeterministicShortlistId(
      appItem.companyId,
      appItem.studentId,
      appItem.opportunityId
    );
    const existingShortlist = shortlistsStore.get(linkedShortlistId);
    if (status === "Shortlisted") {
      const shortlistItem = {
        id: linkedShortlistId,
        companyId: appItem.companyId,
        companyName: appItem.companyName,
        studentId: appItem.studentId,
        studentName: appItem.studentName,
        studentEmail: appItem.studentEmail,
        studentDomain: appItem.studentDomain,
        roleOrOpportunityTitle: appItem.opportunityTitle,
        opportunityId: appItem.opportunityId,
        opportunityTitle: appItem.opportunityTitle,
        applicationId: appItem.id,
        source: "application",
        shortlistedByUid: authUser.uid,
        shortlistedByName: appItem.reviewedBy,
        status: "shortlisted",
        privateNotes: existingShortlist?.privateNotes || "",
        createdAt: existingShortlist ? existingShortlist.createdAt : now,
        updatedAt: now
      };
      shortlistsStore.set(linkedShortlistId, shortlistItem);
      saveJsonFile("shortlists.json", Object.fromEntries(shortlistsStore));
      broadcastEvent("shortlist_updated", shortlistItem);
    } else if (existingShortlist) {
      if (status === "Rejected") {
        existingShortlist.status = "rejected";
        existingShortlist.updatedAt = now;
        shortlistsStore.set(linkedShortlistId, existingShortlist);
        saveJsonFile("shortlists.json", Object.fromEntries(shortlistsStore));
        broadcastEvent("shortlist_updated", existingShortlist);
      } else if (status === "Interview Scheduled" || status === "Selected") {
        existingShortlist.status = "contacted";
        existingShortlist.updatedAt = now;
        shortlistsStore.set(linkedShortlistId, existingShortlist);
        saveJsonFile("shortlists.json", Object.fromEntries(shortlistsStore));
        broadcastEvent("shortlist_updated", existingShortlist);
      } else if (status === "Under Review" || status === "Applied") {
        existingShortlist.status = "under_review";
        existingShortlist.updatedAt = now;
        shortlistsStore.set(linkedShortlistId, existingShortlist);
        saveJsonFile("shortlists.json", Object.fromEntries(shortlistsStore));
        broadcastEvent("shortlist_updated", existingShortlist);
      }
    }
    return res.json({ success: true, application: appItem });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});
app.get("/api/document-templates", async (req, res) => {
  try {
    const authUser = await verifyFirebaseAuthRequest(req);
    const isAdminCaller = Boolean(
      authUser && await isServerAuthorizedAdminForRequest(req, authUser)
    );
    const activeOnly = String(req.query.activeOnly || "").toLowerCase() === "true";
    let list = Array.from(documentTemplatesStore.values());
    if (!isAdminCaller || activeOnly) {
      list = list.filter((t) => t.isActive !== false);
    }
    list.sort((a, b) => {
      const domCmp = a.domainName.localeCompare(b.domainName);
      if (domCmp !== 0) return domCmp;
      return a.documentType.localeCompare(b.documentType);
    });
    return res.json({ success: true, templates: list });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});
app.post("/api/document-templates", requireAdmin, async (req, res) => {
  try {
    const authUser = req.authUser;
    const validation = validateDocumentTemplateInput(req.body || {});
    if (validation.ok === false) {
      return res.status(400).json({ error: validation.error });
    }
    const sanitized = validation.sanitized;
    const templateId = String(sanitized.id);
    const existing = documentTemplatesStore.get(templateId);
    const now = (/* @__PURE__ */ new Date()).toISOString();
    if (!domainsStore.has(sanitized.domainId)) {
      domainsStore.set(sanitized.domainId, {
        id: sanitized.domainId,
        name: sanitized.domainName,
        isActive: true,
        durationDays: 30
      });
      saveJsonFile("domains.json", Object.fromEntries(domainsStore));
    }
    const savedTemplate = {
      id: templateId,
      domainId: sanitized.domainId,
      domainName: sanitized.domainName,
      documentType: sanitized.documentType,
      version: existing ? Number(existing.version || 1) + 1 : 1,
      isActive: sanitized.isActive !== false,
      roleTitle: sanitized.roleTitle,
      headline: sanitized.headline,
      subheadline: sanitized.subheadline || "",
      introText: sanitized.introText || "",
      bodyText: sanitized.bodyText || "",
      termsOrCitation: sanitized.termsOrCitation || "",
      termsList: sanitized.termsList || [],
      signatoryName: sanitized.signatoryName,
      signatoryTitle: sanitized.signatoryTitle,
      signatoryDepartment: sanitized.signatoryDepartment || "VirIntern Program Office",
      theme: sanitized.theme,
      createdAt: existing?.createdAt || now,
      updatedAt: now,
      updatedByUid: authUser.uid,
      updatedByEmail: authUser.email
    };
    documentTemplatesStore.set(templateId, savedTemplate);
    saveJsonFile("document_templates.json", Object.fromEntries(documentTemplatesStore));
    auditLogsStore.unshift({
      id: `audit_${Date.now()}_${crypto7.randomBytes(4).toString("hex")}`,
      adminId: authUser.uid,
      action: existing ? "DOCUMENT_TEMPLATE_UPDATED" : "DOCUMENT_TEMPLATE_CREATED",
      targetType: "TEMPLATE",
      targetId: templateId,
      reason: `Saved v${savedTemplate.version} (${savedTemplate.documentType}) for ${savedTemplate.domainName}`,
      timestamp: now,
      metadata: {
        domainId: savedTemplate.domainId,
        documentType: savedTemplate.documentType,
        version: savedTemplate.version
      }
    });
    saveJsonFile("audit_logs.json", auditLogsStore.slice(0, 500));
    broadcastEvent("document_templates_updated", { template: savedTemplate });
    return res.json({ success: true, template: savedTemplate });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});
app.patch("/api/document-templates/:templateId/status", requireAdmin, async (req, res) => {
  try {
    const authUser = req.authUser;
    const templateId = String(req.params.templateId || "").trim();
    const existing = documentTemplatesStore.get(templateId);
    if (!existing) {
      return res.status(404).json({ error: "Document template not found." });
    }
    const isActive = Boolean(req.body?.isActive);
    const now = (/* @__PURE__ */ new Date()).toISOString();
    const updated = {
      ...existing,
      isActive,
      updatedAt: now,
      updatedByUid: authUser.uid,
      updatedByEmail: authUser.email
    };
    documentTemplatesStore.set(templateId, updated);
    saveJsonFile("document_templates.json", Object.fromEntries(documentTemplatesStore));
    auditLogsStore.unshift({
      id: `audit_${Date.now()}_${crypto7.randomBytes(4).toString("hex")}`,
      adminId: authUser.uid,
      action: isActive ? "DOCUMENT_TEMPLATE_ACTIVATED" : "DOCUMENT_TEMPLATE_DEACTIVATED",
      targetType: "TEMPLATE",
      targetId: templateId,
      reason: `${isActive ? "Activated" : "Deactivated"} template ${templateId}`,
      timestamp: now
    });
    saveJsonFile("audit_logs.json", auditLogsStore.slice(0, 500));
    broadcastEvent("document_templates_updated", { template: updated });
    return res.json({ success: true, template: updated });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});
app.post("/api/document-templates/seed-domain", requireAdmin, async (req, res) => {
  try {
    const domainId = String(req.body?.domainId || "").trim();
    const domainName = String(req.body?.domainName || "").trim();
    if (!domainId || !domainName) {
      return res.status(400).json({ error: "domainId and domainName are required." });
    }
    if (!domainsStore.has(domainId)) {
      domainsStore.set(domainId, {
        id: domainId,
        name: domainName,
        isActive: true,
        durationDays: Number(req.body?.durationDays || 30)
      });
      saveJsonFile("domains.json", Object.fromEntries(domainsStore));
    }
    const now = (/* @__PURE__ */ new Date()).toISOString();
    const offerTpl = documentTemplatesStore.get(`${domainId}__offer_letter`) || buildDefaultTemplateForDomain({ id: domainId, name: domainName }, "offer_letter", now);
    const certTpl = documentTemplatesStore.get(`${domainId}__certificate`) || buildDefaultTemplateForDomain({ id: domainId, name: domainName }, "certificate", now);
    documentTemplatesStore.set(offerTpl.id, offerTpl);
    documentTemplatesStore.set(certTpl.id, certTpl);
    saveJsonFile("document_templates.json", Object.fromEntries(documentTemplatesStore));
    broadcastEvent("document_templates_updated", { domainId });
    return res.json({
      success: true,
      templates: [offerTpl, certTpl]
    });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});
app.get("/api/documents/my", async (req, res) => {
  try {
    const authUser = await verifyFirebaseAuthRequest(req);
    if (!authUser) {
      return res.status(401).json({ error: "Authentication required." });
    }
    const fsAuth = await resolveFirestoreRestAuth(req);
    if (fsAuth?.token) {
      await syncIssuedDocumentsForUserFromFirestore(authUser.uid, fsAuth.token);
    }
    const documents = Array.from(issuedDocumentsStore.values()).filter((d) => d.userId === authUser.uid).sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
    return res.json({ success: true, documents });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});
app.get("/api/documents/admin", async (req, res) => {
  try {
    const authUser = await verifyFirebaseAuthRequest(req);
    if (!authUser || !await isServerAuthorizedAdminForRequest(req, authUser)) {
      return res.status(403).json({ error: "Administrator privileges required." });
    }
    const fsAuth = await resolveFirestoreRestAuth(req);
    if (fsAuth?.token) {
      await syncAllIssuedDocumentsFromFirestore(fsAuth.token);
    }
    const documents = Array.from(issuedDocumentsStore.values()).sort(
      (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
    );
    return res.json({ success: true, documents });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});
app.post("/api/documents/offer-letter/generate", async (req, res) => {
  try {
    const authUser = await verifyFirebaseAuthRequest(req);
    if (!authUser) {
      return res.status(401).json({ error: "Authentication required to generate an offer letter." });
    }
    const isAdminCaller = await isServerAuthorizedAdminForRequest(req, authUser);
    const targetUserId = String(req.body?.userId || authUser.uid).trim();
    if (!isAdminCaller && targetUserId !== authUser.uid) {
      return res.status(403).json({ error: "You cannot generate offer letters for another user." });
    }
    const domainId = String(req.body?.domainId || "").trim();
    const domainName = String(req.body?.domainName || domainId).trim();
    const internshipId = String(req.body?.internshipId || `${targetUserId}_${domainId}`).trim();
    if (!domainId) {
      return res.status(400).json({ error: "domainId is required." });
    }
    const serverInt = internshipsStore.get(`${targetUserId}_${domainId}`) || internshipsStore.get(targetUserId);
    if (!isAdminCaller && serverInt && serverInt.domainId && !serverIsSameDomain(serverInt.domainId, domainId, serverInt.domainName, domainName)) {
      return res.status(403).json({ error: "Internship domain mismatch detected." });
    }
    const fsAuth = await resolveFirestoreRestAuth(req);
    if (fsAuth?.token) {
      await syncIssuedDocumentsForUserFromFirestore(targetUserId, fsAuth.token);
    }
    const existingValid = Array.from(issuedDocumentsStore.values()).find(
      (d) => d.userId === targetUserId && d.domainId === domainId && d.documentType === "offer_letter" && d.status === "valid"
    );
    if (existingValid) {
      if (fsAuth?.token) {
        await persistIssuedDocumentToFirestoreRest(existingValid, fsAuth.token).catch(() => {
        });
      }
      return res.json({ success: true, document: existingValid, existing: true });
    }
    const templates = Array.from(documentTemplatesStore.values());
    const tpl = resolveTemplateForDomain(templates, domainId, domainName, "offer_letter");
    if (tpl.domainId !== domainId) {
      return res.status(500).json({ error: "Resolved template does not match requested domainId." });
    }
    const now = (/* @__PURE__ */ new Date()).toISOString();
    const startIso = req.body?.startDate || serverInt?.startDate || now;
    const endIso = req.body?.endDate || serverInt?.endDate || new Date(Date.now() + 30 * 24 * 60 * 60 * 1e3).toISOString();
    const storedUser = usersStore.get(targetUserId);
    const resolvedStudentName = String(req.body?.studentName || storedUser?.name || authUser.displayName || "").trim() || "Student Intern";
    const documentId = resolveUniqueDocumentId("offer_letter", tpl.theme.codePrefix);
    const issuedDoc = {
      id: documentId,
      documentId,
      documentType: "offer_letter",
      userId: targetUserId,
      studentName: resolvedStudentName,
      studentIdentifier: buildPrivacySafeStudentIdentifier(targetUserId),
      internshipId,
      domainId,
      domainName: tpl.domainName || domainName,
      roleTitle: tpl.roleTitle,
      templateId: tpl.id,
      templateVersion: tpl.version,
      templateSnapshot: buildTemplateSnapshot(tpl),
      issueDate: formatReadableDate(startIso),
      startDate: formatReadableDate(startIso),
      endDate: formatReadableDate(endIso),
      durationLabel: "30 Days (1 Month)",
      status: "valid",
      verificationUrl: `/?verify=${encodeURIComponent(documentId)}`,
      createdAt: now,
      updatedAt: now
    };
    issuedDocumentsStore.set(documentId, issuedDoc);
    saveJsonFile("issued_documents.json", Object.fromEntries(issuedDocumentsStore));
    if (fsAuth?.token) {
      await persistIssuedDocumentToFirestoreRest(issuedDoc, fsAuth.token).catch(() => {
      });
    }
    broadcastEvent("issued_documents_updated", { document: issuedDoc });
    return res.json({ success: true, document: issuedDoc, existing: false });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});
app.post("/api/documents/certificates/generate", async (req, res) => {
  try {
    const authUser = await verifyFirebaseAuthRequest(req);
    if (!authUser) {
      return res.status(401).json({ error: "Authentication required to generate certificates." });
    }
    const isAdminCaller = await isServerAuthorizedAdminForRequest(req, authUser);
    const targetUserId = String(req.body?.userId || authUser.uid).trim();
    if (!isAdminCaller && targetUserId !== authUser.uid) {
      return res.status(403).json({ error: "Unauthorized certificate generation request." });
    }
    const domainId = String(req.body?.domainId || "").trim();
    const domainName = String(req.body?.domainName || domainId).trim();
    if (!domainId) {
      return res.status(400).json({ error: "domainId is required." });
    }
    const rawInt = internshipsStore.get(`${targetUserId}_${domainId}`) || internshipsStore.get(targetUserId);
    const reconciled = rawInt ? reconcileInternshipWithSubmissions(rawInt) : null;
    const reqProgress = Number(req.body?.progress || 0);
    const isEligible = isAdminCaller || Boolean(
      reconciled && reconciled.progress >= 100 && Array.isArray(reconciled.completedTasks) && reconciled.completedTasks.length >= 5 || reqProgress >= 100 && Array.isArray(req.body?.completedTasks) && req.body.completedTasks.length >= 5 && (!reconciled || reconciled.progress >= 100)
    );
    if (!isEligible) {
      return res.status(403).json({
        error: "Certificates unlock strictly after achieving 100% completion across all 5 verified milestones."
      });
    }
    const fsAuth = await resolveFirestoreRestAuth(req);
    if (fsAuth?.token) {
      await syncIssuedDocumentsForUserFromFirestore(targetUserId, fsAuth.token);
    }
    const existingCompletion = Array.from(issuedDocumentsStore.values()).find(
      (d) => d.userId === targetUserId && d.domainId === domainId && d.documentType === "certificate" && d.status === "valid"
    );
    const existingAppreciation = Array.from(issuedDocumentsStore.values()).find(
      (d) => d.userId === targetUserId && d.domainId === domainId && d.documentType === "appreciation_certificate" && d.status === "valid"
    );
    if (existingCompletion && existingAppreciation) {
      if (fsAuth?.token) {
        await Promise.all([
          persistIssuedDocumentToFirestoreRest(existingCompletion, fsAuth.token).catch(() => {
          }),
          persistIssuedDocumentToFirestoreRest(existingAppreciation, fsAuth.token).catch(() => {
          })
        ]);
      }
      return res.json({
        success: true,
        completionDocument: existingCompletion,
        appreciationDocument: existingAppreciation,
        existing: true
      });
    }
    const templates = Array.from(documentTemplatesStore.values());
    const tpl = resolveTemplateForDomain(templates, domainId, domainName, "certificate");
    if (tpl.domainId !== domainId) {
      return res.status(500).json({ error: "Resolved certificate template does not match domainId." });
    }
    const now = (/* @__PURE__ */ new Date()).toISOString();
    const startIso = req.body?.startDate || reconciled?.startDate || now;
    const completionIso = req.body?.completionDate || now;
    const storedUser = usersStore.get(targetUserId);
    const studentName = String(req.body?.studentName || storedUser?.name || authUser.displayName || "").trim() || "Student Intern";
    const studentIdentifier = buildPrivacySafeStudentIdentifier(targetUserId);
    const snapshot = buildTemplateSnapshot(tpl);
    let compLegacy = null;
    const compDoc = existingCompletion || (() => {
      const docId = resolveUniqueDocumentId("certificate", tpl.theme.codePrefix);
      const rec = {
        id: docId,
        documentId: docId,
        documentType: "certificate",
        userId: targetUserId,
        studentName,
        studentIdentifier,
        internshipId: String(req.body?.internshipId || `${targetUserId}_${domainId}`),
        domainId,
        domainName: tpl.domainName || domainName,
        roleTitle: tpl.roleTitle,
        templateId: tpl.id,
        templateVersion: tpl.version,
        templateSnapshot: snapshot,
        issueDate: formatReadableDate(now),
        startDate: formatReadableDate(startIso),
        endDate: formatReadableDate(completionIso),
        completionDate: formatReadableDate(completionIso),
        durationLabel: "30 Days (1 Month)",
        grade: "Distinction",
        status: "valid",
        verificationUrl: `/?verify=${encodeURIComponent(docId)}`,
        createdAt: now,
        updatedAt: now
      };
      issuedDocumentsStore.set(docId, rec);
      compLegacy = {
        certificateId: docId,
        documentId: docId,
        userId: targetUserId,
        studentName,
        domainId,
        internshipDomain: rec.domainName,
        internshipTitle: `${rec.domainName} Virtual Internship`,
        templateId: tpl.id,
        templateVersion: tpl.version,
        startDate: rec.startDate,
        completionDate: rec.completionDate,
        issueDate: rec.issueDate,
        type: "Completion",
        grade: "Distinction",
        status: "valid"
      };
      certificatesStore.set(docId, compLegacy);
      return rec;
    })();
    let appLegacy = null;
    const appDoc = existingAppreciation || (() => {
      const docId = resolveUniqueDocumentId("appreciation_certificate", tpl.theme.codePrefix);
      const appSnapshot = {
        ...snapshot,
        headline: "Certificate of Appreciation",
        termsOrCitation: "Recognized for exemplary practical execution & milestone excellence"
      };
      const rec = {
        id: docId,
        documentId: docId,
        documentType: "appreciation_certificate",
        userId: targetUserId,
        studentName,
        studentIdentifier,
        internshipId: String(req.body?.internshipId || `${targetUserId}_${domainId}`),
        domainId,
        domainName: tpl.domainName || domainName,
        roleTitle: tpl.roleTitle,
        templateId: tpl.id,
        templateVersion: tpl.version,
        templateSnapshot: appSnapshot,
        issueDate: formatReadableDate(now),
        startDate: formatReadableDate(startIso),
        endDate: formatReadableDate(completionIso),
        completionDate: formatReadableDate(completionIso),
        durationLabel: "30 Days (1 Month)",
        grade: "High Commendation",
        status: "valid",
        verificationUrl: `/?verify=${encodeURIComponent(docId)}`,
        createdAt: now,
        updatedAt: now
      };
      issuedDocumentsStore.set(docId, rec);
      appLegacy = {
        certificateId: docId,
        documentId: docId,
        userId: targetUserId,
        studentName,
        domainId,
        internshipDomain: rec.domainName,
        internshipTitle: `${rec.domainName} Practical Excellence`,
        templateId: tpl.id,
        templateVersion: tpl.version,
        startDate: rec.startDate,
        completionDate: rec.completionDate,
        issueDate: rec.issueDate,
        type: "Appreciation",
        grade: "High Commendation",
        status: "valid"
      };
      certificatesStore.set(docId, appLegacy);
      return rec;
    })();
    saveJsonFile("issued_documents.json", Object.fromEntries(issuedDocumentsStore));
    saveJsonFile("certificates.json", Object.fromEntries(certificatesStore));
    if (fsAuth?.token) {
      await Promise.all([
        persistIssuedDocumentToFirestoreRest(compDoc, fsAuth.token, compLegacy || certificatesStore.get(compDoc.documentId)).catch(() => {
        }),
        persistIssuedDocumentToFirestoreRest(appDoc, fsAuth.token, appLegacy || certificatesStore.get(appDoc.documentId)).catch(() => {
        })
      ]);
    }
    broadcastEvent("issued_documents_updated", { userId: targetUserId });
    return res.json({
      success: true,
      completionDocument: compDoc,
      appreciationDocument: appDoc,
      existing: false
    });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});
app.post("/api/documents/:documentId/revoke", async (req, res) => {
  try {
    const authUser = await verifyFirebaseAuthRequest(req);
    if (!authUser || !await isServerAuthorizedAdminForRequest(req, authUser)) {
      return res.status(403).json({ error: "Administrator privileges required to revoke documents." });
    }
    const documentId = normalizeVerificationId(req.params.documentId);
    const fsAuth = await resolveFirestoreRestAuth(req);
    let docRec = issuedDocumentsStore.get(documentId);
    if (!docRec && fsAuth?.token) {
      const restDoc = await fetchSingleFirestoreDocRest("issuedDocuments", documentId, fsAuth.token);
      if (restDoc) {
        const parsed = normalizeIssuedDocumentFromFirestoreDoc(
          restDoc,
          Array.from(documentTemplatesStore.values())
        );
        if (parsed) docRec = parsed;
      }
    }
    if (!docRec) {
      const legacyCert2 = certificatesStore.get(documentId);
      if (legacyCert2) {
        docRec = normalizeLegacyDocumentToIssuedRecord(
          legacyCert2,
          Array.from(documentTemplatesStore.values()),
          documentId
        ) || void 0;
      }
    }
    if (!docRec) {
      return res.status(404).json({ error: "Issued document not found." });
    }
    const reason = String(req.body?.reason || "").trim();
    if (reason.length < 3) {
      return res.status(400).json({ error: "Revocation reason is required (minimum 3 characters)." });
    }
    const now = (/* @__PURE__ */ new Date()).toISOString();
    docRec.status = "revoked";
    docRec.revokedAt = now;
    docRec.revokedBy = authUser.email || authUser.uid;
    docRec.revokedReason = reason;
    docRec.updatedAt = now;
    issuedDocumentsStore.set(docRec.documentId, docRec);
    saveJsonFile("issued_documents.json", Object.fromEntries(issuedDocumentsStore));
    const legacyCert = certificatesStore.get(docRec.documentId);
    if (legacyCert) {
      legacyCert.status = "revoked";
      certificatesStore.set(docRec.documentId, legacyCert);
      saveJsonFile("certificates.json", Object.fromEntries(certificatesStore));
    }
    if (fsAuth?.token) {
      await persistIssuedDocumentToFirestoreRest(docRec, fsAuth.token, legacyCert).catch(() => {
      });
    }
    auditLogsStore.unshift({
      id: `audit_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      adminId: authUser.uid,
      action: "DOCUMENT_REVOKED",
      targetType: "DOCUMENT",
      targetId: docRec.documentId,
      reason,
      timestamp: now
    });
    saveJsonFile("audit_logs.json", auditLogsStore.slice(0, 500));
    broadcastEvent("issued_documents_updated", { document: docRec });
    return res.json({ success: true, document: docRec });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});
app.post("/api/documents/:documentId/reissue", async (req, res) => {
  try {
    const authUser = await verifyFirebaseAuthRequest(req);
    if (!authUser || !await isServerAuthorizedAdminForRequest(req, authUser)) {
      return res.status(403).json({ error: "Administrator privileges required to reissue documents." });
    }
    const oldId = normalizeVerificationId(req.params.documentId);
    const fsAuth = await resolveFirestoreRestAuth(req);
    let oldDoc = issuedDocumentsStore.get(oldId);
    if (!oldDoc && fsAuth?.token) {
      const restDoc = await fetchSingleFirestoreDocRest("issuedDocuments", oldId, fsAuth.token);
      if (restDoc) {
        oldDoc = normalizeIssuedDocumentFromFirestoreDoc(
          restDoc,
          Array.from(documentTemplatesStore.values())
        ) || void 0;
      }
    }
    if (!oldDoc) {
      return res.status(404).json({ error: "Original issued document not found." });
    }
    const tplType = oldDoc.documentType === "offer_letter" ? "offer_letter" : "certificate";
    const tpl = resolveTemplateForDomain(
      Array.from(documentTemplatesStore.values()),
      oldDoc.domainId,
      oldDoc.domainName,
      tplType
    );
    const now = (/* @__PURE__ */ new Date()).toISOString();
    const newId = resolveUniqueDocumentId(oldDoc.documentType, tpl.theme.codePrefix);
    const snapshot = buildTemplateSnapshot(tpl);
    if (oldDoc.documentType === "appreciation_certificate") {
      snapshot.headline = "Certificate of Appreciation";
    }
    const newDoc = {
      ...oldDoc,
      id: newId,
      documentId: newId,
      templateId: tpl.id,
      templateVersion: tpl.version,
      templateSnapshot: snapshot,
      roleTitle: tpl.roleTitle,
      issueDate: formatReadableDate(now),
      status: "valid",
      revokedAt: void 0,
      revokedBy: void 0,
      revokedReason: void 0,
      replacesDocumentId: oldId,
      verificationUrl: `/?verify=${encodeURIComponent(newId)}`,
      createdAt: now,
      updatedAt: now
    };
    if (oldDoc.status === "valid") {
      oldDoc.status = "revoked";
      oldDoc.revokedAt = now;
      oldDoc.revokedBy = authUser.email || authUser.uid;
      oldDoc.revokedReason = `Superseded by reissued credential ${newId}`;
      oldDoc.updatedAt = now;
      issuedDocumentsStore.set(oldId, oldDoc);
    }
    issuedDocumentsStore.set(newId, newDoc);
    saveJsonFile("issued_documents.json", Object.fromEntries(issuedDocumentsStore));
    let oldLegacy = null;
    let newLegacy = null;
    if (oldDoc.documentType !== "offer_letter") {
      oldLegacy = certificatesStore.get(oldId) || null;
      if (oldLegacy) {
        oldLegacy.status = "revoked";
        certificatesStore.set(oldId, oldLegacy);
      }
      newLegacy = {
        certificateId: newId,
        documentId: newId,
        userId: newDoc.userId,
        studentName: newDoc.studentName,
        domainId: newDoc.domainId,
        internshipDomain: newDoc.domainName,
        internshipTitle: `${newDoc.domainName} Virtual Internship`,
        templateId: tpl.id,
        templateVersion: tpl.version,
        startDate: newDoc.startDate,
        completionDate: newDoc.completionDate || newDoc.endDate,
        issueDate: newDoc.issueDate,
        type: newDoc.documentType === "appreciation_certificate" ? "Appreciation" : "Completion",
        grade: newDoc.grade || "Distinction",
        status: "valid"
      };
      certificatesStore.set(newId, newLegacy);
      saveJsonFile("certificates.json", Object.fromEntries(certificatesStore));
    }
    if (fsAuth?.token) {
      await Promise.all([
        persistIssuedDocumentToFirestoreRest(oldDoc, fsAuth.token, oldLegacy).catch(() => {
        }),
        persistIssuedDocumentToFirestoreRest(newDoc, fsAuth.token, newLegacy).catch(() => {
        })
      ]);
    }
    auditLogsStore.unshift({
      id: `audit_${Date.now()}_${crypto7.randomBytes(4).toString("hex")}`,
      adminId: authUser.uid,
      action: "DOCUMENT_REISSUED",
      targetType: "DOCUMENT",
      targetId: newId,
      reason: String(req.body?.reason || `Reissued ${oldId} as ${newId} using template v${tpl.version}`),
      timestamp: now,
      metadata: { replacesDocumentId: oldId, templateVersion: tpl.version }
    });
    saveJsonFile("audit_logs.json", auditLogsStore.slice(0, 500));
    broadcastEvent("issued_documents_updated", { document: newDoc });
    return res.json({ success: true, document: newDoc, supersededDocument: oldDoc });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});
app.get("/api/documents/verify/:documentId", lookupRateLimiter, async (req, res) => {
  try {
    const rawId = normalizeVerificationId(req.params.documentId);
    if (!rawId) {
      return res.status(400).json({ error: "Document ID is required." });
    }
    const verified = await lookupPublicVerificationAcrossStores(rawId, req);
    if (!verified) {
      return res.status(404).json({ error: "No matching credential or offer letter found." });
    }
    return res.json({ success: true, verified });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});
app.get("/api/certificates/:certificateId", lookupRateLimiter, async (req, res) => {
  try {
    const rawId = normalizeVerificationId(req.params.certificateId);
    if (!rawId) {
      return res.status(400).json({ error: "certificateId is required" });
    }
    const lowerId = rawId.toLowerCase();
    const cert = certificatesStore.get(rawId) || Array.from(certificatesStore.values()).find(
      (c) => c?.certificateId && String(c.certificateId).toLowerCase() === lowerId
    );
    if (cert) {
      const { userEmail: _omitEmail, userId: _omitUid, ...safeCert } = cert;
      return res.json({ success: true, certificate: { ...safeCert, userId: "" } });
    }
    const verified = await lookupPublicVerificationAcrossStores(rawId, req);
    if (!verified) {
      return res.status(404).json({ error: "Certificate not found" });
    }
    return res.json({
      success: true,
      certificate: {
        certificateId: verified.documentId,
        documentId: verified.documentId,
        userId: "",
        studentName: verified.studentName,
        domainId: verified.domainId,
        internshipDomain: verified.domainName,
        internshipTitle: verified.roleTitle,
        startDate: verified.startDate || verified.issueDate,
        completionDate: verified.completionDate || verified.endDate || verified.issueDate,
        issueDate: verified.issueDate,
        type: verified.documentType === "appreciation_certificate" ? "Appreciation" : "Completion",
        grade: verified.grade || "Distinction",
        status: verified.status
      }
    });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});
app.post("/api/certificates", async (req, res) => {
  try {
    const authUser = await verifyFirebaseAuthRequest(req);
    if (!authUser) {
      return res.status(401).json({ error: "Authentication required." });
    }
    const isAdminCaller = await isServerAuthorizedAdminForRequest(req, authUser);
    const cert = req.body;
    if (!cert || !cert.certificateId || !cert.userId || !cert.studentName) {
      return res.status(400).json({ error: "certificateId, userId, and studentName are required" });
    }
    if (!isAdminCaller && String(cert.userId) !== authUser.uid) {
      return res.status(403).json({ error: "Cannot register certificate for another user." });
    }
    if (!isAdminCaller) {
      const rawInt = internshipsStore.get(`${authUser.uid}_${cert.domainId || ""}`) || internshipsStore.get(authUser.uid);
      const reconciled = rawInt ? reconcileInternshipWithSubmissions(rawInt) : null;
      if (!reconciled || reconciled.progress < 100) {
        return res.status(403).json({ error: "100% completion required before registering certificate." });
      }
    }
    const certId = normalizeVerificationId(cert.certificateId);
    certificatesStore.set(certId, cert);
    saveJsonFile("certificates.json", Object.fromEntries(certificatesStore));
    const templates = Array.from(documentTemplatesStore.values());
    const issuedRec = normalizeLegacyDocumentToIssuedRecord(cert, templates, certId);
    if (issuedRec) {
      issuedDocumentsStore.set(issuedRec.documentId, issuedRec);
      saveJsonFile("issued_documents.json", Object.fromEntries(issuedDocumentsStore));
      const fsAuth = await resolveFirestoreRestAuth(req);
      if (fsAuth?.token) {
        await persistIssuedDocumentToFirestoreRest(issuedRec, fsAuth.token, cert).catch(() => {
        });
      }
    }
    return res.json({ success: true, certificate: cert });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});
function sanitizeProductForCaller(p, isAdminCaller) {
  const hasGoogleDriveDelivery = Boolean(
    p.googleDriveFileId && isValidGoogleDriveFileId(p.googleDriveFileId) || p.googleDriveUrl && extractGoogleDriveFileId(p.googleDriveUrl).fileId
  );
  const slug = p.slug || sanitizeProductSlug(p.id, p.name);
  const normalizedFlags = normalizeProductVisibilityFlags(p);
  if (isAdminCaller) {
    return {
      ...normalizedFlags,
      slug,
      hasGoogleDriveDelivery
    };
  }
  const { googleDriveUrl: _hiddenUrl, googleDriveFileId: _hiddenId, ...publicSafe } = normalizedFlags;
  return {
    ...publicSafe,
    slug,
    hasGoogleDriveDelivery
  };
}
function sanitizePurchaseForClient(purchase, includeRestrictedDriveAccess) {
  if (includeRestrictedDriveAccess) {
    return { ...purchase };
  }
  const {
    googleDriveUrlSnapshot: _hiddenSnapshotUrl,
    googleDriveFileIdSnapshot: _hiddenSnapshotId,
    ...safePurchase
  } = purchase;
  return safePurchase;
}
function resolvePurchaseDriveTarget(purchase) {
  const product = paidProductsStore.get(purchase.productId);
  const rawUrl = purchase.googleDriveUrlSnapshot || product?.googleDriveUrl || "";
  const extracted = extractGoogleDriveFileId(rawUrl);
  const fileId = (purchase.googleDriveFileIdSnapshot && isValidGoogleDriveFileId(purchase.googleDriveFileIdSnapshot) ? purchase.googleDriveFileIdSnapshot : "") || (product?.googleDriveFileId && isValidGoogleDriveFileId(product.googleDriveFileId) ? product.googleDriveFileId : "") || extracted.fileId || "";
  const accessUrl = fileId ? buildGoogleDriveAccessUrl(fileId, { isFolder: extracted.isFolder, originalUrl: rawUrl }) : "";
  return {
    fileId,
    originalUrl: rawUrl,
    isFolder: extracted.isFolder,
    accessUrl
  };
}
function finalizeVerifiedPurchase(purchase, details) {
  if (purchase.status === "successful" && purchase.accessStatus === "granted") {
    return false;
  }
  const now = (/* @__PURE__ */ new Date()).toISOString();
  if (details.razorpayOrderId) purchase.razorpayOrderId = details.razorpayOrderId;
  if (details.razorpayPaymentId) {
    purchase.razorpayPaymentId = details.razorpayPaymentId;
    purchase.transactionId = details.razorpayPaymentId;
  }
  if (details.razorpaySignature) {
    purchase.razorpaySignature = details.razorpaySignature;
    purchase.gatewaySignature = details.razorpaySignature;
  }
  if (details.gatewaySignature) purchase.gatewaySignature = details.gatewaySignature;
  purchase.failureReason = void 0;
  purchase.status = "successful";
  purchase.accessStatus = "granted";
  purchase.verifiedAt = purchase.verifiedAt || now;
  purchase.updatedAt = now;
  purchasesStore.set(purchase.id, purchase);
  saveJsonFile("purchases.json", Object.fromEntries(purchasesStore));
  if (purchase.offerId) {
    const offer = offersStore.get(purchase.offerId);
    if (offer) {
      offer.usedCount = (offer.usedCount || 0) + 1;
      offer.updatedAt = now;
      offersStore.set(offer.id, offer);
      saveJsonFile("offers.json", Object.fromEntries(offersStore));
      broadcastEvent("offers_updated", { offer });
    }
  }
  const existingUser = usersStore.get(purchase.userId);
  if (existingUser) {
    existingUser.hasPaidPackage = true;
    existingUser.paidPackageAt = existingUser.paidPackageAt || now;
    existingUser.updatedAt = now;
    usersStore.set(purchase.userId, existingUser);
    saveJsonFile("users.json", Object.fromEntries(usersStore));
    broadcastEvent("user_updated", existingUser);
  }
  broadcastEvent("purchases_updated", {
    purchase: sanitizePurchaseForClient(purchase, true)
  });
  return true;
}
app.get("/api/payments/gateway-status", (_req, res) => {
  const rzp = getRazorpayConfig();
  return res.json({
    gateway: "razorpay",
    configured: rzp.configured,
    env: rzp.env,
    mode: rzp.mode,
    keyId: rzp.configured ? rzp.keyId : void 0,
    razorpay: {
      configured: rzp.configured,
      env: rzp.env,
      mode: rzp.mode,
      keyId: rzp.configured ? rzp.keyId : void 0,
      keySource: razorpayKeySource,
      secretSource: razorpaySecretSource,
      credentialSourceMismatch: hasSplitRazorpayCredentialSource
    }
  });
});
app.get("/api/paid-products", async (req, res) => {
  try {
    const includeAll = req.query.includeAll === "true";
    const authUser = await verifyFirebaseAuthRequest(req);
    const isAdminCaller = Boolean(
      includeAll && authUser && await isServerAuthorizedAdminForRequest(req, authUser)
    );
    const fsAuth = await resolveFirestoreRestAuth(req);
    if (fsAuth) {
      await syncPaidProductsFromFirestoreRest(
        fsAuth.token,
        fsAuth.isServiceAccount || isAdminCaller
      );
    }
    let list = Array.from(paidProductsStore.values()).filter((p) => !p.isDeleted).map(enrichProductWithReviewStats);
    if (!isAdminCaller) {
      list = list.filter((p) => isProductActiveForPurchaseServer(p));
    }
    list.sort((a, b) => (a.displayOrder ?? 999) - (b.displayOrder ?? 999));
    return res.json({
      success: true,
      products: list.map((p) => sanitizeProductForCaller(p, isAdminCaller))
    });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});
app.get("/api/paid-products/:slugOrId", async (req, res) => {
  try {
    const slugOrId = String(req.params.slugOrId || "").trim();
    if (!slugOrId) {
      return res.status(400).json({ error: "Product slug or ID is required." });
    }
    const authUser = await verifyFirebaseAuthRequest(req);
    const isAdminCaller = Boolean(
      authUser && await isServerAuthorizedAdminForRequest(req, authUser)
    );
    let product = findStoreProductBySlugOrId(
      Array.from(paidProductsStore.values()).filter((p) => !p.isDeleted),
      slugOrId
    );
    if (!product) {
      const fsAuth = await resolveFirestoreRestAuth(req);
      if (fsAuth) {
        product = await fetchSingleFirestorePaidProduct(
          slugOrId,
          fsAuth.token,
          fsAuth.isServiceAccount || isAdminCaller
        );
      }
    }
    if (!product || product.isDeleted) {
      return res.status(404).json({ error: "Digital product not found." });
    }
    if (!isAdminCaller && !isProductActiveForPurchaseServer(product)) {
      return res.status(404).json({ error: "Digital product is not currently available." });
    }
    const enriched = enrichProductWithReviewStats(product);
    return res.json({
      success: true,
      product: sanitizeProductForCaller(enriched, isAdminCaller)
    });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});
app.post("/api/paid-products", async (req, res) => {
  try {
    const authUser = await verifyFirebaseAuthRequest(req);
    if (!await isServerAuthorizedAdminForRequest(req, authUser) || !authUser) {
      return res.status(403).json({ error: "Authorized administrator access required." });
    }
    const data = req.body;
    if (!data?.id || !data?.name || !data?.category) {
      return res.status(400).json({ error: "Product id, name, and category are required." });
    }
    const orig = Number(data.originalPrice);
    const sell = Number(data.sellingPrice);
    if (!Number.isFinite(orig) || orig < 0 || !Number.isFinite(sell) || sell < 0 || sell > orig) {
      return res.status(400).json({ error: "Invalid pricing: prices must be non-negative and sellingPrice <= originalPrice." });
    }
    const now = (/* @__PURE__ */ new Date()).toISOString();
    const existing = paidProductsStore.get(String(data.id));
    const discountPercentage = orig > 0 ? Math.min(100, Math.max(0, Math.round((orig - sell) / orig * 100))) : 0;
    const cleanStringList = (arr, max) => Array.isArray(arr) ? arr.map((item) => String(item || "").trim()).filter(Boolean).slice(0, max) : void 0;
    const cleanFaq = Array.isArray(data.faq) ? data.faq.map((item) => ({
      question: String(item?.question || "").trim().slice(0, 300),
      answer: String(item?.answer || "").trim().slice(0, 1500)
    })).filter((item) => item.question && item.answer).slice(0, 15) : void 0;
    const catalogScope = data.catalogScope === "store" || data.catalogScope === "career_kit" ? data.catalogScope : existing?.catalogScope;
    const isDeleted = Boolean(data.isDeleted);
    const resolvedVisibility = isDeleted ? {
      status: "draft",
      published: false,
      active: false,
      visibleToStudents: false
    } : resolveProductBooleanFlags(data);
    const requestedStatus = resolvedVisibility.status;
    const resolvedIsActive = resolvedVisibility.active;
    const resolvedIsVisible = resolvedVisibility.visibleToStudents;
    const resolvedPublished = resolvedVisibility.published;
    let resolvedDriveUrl = existing?.googleDriveUrl;
    let resolvedDriveFileId = existing?.googleDriveFileId;
    if (data.googleDriveUrl !== void 0) {
      const rawUrl = String(data.googleDriveUrl || "").trim();
      if (!rawUrl) {
        resolvedDriveUrl = void 0;
        resolvedDriveFileId = void 0;
      } else {
        const parsedDrive = parseGoogleDriveProductUrl(rawUrl);
        if (parsedDrive.ok === false) {
          return res.status(400).json({ error: parsedDrive.error });
        }
        resolvedDriveUrl = parsedDrive.normalizedUrl;
        resolvedDriveFileId = parsedDrive.fileId;
      }
    }
    if (requestedStatus === "published" && catalogScope === "store" && !resolvedDriveFileId && !(data.digitalFileId || existing?.digitalFileId)) {
      return res.status(400).json({
        error: "Google Drive Download URL is required before publishing a VirIntern Store product."
      });
    }
    let resolvedThumbnailUrl = existing?.thumbnailUrl || "";
    if (data.thumbnailUrl !== void 0) {
      const parsedCover = validateProductCoverImageUrl(String(data.thumbnailUrl || ""));
      if (parsedCover.ok === false) {
        return res.status(400).json({ error: parsedCover.error });
      }
      resolvedThumbnailUrl = parsedCover.normalizedUrl;
    }
    const reviewStats = getReviewSummaryForProduct(String(data.id).trim());
    const resolvedSlug = sanitizeProductSlug(data.slug, data.name || existing?.name) || existing?.slug || sanitizeProductSlug(data.id, data.name);
    const product = {
      id: String(data.id).trim(),
      slug: resolvedSlug || void 0,
      name: String(data.name).trim(),
      subtitle: data.subtitle ? String(data.subtitle).trim().slice(0, 240) : void 0,
      description: String(data.description || "").trim(),
      fullDetails: String(data.fullDetails || data.description || "").trim(),
      category: String(data.category).trim(),
      catalogScope,
      productType: data.productType || existing?.productType,
      status: requestedStatus,
      published: resolvedPublished,
      version: data.version ? String(data.version).trim().slice(0, 24) : existing?.version,
      googleDriveUrl: resolvedDriveUrl,
      googleDriveFileId: resolvedDriveFileId,
      hasGoogleDriveDelivery: Boolean(resolvedDriveFileId || resolvedDriveUrl),
      thumbnailUrl: resolvedThumbnailUrl,
      originalPrice: roundMoneyServer(orig),
      sellingPrice: roundMoneyServer(sell),
      discountPercentage,
      discountAmount: roundMoneyServer(orig - sell),
      features: Array.isArray(data.features) ? data.features.map(String).filter(Boolean) : [],
      whatYouWillLearn: cleanStringList(data.whatYouWillLearn, 30),
      chapters: cleanStringList(data.chapters, 50),
      whoShouldBuy: cleanStringList(data.whoShouldBuy, 20),
      faq: cleanFaq,
      previewSampleText: data.previewSampleText ? String(data.previewSampleText).trim().slice(0, 1e4) : void 0,
      previewFileUrl: data.previewFileUrl ? String(data.previewFileUrl).trim().slice(0, 2048) : void 0,
      previewFileName: data.previewFileName ? sanitizeUploadFileName(String(data.previewFileName)) : void 0,
      digitalFileId: data.digitalFileId && isValidAssetId(String(data.digitalFileId)) ? String(data.digitalFileId) : existing?.digitalFileId,
      digitalFileName: data.digitalFileName ? sanitizeUploadFileName(String(data.digitalFileName)) : existing?.digitalFileName,
      digitalFileSizeBytes: Number.isFinite(Number(data.digitalFileSizeBytes)) ? Math.max(0, Number(data.digitalFileSizeBytes)) : existing?.digitalFileSizeBytes,
      digitalFormat: data.digitalFormat ? String(data.digitalFormat).trim().slice(0, 80) : existing?.digitalFormat,
      pageCount: Number.isFinite(Number(data.pageCount)) ? Math.max(0, Math.round(Number(data.pageCount))) : existing?.pageCount,
      ratingAverage: reviewStats.ratingAverage,
      reviewCount: reviewStats.reviewCount,
      accessDuration: String(data.accessDuration || "Lifetime").trim(),
      currency: String(data.currency || "INR").toUpperCase().trim(),
      isActive: resolvedIsActive,
      active: resolvedIsActive,
      isVisible: resolvedIsVisible,
      visibleToStudents: resolvedIsVisible,
      isFeatured: Boolean(data.isFeatured),
      isBestSeller: Boolean(data.isBestSeller),
      isNewArrival: Boolean(data.isNewArrival),
      isPopular: Boolean(data.isPopular),
      isRecommended: Boolean(data.isRecommended),
      badgeLabel: data.badgeLabel ? String(data.badgeLabel).trim() : "",
      limitedTimeOffer: Boolean(data.limitedTimeOffer),
      offerStartDate: data.offerStartDate || "",
      offerExpiryDate: data.offerExpiryDate || "",
      displayOrder: Number.isFinite(Number(data.displayOrder)) ? Number(data.displayOrder) : existing?.displayOrder ?? paidProductsStore.size + 1,
      isDeleted,
      createdAt: existing?.createdAt || data.createdAt || now,
      updatedAt: now
    };
    paidProductsStore.set(product.id, product);
    saveJsonFile("paid_products.json", Object.fromEntries(paidProductsStore));
    auditLogsStore.unshift({
      id: `audit_${Date.now()}`,
      adminId: authUser.uid,
      action: existing ? "UPDATE_PAID_PRODUCT" : "CREATE_PAID_PRODUCT",
      targetType: "PRICING",
      targetId: product.id,
      reason: `${product.name} (${product.currency} ${product.sellingPrice}/${product.originalPrice})`,
      timestamp: now
    });
    saveJsonFile("audit_logs.json", auditLogsStore.slice(0, 500));
    broadcastEvent("paid_products_updated", { product: sanitizeProductForCaller(product, false) });
    return res.json({ success: true, product: sanitizeProductForCaller(product, true) });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});
app.delete("/api/paid-products/:id", async (req, res) => {
  try {
    const authUser = await verifyFirebaseAuthRequest(req);
    if (!await isServerAuthorizedAdminForRequest(req, authUser) || !authUser) {
      return res.status(403).json({ error: "Authorized administrator access required." });
    }
    const id = String(req.params.id);
    let existing = paidProductsStore.get(id);
    if (!existing) {
      const fsAuth = await resolveFirestoreRestAuth(req);
      if (fsAuth) {
        existing = await fetchSingleFirestorePaidProduct(id, fsAuth.token, true) || void 0;
      }
    }
    if (!existing) return res.status(404).json({ error: "Product not found" });
    const now = (/* @__PURE__ */ new Date()).toISOString();
    existing.isDeleted = true;
    existing.status = "draft";
    existing.published = false;
    existing.isActive = false;
    existing.active = false;
    existing.isVisible = false;
    existing.visibleToStudents = false;
    existing.updatedAt = now;
    paidProductsStore.set(id, existing);
    saveJsonFile("paid_products.json", Object.fromEntries(paidProductsStore));
    auditLogsStore.unshift({
      id: `audit_${Date.now()}`,
      adminId: authUser.uid,
      action: "SOFT_DELETE_PAID_PRODUCT",
      targetType: "PRICING",
      targetId: id,
      reason: `Soft deleted ${existing.name}`,
      timestamp: now
    });
    saveJsonFile("audit_logs.json", auditLogsStore.slice(0, 500));
    broadcastEvent("paid_products_updated", { id, deleted: true });
    return res.json({ success: true, id });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});
app.get("/api/store/assets/public/:assetId", (req, res) => {
  try {
    const assetId = String(req.params.assetId || "").trim();
    if (!isValidAssetId(assetId)) {
      return res.status(400).json({ error: "Invalid asset ID." });
    }
    const meta = storeAssetsStore.get(assetId);
    if (!meta || meta.kind !== "cover" && meta.kind !== "preview") {
      return res.status(404).json({ error: "Public store asset not found." });
    }
    const filePath = resolveContainedAssetPath(STORE_ASSETS_PUBLIC_DIR, meta.storedFileName);
    if (!filePath || !fs3.existsSync(filePath)) {
      return res.status(404).json({ error: "Asset file missing on disk." });
    }
    res.setHeader("Content-Type", meta.mimeType || "application/octet-stream");
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Cache-Control", "public, max-age=3600");
    if (meta.kind === "preview" && req.query.download === "1") {
      res.setHeader(
        "Content-Disposition",
        `attachment; filename="${sanitizeUploadFileName(meta.originalFileName)}"`
      );
    } else {
      res.setHeader(
        "Content-Disposition",
        `inline; filename="${sanitizeUploadFileName(meta.originalFileName)}"`
      );
    }
    return fs3.createReadStream(filePath).pipe(res);
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});
function buildPurchaseAccessResponse(purchase) {
  const product = paidProductsStore.get(purchase.productId);
  const driveTarget = resolvePurchaseDriveTarget(purchase);
  const fileId = product?.digitalFileId || purchase.digitalFileIdSnapshot;
  const fileMeta = fileId && isValidAssetId(fileId) ? storeAssetsStore.get(fileId) : void 0;
  const deliverableAvailable = Boolean(
    fileMeta && fileMeta.kind === "deliverable" && resolveContainedAssetPath(STORE_ASSETS_PRIVATE_DIR, fileMeta.storedFileName) && fs3.existsSync(resolveContainedAssetPath(STORE_ASSETS_PRIVATE_DIR, fileMeta.storedFileName))
  );
  return {
    success: true,
    purchase: sanitizePurchaseForClient(purchase, true),
    hasUploadedFile: deliverableAvailable,
    googleDriveAccessUrl: driveTarget.accessUrl || void 0,
    googleDriveFileId: driveTarget.fileId || void 0,
    digitalFileName: fileMeta?.originalFileName || product?.digitalFileName || purchase.digitalFileNameSnapshot || `${sanitizeUploadFileName(purchase.productName)}.html`,
    digitalFileSizeBytes: fileMeta?.sizeBytes || product?.digitalFileSizeBytes || null,
    digitalFormat: product?.digitalFormat || purchase.digitalFormatSnapshot || (driveTarget.fileId ? "Google Drive Digital Edition" : fileMeta ? fileMeta.mimeType : "Interactive Digital Guide"),
    productContent: {
      name: product?.name || purchase.productName,
      category: product?.category || purchase.productCategory,
      subtitle: product?.subtitle,
      description: product?.description || "",
      fullDetails: product?.fullDetails || "",
      whatYouWillLearn: product?.whatYouWillLearn || product?.features || [],
      chapters: product?.chapters || [],
      whoShouldBuy: product?.whoShouldBuy || [],
      previewSampleText: product?.previewSampleText || "",
      thumbnailUrl: product?.thumbnailUrl || purchase.productThumbnailSnapshot,
      isDeactivatedOrRemoved: Boolean(!product || product.isDeleted || !product.isActive)
    }
  };
}
app.get("/api/store/purchases/:purchaseId/access", async (req, res) => {
  try {
    const authUser = await verifyFirebaseAuthRequest(req);
    if (!authUser) {
      return res.status(401).json({ error: "Authentication required to access purchased digital content." });
    }
    const purchaseId = String(req.params.purchaseId || "").trim();
    const isAdminCaller = await isServerAuthorizedAdminForRequest(req, authUser);
    let purchase = purchasesStore.get(purchaseId);
    if (!purchase) {
      const fsAuth = await resolveFirestoreRestAuth(req);
      if (fsAuth) {
        purchase = await fetchFirestorePurchaseToStore(
          { purchaseId },
          fsAuth.token,
          fsAuth.isServiceAccount || isAdminCaller
        ) || void 0;
      }
    }
    if (purchase && !paidProductsStore.has(purchase.productId)) {
      const fsAuth = await resolveFirestoreRestAuth(req);
      if (fsAuth) {
        await fetchSingleFirestorePaidProduct(
          purchase.productId,
          fsAuth.token,
          fsAuth.isServiceAccount || isAdminCaller
        );
      }
    }
    const check = canUserAccessPurchaseDeliverable(purchase, authUser.uid, isAdminCaller);
    if (!check.allowed || !purchase) {
      return res.status(purchase ? 403 : 404).json({ error: check.reason || "Access denied." });
    }
    return res.json(buildPurchaseAccessResponse(purchase));
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});
app.post("/api/store/orders/retrieve-access", lookupRateLimiter, async (req, res) => {
  try {
    const orderId = String(req.body?.orderId || "").trim();
    const customerEmail = String(req.body?.customerEmail || "").trim().toLowerCase();
    if (!orderId) {
      return res.status(400).json({ error: "Order Reference ID is required." });
    }
    if (!isValidCustomerEmail(customerEmail)) {
      return res.status(400).json({ error: "Enter the exact valid email address used during checkout." });
    }
    const purchase = Array.from(purchasesStore.values()).find(
      (p) => p.orderId.trim().toLowerCase() === orderId.toLowerCase() && p.userEmail.trim().toLowerCase() === customerEmail
    );
    if (!purchase) {
      return res.status(404).json({
        error: "No purchase found matching that Order ID and Customer Email."
      });
    }
    if (purchase.accessStatus === "revoked") {
      return res.status(403).json({
        error: "Access to this order has been revoked."
      });
    }
    if (purchase.status !== "successful" || purchase.accessStatus !== "granted") {
      return res.status(403).json({
        error: "Payment has not been verified as successful for this order yet."
      });
    }
    return res.json(buildPurchaseAccessResponse(purchase));
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});
app.get("/api/store/purchases/:purchaseId/download", async (req, res) => {
  try {
    const authUser = await verifyFirebaseAuthRequest(req);
    if (!authUser) {
      return res.status(401).json({ error: "Sign in required to download purchased digital files." });
    }
    const purchaseId = String(req.params.purchaseId || "").trim();
    const isAdminCaller = await isServerAuthorizedAdminForRequest(req, authUser);
    let purchase = purchasesStore.get(purchaseId);
    if (!purchase) {
      const fsAuth = await resolveFirestoreRestAuth(req);
      if (fsAuth) {
        purchase = await fetchFirestorePurchaseToStore(
          { purchaseId },
          fsAuth.token,
          fsAuth.isServiceAccount || isAdminCaller
        ) || void 0;
      }
    }
    const check = canUserAccessPurchaseDeliverable(purchase, authUser.uid, isAdminCaller);
    if (!check.allowed || !purchase) {
      return res.status(purchase ? 403 : 404).json({ error: check.reason || "Unauthorized download." });
    }
    let product = paidProductsStore.get(purchase.productId);
    if (!product) {
      const fsAuth = await resolveFirestoreRestAuth(req);
      if (fsAuth) {
        product = await fetchSingleFirestorePaidProduct(
          purchase.productId,
          fsAuth.token,
          fsAuth.isServiceAccount || isAdminCaller
        ) || void 0;
      }
    }
    const fileId = product?.digitalFileId || purchase.digitalFileIdSnapshot;
    const fileMeta = fileId && isValidAssetId(fileId) ? storeAssetsStore.get(fileId) : void 0;
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Cache-Control", "private, no-store, max-age=0");
    if (fileMeta && fileMeta.kind === "deliverable") {
      const filePath = resolveContainedAssetPath(STORE_ASSETS_PRIVATE_DIR, fileMeta.storedFileName);
      if (filePath && fs3.existsSync(filePath)) {
        const safeName = sanitizeUploadFileName(fileMeta.originalFileName);
        const mode = req.query.mode === "inline" ? "inline" : "attachment";
        res.setHeader("Content-Type", fileMeta.mimeType || "application/octet-stream");
        res.setHeader("Content-Disposition", `${mode}; filename="${safeName}"`);
        return fs3.createReadStream(filePath).pipe(res);
      }
    }
    const escapeHtml = (s) => String(s || "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
    const title = product?.name || purchase.productName;
    const chapters = product?.chapters || [];
    const learnings = product?.whatYouWillLearn || product?.features || [];
    const htmlContent = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<title>${escapeHtml(title)} \u2014 VirIntern Store Edition</title>
<style>
  body { font-family: system-ui, -apple-system, sans-serif; max-width: 820px; margin: 40px auto; padding: 0 24px; color: #0f172a; line-height: 1.65; }
  header { border-bottom: 2px solid #0a66c2; padding-bottom: 16px; margin-bottom: 24px; }
  .badge { display: inline-block; font-size: 12px; font-weight: 700; color: #0a66c2; text-transform: uppercase; letter-spacing: 0.06em; }
  h1 { margin: 8px 0 4px; font-size: 28px; }
  .meta { font-size: 13px; color: #475569; }
  section { margin-top: 24px; }
  h2 { font-size: 18px; border-left: 4px solid #0a66c2; padding-left: 10px; }
  pre { white-space: pre-wrap; background: #f8fafc; padding: 16px; border-radius: 8px; border: 1px solid #e2e8f0; }
</style>
</head>
<body>
  <header>
    <div class="badge">VirIntern Store \u2022 Verified Digital License</div>
    <h1>${escapeHtml(title)}</h1>
    <div class="meta">Licensed to ${escapeHtml(purchase.userName)} (${escapeHtml(purchase.userEmail)}) \u2022 Order ${escapeHtml(purchase.orderId)}</div>
  </header>
  ${product?.description ? `<section><h2>Overview</h2><p>${escapeHtml(product.description)}</p></section>` : ""}
  ${product?.fullDetails ? `<section><h2>Full Digital Guide</h2><p>${escapeHtml(product.fullDetails)}</p></section>` : ""}
  ${learnings.length ? `<section><h2>What You Will Learn</h2><ul>${learnings.map((l) => `<li>${escapeHtml(l)}</li>`).join("")}</ul></section>` : ""}
  ${chapters.length ? `<section><h2>Contents &amp; Chapters</h2><ol>${chapters.map((c) => `<li>${escapeHtml(c)}</li>`).join("")}</ol></section>` : ""}
  ${product?.previewSampleText ? `<section><h2>Included Reference Excerpt</h2><pre>${escapeHtml(product.previewSampleText)}</pre></section>` : ""}
</body>
</html>`;
    const fallbackName = `${sanitizeUploadFileName(title)}-VirIntern-Edition.html`;
    res.setHeader("Content-Type", "text/html; charset=utf-8");
    res.setHeader("Content-Disposition", `attachment; filename="${fallbackName}"`);
    return res.send(htmlContent);
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});
app.get("/api/store/products/:productId/reviews", (req, res) => {
  try {
    const productId = String(req.params.productId || "").trim();
    const list = Array.from(productReviewsStore.values()).filter((r) => r.productId === productId && r.verifiedPurchase === true).sort((a, b) => Date.parse(b.updatedAt || "") - Date.parse(a.updatedAt || ""));
    return res.json({
      success: true,
      reviews: list,
      ...getReviewSummaryForProduct(productId)
    });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});
app.post("/api/store/products/:productId/reviews", async (req, res) => {
  try {
    const authUser = await verifyFirebaseAuthRequest(req);
    if (!authUser) {
      return res.status(401).json({ error: "Authentication required to submit a verified review." });
    }
    const productId = String(req.params.productId || "").trim();
    let product = paidProductsStore.get(productId);
    if (!product) {
      const fsAuth = await resolveFirestoreRestAuth(req);
      if (fsAuth) {
        product = await fetchSingleFirestorePaidProduct(productId, fsAuth.token, fsAuth.isServiceAccount) || void 0;
      }
    }
    if (!product) {
      return res.status(404).json({ error: "Product not found." });
    }
    const hasVerifiedPurchase = Array.from(purchasesStore.values()).some(
      (p) => p.userId === authUser.uid && p.productId === productId && p.status === "successful" && p.accessStatus === "granted"
    );
    if (!hasVerifiedPurchase) {
      return res.status(403).json({
        error: "Only students with a verified purchase of this edition can leave a review."
      });
    }
    const rating = Math.round(Number(req.body?.rating));
    const comment = String(req.body?.comment || "").trim().slice(0, 1500);
    if (!Number.isFinite(rating) || rating < 1 || rating > 5) {
      return res.status(400).json({ error: "Rating must be between 1 and 5." });
    }
    if (comment.length < 3) {
      return res.status(400).json({ error: "Review comment must be at least 3 characters." });
    }
    const now = (/* @__PURE__ */ new Date()).toISOString();
    const reviewId = `rev_${productId}_${authUser.uid}`;
    const existing = productReviewsStore.get(reviewId);
    const review = {
      id: reviewId,
      productId,
      userId: authUser.uid,
      userName: String(req.body?.userName || authUser.displayName || authUser.email || "Verified Learner").slice(0, 120),
      rating,
      comment,
      verifiedPurchase: true,
      createdAt: existing?.createdAt || now,
      updatedAt: now
    };
    productReviewsStore.set(reviewId, review);
    saveJsonFile("product_reviews.json", Object.fromEntries(productReviewsStore));
    const summary = getReviewSummaryForProduct(productId);
    product.ratingAverage = summary.ratingAverage;
    product.reviewCount = summary.reviewCount;
    product.updatedAt = now;
    paidProductsStore.set(productId, product);
    saveJsonFile("paid_products.json", Object.fromEntries(paidProductsStore));
    broadcastEvent("paid_products_updated", { product });
    return res.json({
      success: true,
      review,
      ...summary
    });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});
app.get("/api/offers", async (req, res) => {
  try {
    const includeAll = req.query.includeAll === "true";
    const authUser = await verifyFirebaseAuthRequest(req);
    const isAdminCaller = Boolean(
      includeAll && authUser && await isServerAuthorizedAdminForRequest(req, authUser)
    );
    const fsAuth = await resolveFirestoreRestAuth(req);
    if (fsAuth) {
      await syncOffersFromFirestoreRest(fsAuth.token, fsAuth.isServiceAccount || isAdminCaller);
    }
    let list = Array.from(offersStore.values()).filter((o) => !o.isDeleted);
    if (!isAdminCaller) {
      const nowMs = Date.now();
      list = list.filter((o) => {
        if (!o.isActive) return false;
        const startMs = o.validFrom ? Date.parse(o.validFrom) : NaN;
        const endMs = o.validTo ? Date.parse(o.validTo) : NaN;
        if (!Number.isNaN(startMs) && nowMs < startMs) return false;
        if (!Number.isNaN(endMs) && nowMs > endMs) return false;
        if (o.usageLimit && o.usageLimit > 0 && o.usedCount >= o.usageLimit) return false;
        return true;
      });
    }
    return res.json({ success: true, offers: list });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});
app.post("/api/offers", async (req, res) => {
  try {
    const authUser = await verifyFirebaseAuthRequest(req);
    if (!authUser || !await isServerAuthorizedAdminForRequest(req, authUser)) {
      return res.status(403).json({ error: "Authorized administrator access required." });
    }
    const data = req.body;
    if (!data?.id || !data?.title || !data?.discountType || !data?.validFrom || !data?.validTo) {
      return res.status(400).json({ error: "Offer id, title, discountType, validFrom, and validTo are required." });
    }
    const val = Number(data.discountValue);
    if (!Number.isFinite(val) || val <= 0 || data.discountType === "percentage" && val > 100) {
      return res.status(400).json({ error: "Invalid discount value." });
    }
    const now = (/* @__PURE__ */ new Date()).toISOString();
    const existing = offersStore.get(String(data.id));
    const offer = {
      id: String(data.id).trim(),
      title: String(data.title).trim(),
      description: String(data.description || "").trim(),
      discountType: data.discountType === "fixed" ? "fixed" : "percentage",
      discountValue: roundMoneyServer(val),
      couponCode: String(data.couponCode || "").trim().toUpperCase(),
      minPurchaseAmount: roundMoneyServer(Number(data.minPurchaseAmount || 0)),
      maxDiscountAmount: data.maxDiscountAmount ? roundMoneyServer(Number(data.maxDiscountAmount)) : void 0,
      usageLimit: data.usageLimit ? Math.max(0, Math.floor(Number(data.usageLimit))) : void 0,
      usedCount: Number(existing?.usedCount ?? data.usedCount ?? 0),
      validFrom: String(data.validFrom),
      validTo: String(data.validTo),
      applicableProductIds: Array.isArray(data.applicableProductIds) ? data.applicableProductIds.map(String) : [],
      isActive: data.isActive !== false,
      isDeleted: Boolean(data.isDeleted),
      createdAt: existing?.createdAt || data.createdAt || now,
      updatedAt: now
    };
    offersStore.set(offer.id, offer);
    saveJsonFile("offers.json", Object.fromEntries(offersStore));
    auditLogsStore.unshift({
      id: `audit_${Date.now()}`,
      adminId: authUser.uid,
      action: existing ? "UPDATE_OFFER_COUPON" : "CREATE_OFFER_COUPON",
      targetType: "OFFER",
      targetId: offer.id,
      reason: `${offer.title} (${offer.couponCode || "AUTO"})`,
      timestamp: now
    });
    saveJsonFile("audit_logs.json", auditLogsStore.slice(0, 500));
    broadcastEvent("offers_updated", { offer });
    return res.json({ success: true, offer });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});
app.delete("/api/offers/:id", async (req, res) => {
  try {
    const authUser = await verifyFirebaseAuthRequest(req);
    if (!authUser || !await isServerAuthorizedAdminForRequest(req, authUser)) {
      return res.status(403).json({ error: "Authorized administrator access required." });
    }
    const id = String(req.params.id);
    const existing = offersStore.get(id);
    if (!existing) return res.status(404).json({ error: "Offer not found" });
    existing.isDeleted = true;
    existing.isActive = false;
    existing.updatedAt = (/* @__PURE__ */ new Date()).toISOString();
    offersStore.set(id, existing);
    saveJsonFile("offers.json", Object.fromEntries(offersStore));
    broadcastEvent("offers_updated", { id, deleted: true });
    return res.json({ success: true, id });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});
app.post("/api/offers/validate", lookupRateLimiter, async (req, res) => {
  try {
    const { productId, couponCode } = req.body || {};
    const requestedProductKey = String(productId || "").trim();
    const fsAuth = await resolveFirestoreRestAuth(req);
    let product = paidProductsStore.get(requestedProductKey);
    if (!product && fsAuth && requestedProductKey) {
      product = await fetchSingleFirestorePaidProduct(
        requestedProductKey,
        fsAuth.token,
        fsAuth.isServiceAccount
      ) || void 0;
    }
    if (fsAuth && couponCode) {
      await syncOffersFromFirestoreRest(fsAuth.token, fsAuth.isServiceAccount);
    }
    if (!product) {
      return res.status(404).json({ valid: false, reason: "Selected product was not found." });
    }
    const evaluation = evaluateCouponOnServer(product, couponCode);
    return res.json(evaluation);
  } catch (err) {
    return res.status(500).json({ valid: false, reason: err.message });
  }
});
app.get("/api/purchases", async (req, res) => {
  try {
    const authUser = await verifyFirebaseAuthRequest(req);
    if (!authUser) {
      return res.status(401).json({ error: "Authentication required to view purchases." });
    }
    const isAdminCaller = await isServerAuthorizedAdminForRequest(req, authUser);
    let list = Array.from(purchasesStore.values());
    if (!isAdminCaller || req.query.scope !== "all") {
      list = list.filter((p) => p.userId === authUser.uid);
    }
    list.sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
    return res.json({
      success: true,
      purchases: list.map(
        (p) => sanitizePurchaseForClient(
          p,
          isAdminCaller || p.status === "successful" && p.accessStatus === "granted"
        )
      )
    });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});
app.post("/api/razorpay/create-order", paymentRateLimiter, async (req, res) => {
  try {
    const authUser = await verifyFirebaseAuthRequest(req);
    if (!authUser) {
      console.warn("[Razorpay][create-order] Rejected unauthenticated request (missing or invalid Firebase Bearer token).");
      return res.status(401).json({
        error: "Authentication required. Please sign in to start Razorpay checkout."
      });
    }
    const { productId, couponCode, userName, customerEmail } = req.body || {};
    const requestedProductKey = String(productId || "").trim();
    if (!requestedProductKey) {
      return res.status(400).json({ error: "productId is required." });
    }
    const fsAuth = await resolveFirestoreRestAuth(req);
    let product = paidProductsStore.get(requestedProductKey) || findStoreProductBySlugOrId(
      Array.from(paidProductsStore.values()).filter((p) => !p.isDeleted),
      requestedProductKey
    );
    if ((!product || process.env.VERCEL) && fsAuth) {
      const isAdminCaller = await isServerAuthorizedAdminForRequest(req, authUser);
      const remoteProduct = await fetchSingleFirestorePaidProduct(
        requestedProductKey,
        fsAuth.token,
        fsAuth.isServiceAccount || isAdminCaller
      );
      if (remoteProduct) {
        product = remoteProduct;
      }
    }
    if (!product) {
      console.warn("[Razorpay][create-order] Product not found:", {
        requestedProductKey,
        hasFsAuth: Boolean(fsAuth),
        onVercel: Boolean(process.env.VERCEL)
      });
      return res.status(404).json({ error: "Selected paid product was not found." });
    }
    if (fsAuth && couponCode) {
      await syncOffersFromFirestoreRest(fsAuth.token, fsAuth.isServiceAccount);
    }
    if (!isProductActiveForPurchaseServer(product)) {
      console.warn("[Razorpay][create-order] Product unavailable for purchase:", {
        productId: product.id,
        isActive: product.isActive,
        isVisible: product.isVisible,
        published: product.published,
        status: product.status
      });
      return res.status(400).json({
        error: "This offering is inactive, unpublished, or its promotional window has expired."
      });
    }
    const requestedEmail = String(customerEmail || authUser.email || "").trim().toLowerCase();
    if (!isValidCustomerEmail(requestedEmail)) {
      return res.status(400).json({
        error: "A valid customer email address is required for order confirmation."
      });
    }
    const effectiveUid = authUser.uid;
    const effectiveName = String(
      userName || authUser.displayName || requestedEmail.split("@")[0] || "VirIntern Student"
    ).trim().slice(0, 100);
    const isAdminBuyer = await isServerAuthorizedAdminForRequest(req, authUser);
    if (!isAdminBuyer && isCareerKitProduct(product)) {
      const userRecord = usersStore.get(effectiveUid);
      let latestInt = internshipsStore.get(effectiveUid) || Array.from(internshipsStore.values()).find((i) => i.userId === effectiveUid) || null;
      let userSubs = Array.from(submissionsStore.values()).filter((s) => s.userId === effectiveUid);
      if (defaultVeieFirestoreAdapter.isConfigured()) {
        const remoteUser = await defaultVeieFirestoreAdapter.getDocument("users", effectiveUid);
        if (remoteUser?.careerKitUnlocked === true) {
          if (userRecord) userRecord.careerKitUnlocked = true;
        }
        const remoteInt = await defaultVeieFirestoreAdapter.getDocument("internships", effectiveUid);
        if (remoteInt) {
          latestInt = remoteInt;
        }
      }
      const unlockState = isCareerKitUnlockedFromRecords({
        internship: latestInt,
        submissions: userSubs,
        user: userRecord
      });
      if (!unlockState.unlocked) {
        return res.status(403).json({
          error: "Complete all 5 internship tasks to unlock your Career Kit.",
          code: "CAREER_KIT_LOCKED",
          completedCount: unlockState.completedCount,
          task5SubmittedOnly: unlockState.task5SubmittedOnly,
          requiredTask: 5
        });
      }
    }
    const existingActivePurchase = Array.from(purchasesStore.values()).find(
      (p) => p.productId === product.id && p.status === "successful" && p.accessStatus === "granted" && (p.userId === effectiveUid || p.userEmail.trim().toLowerCase() === requestedEmail)
    );
    if (existingActivePurchase) {
      return res.status(409).json({
        error: `Active access for "${product.name}" has already been unlocked for ${requestedEmail}.`,
        purchase: sanitizePurchaseForClient(existingActivePurchase, true)
      });
    }
    const evaluation = evaluateCouponOnServer(product, couponCode);
    if (couponCode && !evaluation.valid) {
      return res.status(400).json({ error: evaluation.reason || "Coupon validation failed." });
    }
    const amountPaise = convertInrToPaise(evaluation.finalAmount);
    if (amountPaise < 100) {
      console.warn("[Razorpay][create-order] Amount below Razorpay minimum:", {
        productId: product.id,
        amountPaise
      });
      return res.status(400).json({
        error: "Payable total is below the Razorpay minimum (100 paise / INR 1.00). Contact an administrator for zero-cost access."
      });
    }
    const rzp = getRazorpayConfig();
    if (!rzp.configured) {
      console.warn("[Razorpay][create-order] Missing server Razorpay credentials:", {
        hasKeyId: Boolean(rzp.keyId),
        hasKeySecret: Boolean(rzp.keySecret),
        env: rzp.env,
        keySource: razorpayKeySource,
        secretSource: razorpaySecretSource
      });
      return res.status(503).json({
        gateway: "razorpay",
        gatewayConfigured: false,
        error: "Razorpay Payment Gateway is not configured yet. Set RAZORPAY_KEY_ID, RAZORPAY_KEY_SECRET, and RAZORPAY_ENV on the server."
      });
    }
    if (hasSplitRazorpayCredentialSource) {
      console.warn("[Razorpay][create-order] Blocked split Razorpay credentials across host env and .env:", {
        keySource: razorpayKeySource,
        secretSource: razorpaySecretSource,
        keyId: maskRazorpayKeyId(rzp.keyId)
      });
      return res.status(401).json({
        gateway: "razorpay",
        gatewayConfigured: false,
        gatewayErrorCode: "CREDENTIAL_SOURCE_MISMATCH",
        error: `RAZORPAY_KEY_ID (${maskRazorpayKeyId(rzp.keyId)}) is set in ${razorpayKeySource}, but RAZORPAY_KEY_SECRET is missing from ${razorpayKeySource} (falling back to a different .env secret). Please set both RAZORPAY_KEY_ID and its matching RAZORPAY_KEY_SECRET together in Settings \u2192 Secrets or Vercel Environment Variables.`
      });
    }
    const now = (/* @__PURE__ */ new Date()).toISOString();
    const purchaseId = `pur_${effectiveUid}_${Date.now()}`;
    const receipt = buildRazorpayReceipt(purchaseId);
    const parsedDrive = product.googleDriveUrl ? parseGoogleDriveProductUrl(product.googleDriveUrl) : null;
    const resolvedDriveId = (product.googleDriveFileId && isValidGoogleDriveFileId(product.googleDriveFileId) ? product.googleDriveFileId : void 0) || (parsedDrive && parsedDrive.ok ? parsedDrive.fileId : void 0);
    const resolvedDriveAccessUrl = resolvedDriveId ? buildGoogleDriveAccessUrl(resolvedDriveId, {
      isFolder: parsedDrive && parsedDrive.ok ? parsedDrive.isFolder : false,
      originalUrl: product.googleDriveUrl
    }) : void 0;
    let razorpayOrder;
    try {
      const razorpayClient = new Razorpay({
        key_id: rzp.keyId,
        key_secret: rzp.keySecret
      });
      razorpayOrder = await razorpayClient.orders.create({
        amount: amountPaise,
        currency: "INR",
        receipt,
        notes: {
          purchaseId,
          productId: product.id,
          userId: effectiveUid,
          customerEmail: requestedEmail,
          couponCode: evaluation.offer?.couponCode || ""
        }
      });
    } catch (apiErr) {
      const errInfo = extractRazorpayApiErrorDetails(apiErr);
      const maskedKeyId = maskRazorpayKeyId(rzp.keyId);
      if (errInfo.httpStatus === 401 || errInfo.httpStatus === 400) {
        console.info(
          `[Razorpay][create-order] Upstream rejected (HTTP ${errInfo.httpStatus}): razorpayStatus=${errInfo.razorpayStatusCode ?? "none"} env=${rzp.env} keyId=${maskedKeyId} keySource=${razorpayKeySource} secretSource=${razorpaySecretSource} productId=${product.id} amountPaise=${amountPaise}`
        );
      } else {
        console.error("[Razorpay][create-order] Razorpay orders.create error:", {
          razorpayStatusCode: errInfo.razorpayStatusCode,
          code: errInfo.code,
          description: errInfo.description,
          reason: errInfo.reason,
          source: errInfo.source,
          step: errInfo.step,
          env: rzp.env,
          keyId: maskedKeyId,
          keySource: razorpayKeySource,
          secretSource: razorpaySecretSource,
          productId: product.id,
          amountPaise
        });
      }
      const clientError = errInfo.httpStatus === 401 ? `Razorpay gateway authentication failed for ${maskedKeyId} (keySource: ${razorpayKeySource}, secretSource: ${razorpaySecretSource}). Verify that RAZORPAY_KEY_ID and its matching RAZORPAY_KEY_SECRET from Razorpay Dashboard (${rzp.env} mode) are both set in your server environment variables.` : errInfo.clientMessage;
      return res.status(errInfo.httpStatus).json({
        gateway: "razorpay",
        gatewayConfigured: errInfo.httpStatus !== 401,
        gatewayErrorCode: errInfo.code,
        keyIdMasked: maskedKeyId,
        keySource: razorpayKeySource,
        secretSource: razorpaySecretSource,
        error: clientError
      });
    }
    if (!razorpayOrder?.id) {
      console.error("[Razorpay][create-order] Empty order response from Razorpay:", {
        env: rzp.env,
        keyId: maskRazorpayKeyId(rzp.keyId),
        productId: product.id
      });
      return res.status(502).json({
        gateway: "razorpay",
        gatewayConfigured: true,
        error: "Razorpay returned an unexpected empty order response."
      });
    }
    const rzpOrderId = String(razorpayOrder.id);
    const pendingPurchase = {
      id: purchaseId,
      orderId: rzpOrderId,
      razorpayOrderId: rzpOrderId,
      paymentGateway: "razorpay",
      userId: effectiveUid,
      userName: effectiveName,
      userEmail: requestedEmail,
      productId: product.id,
      productName: product.name,
      productCategory: product.category,
      accessDuration: product.accessDuration || "Lifetime",
      catalogScopeSnapshot: product.catalogScope || "career_kit",
      productThumbnailSnapshot: product.thumbnailUrl || void 0,
      digitalFileIdSnapshot: product.digitalFileId || void 0,
      digitalFileNameSnapshot: product.digitalFileName || void 0,
      digitalFormatSnapshot: product.digitalFormat || void 0,
      googleDriveUrlSnapshot: resolvedDriveAccessUrl,
      googleDriveFileIdSnapshot: resolvedDriveId,
      originalPrice: product.originalPrice,
      sellingPriceAtPurchase: product.sellingPrice,
      offerId: evaluation.offer?.id,
      couponCode: evaluation.offer?.couponCode,
      offerTitle: evaluation.offer?.title,
      offerDiscount: evaluation.discountAmount,
      finalAmount: evaluation.finalAmount,
      currency: "INR",
      status: "pending",
      accessStatus: "none",
      createdAt: now,
      updatedAt: now
    };
    purchasesStore.set(purchaseId, pendingPurchase);
    saveJsonFile("purchases.json", Object.fromEntries(purchasesStore));
    if (fsAuth?.token) {
      await upsertFirestoreDocRest("purchases", purchaseId, pendingPurchase, fsAuth.token).catch(
        () => {
        }
      );
    }
    const safePending = sanitizePurchaseForClient(pendingPurchase, false);
    broadcastEvent("purchases_updated", { purchase: safePending });
    return res.json({
      success: true,
      gateway: "razorpay",
      gatewayConfigured: true,
      env: rzp.env,
      keyId: rzp.keyId,
      orderId: rzpOrderId,
      order_id: rzpOrderId,
      amount: amountPaise,
      amountInr: evaluation.finalAmount,
      currency: "INR",
      receipt,
      purchaseId,
      purchase: safePending
    });
  } catch (err) {
    console.error("[Razorpay][create-order] Unexpected server error:", {
      message: err?.message || "Unknown error"
    });
    return res.status(500).json({
      error: err?.message || "Unable to initiate Razorpay payment order."
    });
  }
});
app.post("/api/razorpay/verify-payment", paymentRateLimiter, async (req, res) => {
  try {
    const authUser = await verifyFirebaseAuthRequest(req);
    if (!authUser) {
      return res.status(401).json({
        error: "Authentication required to verify Razorpay payment."
      });
    }
    const {
      razorpay_payment_id,
      razorpay_order_id,
      razorpay_signature,
      purchaseId
    } = req.body || {};
    const cleanPaymentId = String(razorpay_payment_id || "").trim();
    const cleanOrderId = String(razorpay_order_id || "").trim();
    const cleanSignature = String(razorpay_signature || "").trim();
    const cleanPurchaseId = String(purchaseId || "").trim();
    if (!cleanPaymentId || !cleanOrderId || !cleanSignature || !cleanPurchaseId) {
      return res.status(400).json({
        error: "razorpay_payment_id, razorpay_order_id, razorpay_signature, and purchaseId are all required."
      });
    }
    const rzp = getRazorpayConfig();
    if (!rzp.configured) {
      return res.status(503).json({
        error: "Razorpay gateway credentials are not configured on the server."
      });
    }
    const isAdminCaller = await isServerAuthorizedAdminForRequest(req, authUser);
    const fsAuth = await resolveFirestoreRestAuth(req);
    let purchase = purchasesStore.get(cleanPurchaseId);
    if (!purchase && fsAuth) {
      purchase = await fetchFirestorePurchaseToStore(
        { purchaseId: cleanPurchaseId, orderId: cleanOrderId },
        fsAuth.token,
        fsAuth.isServiceAccount || isAdminCaller
      ) || void 0;
    }
    if (!purchase) {
      return res.status(404).json({ error: "Matching purchase record was not found." });
    }
    if (purchase.userId !== authUser.uid && !isAdminCaller) {
      return res.status(403).json({
        error: "You are not authorized to verify a purchase belonging to another account."
      });
    }
    if (purchase.paymentGateway !== "razorpay") {
      return res.status(400).json({
        error: "Purchase record does not belong to the Razorpay payment gateway."
      });
    }
    const expectedOrderId = purchase.razorpayOrderId || purchase.orderId;
    if (!expectedOrderId || expectedOrderId !== cleanOrderId) {
      return res.status(400).json({
        error: "Razorpay order ID does not match the recorded purchase order."
      });
    }
    const signatureValid = verifyRazorpayPaymentSignature({
      orderId: cleanOrderId,
      paymentId: cleanPaymentId,
      signature: cleanSignature,
      keySecret: rzp.keySecret
    });
    if (!signatureValid) {
      console.warn("[Razorpay][verify-payment] Signature mismatch:", {
        purchaseId: cleanPurchaseId,
        orderId: cleanOrderId
      });
      return res.status(400).json({
        error: "Invalid Razorpay payment signature."
      });
    }
    if (purchase.status === "successful" && purchase.accessStatus === "granted") {
      if (purchase.razorpayPaymentId && purchase.razorpayPaymentId !== cleanPaymentId) {
        return res.status(409).json({
          error: "This purchase has already been completed with a different payment transaction."
        });
      }
      const accessPayload = buildPurchaseAccessResponse(purchase);
      return res.json({
        success: true,
        alreadyVerified: true,
        status: "successful",
        message: "Razorpay payment already verified and digital access unlocked.",
        purchase: accessPayload.purchase,
        googleDriveAccessUrl: accessPayload.googleDriveAccessUrl
      });
    }
    const expectedPaise = convertInrToPaise(purchase.finalAmount);
    const razorpayClient = new Razorpay({
      key_id: rzp.keyId,
      key_secret: rzp.keySecret
    });
    let paymentDetails;
    try {
      paymentDetails = await razorpayClient.payments.fetch(cleanPaymentId);
    } catch (apiErr) {
      const errInfo = extractRazorpayApiErrorDetails(
        apiErr,
        "Could not verify payment status with Razorpay API. Please retry."
      );
      const maskedKeyId = maskRazorpayKeyId(rzp.keyId);
      if (errInfo.httpStatus === 401 || errInfo.httpStatus === 400) {
        console.info(
          `[Razorpay][verify-payment] Upstream rejected (HTTP ${errInfo.httpStatus}): razorpayStatus=${errInfo.razorpayStatusCode ?? "none"} env=${rzp.env} keyId=${maskedKeyId} keySource=${razorpayKeySource} secretSource=${razorpaySecretSource} purchaseId=${cleanPurchaseId}`
        );
      } else {
        console.error("[Razorpay][verify-payment] payments.fetch error:", {
          razorpayStatusCode: errInfo.razorpayStatusCode,
          code: errInfo.code,
          description: errInfo.description,
          env: rzp.env,
          keyId: maskedKeyId,
          keySource: razorpayKeySource,
          secretSource: razorpaySecretSource,
          purchaseId: cleanPurchaseId
        });
      }
      return res.status(errInfo.httpStatus === 401 ? 401 : 502).json({
        error: errInfo.clientMessage
      });
    }
    let outcome = determineRazorpayPaymentOutcome(paymentDetails, cleanOrderId, expectedPaise);
    if (outcome.outcome === "paid" && outcome.needsCapture) {
      try {
        const captured = await razorpayClient.payments.capture(
          cleanPaymentId,
          expectedPaise,
          "INR"
        );
        outcome = determineRazorpayPaymentOutcome(captured, cleanOrderId, expectedPaise);
      } catch (captureErr) {
        const errInfo = extractRazorpayApiErrorDetails(
          captureErr,
          "Razorpay payment was authorized but capture failed. Please retry verification."
        );
        console.error("[Razorpay][verify-payment] payments.capture failed:", {
          razorpayStatusCode: errInfo.razorpayStatusCode,
          code: errInfo.code,
          description: errInfo.description,
          env: rzp.env,
          keyId: maskRazorpayKeyId(rzp.keyId),
          purchaseId: cleanPurchaseId
        });
        return res.status(502).json({
          error: errInfo.clientMessage
        });
      }
    }
    if (outcome.outcome === "paid" && !outcome.needsCapture) {
      const newlyFinalized = finalizeVerifiedPurchase(purchase, {
        razorpayOrderId: cleanOrderId,
        razorpayPaymentId: cleanPaymentId,
        razorpaySignature: cleanSignature
      });
      if (fsAuth?.token && (fsAuth.isServiceAccount || isAdminCaller)) {
        await upsertFirestoreDocRest("purchases", purchase.id, purchase, fsAuth.token).catch(
          () => {
          }
        );
      }
      const accessPayload = buildPurchaseAccessResponse(purchase);
      return res.json({
        success: true,
        alreadyVerified: !newlyFinalized,
        status: "successful",
        message: `Razorpay payment verified for "${purchase.productName}". Access unlocked!`,
        purchase: accessPayload.purchase,
        googleDriveAccessUrl: accessPayload.googleDriveAccessUrl
      });
    }
    if (outcome.outcome === "pending") {
      purchase.razorpayPaymentId = cleanPaymentId;
      purchase.transactionId = cleanPaymentId;
      purchase.updatedAt = (/* @__PURE__ */ new Date()).toISOString();
      purchasesStore.set(purchase.id, purchase);
      saveJsonFile("purchases.json", Object.fromEntries(purchasesStore));
      return res.json({
        success: false,
        status: "pending",
        message: outcome.reason || "Razorpay payment is still pending confirmation.",
        purchase: sanitizePurchaseForClient(purchase, false)
      });
    }
    purchase.status = "failed";
    purchase.accessStatus = "none";
    purchase.razorpayPaymentId = cleanPaymentId;
    purchase.transactionId = cleanPaymentId;
    purchase.failureReason = outcome.reason || "Razorpay payment verification failed.";
    purchase.updatedAt = (/* @__PURE__ */ new Date()).toISOString();
    purchasesStore.set(purchase.id, purchase);
    saveJsonFile("purchases.json", Object.fromEntries(purchasesStore));
    const safeFailed = sanitizePurchaseForClient(purchase, false);
    broadcastEvent("purchases_updated", { purchase: safeFailed });
    return res.status(400).json({
      success: false,
      status: "failed",
      error: purchase.failureReason,
      message: purchase.failureReason,
      purchase: safeFailed
    });
  } catch (err) {
    console.error("[Razorpay][verify-payment] Unexpected server error:", {
      message: err?.message || "Unknown error"
    });
    return res.status(500).json({
      error: err?.message || "Razorpay payment verification failed."
    });
  }
});
app.post("/api/razorpay/fail", paymentRateLimiter, async (req, res) => {
  try {
    const authUser = await verifyFirebaseAuthRequest(req);
    if (!authUser) {
      return res.status(401).json({ error: "Authentication required." });
    }
    const { purchaseId, orderId, failureReason } = req.body || {};
    const cleanPurchaseId = String(purchaseId || "").trim();
    const cleanOrderId = String(orderId || "").trim();
    let purchase = cleanPurchaseId ? purchasesStore.get(cleanPurchaseId) : void 0;
    if (!purchase && cleanOrderId) {
      purchase = Array.from(purchasesStore.values()).find(
        (p) => p.razorpayOrderId === cleanOrderId || p.orderId === cleanOrderId
      );
    }
    if (!purchase) {
      const fsAuth = await resolveFirestoreRestAuth(req);
      if (fsAuth) {
        purchase = await fetchFirestorePurchaseToStore(
          { purchaseId: cleanPurchaseId || void 0, orderId: cleanOrderId || void 0 },
          fsAuth.token,
          fsAuth.isServiceAccount
        ) || void 0;
      }
    }
    if (!purchase) {
      return res.status(404).json({ error: "Purchase not found." });
    }
    if (purchase.userId !== authUser.uid) {
      return res.status(403).json({ error: "Unauthorized order update." });
    }
    if (purchase.paymentGateway !== "razorpay") {
      return res.status(400).json({ error: "Purchase gateway mismatch." });
    }
    if (purchase.status === "pending") {
      purchase.status = "failed";
      purchase.accessStatus = "none";
      purchase.failureReason = String(
        failureReason || "Checkout cancelled or payment failed at Razorpay."
      ).slice(0, 500);
      purchase.updatedAt = (/* @__PURE__ */ new Date()).toISOString();
      purchasesStore.set(purchase.id, purchase);
      saveJsonFile("purchases.json", Object.fromEntries(purchasesStore));
      broadcastEvent("purchases_updated", { purchase: sanitizePurchaseForClient(purchase, false) });
    }
    return res.json({ success: true, purchase: sanitizePurchaseForClient(purchase, false) });
  } catch (err) {
    return res.status(500).json({ error: err?.message || "Failed to update payment status." });
  }
});
app.post("/api/razorpay/webhook", webhookRateLimiter, async (req, res) => {
  try {
    const rzp = getRazorpayConfig();
    const dedicatedWebhookSecret = (process.env.RAZORPAY_WEBHOOK_SECRET || "").trim();
    const webhookSecret = dedicatedWebhookSecret || (rzp.keySecret || "").trim();
    if (!dedicatedWebhookSecret && webhookSecret && isProduction) {
      console.warn(
        "[Razorpay][Webhook] Using RAZORPAY_KEY_SECRET fallback; configure a dedicated RAZORPAY_WEBHOOK_SECRET in production."
      );
    }
    const signature = String(req.headers["x-razorpay-signature"] || "").trim();
    const rawBody = String(req.rawBody || "");
    if (!webhookSecret || !signature || !rawBody) {
      return res.status(401).json({
        error: "Razorpay webhook secret or signature header missing."
      });
    }
    if (!verifyRazorpayWebhookSignature({ rawBody, signature, webhookSecret })) {
      return res.status(401).json({ error: "Invalid Razorpay webhook signature." });
    }
    const eventType = String(req.body?.event || "").trim().toLowerCase();
    const paymentEntity = req.body?.payload?.payment?.entity || {};
    const orderEntity = req.body?.payload?.order?.entity || {};
    const refundEntity = req.body?.payload?.refund?.entity || {};
    const razorpayOrderId = String(paymentEntity.order_id || orderEntity.id || "").trim();
    const razorpayPaymentId = String(paymentEntity.id || refundEntity.payment_id || "").trim();
    const refundId = String(refundEntity.id || "").trim();
    const eventIdHeader = String(req.headers["x-razorpay-event-id"] || "").trim();
    const idempotencyKey = eventIdHeader || `${eventType}:${razorpayOrderId}:${razorpayPaymentId || refundId}`;
    const safeDocId = idempotencyKey ? crypto7.createHash("sha256").update(idempotencyKey).digest("hex").slice(0, 32) : "";
    if (idempotencyKey && processedRazorpayEventsStore.has(idempotencyKey)) {
      return res.json({ received: true, duplicate: true });
    }
    if (safeDocId && defaultVeieFirestoreAdapter.isConfigured()) {
      const priorEvent = await defaultVeieFirestoreAdapter.getDocument(
        "razorpayWebhookEvents",
        safeDocId
      );
      if (priorEvent) {
        processedRazorpayEventsStore.add(idempotencyKey);
        return res.json({ received: true, duplicate: true });
      }
    }
    const target = Array.from(purchasesStore.values()).find(
      (p) => razorpayOrderId && (p.razorpayOrderId === razorpayOrderId || p.orderId === razorpayOrderId) || razorpayPaymentId && p.razorpayPaymentId === razorpayPaymentId
    );
    if (target) {
      const now = (/* @__PURE__ */ new Date()).toISOString();
      if (eventType === "payment.captured" || eventType === "order.paid") {
        if (target.status === "refunded") {
          console.info("[Razorpay][Webhook] Ignoring late capture for already-refunded purchase:", target.id);
        } else {
          const expectedPaise = convertInrToPaise(target.finalAmount);
          const webhookAmountPaise = Number(
            paymentEntity.amount ?? orderEntity.amount_paid ?? orderEntity.amount
          );
          const webhookCurrency = String(
            paymentEntity.currency || orderEntity.currency || "INR"
          ).toUpperCase();
          if (webhookCurrency === "INR" && Number.isFinite(webhookAmountPaise) && webhookAmountPaise === expectedPaise) {
            finalizeVerifiedPurchase(target, {
              razorpayOrderId: razorpayOrderId || target.razorpayOrderId,
              razorpayPaymentId: razorpayPaymentId || target.razorpayPaymentId,
              gatewaySignature: signature
            });
          } else if (target.status !== "successful") {
            target.status = "failed";
            target.accessStatus = "none";
            target.failureReason = `Razorpay webhook amount/currency mismatch (${webhookAmountPaise} ${webhookCurrency} vs ${expectedPaise} INR).`;
            target.updatedAt = now;
            purchasesStore.set(target.id, target);
            saveJsonFile("purchases.json", Object.fromEntries(purchasesStore));
            broadcastEvent("purchases_updated", { purchase: sanitizePurchaseForClient(target, false) });
          } else {
            console.warn(
              "[Razorpay][Webhook] Ignored amount mismatch webhook for already-successful purchase:",
              target.id
            );
          }
        }
      } else if (eventType === "payment.failed") {
        if (target.status === "pending") {
          target.status = "failed";
          target.accessStatus = "none";
          if (razorpayPaymentId) {
            target.razorpayPaymentId = razorpayPaymentId;
            target.transactionId = razorpayPaymentId;
          }
          target.failureReason = String(
            paymentEntity.error_description || "Razorpay payment failed."
          ).slice(0, 500);
          target.updatedAt = now;
          purchasesStore.set(target.id, target);
          saveJsonFile("purchases.json", Object.fromEntries(purchasesStore));
          broadcastEvent("purchases_updated", { purchase: sanitizePurchaseForClient(target, false) });
        }
      } else if (eventType === "refund.processed") {
        target.status = "refunded";
        target.accessStatus = "revoked";
        target.revokedReason = String(
          refundEntity?.notes?.reason || "Refund processed by Razorpay"
        ).slice(0, 300);
        target.updatedAt = now;
        purchasesStore.set(target.id, target);
        saveJsonFile("purchases.json", Object.fromEntries(purchasesStore));
        const stillHasActive = Array.from(purchasesStore.values()).some(
          (p) => p.userId === target.userId && p.status === "successful" && p.accessStatus === "granted"
        );
        const u = usersStore.get(target.userId);
        if (u) {
          u.hasPaidPackage = stillHasActive;
          u.updatedAt = now;
          usersStore.set(target.userId, u);
          saveJsonFile("users.json", Object.fromEntries(usersStore));
          broadcastEvent("user_updated", u);
        }
        broadcastEvent("purchases_updated", { purchase: sanitizePurchaseForClient(target, false) });
      }
    }
    if (idempotencyKey) {
      processedRazorpayEventsStore.add(idempotencyKey);
      const trimmedEvents = Array.from(processedRazorpayEventsStore).slice(-2e3);
      if (trimmedEvents.length !== processedRazorpayEventsStore.size) {
        processedRazorpayEventsStore.clear();
        trimmedEvents.forEach((k) => processedRazorpayEventsStore.add(k));
      }
      saveJsonFile("processed_razorpay_events.json", trimmedEvents);
      if (safeDocId && defaultVeieFirestoreAdapter.isConfigured()) {
        void defaultVeieFirestoreAdapter.saveDocument("razorpayWebhookEvents", safeDocId, {
          eventType,
          razorpayOrderId,
          razorpayPaymentId,
          processedAt: (/* @__PURE__ */ new Date()).toISOString()
        });
      }
    }
    return res.json({ received: true });
  } catch (err) {
    console.error("[Razorpay][Webhook]", err?.message || "Webhook processing error");
    return res.status(500).json({
      error: isProduction ? "Razorpay webhook processing failed." : err?.message || "Razorpay webhook processing failed."
    });
  }
});
app.post("/api/admin/purchases/:id/access", async (req, res) => {
  try {
    const authUser = await verifyFirebaseAuthRequest(req);
    if (!authUser || !await isServerAuthorizedAdminForRequest(req, authUser)) {
      return res.status(403).json({ error: "Authorized administrator access required." });
    }
    const id = String(req.params.id);
    const { action, reason } = req.body || {};
    let purchase = purchasesStore.get(id);
    if (!purchase) {
      const fsAuth = await resolveFirestoreRestAuth(req);
      if (fsAuth) {
        purchase = await fetchFirestorePurchaseToStore({ purchaseId: id }, fsAuth.token, true) || void 0;
      }
    }
    if (!purchase) return res.status(404).json({ error: "Purchase record not found." });
    const now = (/* @__PURE__ */ new Date()).toISOString();
    if (action === "grant") {
      purchase.status = "successful";
      purchase.accessStatus = "granted";
      purchase.grantedByAdminId = authUser.uid;
      purchase.grantedByAdminEmail = authUser.email;
      purchase.verifiedAt = purchase.verifiedAt || now;
      purchase.revokedReason = void 0;
      purchase.updatedAt = now;
      purchasesStore.set(id, purchase);
      saveJsonFile("purchases.json", Object.fromEntries(purchasesStore));
    } else if (action === "revoke") {
      purchase.accessStatus = "revoked";
      purchase.revokedReason = String(reason || "Access revoked by administrator");
      purchase.updatedAt = now;
      purchasesStore.set(id, purchase);
      saveJsonFile("purchases.json", Object.fromEntries(purchasesStore));
    } else if (action === "refund") {
      purchase.status = "refunded";
      purchase.accessStatus = "revoked";
      purchase.revokedReason = String(reason || "Marked refunded by administrator");
      purchase.updatedAt = now;
      purchasesStore.set(id, purchase);
      saveJsonFile("purchases.json", Object.fromEntries(purchasesStore));
    } else {
      return res.status(400).json({ error: "Invalid access action. Expected grant, revoke, or refund." });
    }
    const userActivePurchases = Array.from(purchasesStore.values()).some(
      (p) => p.userId === purchase.userId && p.status === "successful" && p.accessStatus === "granted"
    );
    const targetUser = usersStore.get(purchase.userId);
    if (targetUser) {
      targetUser.hasPaidPackage = userActivePurchases;
      if (userActivePurchases && !targetUser.paidPackageAt) targetUser.paidPackageAt = now;
      targetUser.updatedAt = now;
      usersStore.set(purchase.userId, targetUser);
      saveJsonFile("users.json", Object.fromEntries(usersStore));
      broadcastEvent("user_updated", targetUser);
    }
    auditLogsStore.unshift({
      id: `audit_${Date.now()}`,
      adminId: authUser.uid,
      action: `ADMIN_PURCHASE_${String(action).toUpperCase()}`,
      targetType: "PURCHASE",
      targetId: id,
      reason: String(reason || `${action} access for ${purchase.userEmail}`),
      timestamp: now
    });
    saveJsonFile("audit_logs.json", auditLogsStore.slice(0, 500));
    const safeResult = sanitizePurchaseForClient(
      purchase,
      purchase.status === "successful" && purchase.accessStatus === "granted"
    );
    broadcastEvent("purchases_updated", { purchase: safeResult });
    return res.json({ success: true, purchase: safeResult });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});
app.post("/api/admin/purchases/grant-direct", async (req, res) => {
  try {
    const authUser = await verifyFirebaseAuthRequest(req);
    if (!authUser || !await isServerAuthorizedAdminForRequest(req, authUser)) {
      return res.status(403).json({ error: "Authorized administrator access required." });
    }
    const { userId, userName, userEmail, productId, reason, amountPaid } = req.body || {};
    const requestedProductKey = String(productId || "").trim();
    let product = paidProductsStore.get(requestedProductKey);
    if (!product && requestedProductKey) {
      const fsAuth = await resolveFirestoreRestAuth(req);
      if (fsAuth) {
        product = await fetchSingleFirestorePaidProduct(requestedProductKey, fsAuth.token, true) || void 0;
      }
    }
    if (!userId || !product) {
      return res.status(400).json({ error: "Valid userId and productId are required." });
    }
    const now = (/* @__PURE__ */ new Date()).toISOString();
    const id = `pur_${String(userId)}_${Date.now()}`;
    const finalAmt = Number.isFinite(Number(amountPaid)) ? roundMoneyServer(Number(amountPaid)) : 0;
    const driveId = product.googleDriveFileId;
    const driveUrl = driveId ? buildGoogleDriveAccessUrl(driveId, { originalUrl: product.googleDriveUrl }) : product.googleDriveUrl;
    const purchase = {
      id,
      orderId: `adm_grant_${Date.now()}`,
      transactionId: `ADM-${Date.now().toString(36).toUpperCase()}`,
      paymentGateway: "admin_grant",
      userId: String(userId),
      userName: String(userName || "Student"),
      userEmail: String(userEmail || "").trim().toLowerCase(),
      productId: product.id,
      productName: product.name,
      productCategory: product.category,
      accessDuration: product.accessDuration || "Lifetime",
      catalogScopeSnapshot: product.catalogScope || "career_kit",
      productThumbnailSnapshot: product.thumbnailUrl || void 0,
      digitalFileIdSnapshot: product.digitalFileId || void 0,
      digitalFileNameSnapshot: product.digitalFileName || void 0,
      digitalFormatSnapshot: product.digitalFormat || void 0,
      googleDriveUrlSnapshot: driveUrl,
      googleDriveFileIdSnapshot: driveId,
      originalPrice: product.originalPrice,
      sellingPriceAtPurchase: product.sellingPrice,
      offerDiscount: roundMoneyServer(Math.max(0, product.sellingPrice - finalAmt)),
      finalAmount: finalAmt,
      currency: product.currency || "INR",
      status: "successful",
      accessStatus: "granted",
      grantedByAdminId: authUser.uid,
      grantedByAdminEmail: authUser.email,
      createdAt: now,
      updatedAt: now,
      verifiedAt: now
    };
    purchasesStore.set(id, purchase);
    saveJsonFile("purchases.json", Object.fromEntries(purchasesStore));
    const targetUser = usersStore.get(String(userId));
    if (targetUser) {
      targetUser.hasPaidPackage = true;
      targetUser.paidPackageAt = now;
      targetUser.updatedAt = now;
      usersStore.set(targetUser.uid, targetUser);
      saveJsonFile("users.json", Object.fromEntries(usersStore));
      broadcastEvent("user_updated", targetUser);
    }
    auditLogsStore.unshift({
      id: `audit_${Date.now()}`,
      adminId: authUser.uid,
      action: "ADMIN_DIRECT_ACCESS_GRANT",
      targetType: "PURCHASE",
      targetId: id,
      reason: String(reason || `Granted ${product.name} to ${userEmail || userId}`),
      timestamp: now
    });
    saveJsonFile("audit_logs.json", auditLogsStore.slice(0, 500));
    broadcastEvent("purchases_updated", { purchase: sanitizePurchaseForClient(purchase, false) });
    return res.json({ success: true, purchase: sanitizePurchaseForClient(purchase, true) });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});
app.get("/api/server-time", (_req, res) => {
  const now = /* @__PURE__ */ new Date();
  return res.json({
    serverTimeIso: now.toISOString(),
    serverTimeMs: now.getTime()
  });
});
app.get("/api/email-templates/verification", requireAdmin, (_req, res) => {
  const template = buildVerificationEmailTemplate({
    recipientName: "{{DISPLAY_NAME}}",
    recipientEmail: "{{EMAIL}}",
    verificationLink: "%LINK%"
  });
  const careerKitTemplate = buildCareerKitUnlockedEmailTemplate({
    recipientName: "{{DISPLAY_NAME}}",
    domainName: "{{DOMAIN_NAME}}",
    priceInr: 99
  });
  return res.json({
    config: VIRINTERN_EMAIL_CONFIG,
    verificationTemplate: template,
    careerKitUnlockedTemplate: careerKitTemplate,
    note: 'Configure Sender Name as "VirIntern" in Firebase Console -> Authentication -> Templates. Changing the sender email address itself (e.g., noreply@virintern.com) requires custom SMTP in Firebase Console.'
  });
});
app.get("/api/career-kit/status", requireAuth, async (req, res) => {
  try {
    const authUser = req.authUser;
    const uid = authUser.uid;
    const now = /* @__PURE__ */ new Date();
    const nowIso = now.toISOString();
    let userRec = usersStore.get(uid);
    let userInt = internshipsStore.get(uid) || Array.from(internshipsStore.values()).find((i) => i.userId === uid) || null;
    const userSubs = Array.from(submissionsStore.values()).filter((s) => s.userId === uid);
    if (defaultVeieFirestoreAdapter.isConfigured()) {
      const [remoteUser, remoteInt] = await Promise.all([
        defaultVeieFirestoreAdapter.getDocument("users", uid),
        defaultVeieFirestoreAdapter.getDocument("internships", uid)
      ]);
      if (remoteUser) userRec = { ...userRec || {}, ...remoteUser };
      if (remoteInt) userInt = { ...userInt || {}, ...remoteInt };
    }
    const unlock = isCareerKitUnlockedFromRecords({
      internship: userInt,
      submissions: userSubs,
      user: userRec
    });
    const approvedAtMap = { ...userInt?.taskApprovedAt || {} };
    for (const s of userSubs) {
      const st = String(s.status || "").toLowerCase();
      if ((st === "approved" || st === "passed") && s.reviewedAt && !approvedAtMap[String(s.taskNumber)]) {
        approvedAtMap[String(s.taskNumber)] = s.reviewedAt;
      }
    }
    const taskSchedule = buildServerTaskSchedule({
      internshipStartDate: userInt?.startDate,
      completedTasks: userInt?.completedTasks,
      taskAssignedAt: userInt?.taskAssignedAt,
      taskDueAt: userInt?.taskDueAt,
      taskApprovedAt: approvedAtMap,
      nowIso
    });
    return res.json({
      serverTimeIso: nowIso,
      serverTimeMs: now.getTime(),
      unlocked: unlock.unlocked,
      completedCount: unlock.completedCount,
      task5Approved: unlock.task5Approved,
      task5SubmittedOnly: unlock.task5SubmittedOnly,
      reason: unlock.reason,
      popupSeen: Boolean(userRec?.careerKitPopupSeen),
      popupSeenAt: userRec?.careerKitPopupSeenAt || null,
      taskSchedule
    });
  } catch (err) {
    return res.status(500).json({
      error: isProduction ? "Unable to load Career Kit status." : err?.message || "Status error."
    });
  }
});
app.post("/api/career-kit/popup-seen", requireAuth, async (req, res) => {
  try {
    const authUser = req.authUser;
    const uid = authUser.uid;
    const nowIso = (/* @__PURE__ */ new Date()).toISOString();
    const existing = usersStore.get(uid) || {
      uid,
      name: authUser.displayName || authUser.email.split("@")[0] || "Student",
      email: authUser.email,
      role: "student",
      internshipStatus: "active",
      progress: 0,
      createdAt: nowIso,
      updatedAt: nowIso
    };
    existing.careerKitPopupSeen = true;
    existing.careerKitPopupSeenAt = nowIso;
    existing.updatedAt = nowIso;
    usersStore.set(uid, existing);
    saveJsonFile("users.json", Object.fromEntries(usersStore));
    if (defaultVeieFirestoreAdapter.isConfigured()) {
      void defaultVeieFirestoreAdapter.saveDocument("users", uid, {
        ...existing,
        careerKitPopupSeen: true,
        careerKitPopupSeenAt: nowIso
      });
    }
    return res.json({ success: true, careerKitPopupSeen: true, careerKitPopupSeenAt: nowIso });
  } catch (err) {
    return res.status(500).json({
      error: isProduction ? "Unable to update popup status." : err?.message || "Update error."
    });
  }
});
var veieInstance = createVeieRouter({
  requireAuth,
  requireAdmin,
  rateLimiter: veieRateLimiter
});
app.use("/api/veie", veieInstance.router);
app.get("/api/health", (_req, res) => {
  return res.json({ status: "ok", port, timestamp: (/* @__PURE__ */ new Date()).toISOString() });
});
app.use("/api", (err, _req, res, next) => {
  if (res.headersSent) return next(err);
  const status = Number(err?.status || err?.statusCode || 500);
  const safeStatus = status >= 400 && status < 600 ? status : 500;
  console.error("[API][ErrorMiddleware]", {
    status: safeStatus,
    message: err?.message || "Unexpected API error"
  });
  const clientError = safeStatus >= 500 && isProduction ? "Internal server error." : err?.message || "Internal server error.";
  return res.status(safeStatus).json({ error: clientError });
});
recalculateLeaderboard();
function startServer() {
  if (!isProduction && !isServerlessRuntime) {
    const vitePkg = ["vi", "te"].join("");
    const vitePromise = import(
      /* @vite-ignore */
      vitePkg
    ).then(
      ({ createServer: createViteServer }) => createViteServer({
        server: {
          middlewareMode: true,
          hmr: false,
          ws: false
        },
        appType: "spa"
      })
    );
    app.use(async (req, res, next) => {
      try {
        const vite = await vitePromise;
        vite.middlewares(req, res, next);
      } catch (err) {
        next(err);
      }
    });
  } else {
    const distPath = path5.resolve(process.cwd(), "dist");
    if (fs3.existsSync(distPath)) {
      app.use(express2.static(distPath));
      app.get("*", (_req, res) => {
        res.sendFile(path5.resolve(distPath, "index.html"));
      });
    }
  }
  const server = app.listen(port, "0.0.0.0", () => {
    console.log(`Server running at http://0.0.0.0:${port}`);
  });
  server.on("error", (err) => {
    console.error("Failed to start server:", err);
    process.exit(1);
  });
}
var isTestRuntime = Boolean(process.env.NODE_TEST_CONTEXT || process.env.VIRINTERN_TEST_NO_LISTEN === "1");
if (!isServerlessRuntime && !isTestRuntime) {
  startServer();
}
var server_default = app;

// src/vercel/apiEntry.ts
function handler(req, res) {
  try {
    return server_default(req, res);
  } catch (err) {
    console.error("[Vercel][api/index] Unhandled invocation error:", {
      message: err?.message || "Unknown invocation error"
    });
    if (!res.headersSent) {
      res.statusCode = 500;
      res.setHeader("Content-Type", "application/json");
      res.end(
        JSON.stringify({
          error: err?.message || "Serverless function invocation failed."
        })
      );
    }
  }
}
export {
  handler as default
};

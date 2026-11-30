import { readLocalValue, removeLocalValue, writeLocalValue } from "./storage";

const env = (import.meta as ImportMeta & {
  env: Record<string, string | undefined>;
}).env;

const SUPABASE_URL = (env.VITE_SUPABASE_URL ?? "").replace(/\/$/, "");
const SUPABASE_PUBLISHABLE_KEY = env.VITE_SUPABASE_PUBLISHABLE_KEY ?? env.VITE_SUPABASE_ANON_KEY ?? "";

export const isSupabaseConfigured = Boolean(SUPABASE_URL && SUPABASE_PUBLISHABLE_KEY);
export const SUPABASE_SESSION_KEY = "findit_supabase_session";
let refreshInFlight: Promise<BackendSession | null> | null = null;

export type BackendSession = {
  access_token: string;
  refresh_token: string;
  expires_at: number;
  user: { id: string; email?: string; user_metadata?: { country?: string } };
};

export type ReportInsert = {
  item_type: "lost" | "found";
  title: string;
  category: string;
  campus: string;
  country: string;
  location: string;
  latitude: number | null;
  longitude: number | null;
  description: string;
  image_path: string;
  owner_id: string;
  occurred_at: string;
};

export type BackendItem = ReportInsert & {
  id: string;
  status: string;
  created_at: string;
};

function readStoredSession(): BackendSession | null {
  try {
    const raw = readLocalValue(SUPABASE_SESSION_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as BackendSession;
    return parsed.access_token && parsed.refresh_token && parsed.user?.id ? parsed : null;
  } catch {
    removeLocalValue(SUPABASE_SESSION_KEY);
    return null;
  }
}

function storeSession(payload: Record<string, unknown>): BackendSession {
  const user = payload.user as BackendSession["user"] | undefined;
  const accessToken = payload.access_token;
  const refreshToken = payload.refresh_token;
  if (typeof accessToken !== "string" || typeof refreshToken !== "string" || !user?.id) {
    throw new Error("The authentication service returned an incomplete session.");
  }
  const expiresIn = typeof payload.expires_in === "number" ? payload.expires_in : 3600;
  const expiresAt = typeof payload.expires_at === "number"
    ? payload.expires_at
    : Math.floor(Date.now() / 1000) + expiresIn;
  const session: BackendSession = {
    access_token: accessToken,
    refresh_token: refreshToken,
    expires_at: expiresAt,
    user: { id: user.id, email: user.email, user_metadata: user.user_metadata }
  };
  writeLocalValue(SUPABASE_SESSION_KEY, JSON.stringify(session));
  return session;
}

async function request<T>(
  path: string,
  options: RequestInit = {},
  accessToken?: string
): Promise<T> {
  if (!isSupabaseConfigured) {
    throw new Error("Cloud features are not configured yet. Add the Supabase project URL and publishable key.");
  }
  const headers = new Headers(options.headers);
  headers.set("apikey", SUPABASE_PUBLISHABLE_KEY);
  if (options.body && !(options.body instanceof Blob) && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }

  let activeToken = accessToken;
  if (activeToken) {
    const current = readStoredSession();
    if (current && current.access_token !== activeToken) {
      // A different tab may already have refreshed the rotating refresh token.
      activeToken = current.access_token;
    } else if (current && current.expires_at <= Math.floor(Date.now() / 1000) + 60) {
      activeToken = (await renewSession(current))?.access_token ?? activeToken;
    }
  }

  const send = (token?: string) => {
    const requestHeaders = new Headers(headers);
    if (token) requestHeaders.set("Authorization", `Bearer ${token}`);
    else requestHeaders.delete("Authorization");
    return fetch(`${SUPABASE_URL}${path}`, { ...options, headers: requestHeaders });
  };

  let response = await send(activeToken);
  if (response.status === 401 && activeToken) {
    const current = readStoredSession();
    const renewed = current && current.access_token !== activeToken
      ? current
      : current ? await renewSession(current) : null;
    if (renewed && renewed.access_token !== activeToken) {
      activeToken = renewed.access_token;
      response = await send(activeToken);
    }
  }
  if (!response.ok) {
    const raw = await response.text();
    let message = raw;
    try {
      const parsed = JSON.parse(raw) as { msg?: string; message?: string; error_description?: string; error?: string };
      message = parsed.message ?? parsed.msg ?? parsed.error_description ?? parsed.error ?? raw;
    } catch {
      // Keep the plain-text server response for useful diagnostics.
    }
    throw new Error(message || `Supabase request failed (${response.status}).`);
  }
  if (response.status === 204) return undefined as T;
  const text = await response.text();
  return (text ? JSON.parse(text) : undefined) as T;
}

async function renewSession(current: BackendSession): Promise<BackendSession | null> {
  if (refreshInFlight) return refreshInFlight;
  refreshInFlight = (async () => {
    try {
      const refreshed = await request<Record<string, unknown>>(
        "/auth/v1/token?grant_type=refresh_token",
        {
          method: "POST",
          body: JSON.stringify({ refresh_token: current.refresh_token })
        }
      );
      return storeSession(refreshed);
    } catch {
      const stillCurrent = readStoredSession();
      if (stillCurrent?.refresh_token === current.refresh_token) {
        removeLocalValue(SUPABASE_SESSION_KEY);
      }
      return null;
    }
  })().finally(() => { refreshInFlight = null; });
  return refreshInFlight;
}

export async function getBackendSession(): Promise<BackendSession | null> {
  if (!isSupabaseConfigured) return null;

  // Supabase email confirmation redirects back with tokens in the URL hash.
  const callbackParams = new URLSearchParams(window.location.hash.replace(/^#/, ""));
  const callbackAccess = callbackParams.get("access_token");
  const callbackRefresh = callbackParams.get("refresh_token");
  if (callbackAccess && callbackRefresh) {
    try {
      const user = await request<BackendSession["user"]>("/auth/v1/user", {}, callbackAccess);
      const expiresIn = Number(callbackParams.get("expires_in") ?? "3600");
      const confirmed = storeSession({
        access_token: callbackAccess,
        refresh_token: callbackRefresh,
        expires_in: Number.isFinite(expiresIn) ? expiresIn : 3600,
        user
      });
      window.history.replaceState({}, document.title, window.location.pathname + window.location.search);
      return confirmed;
    } catch {
      removeLocalValue(SUPABASE_SESSION_KEY);
      throw new Error("Email confirmation could not be completed. Please sign in again.");
    }
  }

  const current = readStoredSession();
  if (!current) return null;
  if (current.expires_at > Math.floor(Date.now() / 1000) + 90) return current;

  return renewSession(current);
}

export async function signUpWithPassword(email: string, password: string, country: string): Promise<BackendSession | null> {
  const redirectTo = window.location.origin + window.location.pathname;
  const result = await request<Record<string, unknown>>(
    `/auth/v1/signup?redirect_to=${encodeURIComponent(redirectTo)}`,
    {
      method: "POST",
      body: JSON.stringify({ email, password, data: { country } })
    }
  );
  if (typeof result.access_token === "string") return storeSession(result);
  return null;
}

export async function signInWithPassword(email: string, password: string): Promise<BackendSession> {
  const result = await request<Record<string, unknown>>("/auth/v1/token?grant_type=password", {
    method: "POST",
    body: JSON.stringify({ email, password })
  });
  return storeSession(result);
}

export async function signOutFromBackend(): Promise<void> {
  const session = readStoredSession();
  try {
    if (session) {
      await request<void>("/auth/v1/logout", { method: "POST" }, session.access_token);
    }
  } finally {
    removeLocalValue(SUPABASE_SESSION_KEY);
  }
}

export async function listBackendItems(offset = 0, pageSize = 100): Promise<BackendItem[]> {
  const query = `?select=id,item_type,title,category,campus,country,location,latitude,longitude,description,image_path,status,owner_id,occurred_at,created_at&status=eq.active&order=created_at.desc&limit=${pageSize + 1}&offset=${offset}`;
  return request<BackendItem[]>(`/rest/v1/items${query}`);
}

export function publicItemPhotoUrl(path: string): string {
  const safePath = path.split("/").map(encodeURIComponent).join("/");
  return `${SUPABASE_URL}/storage/v1/object/public/item-photos/${safePath}`;
}

export async function uploadItemPhoto(
  blob: Blob,
  userId: string,
  filename: string,
  accessToken: string
): Promise<string> {
  const extension = blob.type === "image/png" ? "png" : "jpg";
  const safeName = filename.replace(/[^a-zA-Z0-9._-]/g, "_").slice(-80) || `item.${extension}`;
  const path = `${userId}/${crypto.randomUUID()}-${safeName}`;
  await request<void>(
    `/storage/v1/object/item-photos/${path.split("/").map(encodeURIComponent).join("/")}`,
    {
      method: "POST",
      headers: {
        "Content-Type": blob.type || "image/jpeg",
        "x-upsert": "false"
      },
      body: blob
    },
    accessToken
  );
  return path;
}

export async function deleteItemPhoto(path: string, accessToken: string): Promise<void> {
  await request<void>(
    "/storage/v1/object/item-photos",
    {
      method: "DELETE",
      body: JSON.stringify({ prefixes: [path] })
    },
    accessToken
  );
}

export async function createBackendItem(
  item: ReportInsert,
  accessToken: string
): Promise<BackendItem> {
  const rows = await request<BackendItem[]>(
    "/rest/v1/items",
    {
      method: "POST",
      headers: { Prefer: "return=representation" },
      body: JSON.stringify(item)
    },
    accessToken
  );
  if (!rows[0]) throw new Error("The report was uploaded but the database did not return the saved item.");
  return rows[0];
}

export async function resolveBackendItem(
  itemId: string,
  userId: string,
  accessToken: string
): Promise<void> {
  await request<void>(
    `/rest/v1/items?id=eq.${encodeURIComponent(itemId)}&owner_id=eq.${encodeURIComponent(userId)}`,
    {
      method: "PATCH",
      headers: { Prefer: "return=minimal" },
      body: JSON.stringify({ status: "resolved" })
    },
    accessToken
  );
}

export type BackendContactRequest = {
  id: string;
  item_id: string;
  owner_id: string;
  sender_id: string;
  message: string;
  owner_reply: string | null;
  status: "pending" | "accepted" | "declined";
  created_at: string;
};

export async function createContactRequest(
  itemId: string,
  ownerId: string,
  senderId: string,
  message: string,
  accessToken: string
): Promise<BackendContactRequest> {
  const rows = await request<BackendContactRequest[]>(
    "/rest/v1/item_contact_requests",
    {
      method: "POST",
      headers: { Prefer: "return=representation" },
      body: JSON.stringify({
        item_id: itemId,
        owner_id: ownerId,
        sender_id: senderId,
        message
      })
    },
    accessToken
  );
  if (!rows[0]) throw new Error("The contact request could not be saved.");
  return rows[0];
}

export async function listContactRequests(
  userId: string,
  accessToken: string
): Promise<BackendContactRequest[]> {
  const user = encodeURIComponent(userId);
  const query = `?select=id,item_id,owner_id,sender_id,message,owner_reply,status,created_at&or=(sender_id.eq.${user},owner_id.eq.${user})&order=created_at.desc&limit=100`;
  return request<BackendContactRequest[]>(`/rest/v1/item_contact_requests${query}`, {}, accessToken);
}

export async function listSavedReportIds(userId: string, accessToken: string): Promise<string[]> {
  const user = encodeURIComponent(userId);
  const query = `?select=item_id&user_id=eq.${user}&order=created_at.desc&limit=500`;
  const rows = await request<Array<{ item_id: string }>>(
    `/rest/v1/saved_reports${query}`,
    {},
    accessToken
  );
  return rows.map((row) => row.item_id);
}

export async function saveReportForUser(
  userId: string,
  itemId: string,
  accessToken: string
): Promise<void> {
  await request<void>(
    "/rest/v1/saved_reports?on_conflict=user_id%2Citem_id",
    {
      method: "POST",
      headers: { Prefer: "resolution=ignore-duplicates,return=minimal" },
      body: JSON.stringify({ user_id: userId, item_id: itemId })
    },
    accessToken
  );
}

export async function removeSavedReportForUser(
  userId: string,
  itemId: string,
  accessToken: string
): Promise<void> {
  const query = `?user_id=eq.${encodeURIComponent(userId)}&item_id=eq.${encodeURIComponent(itemId)}`;
  await request<void>(`/rest/v1/saved_reports${query}`, { method: "DELETE" }, accessToken);
}

export async function respondToContactRequest(
  requestId: string,
  ownerId: string,
  status: "accepted" | "declined",
  reply: string,
  accessToken: string
): Promise<void> {
  await request<void>(
    `/rest/v1/item_contact_requests?id=eq.${encodeURIComponent(requestId)}&owner_id=eq.${encodeURIComponent(ownerId)}`,
    {
      method: "PATCH",
      headers: { Prefer: "return=minimal" },
      body: JSON.stringify({ status, owner_reply: reply })
    },
    accessToken
  );
}
const env = (import.meta as ImportMeta & {
  env: Record<string, string | undefined>;
}).env;

const SUPABASE_URL = (env.VITE_SUPABASE_URL ?? "").replace(/\/$/, "");
const SUPABASE_PUBLISHABLE_KEY = env.VITE_SUPABASE_PUBLISHABLE_KEY ?? env.VITE_SUPABASE_ANON_KEY ?? "";

export const isSupabaseConfigured = Boolean(SUPABASE_URL && SUPABASE_PUBLISHABLE_KEY);
export const SUPABASE_SESSION_KEY = "findit_supabase_session";
let refreshInFlight: Promise<BackendSession | null> | null = null;

export type BackendSession = {
  access_token: string;
  refresh_token: string;
  expires_at: number;
  user: { id: string; email?: string; user_metadata?: { country?: string } };
};

export type ReportInsert = {
  item_type: "lost" | "found";
  title: string;
  category: string;
  campus: string;
  country: string;
  location: string;
  latitude: number | null;
  longitude: number | null;
  description: string;
  image_path: string;
  owner_id: string;
  occurred_at: string;
};

export type BackendItem = ReportInsert & {
  id: string;
  status: string;
  created_at: string;
};

function readStoredSession(): BackendSession | null {
  try {
    const raw = localStorage.getItem(SUPABASE_SESSION_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as BackendSession;
    return parsed.access_token && parsed.refresh_token && parsed.user?.id ? parsed : null;
  } catch {
    localStorage.removeItem(SUPABASE_SESSION_KEY);
    return null;
  }
}

function storeSession(payload: Record<string, unknown>): BackendSession {
  const user = payload.user as BackendSession["user"] | undefined;
  const accessToken = payload.access_token;
  const refreshToken = payload.refresh_token;
  if (typeof accessToken !== "string" || typeof refreshToken !== "string" || !user?.id) {
    throw new Error("The authentication service returned an incomplete session.");
  }
  const expiresIn = typeof payload.expires_in === "number" ? payload.expires_in : 3600;
  const expiresAt = typeof payload.expires_at === "number"
    ? payload.expires_at
    : Math.floor(Date.now() / 1000) + expiresIn;
  const session: BackendSession = {
    access_token: accessToken,
    refresh_token: refreshToken,
    expires_at: expiresAt,
    user: { id: user.id, email: user.email, user_metadata: user.user_metadata }
  };
  localStorage.setItem(SUPABASE_SESSION_KEY, JSON.stringify(session));
  return session;
}

async function request<T>(
  path: string,
  options: RequestInit = {},
  accessToken?: string
): Promise<T> {
  if (!isSupabaseConfigured) {
    throw new Error("Cloud features are not configured yet. Add the Supabase project URL and publishable key.");
  }
  const headers = new Headers(options.headers);
  headers.set("apikey", SUPABASE_PUBLISHABLE_KEY);
  if (options.body && !(options.body instanceof Blob) && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }

  let activeToken = accessToken;
  if (activeToken) {
    const current = readStoredSession();
    if (current && current.access_token !== activeToken) {
      // A different tab may already have refreshed the rotating refresh token.
      activeToken = current.access_token;
    } else if (current && current.expires_at <= Math.floor(Date.now() / 1000) + 60) {
      activeToken = (await renewSession(current))?.access_token ?? activeToken;
    }
  }

  const send = (token?: string) => {
    const requestHeaders = new Headers(headers);
    if (token) requestHeaders.set("Authorization", `Bearer ${token}`);
    else requestHeaders.delete("Authorization");
    return fetch(`${SUPABASE_URL}${path}`, { ...options, headers: requestHeaders });
  };

  let response = await send(activeToken);
  if (response.status === 401 && activeToken) {
    const current = readStoredSession();
    const renewed = current && current.access_token !== activeToken
      ? current
      : current ? await renewSession(current) : null;
    if (renewed && renewed.access_token !== activeToken) {
      activeToken = renewed.access_token;
      response = await send(activeToken);
    }
  }
  if (!response.ok) {
    const raw = await response.text();
    let message = raw;
    try {
      const parsed = JSON.parse(raw) as { msg?: string; message?: string; error_description?: string; error?: string };
      message = parsed.message ?? parsed.msg ?? parsed.error_description ?? parsed.error ?? raw;
    } catch {
      // Keep the plain-text server response for useful diagnostics.
    }
    throw new Error(message || `Supabase request failed (${response.status}).`);
  }
  if (response.status === 204) return undefined as T;
  const text = await response.text();
  return (text ? JSON.parse(text) : undefined) as T;
}

async function renewSession(current: BackendSession): Promise<BackendSession | null> {
  if (refreshInFlight) return refreshInFlight;
  refreshInFlight = (async () => {
    try {
      const refreshed = await request<Record<string, unknown>>(
        "/auth/v1/token?grant_type=refresh_token",
        {
          method: "POST",
          body: JSON.stringify({ refresh_token: current.refresh_token })
        }
      );
      return storeSession(refreshed);
    } catch {
      const stillCurrent = readStoredSession();
      if (stillCurrent?.refresh_token === current.refresh_token) {
        localStorage.removeItem(SUPABASE_SESSION_KEY);
      }
      return null;
    }
  })().finally(() => { refreshInFlight = null; });
  return refreshInFlight;
}

export async function getBackendSession(): Promise<BackendSession | null> {
  if (!isSupabaseConfigured) return null;

  // Supabase email confirmation redirects back with tokens in the URL hash.
  const callbackParams = new URLSearchParams(window.location.hash.replace(/^#/, ""));
  const callbackAccess = callbackParams.get("access_token");
  const callbackRefresh = callbackParams.get("refresh_token");
  if (callbackAccess && callbackRefresh) {
    try {
      const user = await request<BackendSession["user"]>("/auth/v1/user", {}, callbackAccess);
      const expiresIn = Number(callbackParams.get("expires_in") ?? "3600");
      const confirmed = storeSession({
        access_token: callbackAccess,
        refresh_token: callbackRefresh,
        expires_in: Number.isFinite(expiresIn) ? expiresIn : 3600,
        user
      });
      window.history.replaceState({}, document.title, window.location.pathname + window.location.search);
      return confirmed;
    } catch {
      localStorage.removeItem(SUPABASE_SESSION_KEY);
      throw new Error("Email confirmation could not be completed. Please sign in again.");
    }
  }

  const current = readStoredSession();
  if (!current) return null;
  if (current.expires_at > Math.floor(Date.now() / 1000) + 90) return current;

  return renewSession(current);
}

export async function signUpWithPassword(email: string, password: string, country: string): Promise<BackendSession | null> {
  const redirectTo = window.location.origin + window.location.pathname;
  const result = await request<Record<string, unknown>>(
    `/auth/v1/signup?redirect_to=${encodeURIComponent(redirectTo)}`,
    {
      method: "POST",
      body: JSON.stringify({ email, password, data: { country } })
    }
  );
  if (typeof result.access_token === "string") return storeSession(result);
  return null;
}

export async function signInWithPassword(email: string, password: string): Promise<BackendSession> {
  const result = await request<Record<string, unknown>>("/auth/v1/token?grant_type=password", {
    method: "POST",
    body: JSON.stringify({ email, password })
  });
  return storeSession(result);
}

export async function signOutFromBackend(): Promise<void> {
  const session = readStoredSession();
  try {
    if (session) {
      await request<void>("/auth/v1/logout", { method: "POST" }, session.access_token);
    }
  } finally {
    localStorage.removeItem(SUPABASE_SESSION_KEY);
  }
}

export async function listBackendItems(offset = 0, pageSize = 100): Promise<BackendItem[]> {
  const query = `?select=id,item_type,title,category,campus,country,location,latitude,longitude,description,image_path,status,owner_id,occurred_at,created_at&status=eq.active&order=created_at.desc&limit=${pageSize + 1}&offset=${offset}`;
  return request<BackendItem[]>(`/rest/v1/items${query}`);
}

export function publicItemPhotoUrl(path: string): string {
  const safePath = path.split("/").map(encodeURIComponent).join("/");
  return `${SUPABASE_URL}/storage/v1/object/public/item-photos/${safePath}`;
}

export async function uploadItemPhoto(
  blob: Blob,
  userId: string,
  filename: string,
  accessToken: string
): Promise<string> {
  const extension = blob.type === "image/png" ? "png" : "jpg";
  const safeName = filename.replace(/[^a-zA-Z0-9._-]/g, "_").slice(-80) || `item.${extension}`;
  const path = `${userId}/${crypto.randomUUID()}-${safeName}`;
  await request<void>(
    `/storage/v1/object/item-photos/${path.split("/").map(encodeURIComponent).join("/")}`,
    {
      method: "POST",
      headers: {
        "Content-Type": blob.type || "image/jpeg",
        "x-upsert": "false"
      },
      body: blob
    },
    accessToken
  );
  return path;
}

export async function deleteItemPhoto(path: string, accessToken: string): Promise<void> {
  await request<void>(
    "/storage/v1/object/item-photos",
    {
      method: "DELETE",
      body: JSON.stringify({ prefixes: [path] })
    },
    accessToken
  );
}

export async function createBackendItem(
  item: ReportInsert,
  accessToken: string
): Promise<BackendItem> {
  const rows = await request<BackendItem[]>(
    "/rest/v1/items",
    {
      method: "POST",
      headers: { Prefer: "return=representation" },
      body: JSON.stringify(item)
    },
    accessToken
  );
  if (!rows[0]) throw new Error("The report was uploaded but the database did not return the saved item.");
  return rows[0];
}

export async function resolveBackendItem(
  itemId: string,
  userId: string,
  accessToken: string
): Promise<void> {
  await request<void>(
    `/rest/v1/items?id=eq.${encodeURIComponent(itemId)}&owner_id=eq.${encodeURIComponent(userId)}`,
    {
      method: "PATCH",
      headers: { Prefer: "return=minimal" },
      body: JSON.stringify({ status: "resolved" })
    },
    accessToken
  );
}

export type BackendContactRequest = {
  id: string;
  item_id: string;
  owner_id: string;
  sender_id: string;
  message: string;
  owner_reply: string | null;
  status: "pending" | "accepted" | "declined";
  created_at: string;
};

export async function createContactRequest(
  itemId: string,
  ownerId: string,
  senderId: string,
  message: string,
  accessToken: string
): Promise<BackendContactRequest> {
  const rows = await request<BackendContactRequest[]>(
    "/rest/v1/item_contact_requests",
    {
      method: "POST",
      headers: { Prefer: "return=representation" },
      body: JSON.stringify({
        item_id: itemId,
        owner_id: ownerId,
        sender_id: senderId,
        message
      })
    },
    accessToken
  );
  if (!rows[0]) throw new Error("The contact request could not be saved.");
  return rows[0];
}

export async function listContactRequests(
  userId: string,
  accessToken: string
): Promise<BackendContactRequest[]> {
  const user = encodeURIComponent(userId);
  const query = `?select=id,item_id,owner_id,sender_id,message,owner_reply,status,created_at&or=(sender_id.eq.${user},owner_id.eq.${user})&order=created_at.desc&limit=100`;
  return request<BackendContactRequest[]>(`/rest/v1/item_contact_requests${query}`, {}, accessToken);
}

export async function listSavedReportIds(userId: string, accessToken: string): Promise<string[]> {
  const user = encodeURIComponent(userId);
  const query = `?select=item_id&user_id=eq.${user}&order=created_at.desc&limit=500`;
  const rows = await request<Array<{ item_id: string }>>(
    `/rest/v1/saved_reports${query}`,
    {},
    accessToken
  );
  return rows.map((row) => row.item_id);
}

export async function saveReportForUser(
  userId: string,
  itemId: string,
  accessToken: string
): Promise<void> {
  await request<void>(
    "/rest/v1/saved_reports?on_conflict=user_id%2Citem_id",
    {
      method: "POST",
      headers: { Prefer: "resolution=ignore-duplicates,return=minimal" },
      body: JSON.stringify({ user_id: userId, item_id: itemId })
    },
    accessToken
  );
}

export async function removeSavedReportForUser(
  userId: string,
  itemId: string,
  accessToken: string
): Promise<void> {
  const query = `?user_id=eq.${encodeURIComponent(userId)}&item_id=eq.${encodeURIComponent(itemId)}`;
  await request<void>(`/rest/v1/saved_reports${query}`, { method: "DELETE" }, accessToken);
}

export async function respondToContactRequest(
  requestId: string,
  ownerId: string,
  status: "accepted" | "declined",
  reply: string,
  accessToken: string
): Promise<void> {
  await request<void>(
    `/rest/v1/item_contact_requests?id=eq.${encodeURIComponent(requestId)}&owner_id=eq.${encodeURIComponent(ownerId)}`,
    {
      method: "PATCH",
      headers: { Prefer: "return=minimal" },
      body: JSON.stringify({ status, owner_reply: reply })
    },
    accessToken
  );
}

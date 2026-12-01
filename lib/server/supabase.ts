const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

export function hasSupabaseConfig() { return Boolean(supabaseUrl && serviceKey); }

export async function db<T>(path: string, init: RequestInit = {}): Promise<T> {
  if (!supabaseUrl || !serviceKey) throw new Error("Supabase no está configurado.");
  const response = await fetch(`${supabaseUrl}/rest/v1/${path}`, {
    ...init,
    headers: { apikey: serviceKey, Authorization: `Bearer ${serviceKey}`, "Content-Type": "application/json", ...(init.headers ?? {}) },
    cache: "no-store",
  });
  const body = await response.text();
  if (!response.ok) throw new Error(`Error de base de datos (${response.status}): ${body.slice(0, 300)}`);
  return (body ? JSON.parse(body) : null) as T;
}

export async function rpc<T>(name: string, params: object): Promise<T> {
  return db<T>(`rpc/${name}`, { method: "POST", body: JSON.stringify(params) });
}

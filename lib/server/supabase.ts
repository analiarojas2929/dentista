const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
const secretKey = process.env.SUPABASE_SECRET_KEY;
const legacyServiceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
const serviceKey = secretKey || legacyServiceKey;

export function hasSupabaseConfig() { return Boolean(supabaseUrl && serviceKey); }

export async function db<T>(path: string, init: RequestInit = {}): Promise<T> {
  if (!supabaseUrl || !serviceKey) throw new Error("Supabase no está configurado.");
  const headers: Record<string, string> = {
    apikey: serviceKey,
    "Content-Type": "application/json",
    ...(init.headers as Record<string, string> | undefined),
  };
  // Legacy service_role keys are JWTs; new sb_secret keys must stay in the apikey header.
  if (!secretKey && !serviceKey.startsWith("sb_secret_")) headers.Authorization = `Bearer ${serviceKey}`;
  const response = await fetch(`${supabaseUrl}/rest/v1/${path}`, {
    ...init,
    headers,
    cache: "no-store",
  });
  const body = await response.text();
  if (!response.ok) throw new Error(`Error de base de datos (${response.status}): ${body.slice(0, 300)}`);
  return (body ? JSON.parse(body) : null) as T;
}

export async function rpc<T>(name: string, params: object): Promise<T> {
  return db<T>(`rpc/${name}`, { method: "POST", body: JSON.stringify(params) });
}

import { createClient } from "@supabase/supabase-js";
import { createActiveVehicleValuation } from "../lib/activeVehicleValuation.js";

const adminPassword = process.env.ADMIN_PORTAL_PASSWORD;
const supabaseUrl = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL;
const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
const supabase = supabaseUrl && serviceRoleKey ? createClient(supabaseUrl, serviceRoleKey) : null;

function json(statusCode, body) {
  return { statusCode, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) };
}

function bearerToken(event) {
  const authorization = event.headers.authorization || event.headers.Authorization || "";
  return authorization.startsWith("Bearer ") ? authorization.slice(7).trim() : "";
}

export async function handler(event) {
  if (event.httpMethod !== "POST") return json(405, { error: "Method not allowed." });
  if (!supabase) return json(503, { error: "Active vehicle valuation is not configured yet." });

  let body;
  try {
    body = JSON.parse(event.body || "{}");
  } catch {
    return json(400, { error: "The request was not valid." });
  }
  const vehicleId = String(body.vehicleId || "").trim();
  if (!vehicleId) return json(400, { error: "Choose a vehicle to value." });

  const isAdmin = Boolean(adminPassword && event.headers["x-admin-token"] === adminPassword);
  let userId = "";
  if (!isAdmin) {
    const token = bearerToken(event);
    const { data, error } = token ? await supabase.auth.getUser(token) : { data: null, error: true };
    userId = data?.user?.id || "";
    if (error || !userId) return json(401, { error: "Sign in before refreshing a vehicle value." });
    const { data: ownedVehicle } = await supabase.from("vehicles").select("id").eq("id", vehicleId).eq("user_id", userId).is("archived_at", null).maybeSingle();
    if (!ownedVehicle) return json(404, { error: "That vehicle is not available in your Garage." });
  }

  try {
    const valuation = await createActiveVehicleValuation({ supabase, vehicleId, requestedBy: isAdmin ? "administrator" : "member" });
    return json(200, { valuation });
  } catch (error) {
    console.error("Active vehicle valuation error.", error);
    return json(error.statusCode || 500, { error: error.message || "The active vehicle valuation could not be completed." });
  }
}

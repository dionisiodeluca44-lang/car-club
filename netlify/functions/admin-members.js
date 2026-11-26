import { createClient } from "@supabase/supabase-js";
import { normalizeVehicleAdminProfile } from "../../shared/vehicleAdminProfile.js";

const adminPassword = process.env.ADMIN_PORTAL_PASSWORD;
const supabaseUrl = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL;
const supabaseServiceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
const supabase = supabaseUrl && supabaseServiceRoleKey ? createClient(supabaseUrl, supabaseServiceRoleKey) : null;
const profileFields = "id, email, full_name, phone, addresses, plan, collector_access_override, extra_vehicle_slots, vehicle_allowance, concierge_24_7, fleet_management, custom_membership_price_cents, custom_membership_cadence, included_services, subscription_status, created_at";

function json(statusCode, body) {
  return { statusCode, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) };
}

function authorized(event) {
  const headerToken = event.headers["x-admin-token"];
  return adminPassword && headerToken && headerToken === adminPassword;
}

function clean(value, maximum = 500) {
  return String(value || "").trim().slice(0, maximum);
}

function cleanEmail(value) {
  return clean(value, 254).toLowerCase();
}

function validEmail(value) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
}

function effectivePlan(profile) {
  if (profile?.collector_access_override) return "Collector";
  if (["Silver", "Club Drive", "Gold"].includes(profile?.plan)) return "Essential";
  if (profile?.plan === "Platinum") return "Premium";
  return profile?.plan || "Essential";
}

function storedPlan(value) {
  const plan = clean(value, 40);
  return ["Essential", "Premium", "Collector"].includes(plan) ? plan : "Essential";
}

function subscriptionStatus(value) {
  const status = clean(value, 40).toLowerCase();
  const allowed = ["pending", "active", "trialing", "inactive", "past_due", "unpaid", "canceled", "paused", "incomplete", "incomplete_expired"];
  return allowed.includes(status) ? status : "inactive";
}

function normalizeAddresses(value) {
  return (Array.isArray(value) ? value : []).slice(0, 10).map((entry, index) => ({
    label: clean(entry?.label || (index === 0 ? "Primary" : `Address ${index + 1}`), 60),
    address: clean(entry?.address || entry, 500),
  })).filter((entry) => entry.address);
}

function normalizedVin(value) {
  return String(value || "").toUpperCase().replace(/[^A-HJ-NPR-Z0-9]/g, "").slice(0, 17);
}

function vehicleLabel(vehicle) {
  return [vehicle?.year, vehicle?.make, vehicle?.model, vehicle?.trim].filter(Boolean).join(" ") || "Vehicle pending";
}

async function loadMember(memberId) {
  const { data, error } = await supabase.from("profiles").select(profileFields).eq("id", memberId).single();
  return error ? null : data;
}

async function audit({ action, entityId, entityType, nextValue, previousValue }) {
  const { error } = await supabase.from("crm_audit_logs").insert({
    actor_type: "administrator",
    action,
    entity_type: entityType,
    entity_id: entityId,
    previous_value: previousValue || null,
    new_value: nextValue || null,
  });
  if (error) console.error("Could not write client management audit log", error);
}

async function memberWithVehicleCount(profile) {
  const current = await supabase.from("vehicles").select("id", { count: "exact", head: true }).eq("user_id", profile.id).is("archived_at", null);
  if (!current.error) return { ...profile, plan: effectivePlan(profile), vehicle_count: current.count || 0 };
  const fallback = await supabase.from("vehicles").select("id", { count: "exact", head: true }).eq("user_id", profile.id);
  if (fallback.error) throw fallback.error;
  return { ...profile, plan: effectivePlan(profile), vehicle_count: fallback.count || 0 };
}

async function updateGarageCapacity(payload) {
  const memberId = clean(payload.memberId, 80);
  const extraVehicleSlots = Number(payload.extraVehicleSlots);
  if (!memberId || !Number.isInteger(extraVehicleSlots) || extraVehicleSlots < 0 || extraVehicleSlots > 100) {
    return json(400, { error: "Choose a member and enter between 0 and 100 extra vehicle spots." });
  }
  const existing = await loadMember(memberId);
  if (!existing) return json(404, { error: "Could not find that member." });
  if (effectivePlan(existing) !== "Collector") return json(409, { error: "Extra Garage spots can only be added to a Collector account." });
  const { data, error } = await supabase.from("profiles").update({ extra_vehicle_slots: extraVehicleSlots, updated_at: new Date().toISOString() }).eq("id", memberId).select(profileFields).single();
  if (error) return json(500, { error: "Could not update Garage capacity." });
  try {
    return json(200, { member: await memberWithVehicleCount(data) });
  } catch {
    return json(200, { member: { ...data, plan: effectivePlan(data) } });
  }
}

async function updateMember(payload) {
  const memberId = clean(payload.memberId, 80);
  const email = cleanEmail(payload.email);
  const fullName = clean(payload.fullName, 160);
  if (!memberId || !fullName || !validEmail(email)) return json(400, { error: "Enter the member's name and a valid email address." });
  const existing = await loadMember(memberId);
  if (!existing) return json(404, { error: "Could not find that member." });
  const plan = storedPlan(payload.plan);
  const update = {
    email,
    full_name: fullName,
    phone: clean(payload.phone, 60) || null,
    addresses: normalizeAddresses(payload.addresses),
    plan,
    collector_access_override: plan === "Collector",
    vehicle_allowance: plan === "Collector" ? Math.max(2, Number(existing.vehicle_allowance) || 2) : 1,
    concierge_24_7: plan !== "Essential",
    fleet_management: plan === "Collector" ? Boolean(existing.fleet_management) : false,
    subscription_status: subscriptionStatus(payload.subscriptionStatus),
    updated_at: new Date().toISOString(),
  };
  const { data, error } = await supabase.from("profiles").update(update).eq("id", memberId).select(profileFields).single();
  if (error) {
    console.error("Could not update member", error);
    return json(error.code === "23505" ? 409 : 500, { error: error.code === "23505" ? "That email address is already assigned to another member." : "Could not update the member account." });
  }
  const authUpdate = { user_metadata: { full_name: fullName, phone: update.phone } };
  if (email !== existing.email) {
    authUpdate.email = email;
    authUpdate.email_confirm = true;
  }
  const { error: authError } = await supabase.auth.admin.updateUserById(memberId, authUpdate);
  if (authError) {
    console.error("Profile saved but Auth metadata could not be synchronized", authError);
    await supabase.from("profiles").update({
      email: existing.email,
      full_name: existing.full_name,
      phone: existing.phone,
      addresses: existing.addresses,
      plan: existing.plan,
      collector_access_override: existing.collector_access_override,
      vehicle_allowance: existing.vehicle_allowance,
      concierge_24_7: existing.concierge_24_7,
      fleet_management: existing.fleet_management,
      subscription_status: existing.subscription_status,
      updated_at: new Date().toISOString(),
    }).eq("id", memberId);
    return json(500, { error: "The login could not be synchronized, so the account changes were not retained." });
  }
  await audit({ action: "admin_update_member", entityId: memberId, entityType: "profile", previousValue: existing, nextValue: data });
  return json(200, { member: await memberWithVehicleCount(data), authSynced: true });
}

async function createMember(payload) {
  const email = cleanEmail(payload.email);
  const fullName = clean(payload.fullName, 160);
  const password = clean(payload.temporaryPassword, 200);
  if (!fullName || !validEmail(email)) return json(400, { error: "Enter the client's name and a valid email address." });
  if (password.length < 8) return json(400, { error: "The temporary password must contain at least 8 characters." });
  const { data: authData, error: authError } = await supabase.auth.admin.createUser({
    email,
    password,
    email_confirm: true,
    user_metadata: { full_name: fullName, phone: clean(payload.phone, 60) || null },
  });
  if (authError || !authData.user) {
    console.error("Could not create member Auth account", authError);
    return json(authError?.status === 422 ? 409 : 500, { error: authError?.message?.includes("already") ? "An account already exists for that email address." : "Could not create the client login." });
  }
  const plan = storedPlan(payload.plan);
  const profile = {
    id: authData.user.id,
    email,
    full_name: fullName,
    phone: clean(payload.phone, 60) || null,
    addresses: normalizeAddresses(payload.addresses),
    plan,
    collector_access_override: plan === "Collector",
    vehicle_allowance: plan === "Collector" ? 2 : 1,
    concierge_24_7: plan !== "Essential",
    fleet_management: plan === "Collector",
    subscription_status: subscriptionStatus(payload.subscriptionStatus),
    updated_at: new Date().toISOString(),
  };
  const { data, error } = await supabase.from("profiles").upsert(profile, { onConflict: "id" }).select(profileFields).single();
  if (error) {
    console.error("Could not create member profile", error);
    await supabase.auth.admin.deleteUser(authData.user.id).catch(() => {});
    return json(500, { error: "The login was created, but the member profile could not be saved. No account was retained." });
  }
  await audit({ action: "admin_create_member", entityId: data.id, entityType: "profile", nextValue: { ...data, temporaryPasswordSet: true } });
  return json(201, { member: await memberWithVehicleCount(data) });
}

async function addVehicle(payload) {
  const memberId = clean(payload.memberId, 80);
  const member = await loadMember(memberId);
  if (!member) return json(404, { error: "Choose a valid client before adding a vehicle." });
  const year = Number(payload.year);
  const make = clean(payload.make, 100);
  const model = clean(payload.model, 120);
  const vin = normalizedVin(payload.vin);
  if (!Number.isInteger(year) || year < 1886 || year > new Date().getFullYear() + 2 || !make || !model) return json(400, { error: "Enter a valid year, make, and model." });
  if (vin && vin.length !== 17) return json(400, { error: "A VIN must contain exactly 17 valid characters, or be left blank." });
  const mileage = payload.mileage === "" || payload.mileage == null ? null : Number(payload.mileage);
  if (mileage != null && (!Number.isInteger(mileage) || mileage < 0 || mileage > 2000000)) return json(400, { error: "Enter a valid odometer reading between 0 and 2,000,000." });
  const insert = {
    user_id: memberId,
    year,
    make,
    model,
    vin: vin || null,
    trim: clean(payload.trim, 120) || null,
    engine: clean(payload.engine, 160) || null,
    transmission: clean(payload.transmission, 120) || null,
    drivetrain: clean(payload.drivetrain, 80) || null,
    fuel_type: clean(payload.fuelType, 80) || null,
    horsepower: clean(payload.horsepower, 40) || null,
    mileage,
    mileage_unit: clean(payload.mileageUnit, 10) === "mi" ? "mi" : "km",
    usage: clean(payload.usage, 80) || null,
    ownership_status: clean(payload.ownershipStatus, 40) || "owned",
    status: "Active",
    last_mileage_update: mileage != null ? new Date().toISOString() : null,
    maintenance_recalculation_required: true,
    maintenance_recalculation_requested_at: new Date().toISOString(),
    outreach_recalculation_required: true,
    outreach_recalculation_requested_at: new Date().toISOString(),
  };
  const { data, error } = await supabase.from("vehicles").insert(insert).select("*").single();
  if (error) {
    console.error("Could not add vehicle", error);
    return json(error.code === "23505" ? 409 : 500, { error: error.code === "23505" ? "That VIN is already assigned to another vehicle." : "Could not add the vehicle to this client." });
  }
  const adminProfile = normalizeVehicleAdminProfile(payload.adminProfile);
  const { data: savedAdminProfile, error: adminProfileError } = await supabase.from("vehicle_admin_profiles").upsert({
    vehicle_id: data.id,
    user_id: memberId,
    profile: adminProfile,
    profile_version: 1,
    updated_at: new Date().toISOString(),
  }, { onConflict: "vehicle_id" }).select("profile").single();
  if (adminProfileError) {
    console.error("Could not save confidential vehicle service profile", adminProfileError);
    await supabase.from("vehicles").delete().eq("id", data.id).eq("user_id", memberId);
    const migrationMissing = ["42P01", "PGRST205"].includes(adminProfileError.code);
    return json(migrationMissing ? 503 : 500, {
      error: migrationMissing
        ? "Run the admin vehicle service profile SQL migration before adding vehicles from Client Management."
        : "The confidential service profile could not be saved, so no vehicle was added.",
    });
  }
  if (mileage != null) {
    const { error: mileageError } = await supabase.from("vehicle_mileage_readings").insert({
      vehicle_id: data.id,
      user_id: memberId,
      odometer_value: mileage,
      unit: insert.mileage_unit,
      source: "administrator",
      verification_status: "verified",
      note: "Initial odometer entered while adding vehicle",
      recorded_at: new Date().toISOString(),
    });
    if (mileageError) console.error("Vehicle added but initial mileage history could not be created", mileageError);
  }
  await audit({ action: "admin_add_vehicle", entityId: data.id, entityType: "vehicle", nextValue: { ...data, admin_profile: savedAdminProfile?.profile || adminProfile } });
  return json(201, { vehicle: { ...data, admin_profile: savedAdminProfile?.profile || adminProfile, customer: member, label: vehicleLabel(data) } });
}

async function createBooking(payload) {
  const memberId = clean(payload.memberId, 80);
  const member = await loadMember(memberId);
  if (!member) return json(404, { error: "Choose a valid client before creating an appointment." });
  const serviceType = clean(payload.serviceType, 160);
  const preferredDate = clean(payload.preferredDate, 10);
  const parsedDate = new Date(`${preferredDate}T12:00:00Z`);
  if (!serviceType || !/^\d{4}-\d{2}-\d{2}$/.test(preferredDate) || Number.isNaN(parsedDate.getTime()) || parsedDate.toISOString().slice(0, 10) !== preferredDate) return json(400, { error: "Choose a valid service and appointment date." });
  let vehicle = null;
  const vehicleId = clean(payload.vehicleId, 80);
  if (vehicleId) {
    const result = await supabase.from("vehicles").select("id, user_id, year, make, model, trim").eq("id", vehicleId).eq("user_id", memberId).single();
    if (result.error || !result.data) return json(409, { error: "That vehicle does not belong to the selected client." });
    vehicle = result.data;
  }
  const quotedDollars = payload.quotedTotal === "" || payload.quotedTotal == null ? null : Number(payload.quotedTotal);
  if (quotedDollars != null && (!Number.isFinite(quotedDollars) || quotedDollars < 0)) return json(400, { error: "Enter a valid service total, or leave it blank." });
  const mode = ["deposit", "full", "custom", "free"].includes(payload.paymentMode) ? payload.paymentMode : "custom";
  const status = ["Requested", "In Review", "Approved", "Booked", "Paid / Confirmed"].includes(payload.status) ? payload.status : "Booked";
  const preferredTime = clean(payload.preferredTime, 8) || null;
  let duplicateQuery = supabase.from("service_requests").select("id").eq("user_id", memberId).eq("service_type", serviceType).eq("preferred_date", preferredDate).neq("status", "Cancelled").limit(1);
  duplicateQuery = vehicle?.id ? duplicateQuery.eq("vehicle_id", vehicle.id) : duplicateQuery.is("vehicle_id", null);
  duplicateQuery = preferredTime ? duplicateQuery.eq("preferred_time", preferredTime) : duplicateQuery.is("preferred_time", null);
  const { data: duplicate, error: duplicateError } = await duplicateQuery.maybeSingle();
  if (duplicateError) console.error("Could not check for duplicate admin booking", duplicateError);
  if (duplicate) return json(409, { error: "An active appointment for this client, vehicle, service, date, and time already exists." });
  const { data, error } = await supabase.from("service_requests").insert({
    user_id: memberId,
    vehicle_id: vehicle?.id || null,
    vehicle_label: vehicleLabel(vehicle),
    service_type: serviceType,
    preferred_date: preferredDate,
    preferred_time: preferredTime,
    notes: clean(payload.notes, 4000) || null,
    status,
    quoted_total_cents: quotedDollars == null ? 0 : Math.round(quotedDollars * 100),
    payment_mode: mode,
    payment_status: mode === "free" ? "paid" : "unpaid",
    updated_at: new Date().toISOString(),
  }).select("*").single();
  if (error) {
    console.error("Could not create admin appointment", error);
    return json(500, { error: "Could not create the appointment." });
  }
  await audit({ action: "admin_create_booking", entityId: data.id, entityType: "service_request", nextValue: data });
  return json(201, { request: data });
}

async function archiveVehicle(payload) {
  const memberId = clean(payload.memberId, 80);
  const vehicleId = clean(payload.vehicleId, 80);
  if (!memberId || !vehicleId) return json(400, { error: "Choose a client vehicle to archive." });
  const { data: existing } = await supabase.from("vehicles").select("*").eq("id", vehicleId).eq("user_id", memberId).maybeSingle();
  const { data, error } = await supabase.from("vehicles").update({ archived_at: new Date().toISOString(), status: "Archived", updated_at: new Date().toISOString() }).eq("id", vehicleId).eq("user_id", memberId).select("*").single();
  if (error || !data) return json(404, { error: "Could not find or archive that vehicle." });
  await audit({ action: "admin_archive_vehicle", entityId: vehicleId, entityType: "vehicle", previousValue: existing, nextValue: data });
  return json(200, { vehicleId });
}

async function setTemporaryPassword(payload) {
  const memberId = clean(payload.memberId, 80);
  const temporaryPassword = clean(payload.temporaryPassword, 200);
  if (!memberId || temporaryPassword.length < 8) return json(400, { error: "Enter a temporary password containing at least 8 characters." });
  const member = await loadMember(memberId);
  if (!member) return json(404, { error: "Could not find that member." });
  const { error } = await supabase.auth.admin.updateUserById(memberId, { password: temporaryPassword });
  if (error) {
    console.error("Could not set temporary member password", error);
    return json(500, { error: "Could not update the member's password." });
  }
  await audit({ action: "admin_set_temporary_password", entityId: memberId, entityType: "profile", nextValue: { passwordUpdated: true } });
  return json(200, { memberId });
}

export async function handler(event) {
  if (!authorized(event)) return json(401, { error: "Unauthorized" });
  if (!supabase) return json(503, { error: "Admin backend is not configured" });
  if (event.httpMethod === "GET") {
    const { data, error } = await supabase.from("profiles").select(profileFields).order("created_at", { ascending: false });
    if (error) return json(500, { error: "Could not load client accounts. Make sure the Garage capacity migration has been run." });
    try {
      return json(200, { members: await Promise.all((data || []).map(memberWithVehicleCount)) });
    } catch (countError) {
      console.error("Could not count member vehicles", countError);
      return json(500, { error: "Could not count member vehicles." });
    }
  }
  const payload = JSON.parse(event.body || "{}");
  const action = clean(payload.action, 80);
  if (event.httpMethod === "PATCH") {
    if (action === "update-member") return updateMember(payload);
    if (action === "archive-vehicle") return archiveVehicle(payload);
    if (action === "set-temporary-password") return setTemporaryPassword(payload);
    return updateGarageCapacity(payload);
  }
  if (event.httpMethod === "POST") {
    if (action === "create-member") return createMember(payload);
    if (action === "add-vehicle") return addVehicle(payload);
    if (action === "create-booking") return createBooking(payload);
    return json(400, { error: "Choose a valid client management action." });
  }
  return json(405, { error: "Method not allowed" });
}

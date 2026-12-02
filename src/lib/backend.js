import { createClient } from "@supabase/supabase-js";
import { normalizeMileageUnit, normalizeOdometer, toKilometres } from "../../shared/vehicleIntelligence.js";
import {
  parseVehicleDocumentMetadata,
  serializeVehicleDocumentMetadata,
  stripVehicleDocumentMetadata,
} from "../../shared/vehicleDocuments.js";

const supabaseUrl = import.meta.env.VITE_SUPABASE_URL;
const supabaseAnonKey = import.meta.env.VITE_SUPABASE_ANON_KEY || import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY;
const productionSiteUrl = import.meta.env.VITE_PUBLIC_SITE_URL || "https://wgconcierge.com";

export const isBackendConfigured = Boolean(supabaseUrl && supabaseAnonKey);

export const supabase = isBackendConfigured ? createClient(supabaseUrl, supabaseAnonKey) : null;

const defaultNotifications = {
  bookingUpdates: true,
  benefitUpdates: true,
  feedActivity: true,
  mileageReminders: true,
  offers: true,
  recommendationUpdates: true,
  serviceReminders: true,
};

function ensureList(value) {
  if (Array.isArray(value)) return value;
  return value ? [value] : [];
}

function effectiveMemberPlan(profile, user) {
  if (profile?.collector_access_override) return "Collector";
  const plan = profile?.plan || user?.user_metadata?.plan || "Essential";
  if (["Silver", "Club Drive", "Gold"].includes(plan)) return "Essential";
  if (plan === "Platinum") return "Premium";
  return plan;
}

function friendlyAuthError(error, fallback = "Could not complete authentication.") {
  if (!error) return fallback;
  if (error.name === "AuthRetryableFetchError") {
    return "Supabase could not create the account right now. Try a real email address, then check Supabase Auth URL and email settings if it keeps happening.";
  }
  if (typeof error.message === "string" && error.message && error.message !== "{}") return error.message;
  if (typeof error.error_description === "string" && error.error_description) return error.error_description;
  if (typeof error.error === "string" && error.error && error.error !== "{}") return error.error;
  return fallback;
}

function getAuthRedirectUrl() {
  if (typeof window === "undefined") return productionSiteUrl;

  const origin = window.location.origin;
  const isLocalDev = import.meta.env.DEV && /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(origin);
  const isNativeAppOrigin = /^(capacitor|ionic):\/\/localhost$/i.test(origin) || /^https?:\/\/localhost(:\d+)?$/i.test(origin);

  if (isLocalDev) return origin;
  if (!origin || origin === "null" || isNativeAppOrigin) return productionSiteUrl;
  return origin;
}

function getPasswordRecoveryRedirectUrl() {
  return `${getAuthRedirectUrl()}/?password=recovery`;
}

export async function getCurrentMember() {
  if (!supabase) return null;

  const { data, error } = await supabase.auth.getSession();
  if (error || !data.session?.user) return null;

  const user = data.session.user;
  const { data: profile, error: profileError } = await supabase.from("profiles").select("*").eq("id", user.id).maybeSingle();
  if (profileError) throw profileError;

  return {
    id: user.id,
    createdAt: profile?.created_at || user.created_at || "",
    name: profile?.full_name || user.user_metadata?.full_name || user.email,
    email: user.email,
    plan: effectiveMemberPlan(profile, user),
    collectorAccessOverride: Boolean(profile?.collector_access_override),
    extraVehicleSlots: Math.max(0, Number(profile?.extra_vehicle_slots) || 0),
    subscriptionStatus: profile?.subscription_status || user.user_metadata?.subscription_status || "pending",
    subscriptionCancelAtPeriodEnd: Boolean(profile?.subscription_cancel_at_period_end),
    subscriptionActivatedAt: profile?.subscription_activated_at || "",
    subscriptionStatusUpdatedAt: profile?.subscription_status_updated_at || "",
    stripeSubscriptionCreatedAt: profile?.stripe_subscription_created_at || "",
    stripeCustomerId: profile?.stripe_customer_id || "",
    stripeSubscriptionId: profile?.stripe_subscription_id || "",
    username: profile?.username || user.user_metadata?.username || "",
    avatarUrl: profile?.avatar_url || user.user_metadata?.avatar_url || "",
    phone: profile?.phone || user.user_metadata?.phone || "",
    addresses: profile?.addresses?.length ? profile.addresses : user.user_metadata?.addresses || [],
    notifications: profile?.notifications || defaultNotifications,
  };
}

export async function createAccount({ addresses = [], email, name, password, phone, plan, username }) {
  if (!addresses.some((entry) => String(entry?.address || entry || "").trim())) {
    throw new Error("Enter the primary address where your vehicle is normally kept.");
  }

  if (!supabase) {
    return { addresses, avatarUrl: "", email, name, phone, plan, subscriptionStatus: "active", username, notifications: defaultNotifications };
  }

  const { data, error } = await supabase.auth.signUp({
    email,
    password,
    options: {
      emailRedirectTo: getAuthRedirectUrl(),
      data: {
        full_name: name,
        username,
        phone,
        plan,
        addresses,
      },
    },
  });

  if (error) throw new Error(friendlyAuthError(error, "Account could not be created."));
  if (!data.user) throw new Error("Account could not be created.");

  if (!data.session) {
    return {
      id: data.user.id,
      addresses,
      email,
      name,
      phone,
      plan,
      subscriptionStatus: "pending",
      pendingConfirmation: true,
      username,
    };
  }

  await upsertProfile({
    id: data.user.id,
    email,
    name,
    plan,
    username,
    avatarUrl: "",
    phone,
    addresses,
    notifications: defaultNotifications,
  });

  return {
    id: data.user.id,
    email,
    name,
    phone,
    plan,
    subscriptionStatus: "pending",
    username,
    avatarUrl: "",
    addresses,
    notifications: defaultNotifications,
  };
}

export async function resendConfirmationEmail(email) {
  if (!supabase) return;
  const { error } = await supabase.auth.resend({
    type: "signup",
    email,
    options: {
      emailRedirectTo: getAuthRedirectUrl(),
    },
  });

  if (error) throw new Error(friendlyAuthError(error, "Could not resend the confirmation email."));
}

export async function requestPasswordReset(email) {
  if (!supabase) {
    throw new Error("Password recovery requires the Supabase backend.");
  }

  const { error } = await supabase.auth.resetPasswordForEmail(email, {
    redirectTo: getPasswordRecoveryRedirectUrl(),
  });

  if (error) throw new Error(friendlyAuthError(error, "Could not send the password reset email."));
}

export async function signIn({ email, password }) {
  if (!supabase) {
    return { avatarUrl: "", email, name: email.split("@")[0] || "Member", phone: "", plan: "Essential", subscriptionStatus: "active", username: "", notifications: defaultNotifications };
  }

  const { data, error } = await supabase.auth.signInWithPassword({ email, password });
  if (error) throw new Error(friendlyAuthError(error, "Could not sign in."));
  if (!data.user) throw new Error("Could not sign in.");

  const { data: profile, error: profileError } = await supabase.from("profiles").select("*").eq("id", data.user.id).maybeSingle();
  if (profileError) throw profileError;

  return {
    id: data.user.id,
    createdAt: profile?.created_at || data.user.created_at || "",
    name: profile?.full_name || data.user.user_metadata?.full_name || data.user.email,
    email: data.user.email,
    plan: effectiveMemberPlan(profile, data.user),
    collectorAccessOverride: Boolean(profile?.collector_access_override),
    extraVehicleSlots: Math.max(0, Number(profile?.extra_vehicle_slots) || 0),
    subscriptionStatus: profile?.subscription_status || data.user.user_metadata?.subscription_status || "pending",
    subscriptionCancelAtPeriodEnd: Boolean(profile?.subscription_cancel_at_period_end),
    subscriptionActivatedAt: profile?.subscription_activated_at || "",
    subscriptionStatusUpdatedAt: profile?.subscription_status_updated_at || "",
    stripeSubscriptionCreatedAt: profile?.stripe_subscription_created_at || "",
    stripeCustomerId: profile?.stripe_customer_id || "",
    stripeSubscriptionId: profile?.stripe_subscription_id || "",
    username: profile?.username || data.user.user_metadata?.username || "",
    avatarUrl: profile?.avatar_url || data.user.user_metadata?.avatar_url || "",
    phone: profile?.phone || data.user.user_metadata?.phone || "",
    addresses: profile?.addresses?.length ? profile.addresses : data.user.user_metadata?.addresses || [],
    notifications: profile?.notifications || defaultNotifications,
  };
}

export async function signOut() {
  if (!supabase) return;
  await supabase.auth.signOut();
}

export async function getCurrentAccessToken() {
  if (!supabase) return "";

  const { data, error } = await supabase.auth.getSession();
  if (error) return "";
  return data.session?.access_token || "";
}

export async function deleteMemberAccount() {
  if (!supabase) return;

  const accessToken = await getCurrentAccessToken();
  if (!accessToken) {
    throw new Error("Your sign-in expired. Sign in again before deleting your account.");
  }

  const response = await fetch(`${productionSiteUrl}/.netlify/functions/delete-account`, {
    method: "POST",
    headers: {
      "Authorization": `Bearer ${accessToken}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ confirmation: "DELETE" }),
  });
  const responseText = await response.text();
  let payload = {};
  try {
    payload = responseText ? JSON.parse(responseText) : {};
  } catch {
    payload = { error: responseText };
  }

  if (!response.ok) {
    throw new Error(payload.error || "Could not delete your account. Please try again.");
  }
}

export async function upsertProfile({ addresses, avatarUrl, email, id, name, notifications, phone, plan, username }) {
  if (!supabase || !id) return;

  const payload = {
    full_name: name,
    username: username || null,
    avatar_url: avatarUrl || null,
    phone: phone || null,
    addresses: addresses || [],
    notifications: notifications || defaultNotifications,
    updated_at: new Date().toISOString(),
  };

  const { error } = await supabase.from("profiles").update(payload).eq("id", id);

  if (error) throw error;
}

export async function updateMemberProfile({ addresses = [], avatarUrl, email, id, name, notifications, phone, plan, username }) {
  let savedAvatarUrl = avatarUrl || "";

  if (String(savedAvatarUrl).startsWith("data:")) {
    try {
      savedAvatarUrl = await uploadStorageImage("vehicle-photos", `${id}/profile`, savedAvatarUrl);
    } catch (error) {
      throw new Error(`Could not upload profile picture: ${error.message}`);
    }
  }

  const { error: metadataError } = await supabase.auth.updateUser({
    data: {
      addresses,
      full_name: name,
      phone,
      username,
    },
  });
  if (metadataError) throw metadataError;

  await upsertProfile({ addresses, avatarUrl: savedAvatarUrl, email, id, name, notifications, phone, plan, username });
  return {
    id,
    addresses,
    avatarUrl: savedAvatarUrl,
    email,
    name,
    notifications: notifications || defaultNotifications,
    phone: phone || "",
    plan,
    username: username || "",
  };
}

export async function updateMemberPassword(password) {
  if (!supabase || !password) return;

  const { error } = await supabase.auth.updateUser({ password });
  if (error) throw error;
}

export async function loadVehicles(userId) {
  if (!supabase || !userId) return [];

  const { data, error } = await supabase
    .from("vehicles")
    .select("*")
    .eq("user_id", userId)
    .is("archived_at", null)
    .order("created_at", { ascending: false });

  if (error) throw error;
  return Promise.all(data.map(fromVehicleRowWithDocument));
}

export async function loadVehicleValuations(userId) {
  if (!supabase || !userId) return [];

  const { data, error } = await supabase
    .from("vehicle_valuation_history")
    .select("*")
    .eq("user_id", userId)
    .order("observed_at", { ascending: true });

  if (error) {
    // Keep the Garage usable until the valuation-history migration is installed.
    if (error.code === "42P01" || error.code === "PGRST205") return [];
    console.warn("Could not load vehicle valuation history.", error);
    return [];
  }

  return (data || []).map(fromVehicleValuationRow);
}

export async function createVehicleValuation(userId, vehicleId, valuation) {
  if (!supabase || !userId || !vehicleId) return valuation;

  const valueCents = valuation.valueCents ?? currencyValueToCents(valuation.value);
  if (!Number.isFinite(valueCents) || valueCents <= 0) {
    throw new Error("Enter a valid Canadian-dollar vehicle value.");
  }

  const { data, error } = await supabase
    .from("vehicle_valuation_history")
    .insert({
      vehicle_id: vehicleId,
      user_id: userId,
      value_cents: Math.round(valueCents),
      low_value_cents: positiveCents(valuation.lowValueCents),
      high_value_cents: positiveCents(valuation.highValueCents),
      currency: "CAD",
      source: valuation.source || "Member update",
      source_type: valuation.sourceType || "manual",
      note: valuation.note || "",
      observed_at: valuation.observedAt || new Date().toISOString(),
    })
    .select("*")
    .single();

  if (error) {
    if (error.code === "42P01" || error.code === "PGRST205") {
      throw new Error("Run the vehicle valuation history SQL migration in Supabase first.");
    }
    throw new Error(`Could not save vehicle value: ${error.message}`);
  }

  return fromVehicleValuationRow(data);
}

export async function createVehicle(userId, vehicle) {
  if (!supabase || !userId) return vehicle;

  const windowStickerPath = vehicle.windowStickerData
    ? await uploadVehicleDocument(userId, vehicle.windowStickerData, vehicle.windowStickerName, vehicle.windowStickerType, "window-stickers", "window sticker")
    : "";
  const buildSheetPath = vehicle.buildSheetData
    ? await uploadVehicleDocument(userId, vehicle.buildSheetData, vehicle.buildSheetName, vehicle.buildSheetType, "build-sheets", "factory build sheet")
    : "";
  const imageUrls = await safeUploadVehicleImages(userId, vehicle.images?.length ? vehicle.images : [vehicle.image]);
  const fallbackImages = ensureImageList(vehicle.images?.length ? vehicle.images : [vehicle.image]).map(reusableImageUrl).filter(Boolean);
  const images = imageUrls.length ? imageUrls : fallbackImages;
  const payload = toVehicleRow(userId, {
    ...vehicle,
    image: images[0] || reusableImageUrl(vehicle.image),
    images,
    windowStickerPath,
    buildSheetPath,
  });

  const { data, error } = await supabase.from("vehicles").insert(payload).select("*").single();
  if (error) throw new Error(`Could not save vehicle: ${error.message}`);

  const initialOdometer = normalizeOdometer(vehicle.mileage);
  if (initialOdometer !== null) {
    const { error: mileageError } = await supabase.from("vehicle_mileage_readings").insert({
      vehicle_id: data.id,
      user_id: userId,
      odometer_value: initialOdometer,
      unit: normalizeMileageUnit(vehicle.mileageUnit),
      recorded_at: new Date().toISOString(),
      source: "customer",
      submitted_by: userId,
      verification_status: "self_reported",
      note: "Initial Garage odometer reading.",
    });
    if (mileageError && !["42P01", "PGRST205"].includes(mileageError.code)) {
      console.warn("Vehicle saved, but its initial mileage history could not be recorded.", mileageError);
    }
  }

  const valueCents = currencyValueToCents(vehicle.marketValue);
  if (valueCents > 0) {
    try {
      await createVehicleValuation(userId, data.id, {
        source: vehicle.marketValueSource || "Garage starting value",
        sourceType: vehicle.marketValueSourceType || "estimated",
        valueCents,
      });
    } catch (valuationError) {
      console.warn("Vehicle saved, but its starting valuation snapshot could not be recorded.", valuationError);
    }
  }

  return fromVehicleRowWithDocument(data);
}

export async function updateVehicleRecord(vehicleId, updates) {
  if (!supabase || !vehicleId) return updates;

  const { data: authData } = await supabase.auth.getUser();
  const userId = authData?.user?.id || "";
  if (!userId) throw new Error("You must be signed in to update this vehicle.");
  const windowStickerPath = updates.windowStickerData
    ? await uploadVehicleDocument(userId, updates.windowStickerData, updates.windowStickerName, updates.windowStickerType, "window-stickers", "window sticker")
    : undefined;
  const buildSheetPath = updates.buildSheetData
    ? await uploadVehicleDocument(userId, updates.buildSheetData, updates.buildSheetName, updates.buildSheetType, "build-sheets", "factory build sheet")
    : undefined;
  const effectiveBuildSheetPath = buildSheetPath ?? updates.buildSheetPath;
  const updateImages = updates.images?.length ? updates.images : updates.image ? [updates.image] : [];
  const imageUrls = await safeUploadVehicleImages(userId || "vehicle-updates", updateImages);
  const fallbackImages = ensureImageList(updateImages).map(reusableImageUrl).filter(Boolean);
  const images = imageUrls.length ? imageUrls : fallbackImages;
  const payload = toVehicleUpdateRow({
    ...updates,
    image: images[0] || reusableImageUrl(updates.image),
    images: images.length ? images : updates.images,
    windowStickerPath,
    buildSheetPath: effectiveBuildSheetPath,
  });

  const { data, error } = await supabase
    .from("vehicles")
    .update(payload)
    .eq("id", vehicleId)
    .eq("user_id", userId)
    .select("*")
    .single();
  if (error) throw new Error(`Could not update vehicle: ${error.message}`);

  const valueCents = currencyValueToCents(updates.marketValue);
  if (updates.marketValue !== undefined && valueCents > 0) {
    try {
      await createVehicleValuation(data.user_id, vehicleId, {
        highValueCents: updates.highValueCents,
        lowValueCents: updates.lowValueCents,
        note: updates.marketValueNote,
        observedAt: updates.marketValueObservedAt,
        source: updates.marketValueSource || "Member update",
        sourceType: updates.marketValueSourceType || "manual",
        valueCents,
      });
    } catch (valuationError) {
      console.warn("Vehicle details saved, but the valuation snapshot could not be recorded.", valuationError);
      if (updates.marketValueSource || updates.marketValueObservedAt) throw valuationError;
    }
  }

  return fromVehicleRowWithDocument(data);
}

export async function deleteVehicleRecord(vehicleId) {
  if (!supabase || !vehicleId) return;

  const { data: authData } = await supabase.auth.getUser();
  const userId = authData?.user?.id || "";
  if (!userId) throw new Error("You must be signed in to remove this vehicle.");

  const { error } = await supabase
    .from("vehicles")
    .update({ archived_at: new Date().toISOString(), updated_at: new Date().toISOString() })
    .eq("id", vehicleId)
    .eq("user_id", userId);
  if (error) throw new Error(`Could not archive vehicle: ${error.message}`);
}

export async function loadVehicleMileageReadings(vehicleId) {
  if (!supabase || !vehicleId) return [];

  const { data, error } = await supabase
    .from("vehicle_mileage_readings")
    .select("*")
    .eq("vehicle_id", vehicleId)
    .order("recorded_at", { ascending: false });

  if (error) {
    if (["42P01", "PGRST205"].includes(error.code)) return [];
    throw new Error(`Could not load mileage history: ${error.message}`);
  }
  return (data || []).map(fromMileageReadingRow);
}

export async function createVehicleMileageReading(vehicleId, reading) {
  if (!vehicleId) throw new Error("Choose a vehicle before recording mileage.");
  const odometerValue = normalizeOdometer(reading.odometerValue);
  if (odometerValue === null) {
    throw new Error("Enter a valid odometer reading.");
  }
  const recordedAt = reading.recordedAt || new Date().toISOString();
  if (Number.isNaN(new Date(recordedAt).getTime()) || new Date(recordedAt).getTime() > Date.now() + (24 * 60 * 60 * 1000)) {
    throw new Error("Mileage cannot be recorded with a future date.");
  }
  if (!supabase) {
    return {
      id: crypto.randomUUID(),
      vehicleId,
      odometerValue,
      unit: normalizeMileageUnit(reading.unit),
      recordedAt,
      source: "customer",
      verificationStatus: "self_reported",
      note: reading.note || "",
    };
  }

  const { data: authData, error: authError } = await supabase.auth.getUser();
  if (authError || !authData?.user?.id) throw new Error("Sign in before recording mileage.");
  const { data: latestReading, error: latestError } = await supabase
    .from("vehicle_mileage_readings")
    .select("odometer_value, unit, recorded_at")
    .eq("vehicle_id", vehicleId)
    .order("recorded_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (latestError && !["42P01", "PGRST205"].includes(latestError.code)) {
    throw new Error(`Could not validate this mileage reading: ${latestError.message}`);
  }
  const isCurrentOrNewer = !latestReading || new Date(recordedAt).getTime() >= new Date(latestReading.recorded_at).getTime();
  const latestKm = latestReading ? toKilometres(latestReading.odometer_value, latestReading.unit) : null;
  const incomingKm = toKilometres(odometerValue, reading.unit);
  if (latestReading && isCurrentOrNewer && incomingKm < latestKm) {
    throw new Error("A lower current odometer must be recorded as an audited correction by an administrator.");
  }
  const { data, error } = await supabase
    .from("vehicle_mileage_readings")
    .insert({
      vehicle_id: vehicleId,
      user_id: authData.user.id,
      odometer_value: odometerValue,
      unit: normalizeMileageUnit(reading.unit),
      recorded_at: recordedAt,
      source: "customer",
      submitted_by: authData.user.id,
      verification_status: "self_reported",
      note: String(reading.note || "").trim() || null,
    })
    .select("*")
    .single();

  if (error) {
    if (["42P01", "PGRST205"].includes(error.code)) {
      throw new Error("Run the Vehicle Intelligence Phase 1 migration in Supabase first.");
    }
    throw new Error(`Could not record mileage: ${error.message}`);
  }
  const savedReading = fromMileageReadingRow(data);
  try {
    const accessToken = await getCurrentAccessToken();
    const response = await fetch(`${productionSiteUrl}/.netlify/functions/member-maintenance-recalculate`, {
      method: "POST",
      headers: { Authorization: `Bearer ${accessToken}`, "Content-Type": "application/json" },
      body: JSON.stringify({ vehicleId }),
    });
    return { ...savedReading, maintenanceRecalculated: response.ok };
  } catch {
    return { ...savedReading, maintenanceRecalculated: false };
  }
}

export async function loadVehicleServiceHistory(vehicleId) {
  if (!supabase || !vehicleId) return [];

  const { data, error } = await supabase
    .from("vehicle_service_history")
    .select("*")
    .eq("vehicle_id", vehicleId)
    .order("service_date", { ascending: false });

  if (error) {
    if (["42P01", "PGRST205"].includes(error.code)) return [];
    throw new Error(`Could not load service history: ${error.message}`);
  }
  return (data || []).map(fromVehicleServiceHistoryRow);
}

export async function createVehicleServiceHistory(vehicleId, service) {
  if (!vehicleId) throw new Error("Choose a vehicle before adding a service record.");
  const serviceType = String(service.serviceType || "").trim();
  const serviceDate = String(service.serviceDate || "").trim();
  if (!serviceType || !/^\d{4}-\d{2}-\d{2}$/.test(serviceDate)) {
    throw new Error("Enter the service performed and its date.");
  }
  if (serviceDate > new Date().toISOString().slice(0, 10)) {
    throw new Error("Completed service history cannot use a future date.");
  }
  const hasServiceMileage = Boolean(String(service.serviceMileage || "").trim());
  const serviceMileage = hasServiceMileage
    ? normalizeOdometer(service.serviceMileage)
    : null;
  if (hasServiceMileage && serviceMileage === null) {
    throw new Error("Enter a valid service mileage.");
  }
  if (!supabase) {
    return {
      id: crypto.randomUUID(), vehicleId, serviceType, serviceDate, serviceMileage,
      mileageUnit: normalizeMileageUnit(service.mileageUnit),
      provider: service.provider || "", description: service.description || "",
      verificationStatus: "member_reported",
    };
  }

  const { data: authData, error: authError } = await supabase.auth.getUser();
  if (authError || !authData?.user?.id) throw new Error("Sign in before adding service history.");
  const { data, error } = await supabase
    .from("vehicle_service_history")
    .insert({
      vehicle_id: vehicleId,
      user_id: authData.user.id,
      service_type: serviceType,
      service_date: serviceDate,
      service_mileage: serviceMileage,
      mileage_unit: normalizeMileageUnit(service.mileageUnit),
      provider: String(service.provider || "").trim() || null,
      service_description: String(service.description || "").trim() || null,
      verification_status: "member_reported",
    })
    .select("*")
    .single();

  if (error) {
    if (["42P01", "PGRST205"].includes(error.code)) {
      throw new Error("Run the Vehicle Intelligence Phase 1 migration in Supabase first.");
    }
    throw new Error(`Could not save service history: ${error.message}`);
  }
  return fromVehicleServiceHistoryRow(data);
}

export async function loadServiceRequests(userId) {
  if (!supabase || !userId) return [];

  const { data, error } = await supabase
    .from("service_requests")
    .select("*")
    .eq("user_id", userId)
    .neq("status", "Archived")
    .order("created_at", { ascending: false });

  if (error) throw error;
  return data.map(fromRequestRow);
}

export async function loadServiceDocuments(userId) {
  if (!supabase || !userId) return [];

  const { data, error } = await supabase
    .from("service_documents")
    .select("*")
    .eq("user_id", userId)
    .order("created_at", { ascending: false });

  if (error) {
    if (error.code === "42P01" || error.code === "PGRST205") return [];
    throw new Error(`Could not load documented services: ${error.message}`);
  }

  return (data || []).map(fromServiceDocumentRow);
}

export async function createServiceDocumentDownloadUrl(document) {
  if (!supabase || !document?.storagePath) return "";

  const { data, error } = await supabase.storage
    .from("vehicle-documents")
    .createSignedUrl(document.storagePath, 60 * 5, { download: document.fileName || true });

  if (error) throw new Error(`Could not prepare ${document.fileName || "the document"} for download.`);
  return data?.signedUrl || "";
}

export async function askVehicleAssistant(vehicleId, question) {
  if (!vehicleId) throw new Error("Choose a vehicle before asking a question.");
  const prompt = String(question || "").trim();
  if (!prompt) throw new Error("Enter a question about your vehicle.");
  const accessToken = await getCurrentAccessToken();
  if (!accessToken) throw new Error("Sign in before using Ask AI.");

  const response = await fetch(`${productionSiteUrl}/.netlify/functions/vehicle-assistant`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${accessToken}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ vehicleId, question: prompt.slice(0, 800) }),
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(payload.error || "The vehicle assistant could not answer right now.");
  }
  return payload;
}

export async function refreshActiveVehicleValuation(vehicleId) {
  if (!vehicleId) throw new Error("Choose a vehicle before refreshing its value.");
  const accessToken = await getCurrentAccessToken();
  if (!accessToken) throw new Error("Sign in before refreshing a vehicle value.");

  const response = await fetch(`${productionSiteUrl}/.netlify/functions/active-vehicle-valuation`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${accessToken}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ vehicleId }),
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(payload.error || "The active vehicle valuation could not be completed right now.");
  }
  return payload.valuation;
}

export async function uploadServiceDocumentToSignedUrl(upload, file) {
  if (!supabase || !upload?.path || !upload?.token || !file) {
    throw new Error("The secure upload could not be prepared.");
  }

  const { error } = await supabase.storage
    .from("vehicle-documents")
    .uploadToSignedUrl(upload.path, upload.token, file, {
      contentType: file.type || "application/octet-stream",
      upsert: false,
    });

  if (error) throw new Error(`Could not upload ${file.name}: ${error.message}`);
}

export async function createServiceRequest(userId, request) {
  if (!supabase || !userId) return request;

  const { data, error } = await supabase
    .from("service_requests")
    .insert({
      user_id: userId,
      vehicle_id: request.vehicleId || null,
      vehicle_label: request.vehicle,
      service_type: request.service,
      preferred_date: request.date || null,
      preferred_time: request.time || null,
      notes: request.notes || "",
      status: "Requested",
    })
    .select("*")
    .single();

  if (error) throw error;
  return fromRequestRow(data);
}

export async function updateServiceRequestRecord(requestId, updates) {
  if (!supabase || !requestId) return { id: requestId, ...updates };

  const payload = {};
  if (updates.date !== undefined) payload.preferred_date = updates.date || null;
  if (updates.time !== undefined) payload.preferred_time = updates.time || null;
  if (updates.notes !== undefined) payload.notes = updates.notes || "";
  if (updates.status !== undefined) payload.status = updates.status || "Requested";
  if (updates.cancelledAt !== undefined) payload.cancelled_at = updates.cancelledAt || null;
  if (updates.cancellationReason !== undefined) payload.cancellation_reason = updates.cancellationReason || null;
  payload.updated_at = new Date().toISOString();

  const { data, error } = await supabase
    .from("service_requests")
    .update(payload)
    .eq("id", requestId)
    .select("*")
    .single();

  if (error) throw new Error(`Could not update service request: ${error.message}`);
  return fromRequestRow(data);
}

export async function loadFeedPosts() {
  if (!supabase) return [];

  let { data, error } = await supabase
    .from("feed_posts")
    .select("*, feed_reactions(user_id, emoji), feed_comments(id, user_id, author_name, body, created_at)")
    .order("created_at", { ascending: false })
    .limit(100);

  if (error) {
    const reactionsFallback = await supabase
      .from("feed_posts")
      .select("*, feed_reactions(user_id, emoji)")
      .order("created_at", { ascending: false })
      .limit(100);
    data = reactionsFallback.data;
    error = reactionsFallback.error;
  }

  if (error) {
    const postsFallback = await supabase
      .from("feed_posts")
      .select("*")
      .order("created_at", { ascending: false })
      .limit(100);
    data = postsFallback.data;
    error = postsFallback.error;
  }

  if (error) {
    console.warn("Could not load member feed posts.", error);
    return [];
  }

  return data.map(fromFeedPostRow);
}

export async function loadServicePricing() {
  if (!supabase) return {};

  const { data, error } = await supabase
    .from("service_pricing")
    .select("service_label, payment_mode, amount_cents, note, updated_at");

  if (error) {
    console.warn("Could not load service pricing.", error);
    return {};
  }

  return (data || []).reduce((pricing, row) => {
    pricing[row.service_label] = {
      amountCents: row.amount_cents,
      note: row.note || "",
      paymentMode: row.payment_mode,
      serviceLabel: row.service_label,
      updatedAt: row.updated_at,
    };
    return pricing;
  }, {});
}

export async function loadMembershipPricing() {
  if (!supabase) return {};

  const { data, error } = await supabase
    .from("membership_pricing")
    .select("plan_name, amount_cents, cadence, note, updated_at");

  if (error) {
    console.warn("Could not load membership pricing.", error);
    return {};
  }

  return (data || []).reduce((pricing, row) => {
    pricing[row.plan_name] = {
      amountCents: row.amount_cents,
      cadence: row.cadence || "/month",
      note: row.note || "",
      planName: row.plan_name,
      updatedAt: row.updated_at,
    };
    return pricing;
  }, {});
}

export async function loadMembershipBenefitUsage(userId) {
  if (!supabase || !userId) return [];

  const { data: assignments, error: assignmentError } = await supabase
    .from("membership_benefit_assignments")
    .select("id, benefit_key, label, description, quantity_total, quantity_redeemed, credit_cents, expires_at, status, created_at, updated_at")
    .eq("user_id", userId)
    .eq("status", "active")
    .order("created_at", { ascending: false });

  if (!assignmentError) {
    return (assignments || []).map((row) => ({
      assignmentId: row.id,
      benefitKey: row.benefit_key,
      label: row.label,
      description: row.description || "",
      quantityTotal: Number(row.quantity_total || 0),
      quantityRedeemed: Number(row.quantity_redeemed || 0),
      creditCents: Number(row.credit_cents || 0),
      expiresAt: row.expires_at || "",
      status: row.status || "active",
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    }));
  }

  const today = new Date().toISOString().slice(0, 10);
  const { data, error } = await supabase
    .from("membership_benefit_usage")
    .select("id, service_request_id, benefit_key, credit_cents, description, period_start, period_end, status, used_at")
    .eq("user_id", userId)
    .lte("period_start", today)
    .gt("period_end", today)
    .order("used_at", { ascending: false });

  if (error) {
    console.warn("Could not load assigned membership benefits. Run the complete platform update migration.", assignmentError || error);
    return [];
  }

  return (data || []).map((row) => ({
    id: row.id,
    serviceRequestId: row.service_request_id || "",
    benefitKey: row.benefit_key,
    creditCents: Number(row.credit_cents || 0),
    description: row.description || "",
    periodStart: row.period_start,
    periodEnd: row.period_end,
    status: row.status || "redeemed",
    usedAt: row.used_at,
  }));
}

export async function loadMembershipRevenueEvents(userId) {
  if (!supabase || !userId) return [];

  const { data, error } = await supabase
    .from("membership_revenue_events")
    .select("id, stripe_invoice_id, stripe_subscription_id, amount_paid_cents, amount_refunded_cents, currency, paid_at, service_period_start, service_period_end")
    .eq("user_id", userId)
    .order("paid_at", { ascending: false });

  if (error) {
    console.warn("Could not load membership revenue. Run the benefit unlock migration.", error);
    return [];
  }

  return (data || []).map((row) => ({
    id: row.id,
    stripeInvoiceId: row.stripe_invoice_id,
    stripeSubscriptionId: row.stripe_subscription_id || "",
    amountPaidCents: Number(row.amount_paid_cents || 0),
    amountRefundedCents: Number(row.amount_refunded_cents || 0),
    currency: row.currency || "cad",
    paidAt: row.paid_at,
    servicePeriodStart: row.service_period_start,
    servicePeriodEnd: row.service_period_end,
  }));
}

export async function loadMemberNotifications(userId) {
  if (!supabase || !userId) return [];
  const { data, error } = await supabase
    .from("member_notifications")
    .select("id, vehicle_id, category, title, body, deep_link, delivery_status, sent_at, read_at, dismissed_at, metadata, created_at")
    .eq("user_id", userId)
    .is("dismissed_at", null)
    .lte("scheduled_for", new Date().toISOString())
    .order("created_at", { ascending: false })
    .limit(100);
  if (error) {
    if (["42P01", "PGRST205"].includes(error.code)) return [];
    throw new Error(`Could not load notifications: ${error.message}`);
  }
  return (data || []).map((row) => ({
    id: row.id,
    vehicleId: row.vehicle_id || "",
    category: row.category,
    title: row.title,
    body: row.body,
    deepLink: row.deep_link || "",
    deliveryStatus: row.delivery_status,
    sentAt: row.sent_at,
    readAt: row.read_at,
    dismissedAt: row.dismissed_at,
    metadata: row.metadata || {},
    createdAt: row.created_at,
  }));
}

export async function updateMemberNotification(notificationId, action = "read") {
  if (!supabase || !notificationId) return;
  const timestamp = new Date().toISOString();
  const update = action === "dismiss" ? { dismissed_at: timestamp, read_at: timestamp } : { read_at: timestamp };
  const { error } = await supabase.from("member_notifications").update(update).eq("id", notificationId);
  if (error) throw new Error(`Could not update notification: ${error.message}`);
}

export function subscribeToFeedPosts(onPostCreated, onFeedChanged) {
  if (!supabase || typeof onPostCreated !== "function") return () => {};

  const channel = supabase
    .channel("member-feed-posts")
    .on(
      "postgres_changes",
      {
        event: "INSERT",
        schema: "public",
        table: "feed_posts",
      },
      (payload) => {
        if (payload.new) {
          onPostCreated(fromFeedPostRow(payload.new));
        }
      },
    )
    .on(
      "postgres_changes",
      {
        event: "*",
        schema: "public",
        table: "feed_reactions",
      },
      () => onFeedChanged?.(),
    )
    .on(
      "postgres_changes",
      {
        event: "*",
        schema: "public",
        table: "feed_comments",
      },
      () => onFeedChanged?.(),
    )
    .subscribe();

  return () => {
    supabase.removeChannel(channel);
  };
}

export async function toggleFeedReactionRecord(userId, postId, emoji, removeReaction = false) {
  if (!supabase || !userId || !postId || !emoji) return;

  const query = supabase
    .from("feed_reactions")
    .delete()
    .eq("post_id", postId)
    .eq("user_id", userId)
    .eq("emoji", emoji);

  const { error } = removeReaction
    ? await query
    : await supabase.from("feed_reactions").insert({ post_id: postId, user_id: userId, emoji });

  if (error && error.code !== "23505") {
    throw new Error(`Could not save reaction: ${error.message}. Run the feed reactions SQL in Supabase.`);
  }
}

export async function createFeedComment(userId, postId, body, authorName = "Member") {
  const commentBody = String(body || "").trim();
  if (!commentBody) throw new Error("Write a comment before posting.");
  if (commentBody.length > 500) throw new Error("Comments can be up to 500 characters.");
  validateCommunityText(commentBody);
  if (!supabase || !userId || !postId) {
    return {
      id: crypto.randomUUID(),
      userId: userId || "local-member",
      author: authorName || "Member",
      body: commentBody,
      createdAt: new Date().toISOString(),
    };
  }

  const { data, error } = await supabase
    .from("feed_comments")
    .insert({
      post_id: postId,
      user_id: userId,
      author_name: authorName || "Member",
      body: commentBody,
    })
    .select("id, user_id, author_name, body, created_at")
    .single();

  if (error) {
    throw new Error(`Could not post comment: ${error.message}. Run the feed comments SQL in Supabase.`);
  }

  return fromFeedCommentRow(data);
}

export async function createFeedPost(userId, post, authorName = "Member") {
  validateCommunityText(post.caption);
  if (!supabase || !userId) return post;

  const imageUrl = await safeUploadFeedMedia(userId, post.mediaFile || post.image);
  if (!imageUrl && !reusableImageUrl(post.image)) {
    throw new Error("Could not upload the photo or video. Please try again before posting to the feed.");
  }

  const { data, error } = await supabase
    .from("feed_posts")
    .insert({
      user_id: userId,
      author_name: authorName || "Member",
      vehicle_label: post.vehicle || "",
      caption: post.caption || "",
      image_url: imageUrl || reusableImageUrl(post.image),
    })
    .select("*")
    .single();

  if (error) throw new Error(`Could not post to feed: ${error.message}`);
  return fromFeedPostRow(data);
}

export async function updateFeedPostRecord(userId, postId, updates) {
  if (!supabase || !userId || !postId) return { ...updates, id: postId, userId };

  const { data: existing, error: loadError } = await supabase
    .from("feed_posts")
    .select("*")
    .eq("id", postId)
    .eq("user_id", userId)
    .single();

  if (loadError || !existing) throw new Error("Could not find a feed post owned by this account.");

  validateCommunityText(updates.caption);
  let nextImageUrl = existing.image_url || "";
  const replacementMedia = updates.mediaFile || updates.image;
  if (replacementMedia && replacementMedia !== existing.image_url) {
    try {
      nextImageUrl = typeof replacementMedia === "string" && !replacementMedia.startsWith("data:")
        ? reusableImageUrl(replacementMedia)
        : await uploadFeedMedia(userId, replacementMedia);
    } catch (error) {
      throw new Error(`Could not upload the replacement feed media: ${error.message}`);
    }
  }

  const { data, error } = await supabase
    .from("feed_posts")
    .update({
      caption: updates.caption ?? existing.caption ?? "",
      image_url: nextImageUrl || existing.image_url,
      vehicle_label: updates.vehicle ?? existing.vehicle_label ?? "",
      updated_at: new Date().toISOString(),
    })
    .eq("id", postId)
    .eq("user_id", userId)
    .select("*")
    .single();

  if (error) throw new Error(`Could not update feed post: ${error.message}`);

  if (nextImageUrl && nextImageUrl !== existing.image_url) {
    await removeOwnedStorageImage(userId, existing.image_url);
  }

  return fromFeedPostRow(data);
}

export async function deleteFeedPostRecord(userId, postId) {
  if (!supabase || !userId || !postId) return;

  const { data: existing, error: loadError } = await supabase
    .from("feed_posts")
    .select("id, image_url")
    .eq("id", postId)
    .eq("user_id", userId)
    .single();

  if (loadError || !existing) throw new Error("Could not find a feed post owned by this account.");

  const { error } = await supabase
    .from("feed_posts")
    .delete()
    .eq("id", postId)
    .eq("user_id", userId);

  if (error) throw new Error(`Could not delete feed post: ${error.message}`);
  await removeOwnedStorageImage(userId, existing.image_url);
}

async function uploadVehicleImage(userId, image) {
  if (!supabase || !image || !String(image).startsWith("data:")) return "";

  const response = await fetch(image);
  const blob = await response.blob();
  const extension = blob.type.split("/")[1] || "jpg";
  const folder = userId || "vehicle-updates";
  const path = `${folder}/${crypto.randomUUID()}.${extension}`;

  const { error } = await supabase.storage.from("vehicle-photos").upload(path, blob, {
    contentType: blob.type,
    upsert: false,
  });

  if (error) throw error;

  const { data } = supabase.storage.from("vehicle-photos").getPublicUrl(path);
  return data.publicUrl;
}

async function safeUploadVehicleImage(userId, image) {
  try {
    return await uploadVehicleImage(userId, image);
  } catch (error) {
    console.warn("Vehicle photo upload failed. Saving vehicle without the uploaded photo.", error);
    return "";
  }
}

function ensureImageList(images) {
  return ensureList(images).filter(Boolean).slice(0, 10);
}

async function safeUploadVehicleImages(userId, images) {
  const uploadedImages = [];

  for (const image of ensureImageList(images)) {
    if (String(image).startsWith("data:")) {
      try {
        const imageUrl = await uploadStorageImage("vehicle-photos", userId || "vehicle-updates", image);
        if (imageUrl) uploadedImages.push(imageUrl);
      } catch (error) {
        console.warn("Vehicle photo upload failed.", error);
      }
    } else {
      const reusableUrl = reusableImageUrl(image);
      if (reusableUrl) uploadedImages.push(reusableUrl);
    }
  }

  return uploadedImages;
}

async function safeUploadFeedImage(userId, image) {
  try {
    return await uploadStorageImage("vehicle-photos", `${userId}/feed`, image);
  } catch (error) {
    console.warn("Feed photo upload failed.", error);
    return "";
  }
}

async function uploadFeedMedia(userId, media) {
  if (!supabase || !media) return "";
  const blob = media instanceof Blob
    ? media
    : String(media).startsWith("data:")
      ? await (await fetch(media)).blob()
      : null;
  if (!blob) return "";

  const contentType = blob.type || "application/octet-stream";
  if (!contentType.startsWith("image/") && !contentType.startsWith("video/")) {
    throw new Error("Choose an image or video file.");
  }
  if (contentType.startsWith("video/") && blob.size > 50 * 1024 * 1024) {
    throw new Error("Videos must be smaller than 50 MB.");
  }

  const suppliedExtension = media instanceof File ? media.name.split(".").pop()?.toLowerCase() : "";
  const mimeExtension = contentType === "video/quicktime" ? "mov" : contentType.split("/")[1]?.replace("jpeg", "jpg") || "bin";
  const extension = /^[a-z0-9]+$/.test(suppliedExtension || "") ? suppliedExtension : mimeExtension;
  const path = `${userId}/feed/${crypto.randomUUID()}.${extension}`;
  const { error } = await supabase.storage.from("vehicle-photos").upload(path, blob, {
    cacheControl: "3600",
    contentType,
    upsert: false,
  });
  if (error) throw error;
  return supabase.storage.from("vehicle-photos").getPublicUrl(path).data.publicUrl;
}

async function safeUploadFeedMedia(userId, media) {
  try {
    return await uploadFeedMedia(userId, media);
  } catch (error) {
    console.warn("Feed media upload failed.", error);
    throw error;
  }
}

export function validateCommunityText(value) {
  const text = String(value || "").trim();
  if (!text) return;
  const normalized = text.toLowerCase().replace(/[^a-z0-9\s]/g, " ").replace(/\s+/g, " ");
  const blockedPatterns = [
    /\bkill yourself\b/,
    /\bkys\b/,
    /\bnazi\b/,
    /\bwhite power\b/,
    /\bchild porn/,
    /\brape\b/,
    /\bbomb threat\b/,
  ];
  if (blockedPatterns.some((pattern) => pattern.test(normalized))) {
    throw new Error("This text cannot be posted because it may violate the community guidelines.");
  }
}

export async function loadBlockedFeedUsers(userId) {
  if (!supabase || !userId) return [];
  const { data, error } = await supabase
    .from("feed_blocks")
    .select("blocked_user_id, blocked_name, created_at")
    .eq("blocker_id", userId)
    .order("created_at", { ascending: false });
  if (error) {
    console.warn("Could not load blocked members. Run the feed safety SQL migration.", error);
    return [];
  }
  return (data || []).map((row) => ({ id: row.blocked_user_id, name: row.blocked_name || "Member", createdAt: row.created_at }));
}

export async function blockFeedUser(userId, blockedUserId, blockedName = "Member") {
  if (!userId || !blockedUserId || userId === blockedUserId) throw new Error("This member cannot be blocked.");
  if (!supabase) return { id: blockedUserId, name: blockedName };
  const { error } = await supabase.from("feed_blocks").upsert({
    blocker_id: userId,
    blocked_user_id: blockedUserId,
    blocked_name: blockedName || "Member",
  }, { onConflict: "blocker_id,blocked_user_id" });
  if (error) throw new Error(`Could not block this member: ${error.message}. Run the feed safety SQL migration.`);
  return { id: blockedUserId, name: blockedName || "Member" };
}

export async function unblockFeedUser(userId, blockedUserId) {
  if (!supabase || !userId || !blockedUserId) return;
  const { error } = await supabase.from("feed_blocks").delete().eq("blocker_id", userId).eq("blocked_user_id", blockedUserId);
  if (error) throw new Error(`Could not unblock this member: ${error.message}`);
}

export async function reportFeedPost(userId, post, reason, details = "") {
  if (!userId || !post?.id || !post?.userId) throw new Error("This post cannot be reported.");
  if (!reason) throw new Error("Choose a reason for the report.");
  if (!supabase) return;
  const { error } = await supabase.from("feed_reports").insert({
    reporter_id: userId,
    post_id: post.id,
    reported_user_id: post.userId,
    reason,
    details: String(details || "").trim().slice(0, 1000),
  });
  if (error) throw new Error(`Could not submit this report: ${error.message}. Run the feed safety SQL migration.`);
}

function ownedStorageImagePath(userId, imageUrl) {
  if (!userId || !imageUrl) return "";
  const marker = "/storage/v1/object/public/vehicle-photos/";
  const markerIndex = String(imageUrl).indexOf(marker);
  if (markerIndex < 0) return "";
  const path = decodeURIComponent(String(imageUrl).slice(markerIndex + marker.length).split("?")[0]);
  return path.startsWith(`${userId}/`) ? path : "";
}

async function removeOwnedStorageImage(userId, imageUrl) {
  const path = ownedStorageImagePath(userId, imageUrl);
  if (!supabase || !path) return;
  const { error } = await supabase.storage.from("vehicle-photos").remove([path]);
  if (error) console.warn("Feed post was updated, but the old photo could not be removed from storage.", error);
}

async function uploadStorageImage(bucket, folder, image) {
  if (!supabase || !image || !String(image).startsWith("data:")) return "";

  const response = await fetch(image);
  const blob = await response.blob();
  const extension = blob.type.split("/")[1] || "jpg";
  const path = `${folder}/${crypto.randomUUID()}.${extension}`;

  const { error } = await supabase.storage.from(bucket).upload(path, blob, {
    contentType: blob.type,
    upsert: false,
  });

  if (error) throw error;

  const { data } = supabase.storage.from(bucket).getPublicUrl(path);
  return data.publicUrl;
}

async function uploadVehicleDocument(userId, dataUrl, fileName = "vehicle-document", fileType = "", folder = "records", label = "vehicle document") {
  if (!supabase || !userId || !dataUrl || !String(dataUrl).startsWith("data:")) return "";

  const response = await fetch(dataUrl);
  const blob = await response.blob();
  const mimeType = fileType || blob.type || "application/pdf";
  if (mimeType !== "application/pdf" && !mimeType.startsWith("image/")) {
    throw new Error(`The ${label} must be a PDF or image file.`);
  }

  const suppliedExtension = String(fileName).split(".").pop()?.toLowerCase();
  const mimeExtension = mimeType === "application/pdf" ? "pdf" : mimeType.split("/")[1] || "jpg";
  const extension = /^[a-z0-9]+$/.test(suppliedExtension || "") ? suppliedExtension : mimeExtension;
  const path = `${userId}/${folder}/${crypto.randomUUID()}.${extension}`;
  const { error } = await supabase.storage.from("vehicle-documents").upload(path, blob, {
    contentType: mimeType,
    upsert: false,
  });

  if (error) {
    throw new Error(`Could not upload the ${label}: ${error.message}. Confirm the private vehicle document storage is available.`);
  }

  return path;
}

async function signedVehicleDocumentUrl(path) {
  if (!supabase || !path) return "";
  const { data, error } = await supabase.storage.from("vehicle-documents").createSignedUrl(path, 60 * 60);
  if (error) {
    console.warn("Could not create a private vehicle document link.", error);
    return "";
  }
  return data?.signedUrl || "";
}

function reusableImageUrl(image) {
  if (!image || String(image).startsWith("data:")) return "";
  return image;
}

function currencyValueToCents(value) {
  if (typeof value === "number") return Math.round(value * 100);
  const normalized = String(value || "").replace(/[^0-9.]/g, "");
  const amount = Number.parseFloat(normalized);
  return Number.isFinite(amount) ? Math.round(amount * 100) : 0;
}

function positiveCents(value) {
  const amount = Number(value);
  return Number.isFinite(amount) && amount > 0 ? Math.round(amount) : null;
}

function fromVehicleValuationRow(row) {
  return {
    id: row.id,
    vehicleId: row.vehicle_id,
    userId: row.user_id,
    valueCents: Number(row.value_cents) || 0,
    lowValueCents: row.low_value_cents == null ? null : Number(row.low_value_cents),
    highValueCents: row.high_value_cents == null ? null : Number(row.high_value_cents),
    currency: row.currency || "CAD",
    source: row.source || "Member update",
    sourceType: row.source_type || "manual",
    note: row.note || "",
    observedAt: row.observed_at || row.created_at,
    createdAt: row.created_at,
  };
}

function fromVehicleRow(row) {
  const galleryImages = parseVehicleGallery(row.notes);
  const documentMetadata = parseVehicleDocumentMetadata(row.notes);
  const images = ensureImageList([row.image_url, ...galleryImages]);

  return {
    id: row.id,
    year: row.year || "",
    make: row.make || "",
    model: row.model || "",
    vin: row.vin || "",
    trim: row.trim || "",
    engine: row.engine || "",
    transmission: row.transmission || "",
    drivetrain: row.drivetrain || "",
    fuelType: row.fuel_type || "",
    mileage: row.mileage || "",
    mileageUnit: row.mileage_unit || "km",
    registrationDate: row.registration_date || "",
    lastMileageUpdate: row.last_mileage_update || "",
    estimatedAnnualMileage: row.estimated_annual_mileage || null,
    ownershipStatus: row.ownership_status || "owned",
    archivedAt: row.archived_at || "",
    servicePreferences: row.service_preferences || {},
    maintenanceScheduleSource: row.maintenance_schedule_source || "",
    intelligenceNotes: row.intelligence_notes || "",
    use: row.usage || "Collection",
    status: row.status || "Active",
    marketValue: row.market_value || "Value pending",
    horsepower: row.horsepower || "HP pending",
    workDone: row.work_done || [],
    notes: stripVehicleDocumentMetadata(stripVehicleGallery(row.notes)),
    image: images[0] || "https://images.unsplash.com/photo-1492144534655-ae79c964c9d7?auto=format&fit=crop&w=900&q=85",
    images,
    windowStickerPath: row.window_sticker_path || "",
    windowStickerName: row.window_sticker_name || "",
    windowStickerType: row.window_sticker_type || "",
    buildSheetPath: documentMetadata.buildSheetPath,
    buildSheetName: documentMetadata.buildSheetName,
    buildSheetType: documentMetadata.buildSheetType,
  };
}

async function fromVehicleRowWithDocument(row) {
  const vehicle = fromVehicleRow(row);
  return {
    ...vehicle,
    windowStickerUrl: await signedVehicleDocumentUrl(vehicle.windowStickerPath),
    buildSheetUrl: await signedVehicleDocumentUrl(vehicle.buildSheetPath),
  };
}

function toVehicleRow(userId, vehicle) {
  const row = {
    user_id: userId,
    year: vehicle.year || "",
    make: vehicle.make || "",
    model: vehicle.model || "",
    vin: vehicle.vin || null,
    trim: vehicle.trim || null,
    engine: vehicle.engine || null,
    transmission: vehicle.transmission || null,
    drivetrain: vehicle.drivetrain || null,
    fuel_type: vehicle.fuelType || null,
    mileage: vehicle.mileage || "",
    mileage_unit: vehicle.mileageUnit === "mi" ? "mi" : "km",
    registration_date: vehicle.registrationDate || null,
    estimated_annual_mileage: vehicle.estimatedAnnualMileage || null,
    ownership_status: vehicle.ownershipStatus || "owned",
    archived_at: vehicle.archivedAt || null,
    service_preferences: vehicle.servicePreferences || {},
    maintenance_schedule_source: vehicle.maintenanceScheduleSource || null,
    usage: vehicle.use || "Collection",
    status: vehicle.status || "Active",
    market_value: vehicle.marketValue || "Value pending",
    horsepower: vehicle.horsepower || "HP pending",
    work_done: vehicle.workDone || [],
    notes: serializeVehicleNotes(vehicle.notes, vehicle.images?.length ? vehicle.images : [vehicle.image], {
      buildSheetPath: vehicle.buildSheetPath,
      buildSheetName: vehicle.buildSheetName,
      buildSheetType: vehicle.buildSheetType,
    }),
    image_url: vehicle.image || "",
  };
  if (vehicle.windowStickerPath) {
    row.window_sticker_path = vehicle.windowStickerPath;
    row.window_sticker_name = vehicle.windowStickerName || "Window sticker";
    row.window_sticker_type = vehicle.windowStickerType || "application/pdf";
  }
  return row;
}

function toVehicleUpdateRow(updates) {
  const row = {};
  if (updates.year !== undefined) row.year = updates.year;
  if (updates.make !== undefined) row.make = updates.make;
  if (updates.model !== undefined) row.model = updates.model;
  if (updates.vin !== undefined) row.vin = updates.vin || null;
  if (updates.trim !== undefined) row.trim = updates.trim || null;
  if (updates.engine !== undefined) row.engine = updates.engine || null;
  if (updates.transmission !== undefined) row.transmission = updates.transmission || null;
  if (updates.drivetrain !== undefined) row.drivetrain = updates.drivetrain || null;
  if (updates.fuelType !== undefined) row.fuel_type = updates.fuelType || null;
  if (updates.mileage !== undefined) row.mileage = updates.mileage;
  if (updates.mileageUnit !== undefined) row.mileage_unit = updates.mileageUnit === "mi" ? "mi" : "km";
  if (updates.registrationDate !== undefined) row.registration_date = updates.registrationDate || null;
  if (updates.estimatedAnnualMileage !== undefined) row.estimated_annual_mileage = updates.estimatedAnnualMileage || null;
  if (updates.ownershipStatus !== undefined) row.ownership_status = updates.ownershipStatus || "owned";
  if (updates.archivedAt !== undefined) row.archived_at = updates.archivedAt || null;
  if (updates.servicePreferences !== undefined) row.service_preferences = updates.servicePreferences || {};
  if (updates.maintenanceScheduleSource !== undefined) row.maintenance_schedule_source = updates.maintenanceScheduleSource || null;
  if (updates.use !== undefined) row.usage = updates.use;
  if (updates.status !== undefined) row.status = updates.status;
  if (updates.marketValue !== undefined) row.market_value = updates.marketValue;
  if (updates.horsepower !== undefined) row.horsepower = updates.horsepower;
  if (updates.workDone !== undefined) row.work_done = updates.workDone;
  if (updates.image !== undefined) row.image_url = updates.image;
  if (updates.notes !== undefined || updates.images !== undefined || updates.buildSheetPath !== undefined) {
    row.notes = serializeVehicleNotes(updates.notes, updates.images, {
      buildSheetPath: updates.buildSheetPath,
      buildSheetName: updates.buildSheetName,
      buildSheetType: updates.buildSheetType,
    });
  }
  if (updates.windowStickerPath !== undefined) row.window_sticker_path = updates.windowStickerPath;
  if (updates.windowStickerName !== undefined) row.window_sticker_name = updates.windowStickerName;
  if (updates.windowStickerType !== undefined) row.window_sticker_type = updates.windowStickerType;
  return row;
}

const vehicleGalleryPrefix = "Photo gallery:";

function parseVehicleGallery(notes) {
  const galleryLine = String(notes || "")
    .split("\n")
    .find((line) => line.trim().startsWith(vehicleGalleryPrefix));

  if (!galleryLine) return [];

  try {
    const parsed = JSON.parse(galleryLine.slice(vehicleGalleryPrefix.length).trim());
    return ensureImageList(parsed);
  } catch {
    return [];
  }
}

function stripVehicleGallery(notes) {
  return String(notes || "")
    .split("\n")
    .filter((line) => !line.trim().startsWith(vehicleGalleryPrefix))
    .join("\n")
    .trim();
}

function serializeVehicleNotes(notes, images, documentMetadata = {}) {
  const cleanNotes = stripVehicleDocumentMetadata(stripVehicleGallery(notes));
  const galleryImages = ensureImageList(images);
  const notesWithGallery = [cleanNotes, galleryImages.length ? `${vehicleGalleryPrefix} ${JSON.stringify(galleryImages)}` : ""].filter(Boolean).join("\n");
  return serializeVehicleDocumentMetadata(notesWithGallery, documentMetadata);
}

function fromRequestRow(row) {
  return {
    id: row.id,
    vehicleId: row.vehicle_id || "",
    vehicle: row.vehicle_label,
    service: row.service_type,
    date: row.preferred_date || "",
    time: row.preferred_time || "",
    transportDate: row.transport_date || "",
    transportTime: row.transport_time || "",
    cancelledAt: row.cancelled_at || "",
    cancellationReason: row.cancellation_reason || "",
    paymentLinkUrl: row.payment_link_url || "",
    paymentLinkAmountCents: Number(row.payment_link_amount_cents) || 0,
    paymentLinkLabel: row.payment_link_label || "",
    paymentStatus: row.payment_status || "unpaid",
    notes: row.notes || "",
    status: row.status || "Requested",
  };
}

function fromMileageReadingRow(row) {
  return {
    id: row.id,
    vehicleId: row.vehicle_id,
    userId: row.user_id,
    odometerValue: Number(row.odometer_value) || 0,
    unit: row.unit || "km",
    recordedAt: row.recorded_at || row.created_at,
    source: row.source || "customer",
    verificationStatus: row.verification_status || "self_reported",
    note: row.note || "",
    createdAt: row.created_at,
  };
}

function fromVehicleServiceHistoryRow(row) {
  return {
    id: row.id,
    vehicleId: row.vehicle_id,
    userId: row.user_id,
    serviceType: row.service_type || "Service",
    appointmentId: row.appointment_id || "",
    serviceDate: row.service_date || "",
    serviceMileage: row.service_mileage == null ? null : Number(row.service_mileage),
    mileageUnit: row.mileage_unit || "km",
    provider: row.provider || "",
    description: row.service_description || "",
    verificationStatus: row.verification_status || "pending",
    invoiceReference: row.invoice_reference || "",
    createdAt: row.created_at,
  };
}

function fromServiceDocumentRow(row) {
  return {
    id: row.id,
    requestId: row.service_request_id,
    userId: row.user_id,
    fileName: row.file_name || "Service document",
    fileType: row.file_type || "application/octet-stream",
    fileSize: Number(row.file_size) || 0,
    storagePath: row.storage_path,
    createdAt: row.created_at,
  };
}

function fromFeedPostRow(row) {
  const mediaUrl = row.image_url || "";
  return {
    id: row.id,
    userId: row.user_id,
    author: row.author_name || "Member",
    caption: row.caption || "",
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    image: mediaUrl,
    mediaType: /\.(mp4|mov|m4v|webm)(?:$|\?)/i.test(mediaUrl) ? "video" : "image",
    comments: ensureList(row.feed_comments)
      .map(fromFeedCommentRow)
      .sort((left, right) => new Date(left.createdAt).getTime() - new Date(right.createdAt).getTime()),
    reactions: ensureList(row.feed_reactions).map((reaction) => ({
      emoji: reaction.emoji,
      userId: reaction.user_id,
    })),
    vehicle: row.vehicle_label || "",
  };
}

function fromFeedCommentRow(row) {
  return {
    id: row.id,
    userId: row.user_id,
    author: row.author_name || "Member",
    body: row.body || "",
    createdAt: row.created_at,
  };
}

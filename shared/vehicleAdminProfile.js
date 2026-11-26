export const vehicleAdminProfileSections = [
  {
    id: "identification",
    title: "Identification and registration",
    description: "Details that help confirm the exact vehicle and keep registration records current.",
    fields: [
      { key: "licensePlate", label: "Licence plate", type: "text", placeholder: "Plate number" },
      { key: "registrationJurisdiction", label: "Registration province/state", type: "text", placeholder: "Quebec, Ontario…" },
      { key: "registrationExpiry", label: "Registration expiry", type: "date" },
      { key: "exteriorColour", label: "Exterior colour", type: "text" },
      { key: "interiorColour", label: "Interior colour", type: "text" },
      { key: "bodyStyle", label: "Body style", type: "text", placeholder: "Coupe, SUV, sedan…" },
      { key: "engineCode", label: "Engine code", type: "text" },
      { key: "productionDate", label: "Production date", type: "date" },
      { key: "inServiceDate", label: "Original in-service date", type: "date" },
      { key: "keyCount", label: "Number of keys", type: "number", min: 0, max: 20 },
    ],
  },
  {
    id: "ownership",
    title: "Ownership and acquisition",
    description: "Private acquisition details used for renewals, resale preparation, and ownership planning.",
    fields: [
      { key: "acquisitionDate", label: "Acquisition date", type: "date" },
      { key: "acquisitionMileage", label: "Mileage when acquired", type: "number", min: 0, max: 2000000 },
      { key: "purchaseSource", label: "Purchased from", type: "text", placeholder: "Dealer, auction, private seller…" },
      { key: "purchasePrice", label: "Purchase price (CAD)", type: "number", min: 0, max: 100000000, step: "0.01" },
      { key: "titleStatus", label: "Title status", type: "select", options: ["", "Clean", "Rebuilt", "Salvage", "Imported", "Unknown"] },
      { key: "lienStatus", label: "Lien status", type: "select", options: ["", "None", "Financed", "Leased", "Unknown"] },
      { key: "financeLeaseProvider", label: "Finance/lease provider", type: "text" },
      { key: "financeLeaseEndDate", label: "Finance/lease end date", type: "date" },
      { key: "ownershipNotes", label: "Ownership notes", type: "textarea", wide: true, placeholder: "Buyout, consignment, title, or transfer details" },
    ],
  },
  {
    id: "service",
    title: "Service baseline and preferences",
    description: "Information used to estimate upcoming work and coordinate the right facility.",
    fields: [
      { key: "preferredDealer", label: "Preferred dealer", type: "text" },
      { key: "preferredServiceCentre", label: "Preferred independent shop", type: "text" },
      { key: "serviceAdvisorName", label: "Service advisor", type: "text" },
      { key: "serviceAdvisorPhone", label: "Advisor phone/email", type: "text" },
      { key: "lastServiceDate", label: "Last known service date", type: "date" },
      { key: "lastServiceMileage", label: "Last known service mileage", type: "number", min: 0, max: 2000000 },
      { key: "annualMileageEstimate", label: "Estimated annual distance", type: "number", min: 0, max: 250000 },
      { key: "nextInspectionDate", label: "Next inspection/renewal", type: "date" },
      { key: "drivingPattern", label: "Driving pattern", type: "select", options: ["", "Daily", "Weekend", "Seasonal", "Track", "Long-distance", "Collection/display", "Mixed"] },
      { key: "severeServiceReasons", label: "Severe-use conditions", type: "text", placeholder: "Short trips, track use, extreme climate…" },
      { key: "oilSpecification", label: "Oil specification", type: "text" },
      { key: "preferredFuel", label: "Required/preferred fuel", type: "text" },
      { key: "tireSizeFront", label: "Front tire size", type: "text" },
      { key: "tireSizeRear", label: "Rear tire size", type: "text" },
      { key: "seasonalTireSetup", label: "Seasonal tire setup", type: "text", placeholder: "Winter set, all-season, summer only…" },
      { key: "seasonalTireStorageLocation", label: "Tire storage location", type: "text" },
      { key: "lastServiceSummary", label: "Last known service summary", type: "textarea", wide: true },
      { key: "serviceHistoryGaps", label: "Known service-history gaps", type: "textarea", wide: true },
    ],
  },
  {
    id: "coverage",
    title: "Warranty, insurance, and roadside",
    description: "Private coverage details used before authorizing repairs or arranging assistance.",
    fields: [
      { key: "manufacturerWarrantyEndDate", label: "Factory warranty end date", type: "date" },
      { key: "manufacturerWarrantyEndMileage", label: "Factory warranty mileage", type: "number", min: 0, max: 2000000 },
      { key: "extendedWarrantyProvider", label: "Extended warranty provider", type: "text" },
      { key: "extendedWarrantyEndDate", label: "Extended warranty end date", type: "date" },
      { key: "extendedWarrantyEndMileage", label: "Extended warranty mileage", type: "number", min: 0, max: 2000000 },
      { key: "insuranceProvider", label: "Insurance provider", type: "text" },
      { key: "insurancePolicyNumber", label: "Insurance policy number", type: "text" },
      { key: "insuranceExpiry", label: "Insurance expiry", type: "date" },
      { key: "roadsideProvider", label: "Roadside provider", type: "text" },
      { key: "roadsideExpiry", label: "Roadside expiry", type: "date" },
      { key: "coverageNotes", label: "Coverage and claim notes", type: "textarea", wide: true },
    ],
  },
  {
    id: "logistics",
    title: "Location and service logistics",
    description: "Internal instructions for safely collecting, transporting, and returning the vehicle.",
    fields: [
      { key: "primaryVehicleLocation", label: "Primary vehicle location", type: "text" },
      { key: "storageLocation", label: "Storage location", type: "text" },
      { key: "preferredPickupWindow", label: "Preferred pickup window", type: "text" },
      { key: "transportPreference", label: "Transport preference", type: "select", options: ["", "Drive", "Enclosed trailer", "Open trailer", "Owner drop-off", "Decide per service"] },
      { key: "keyLocation", label: "Key location/contact", type: "text" },
      { key: "pickupInstructions", label: "Pickup and return instructions", type: "textarea", wide: true },
      { key: "accessInstructions", label: "Access, parking, or security instructions", type: "textarea", wide: true },
      { key: "loanerRequired", label: "Loaner or rental normally required", type: "checkbox" },
      { key: "ownerApprovalBeforeTransport", label: "Owner approval required before transport", type: "checkbox" },
    ],
  },
  {
    id: "condition",
    title: "Condition, modifications, and open concerns",
    description: "Known issues that affect service planning, safety checks, parts, or valuation.",
    fields: [
      { key: "overallCondition", label: "Overall condition", type: "select", options: ["", "Excellent", "Very good", "Good", "Fair", "Project", "Needs inspection"] },
      { key: "warningLights", label: "Current warning lights/messages", type: "textarea", wide: true },
      { key: "openIssues", label: "Open mechanical/cosmetic issues", type: "textarea", wide: true },
      { key: "knownModifications", label: "Known modifications", type: "textarea", wide: true },
      { key: "accidentHistory", label: "Known accident/claim history", type: "textarea", wide: true },
      { key: "recallStatus", label: "Recall status", type: "select", options: ["", "No open recall known", "Open recall", "Recall completed", "Needs verification"] },
      { key: "batteryTender", label: "Battery tender installed/used", type: "checkbox" },
      { key: "winterDriven", label: "Driven during winter", type: "checkbox" },
      { key: "trackUse", label: "Track use", type: "checkbox" },
    ],
  },
  {
    id: "records",
    title: "Documents and completeness",
    description: "Track which records are available before service, warranty, renewal, or resale work begins.",
    fields: [
      { key: "registrationOnFile", label: "Registration on file", type: "checkbox" },
      { key: "insuranceProofOnFile", label: "Insurance proof on file", type: "checkbox" },
      { key: "warrantyContractOnFile", label: "Warranty contract on file", type: "checkbox" },
      { key: "ownersManualOnFile", label: "Owner manual/service booklet on file", type: "checkbox" },
      { key: "serviceRecordsOnFile", label: "Service records/invoices on file", type: "checkbox" },
      { key: "windowStickerOnFile", label: "Window sticker on file", type: "checkbox" },
      { key: "buildSheetOnFile", label: "Factory build sheet on file", type: "checkbox" },
      { key: "inspectionPhotosOnFile", label: "Current inspection photos on file", type: "checkbox" },
      { key: "originalBooksTools", label: "Original books, tools, and accessories", type: "text" },
      { key: "documentNotes", label: "Document notes", type: "textarea", wide: true },
    ],
  },
  {
    id: "operations",
    title: "White Glove internal operations",
    description: "Never shown in the member app. Used by the concierge and service team only.",
    adminOnly: true,
    fields: [
      { key: "assignedConcierge", label: "Assigned concierge", type: "text" },
      { key: "accountPriority", label: "Service priority", type: "select", options: ["", "Standard", "Priority", "VIP", "Urgent"] },
      { key: "intakeStatus", label: "Intake status", type: "select", options: ["", "Not started", "In progress", "Complete", "Needs client information", "Needs inspection"] },
      { key: "recordCompleteness", label: "Record completeness", type: "select", options: ["", "Complete", "Mostly complete", "Partial", "Minimal", "Unverified"] },
      { key: "preferredContactMethod", label: "Preferred service contact", type: "select", options: ["", "Phone", "Text", "Email", "WhatsApp"] },
      { key: "bestContactTime", label: "Best contact time", type: "text" },
      { key: "approvalThreshold", label: "Pre-approved spend limit (CAD)", type: "number", min: 0, max: 1000000, step: "0.01" },
      { key: "maintenanceSource", label: "Maintenance schedule source", type: "text", placeholder: "Owner manual, dealer schedule, verified provider…" },
      { key: "maintenanceSourceVerifiedDate", label: "Schedule verified date", type: "date" },
      { key: "nextServiceReviewDate", label: "Next internal service review", type: "date" },
      { key: "nextServiceReviewMileage", label: "Next review mileage", type: "number", min: 0, max: 2000000 },
      { key: "nextAction", label: "Next admin action", type: "text" },
      { key: "nextActionDate", label: "Next action date", type: "date" },
      { key: "documentsNeeded", label: "Missing documents", type: "textarea", wide: true, placeholder: "Invoices, warranty contract, registration, build sheet…" },
      { key: "serviceStrategy", label: "Internal service strategy", type: "textarea", wide: true },
      { key: "internalNotes", label: "Confidential internal notes", type: "textarea", wide: true },
      { key: "doNotContact", label: "Do not contact about this vehicle", type: "checkbox" },
      { key: "requiresManagerApproval", label: "Manager approval required for work", type: "checkbox" },
    ],
  },
];

export const vehicleAdminProfileFields = vehicleAdminProfileSections.flatMap((section) => section.fields);

function stringValue(value, limit = 4000) {
  return String(value ?? "").trim().slice(0, limit);
}

function normalizedField(field, value) {
  if (field.type === "checkbox") return Boolean(value);
  if (field.type === "number") {
    if (value === "" || value == null) return null;
    const number = Number(value);
    if (!Number.isFinite(number)) return null;
    const minimum = Number.isFinite(field.min) ? field.min : -Number.MAX_SAFE_INTEGER;
    const maximum = Number.isFinite(field.max) ? field.max : Number.MAX_SAFE_INTEGER;
    return Math.min(maximum, Math.max(minimum, number));
  }
  if (field.type === "date") {
    const date = stringValue(value, 10);
    return /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : "";
  }
  if (field.type === "select") {
    const selected = stringValue(value, 120);
    return field.options.includes(selected) ? selected : "";
  }
  return stringValue(value, field.type === "textarea" ? 4000 : 500);
}

export function emptyVehicleAdminProfile() {
  return Object.fromEntries(vehicleAdminProfileFields.map((field) => [field.key, field.type === "checkbox" ? false : field.type === "number" ? null : ""]));
}

export function normalizeVehicleAdminProfile(value = {}) {
  const source = value && typeof value === "object" && !Array.isArray(value) ? value : {};
  return Object.fromEntries(vehicleAdminProfileFields.map((field) => [field.key, normalizedField(field, source[field.key])]));
}

export function hasVehicleAdminProfileValues(value = {}) {
  const profile = normalizeVehicleAdminProfile(value);
  return Object.values(profile).some((item) => item === true || (item !== false && item !== null && item !== ""));
}

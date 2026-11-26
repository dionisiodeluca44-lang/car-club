import test from "node:test";
import assert from "node:assert/strict";
import {
  emptyVehicleAdminProfile,
  hasVehicleAdminProfileValues,
  normalizeVehicleAdminProfile,
  vehicleAdminProfileFields,
} from "../shared/vehicleAdminProfile.js";

test("administrator vehicle profiles expose a comprehensive unique field set", () => {
  const keys = vehicleAdminProfileFields.map((field) => field.key);
  assert.ok(keys.length >= 60);
  assert.equal(new Set(keys).size, keys.length);
});

test("administrator vehicle profile values are normalized and bounded", () => {
  const profile = normalizeVehicleAdminProfile({
    licensePlate: "  ABC 123  ",
    keyCount: 200,
    acquisitionMileage: -5,
    transportPreference: "Teleport",
    loanerRequired: "yes",
    internalNotes: "private",
  });
  assert.equal(profile.licensePlate, "ABC 123");
  assert.equal(profile.keyCount, 20);
  assert.equal(profile.acquisitionMileage, 0);
  assert.equal(profile.transportPreference, "");
  assert.equal(profile.loanerRequired, true);
  assert.equal(profile.internalNotes, "private");
});

test("empty administrator profiles stay empty until useful data is entered", () => {
  assert.equal(hasVehicleAdminProfileValues(emptyVehicleAdminProfile()), false);
  assert.equal(hasVehicleAdminProfileValues({ preferredDealer: "White Glove Service" }), true);
});

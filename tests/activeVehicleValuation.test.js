import assert from "node:assert/strict";
import test from "node:test";
import {
  activeVehicleValuationNote,
  broadCanadianLocation,
  validateActiveVehicleValuationResult,
} from "../netlify/lib/activeVehicleValuation.js";

test("keeps only a broad Canadian location for valuation research", () => {
  assert.equal(
    broadCanadianLocation([{ address: "485 Rue de Callas, Laval, QC H7W 4V2" }]),
    "Laval, QC",
  );
  assert.equal(broadCanadianLocation([]), "Canada");
});

test("accepts a consistent positive active valuation range", () => {
  assert.deepEqual(validateActiveVehicleValuationResult({
    current_value_cad: 71000,
    low_value_cad: 68000,
    high_value_cad: 76000,
    confidence: "High",
  }), { value: 71000, low: 68000, high: 76000 });
});

test("rejects an inconsistent active valuation range", () => {
  assert.throws(() => validateActiveVehicleValuationResult({
    current_value_cad: 71000,
    low_value_cad: 76000,
    high_value_cad: 68000,
    confidence: "Medium",
  }), /inconsistent valuation range/i);
});

test("valuation notes disclose document use and comparable evidence", () => {
  const note = activeVehicleValuationNote({
    confidence: "Medium",
    evidence_summary: "Current Canadian asking prices were adjusted for mileage and condition.",
    assumptions: ["No accident history was supplied"],
    build_sheet_review: {
      used: true,
      confirmed_equipment: ["Premium package"],
      value_adjustments: ["Factory package supports the upper half of the range"],
    },
    comparables: [{
      title: "Comparable listing",
      url: "https://example.com/car",
      price_cad: 72500,
      location: "Ontario",
    }],
  });
  assert.match(note, /Build sheet reviewed: Yes/i);
  assert.match(note, /Premium package/i);
  assert.match(note, /https:\/\/example\.com\/car/i);
});

/** Optional student boxes, and what an emptied one is saved as. */
const EMPTY_VALUES: Record<string, "" | null | []> = {
  ...Object.fromEntries([
    "middle_name", "custom_gender", "blood_group", "email", "landmark", "transport_custom", "mother_tongue", "other_mother_tongue",
    "other_nationality", "previous_school_name", "rte_certificate_no", "stream", "apaar_id", "aadhaar_no", "pen", "digilocker_mobile",
    "abc_id", "vision", "current_medications", "treating_doctor", "medical_notes", "udid", "disability_notes", "other_disability_text",
    "eye_colour", "hair_colour", "complexion", "build",
  ].map((field) => [field, ""])),
  ...Object.fromEntries(["category", "student_group", "height_cm", "weight_kg", "disability_percent"].map((field) => [field, null])),
  ...Object.fromEntries([
    "transport_modes", "medical_conditions", "allergies", "vaccinations", "disability_types", "disability_accommodations", "identity_marks",
  ].map((field) => [field, []])),
};

/**
 * For an edit: a box left out of the request keeps its old value, so one the
 * user emptied has to be sent as empty.
 */
export function withClearedFields<T extends object>(payload: T): T {
  const sent = Object.fromEntries(Object.entries(payload).filter(([, value]) => value !== undefined));
  return { ...EMPTY_VALUES, ...sent } as T;
}

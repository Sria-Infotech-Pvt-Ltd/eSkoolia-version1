import { isGibberishAddress, isGibberishPlaceName } from "@/lib/hrValidation";

test.each(["Plot 1000, Road No 12", "III Floor, Lake View", "APSRTC Colony", "H.No 8-3-222/1", "KPHB Phase 1"])("%s is a real address", (address) => {
  expect(isGibberishAddress(address)).toBe(false);
});

test.each(["aaaaaa", "Rooooad", "1111111", "sdfghjk street"])("%s is not", (address) => {
  expect(isGibberishAddress(address)).toBe(true);
});

test.each(["Tiruchirappalli", "Vijayawada", "Chhattisgarh", "Kozhikode", "Jammu and Kashmir"])("%s is a real place", (place) => {
  expect(isGibberishPlaceName(place)).toBe(false);
});

"""Indian states and union territories with their GST codes. A school's state is stored as a code or as a name; both are understood."""

STATES = {
    "35": "Andaman and Nicobar Islands", "37": "Andhra Pradesh", "12": "Arunachal Pradesh", "18": "Assam", "10": "Bihar", "04": "Chandigarh",
    "22": "Chhattisgarh", "26": "Dadra and Nagar Haveli and Daman and Diu", "07": "Delhi", "30": "Goa", "24": "Gujarat", "06": "Haryana",
    "02": "Himachal Pradesh", "01": "Jammu and Kashmir", "20": "Jharkhand", "29": "Karnataka", "32": "Kerala", "38": "Ladakh", "31": "Lakshadweep",
    "23": "Madhya Pradesh", "27": "Maharashtra", "14": "Manipur", "17": "Meghalaya", "15": "Mizoram", "13": "Nagaland", "21": "Odisha",
    "34": "Puducherry", "03": "Punjab", "08": "Rajasthan", "11": "Sikkim", "33": "Tamil Nadu", "36": "Telangana", "16": "Tripura",
    "09": "Uttar Pradesh", "05": "Uttarakhand", "19": "West Bengal",
}
_CODES = {name.lower(): code for code, name in STATES.items()}

# The same groups as STATE_CODE_TO_REGION in frontend/lib/school-choices.ts
REGIONS = {
    "north": "01 02 03 04 05 06 07 08 09 38", "south": "29 31 32 33 34 35 36 37", "east": "10 19 20 21 22",
    "west": "23 24 26 27 30", "northeast": "11 12 13 14 15 16 17 18",
}
_REGION_OF = {code: region for region, codes in REGIONS.items() for code in codes.split()}


def state_code(value):
    """"36", "Telangana" or "telangana" -> "36". Empty when it is no Indian state."""
    value = (value or "").strip()
    return value if value in STATES else _CODES.get(value.lower(), "")


def state_name(value):
    """The name to show. What is not an Indian state is shown as it was written."""
    return STATES.get(state_code(value), (value or "").strip())


def region_of(value):
    return _REGION_OF.get(state_code(value), "")

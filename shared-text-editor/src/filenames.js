// Purpose: build upload file names with a user local timestamp prefix.
// Bottom line: an upload reads like 2026_11_18-143022-123CET_notes.pdf.

const { sanitizeFilename, randomId } = require("./sanitize");

const FALLBACK_TIME_ZONE = "UTC";

// Returns true when the value is a time zone name the runtime can format.
function isValidTimeZone(value) {
  if (typeof value !== "string" || value.length > 64) return false;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: value });
    return true;
  } catch {
    return false;
  }
}

// Formats YYYY_MM_DD-HHMMSS-msmsmsTZ for the given zone.
function formatUserTimestamp(date, timeZone) {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    timeZoneName: "short",
  }).formatToParts(date);
  const value = (type) => parts.find((part) => part.type === type)?.value || "";
  const ms = String(date.getMilliseconds()).padStart(3, "0");
  const zone =
    value("timeZoneName")
      .replace(/\+/g, "p")
      .replace(/-/g, "n")
      .replace(/[^A-Za-z0-9]/g, "") || FALLBACK_TIME_ZONE;
  return `${value("year")}_${value("month")}_${value("day")}-${value("hour")}${value("minute")}${value("second")}-${ms}${zone}`;
}

// Splits a cleaned name so the extension stays whole after the base is cut.
function splitName(cleaned, truncateLength) {
  const dot = cleaned.lastIndexOf(".");
  const hasExtension = dot > 0;
  let base = hasExtension ? cleaned.slice(0, dot) : cleaned;
  if (base.length > truncateLength) {
    base = base.slice(0, truncateLength);
    // Do not leave half of a surrogate pair at the cut.
    if (/[\uD800-\uDBFF]$/.test(base)) base = base.slice(0, -1);
  }
  const extension = hasExtension ? cleaned.slice(dot) : "";
  return { base, extension };
}

// Builds the stored id and the shown name for one upload.
// The name part is cut to truncateLength. The extension is kept whole.
function buildUploadFilename(originalName, date, timeZone, options = {}) {
  const timestampEnabled = options.timestampEnabled !== false;
  const truncateLength = Number.isInteger(options.truncateLength) && options.truncateLength > 0 ? options.truncateLength : 50;
  const zone = isValidTimeZone(timeZone) ? timeZone : FALLBACK_TIME_ZONE;

  const cleaned = sanitizeFilename(originalName);
  const { base, extension } = splitName(cleaned, truncateLength);
  const name = `${base}${extension}`;
  if (!timestampEnabled) {
    return { name, id: `${date.getTime()}-${randomId(4)}-${name}` };
  }
  const stamped = `${formatUserTimestamp(date, zone)}_${name}`;
  return { name: stamped, id: stamped };
}

module.exports = { buildUploadFilename, formatUserTimestamp, isValidTimeZone, FALLBACK_TIME_ZONE };

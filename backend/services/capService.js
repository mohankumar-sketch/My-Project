// Common Alerting Protocol (CAP) live alert feed service backed by SACHET NDMA.
// Parses RSS and CAP 1.2 XML and retains only Andhra Pradesh-relevant alerts.
// Unknown fields remain null; never fabricates alert content or coordinates.

import { XMLParser } from "fast-xml-parser";
import { sourceRegistry } from "../config/source-registry.js";

const DEFAULT_TIMEOUT_MS = 15_000;

const xmlParser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: "@_",
  trimValues: true,
  parseTagValue: false,
  removeNSPrefix: true,
});

const AP_STATIC_PATTERNS = Object.freeze([
  /\bandhra\s+pradesh\b/i,
  /\bapsdma\b/i,
  /\bcoastal\s+andhra\b/i,
  /\b(?:north|south)\s+coastal\s+a\.?p\.?\b/i,
]);

function toArray(value) {
  if (value === undefined || value === null) return [];
  return Array.isArray(value) ? value : [value];
}

function toNullableString(value) {
  if (typeof value === "string") {
    const trimmed = value.trim();
    return trimmed === "" ? null : trimmed;
  }
  if (typeof value === "number" && Number.isFinite(value)) {
    return String(value);
  }
  return null;
}

function escapeRegExp(str) {
  return str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function buildDistrictPatterns(districtNames = []) {
  const patterns = [];
  for (const name of districtNames) {
    if (typeof name !== "string") continue;
    const trimmed = name.trim();
    if (trimmed.length < 3) continue;
    patterns.push(new RegExp(`\\b${escapeRegExp(trimmed)}\\b`, "i"));
  }
  return patterns;
}

function extractTextFromCandidate(alert) {
  const parts = [
    alert.title,
    alert.headline,
    alert.event,
    alert.description,
    alert.instruction,
    alert.senderName,
    alert.sender,
    alert.category,
  ];
  for (const area of toArray(alert.areas)) {
    parts.push(area.areaDesc);
    for (const geocode of toArray(area.geocodes)) {
      parts.push(geocode.valueName, geocode.value);
    }
  }
  if (typeof alert.areaDesc === "string") {
    parts.push(alert.areaDesc);
  }
  return parts.filter((p) => typeof p === "string" && p.trim() !== "").join(" ");
}

export function isAndhraPradeshAlert(alert, districtNames = []) {
  if (!alert || typeof alert !== "object") return false;
  const text = extractTextFromCandidate(alert);
  if (!text) return false;

  if (AP_STATIC_PATTERNS.some((pattern) => pattern.test(text))) {
    return true;
  }
  const districtPatterns = buildDistrictPatterns(districtNames);
  return districtPatterns.some((pattern) => pattern.test(text));
}

function pickPreferredInfo(infoNode) {
  const infos = toArray(infoNode);
  if (infos.length === 0) return null;
  const english = infos.find(
    (entry) =>
      typeof entry?.language === "string" &&
      entry.language.toLowerCase().startsWith("en")
  );
  return english || infos[0];
}

function normalizeAreas(areaNode) {
  return toArray(areaNode).map((area) => ({
    areaDesc: toNullableString(area?.areaDesc),
    polygons: toArray(area?.polygon)
      .map(toNullableString)
      .filter((p) => p !== null),
    circles: toArray(area?.circle)
      .map(toNullableString)
      .filter((c) => c !== null),
    geocodes: toArray(area?.geocode).map((g) => ({
      valueName: toNullableString(g?.valueName),
      value: toNullableString(g?.value),
    })),
  }));
}

export function normalizeCapAlert(alertNode, fallback = {}) {
  const info = pickPreferredInfo(alertNode?.info);
  const areas = info ? normalizeAreas(info.area) : [];

  return {
    identifier:
      toNullableString(alertNode?.identifier) ??
      toNullableString(fallback.identifier),
    sender:
      toNullableString(alertNode?.sender) ?? toNullableString(fallback.sender),
    senderName:
      toNullableString(info?.senderName) ?? toNullableString(fallback.senderName),
    sent: toNullableString(alertNode?.sent) ?? toNullableString(fallback.sent),
    status: toNullableString(alertNode?.status),
    msgType: toNullableString(alertNode?.msgType),
    scope: toNullableString(alertNode?.scope),
    category: toNullableString(info?.category) ?? toNullableString(fallback.category),
    event: toNullableString(info?.event),
    urgency: toNullableString(info?.urgency),
    severity: toNullableString(info?.severity),
    certainty: toNullableString(info?.certainty),
    effective: toNullableString(info?.effective),
    onset: toNullableString(info?.onset),
    expires: toNullableString(info?.expires),
    headline:
      toNullableString(info?.headline) ?? toNullableString(fallback.title),
    description:
      toNullableString(info?.description) ??
      toNullableString(fallback.description),
    instruction: toNullableString(info?.instruction),
    web: toNullableString(info?.web) ?? toNullableString(fallback.link),
    link: toNullableString(fallback.link) ?? toNullableString(info?.web),
    areas,
    rawFormat: "cap",
  };
}

function normalizeRssItem(item) {
  const guidRaw =
    typeof item?.guid === "object" ? item.guid?.["#text"] : item?.guid;
  const link = toNullableString(item?.link);
  const identifier = toNullableString(guidRaw) ?? link;
  const category = toArray(item?.category)
    .map(toNullableString)
    .filter(Boolean)
    .join(", ");

  return {
    identifier,
    sender: toNullableString(item?.author),
    senderName: toNullableString(item?.author),
    sent: toNullableString(item?.pubDate),
    status: null,
    msgType: null,
    scope: null,
    category: category || null,
    event: null,
    urgency: null,
    severity: null,
    certainty: null,
    effective: null,
    onset: null,
    expires: null,
    headline: toNullableString(item?.title),
    description: toNullableString(item?.description),
    instruction: null,
    web: link,
    link,
    areas: [],
    rawFormat: "rss",
  };
}

export function parseCapOrRssXml(xmlText) {
  if (typeof xmlText !== "string" || xmlText.trim() === "") {
    throw new Error("Empty XML payload received from CAP feed");
  }

  let parsed;
  try {
    parsed = xmlParser.parse(xmlText);
  } catch (err) {
    throw new Error(`Failed to parse CAP XML: ${err.message}`);
  }

  // Case 1: Direct CAP <alert> document
  if (parsed?.alert) {
    const alerts = toArray(parsed.alert).map((node) => normalizeCapAlert(node));
    return { format: "cap", totalFeedItems: alerts.length, alerts };
  }

  // Case 2: RSS feed containing <item> entries (SACHET NDMA format)
  if (parsed?.rss?.channel) {
    const items = toArray(parsed.rss.channel.item).map(normalizeRssItem);
    return { format: "rss", totalFeedItems: items.length, alerts: items };
  }

  // Case 3: Atom feed containing <entry> entries
  if (parsed?.feed?.entry) {
    const entries = toArray(parsed.feed.entry).map((entry) => {
      const linkObj = toArray(entry?.link).find((l) => l?.["@_href"]) || entry?.link;
      const linkHref =
        typeof linkObj === "object"
          ? toNullableString(linkObj?.["@_href"])
          : toNullableString(linkObj);
      return normalizeRssItem({
        guid: entry?.id,
        title: entry?.title,
        description: entry?.summary ?? entry?.content,
        pubDate: entry?.updated ?? entry?.published,
        link: linkHref,
        author: entry?.author?.name ?? entry?.author,
        category: entry?.category?.["@_term"] ?? entry?.category,
      });
    });
    return { format: "atom", totalFeedItems: entries.length, alerts: entries };
  }

  throw new Error("Unrecognized XML schema in CAP alert feed");
}

async function fetchTextWithTimeout(
  url,
  { fetchImpl, timeoutMs, etag } = {}
) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const headers = { Accept: "application/xml, text/xml, application/rss+xml" };
  if (etag) {
    headers["If-None-Match"] = etag;
  }

  try {
    const response = await fetchImpl(url, {
      method: "GET",
      headers,
      signal: controller.signal,
    });
    if (response.status === 304) {
      return {
        notModified: true,
        etag: response.headers?.get?.("etag") ?? etag ?? null,
        text: null,
      };
    }
    if (!response.ok) {
      throw new Error(`CAP feed HTTP ${response.status} ${response.statusText}`.trim());
    }
    const text = await response.text();
    return {
      notModified: false,
      etag: response.headers?.get?.("etag") ?? null,
      text,
    };
  } finally {
    clearTimeout(timer);
  }
}

function resolveDetailUrl(item, fetchXmlBaseUrl) {
  if (
    item.link &&
    (item.link.includes("FetchXMLFile") || /\.xml(\?|$)/i.test(item.link))
  ) {
    return item.link;
  }
  if (item.identifier && fetchXmlBaseUrl && !/^https?:\/\//i.test(item.identifier)) {
    const url = new URL(fetchXmlBaseUrl);
    url.searchParams.set("identifier", item.identifier);
    return url.toString();
  }
  return null;
}

export async function fetchCapAlerts({
  feedUrl = sourceRegistry.imdCapAlerts.url,
  fetchXmlBaseUrl = sourceRegistry.imdCapAlerts.fetchXmlBaseUrl,
  etag = null,
  districtNames = [],
  fetchDetails = true,
  timeoutMs = DEFAULT_TIMEOUT_MS,
  fetchImpl = globalThis.fetch,
} = {}) {
  if (typeof fetchImpl !== "function") {
    throw new Error("Fetch implementation is unavailable in this runtime");
  }

  const res = await fetchTextWithTimeout(feedUrl, { fetchImpl, timeoutMs, etag });
  if (res.notModified) {
    return { notModified: true, etag: res.etag };
  }

  const parsed = parseCapOrRssXml(res.text);
  const apAlerts = parsed.alerts.filter((alert) =>
    isAndhraPradeshAlert(alert, districtNames)
  );

  if (!fetchDetails || parsed.format === "cap") {
    return {
      value: {
        source: sourceRegistry.imdCapAlerts.id,
        format: parsed.format,
        totalFeedItems: parsed.totalFeedItems,
        alertCount: apAlerts.length,
        alerts: apAlerts,
      },
      etag: res.etag,
    };
  }

  // Enrich AP-matched RSS/Atom items with full CAP XML when a detail URL is available.
  const enriched = await Promise.all(
    apAlerts.map(async (item) => {
      const detailUrl = resolveDetailUrl(item, fetchXmlBaseUrl);
      if (!detailUrl) return item;
      try {
        const detailRes = await fetchTextWithTimeout(detailUrl, {
          fetchImpl,
          timeoutMs,
        });
        const detailParsed = parseCapOrRssXml(detailRes.text);
        if (detailParsed.format === "cap" && detailParsed.alerts.length > 0) {
          const detail = detailParsed.alerts[0];
          return {
            ...detail,
            identifier: detail.identifier ?? item.identifier,
            sender: detail.sender ?? item.sender,
            senderName: detail.senderName ?? item.senderName,
            sent: detail.sent ?? item.sent,
            category: detail.category ?? item.category,
            headline: detail.headline ?? item.headline,
            description: detail.description ?? item.description,
            web: detail.web ?? item.link,
            link: item.link ?? detail.web,
          };
        }
        return item;
      } catch {
        // Keep the verified RSS item with null detail fields rather than inventing or dropping it.
        return item;
      }
    })
  );

  return {
    value: {
      source: sourceRegistry.imdCapAlerts.id,
      format: parsed.format,
      totalFeedItems: parsed.totalFeedItems,
      alertCount: enriched.length,
      alerts: enriched,
    },
    etag: res.etag,
  };
}

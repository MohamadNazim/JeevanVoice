import { NextRequest, NextResponse } from "next/server";

const reverseCache = new Map<string, string>();
const USER_AGENT = "JeevanVoice-Emergency-Dispatch/1.0";

export async function GET(req: NextRequest) {
  const { searchParams } = new URL(req.url);
  const query = searchParams.get("q")?.trim();

  // Forward search bounded to Tamil Nadu for Adjust Pin modal
  if (query) {
    try {
      const searchUrl = `https://nominatim.openstreetmap.org/search?format=jsonv2&q=${encodeURIComponent(
        query
      )}&viewbox=76.2,8.0,80.4,13.6&bounded=1&limit=5&addressdetails=1`;
      const res = await fetch(searchUrl, {
        headers: {
          "User-Agent": USER_AGENT,
          "Accept-Language": "en",
        },
      });
      if (!res.ok) {
        return NextResponse.json({ results: [] }, { status: 200 });
      }
      const raw = (await res.json()) as {
        lat: string;
        lon: string;
        display_name: string;
      }[];
      const results = raw.map((item) => ({
        lat: Number(item.lat),
        lng: Number(item.lon),
        label: item.display_name.split(",").slice(0, 3).join(",").trim(),
      }));
      return NextResponse.json({ results });
    } catch (err) {
      console.error("[/api/geocode] Search error:", err);
      return NextResponse.json({ results: [] }, { status: 200 });
    }
  }

  // Reverse geocode
  const latStr = searchParams.get("lat");
  const lonStr = searchParams.get("lon");
  const lat = latStr !== null ? Number(latStr) : NaN;
  const lon = lonStr !== null ? Number(lonStr) : NaN;

  if (Number.isNaN(lat) || Number.isNaN(lon)) {
    return NextResponse.json({ location_name: null }, { status: 400 });
  }

  const cacheKey = `${lat.toFixed(4)},${lon.toFixed(4)}`;
  const cached = reverseCache.get(cacheKey);
  if (cached) {
    return NextResponse.json({ location_name: cached, cached: true });
  }

  try {
    const url = `https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${lat}&lon=${lon}&zoom=18&addressdetails=1`;
    const res = await fetch(url, {
      headers: {
        "User-Agent": USER_AGENT,
        "Accept-Language": "en",
      },
    });

    if (!res.ok) {
      throw new Error(`Nominatim HTTP ${res.status}`);
    }

    const data = (await res.json()) as {
      display_name?: string;
      address?: {
        road?: string;
        amenity?: string;
        neighbourhood?: string;
        suburb?: string;
        village?: string;
        town?: string;
        city?: string;
        state_district?: string;
      };
    };

    const addr = data.address;
    const roadOrLandmark = addr?.road || addr?.amenity || addr?.neighbourhood;
    const area = addr?.suburb || addr?.village;
    const city = addr?.town || addr?.city || addr?.state_district;

    const parts = [roadOrLandmark, area, city].filter(
      (part, idx, arr): part is string =>
        Boolean(part) && arr.indexOf(part) === idx
    );

    const locationName =
      parts.length > 0
        ? parts.join(", ")
        : data.display_name?.split(",").slice(0, 3).join(",").trim() || null;

    if (locationName) {
      reverseCache.set(cacheKey, locationName);
    }

    return NextResponse.json({ location_name: locationName });
  } catch (err) {
    console.error("[/api/geocode] Reverse geocode error:", err);
    return NextResponse.json({ location_name: null });
  }
}

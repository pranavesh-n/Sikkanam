import { supabase } from "./_utils/db.js";
import { getSessionFromReq } from "./_utils/auth.js";

function sanitizeFilterValue(val) {
  if (typeof val !== "string") return "";
  return val.replace(/[,().*]/g, "").trim();
}

function applyUserFilter(query, userId, userEmail) {
  const safeId = sanitizeFilterValue(userId);
  const safeEmail = sanitizeFilterValue(userEmail);
  if (safeEmail && safeEmail !== safeId) {
    return query.or(`user_id.eq.${safeId},user_id.eq.${safeEmail}`);
  }
  return query.eq("user_id", safeId);
}

function validateTripFields({ name, destination, duration, style, budget, itinerary }, requireAll = false) {
  const ALLOWED_STYLES = new Set(["budget", "standard", "comfort", "luxury"]);
  const cleaned = {};

  if (requireAll || name !== undefined) {
    if (typeof name !== "string" || !name.trim() || name.trim().length > 150) {
      return { error: "Invalid trip name" };
    }
    cleaned.name = name.trim();
  }

  if (requireAll || destination !== undefined) {
    if (typeof destination !== "string" || !destination.trim() || destination.trim().length > 100) {
      return { error: "Invalid destination" };
    }
    cleaned.destination = destination.trim();
  }

  if (requireAll || duration !== undefined) {
    const numDuration = Number(duration);
    if (!Number.isFinite(numDuration) || numDuration < 1 || numDuration > 30) {
      return { error: "Invalid trip duration" };
    }
    cleaned.duration = Math.round(numDuration);
  }

  if (requireAll || style !== undefined) {
    if (typeof style !== "string" || !ALLOWED_STYLES.has(style.toLowerCase())) {
      return { error: "Invalid trip style" };
    }
    cleaned.style = style.toLowerCase();
  }

  if (requireAll || budget !== undefined) {
    const isValidStr = typeof budget === "string" && budget.trim().length > 0 && budget.trim().length <= 100;
    const isValidNum = typeof budget === "number" && Number.isFinite(budget) && budget >= 0 && budget <= 100000000;
    const isValidObj = budget !== null && typeof budget === "object" && !Array.isArray(budget) && JSON.stringify(budget).length <= 10000;
    if (!isValidStr && !isValidNum && !isValidObj) {
      return { error: "Invalid budget payload" };
    }
    cleaned.budget = isValidStr ? budget.trim() : budget;
  }

  if (requireAll || itinerary !== undefined) {
    if (itinerary === null || typeof itinerary !== "object" || JSON.stringify(itinerary).length > 200000) {
      return { error: "Invalid or oversized itinerary payload" };
    }
    cleaned.itinerary = itinerary;
  }

  return { cleaned };
}

/**
 * Trips API Handler
 * Clean Architecture Enforcement:
 * - Trips reside EXCLUSIVELY in Supabase (trips table).
 * - MongoDB is NOT used here (only wishlists & feedbacks reside in MongoDB).
 * - Multi-device Gmail access: Any device logged into the same Google account accesses the user's trips.
 */
export default async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store, private");
  if (!supabase) {
    console.error("Trips API Error: Supabase client is not configured.");
    return res.status(500).json({ error: "Database operation failed" });
  }

  const decoded = getSessionFromReq(req);

  if (!decoded) {
    return res.status(401).json({ error: "Unauthorized: Please log in." });
  }

  const userId = sanitizeFilterValue(decoded.id);
  const userEmail = sanitizeFilterValue(decoded.email);

  if (!userId) {
    return res.status(401).json({ error: "Unauthorized: Invalid session." });
  }

  try {
    // 1. GET: Fetch Saved Trips strictly from Supabase
    if (req.method === "GET") {
      const query = applyUserFilter(supabase.from("trips").select("*"), userId, userEmail);

      const { data: trips, error } = await query.order("created_at", { ascending: false });

      if (error) {
        console.error("Supabase GET trips error:", error);
        return res.status(500).json({ error: "Database operation failed" });
      }

      const mappedTrips = (trips || []).map((t) => ({
        ...t,
        _id: String(t.id),
        id: String(t.id),
      }));

      return res.status(200).json({ trips: mappedTrips });
    }

    // 2. POST: Save New Trip strictly to Supabase
    if (req.method === "POST") {
      const { name, destination, duration, style, budget, itinerary } = req.body || {};

      if (!name || !destination || !duration || !style || budget === undefined || !itinerary) {
        return res.status(400).json({ error: "Missing required trip details" });
      }

      const { cleaned, error: valError } = validateTripFields(
        { name, destination, duration, style, budget, itinerary },
        true
      );
      if (valError) {
        return res.status(400).json({ error: valError });
      }

      const { data: trip, error } = await supabase
        .from("trips")
        .insert([
          {
            user_id: userId,
            ...cleaned,
          },
        ])
        .select()
        .single();

      if (error) {
        console.error("Supabase POST trip error:", error);
        return res.status(500).json({ error: "Database operation failed" });
      }

      const mappedTrip = {
        ...trip,
        _id: String(trip.id),
        id: String(trip.id),
      };

      return res.status(201).json({ success: true, trip: mappedTrip });
    }

    // 3. PUT: Update Trip Name or Details strictly in Supabase
    if (req.method === "PUT") {
      const id = req.query?.id ?? req.body?.id;
      const { name, destination, duration, style, budget, itinerary } = req.body || {};

      if ((typeof id !== "string" && typeof id !== "number") || String(id).trim() === "") {
        return res.status(400).json({ error: "Invalid or missing trip ID" });
      }

      const { cleaned, error: valError } = validateTripFields(
        { name, destination, duration, style, budget, itinerary },
        false
      );
      if (valError) {
        return res.status(400).json({ error: valError });
      }
      if (Object.keys(cleaned).length === 0) {
        return res.status(400).json({ error: "No valid fields to update" });
      }

      const updates = {
        ...cleaned,
        updated_at: new Date().toISOString(),
      };

      const query = applyUserFilter(
        supabase.from("trips").update(updates).eq("id", id),
        userId,
        userEmail
      );

      const { data: trip, error } = await query.select().maybeSingle();

      if (error) {
        console.error("Supabase PUT trip error:", error);
        return res.status(500).json({ error: "Database operation failed" });
      }

      if (!trip) {
        return res.status(404).json({ error: "Trip not found or unauthorized." });
      }

      const mappedTrip = {
        ...trip,
        _id: String(trip.id),
        id: String(trip.id),
      };

      return res.status(200).json({ success: true, trip: mappedTrip });
    }

    // 4. DELETE: Delete Trip strictly from Supabase
    if (req.method === "DELETE") {
      const id = req.query?.id ?? req.body?.id;

      if ((typeof id !== "string" && typeof id !== "number") || String(id).trim() === "") {
        return res.status(400).json({ error: "Invalid or missing trip ID" });
      }

      const query = applyUserFilter(
        supabase.from("trips").delete().eq("id", id),
        userId,
        userEmail
      );

      const { data, error } = await query.select();

      if (error) {
        console.error("Supabase DELETE trip error:", error);
        return res.status(500).json({ error: "Database operation failed" });
      }

      if (!data || data.length === 0) {
        return res.status(404).json({ error: "Trip not found or unauthorized." });
      }

      return res.status(200).json({ success: true, message: "Trip deleted successfully." });
    }

    res.setHeader("Allow", ["GET", "POST", "PUT", "DELETE"]);
    return res.status(405).end(`Method ${req.method} Not Allowed`);
  } catch (error) {
    console.error("Trips API Error:", error);
    return res.status(500).json({ error: "Internal Server Error" });
  }
}

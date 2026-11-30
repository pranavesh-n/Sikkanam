import { connectToDatabase } from "./_utils/db.js";
import { Wishlist } from "./_utils/models.js";
import { getSessionFromReq, checkRateLimit } from "./_utils/auth.js";

function parseDestinationId(rawId) {
  if (typeof rawId !== "string") return "";
  const cleaned = rawId.trim();
  if (!cleaned || cleaned.length > 120 || /[\x00-\x1f${}]/.test(cleaned)) {
    return "";
  }
  return cleaned;
}

/**
 * Wishlist API Handler
 * Architecture: ONLY `wishlists` and `feedbacks` reside in MongoDB.
 * Cross-device sync: Accessible by any device using the user's Google/Gmail account.
 */
export default async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store, private");

  if (!checkRateLimit(req, "wishlist", 60, 60 * 1000)) {
    return res.status(429).json({ error: "Too many requests. Please try again shortly." });
  }

  const decoded = getSessionFromReq(req);

  if (!decoded || typeof decoded.id !== "string" || !decoded.id.trim()) {
    return res.status(401).json({ error: "Unauthorized: Please log in." });
  }

  const userId = decoded.id.trim();
  const userEmail = typeof decoded.email === "string" ? decoded.email.trim() : "";
  const userFilter = userEmail ? { $or: [{ userId }, { userId: userEmail }] } : { userId };

  try {
    await connectToDatabase();

    if (req.method === "GET") {
      const items = await Wishlist.find(userFilter).select("destinationId -_id").lean();
      const destinationIds = items.map(item => item.destinationId);
      return res.status(200).json({ wishlist: destinationIds });
    }

    if (req.method === "POST") {
      const destinationId = parseDestinationId(req.body?.destinationId);
      if (!destinationId) {
        return res.status(400).json({ error: "Invalid destinationId" });
      }

      const existing = await Wishlist.findOne({ ...userFilter, destinationId });
      if (existing) {
        return res.status(200).json({ success: true, message: "Already in wishlist" });
      }

      const item = new Wishlist({ userId, destinationId });
      await item.save();
      return res.status(201).json({ success: true, message: "Added to wishlist" });
    }

    if (req.method === "DELETE") {
      const destinationId = parseDestinationId(req.query?.destinationId || req.body?.destinationId);
      if (!destinationId) {
        return res.status(400).json({ error: "Invalid destinationId" });
      }

      await Wishlist.deleteMany({ ...userFilter, destinationId });
      return res.status(200).json({ success: true, message: "Removed from wishlist" });
    }

    res.setHeader("Allow", ["GET", "POST", "DELETE"]);
    return res.status(405).end(`Method ${req.method} Not Allowed`);
  } catch (error) {
    console.error("Wishlist API Error:", error?.message || error);
    return res.status(500).json({ error: "Internal Server Error" });
  }
}
